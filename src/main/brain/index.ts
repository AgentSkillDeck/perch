/**
 * The Brain: picks a provider, rate limits, asks, parses. Any failure => null (caller uses local quips).
 *
 * Two paths (research/PROMPTS.md measured 3-7 s per CLI call, too slow for a tap):
 *  - quickLine(species, trigger): sync, served from the LineCache (generated lines, else seeds).
 *    Call refill(ctx) in the background when needsRefill() says a bucket is low.
 *  - ask(ctx): live call, for typed/spoken chat only.
 */
import type { BrainContext, BrainReply, BrainSettings, Mood, ParsedReply, ProviderId, ProviderStatus } from '../../shared/brain-types.js';
import { batchSchema, buildBatchPrompt, buildPrompt, parseReply, parseReplyBatch, replySchema } from '../../shared/brain-types.js';
import { RateLimiter } from './rate-limit.js';
import { rescan as rescanExecutables } from './detect.js';
import { LineCache } from './line-cache.js';
import type { BrainProvider } from './providers/types.js';
import { ClaudeProvider } from './providers/claude.js';
import { CodexProvider } from './providers/codex.js';
import { GeminiProvider } from './providers/gemini.js';
import { OllamaProvider } from './providers/ollama.js';
import { LocalProvider } from './providers/local.js';

export type { BrainProvider, Prompt, AskOptions } from './providers/types.js';
export { RateLimiter } from './rate-limit.js';
export { LineCache, SEED_LINES } from './line-cache.js';
export { ClaudeProvider, CodexProvider, GeminiProvider, OllamaProvider, LocalProvider };

export const PROVIDER_ORDER: readonly ProviderId[] = ['claude', 'codex', 'gemini', 'ollama', 'local'];
export const MIN_GAP_MS = 5000;
export const ASK_TIMEOUT_MS = 20000;
export const REFILL_TIMEOUT_MS = 30000;
export const REFILL_COUNT = 10;
export const FAKE_DELAY_MS = 300;
const WARN_INTERVAL_MS = 60000;

export interface BrainOptions {
  getSettings(): BrainSettings;
  /** canned replies, never spawns anything (PERCH_FAKE_BRAIN=1) */
  fake?: boolean;
  providers?: BrainProvider[];
  /** JSON file for the pre-generated line cache (e.g. <userData>/brain-lines.json) */
  cacheFile?: string;
  lineCache?: LineCache;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  timeoutMs?: number;
  minGapMs?: number;
  warn?: (msg: string) => void;
}

export function defaultProviders(): BrainProvider[] {
  return [new ClaudeProvider(), new CodexProvider(), new GeminiProvider(), new OllamaProvider(), new LocalProvider()];
}

const FAKE_SAY: Record<BrainContext['event'], string> = {
  tap: 'Boop received. Boop logged. Boop appreciated.',
  squish: 'I am now 40% wider and 100% fine with it.',
  bonk: 'Ow. Ow. Ow. Okay, I deserved one of those.',
  message: 'I heard you. Mostly. Say it again with snacks?',
  idle: 'Psst. Still here. Still cute. Still waiting.',
  morning: 'Morning! Coffee first, world domination second.',
  voice: 'You talked! Out loud! To me! Best day.',
};

export class Brain {
  private readonly getSettings: () => BrainSettings;
  private readonly fake: boolean;
  private readonly providers: BrainProvider[];
  private readonly now: () => number;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly timeoutMs: number;
  private readonly warnFn: (msg: string) => void;
  private readonly limiter: RateLimiter;
  readonly cache: LineCache;
  private lastStatuses: ProviderStatus[] = [];
  private lastWarnAt = -Infinity;
  private inFlight = false;

  constructor(opts: BrainOptions) {
    this.getSettings = opts.getSettings;
    this.fake = opts.fake ?? false;
    this.providers = opts.providers ?? defaultProviders();
    this.now = opts.now ?? (() => Date.now());
    this.sleep = opts.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
    this.timeoutMs = opts.timeoutMs ?? ASK_TIMEOUT_MS;
    this.warnFn = opts.warn ?? ((m) => console.warn(m));
    this.cache = opts.lineCache ?? new LineCache({ file: opts.cacheFile });
    this.limiter = new RateLimiter({ minGapMs: opts.minGapMs ?? MIN_GAP_MS, maxPerHour: opts.getSettings().brainMaxPerHour, now: this.now });
  }

  get busy(): boolean {
    return this.inFlight;
  }

  /** Load the on-disk line cache (call once at startup). */
  loadCache(): Promise<void> {
    return this.cache.load();
  }

  /** Flush the line cache to disk (call on quit). */
  flushCache(): Promise<void> {
    return this.cache.flush();
  }

  /** Last scan (sync). Empty until `rescan()` has run once. */
  statuses(): ProviderStatus[] {
    return this.lastStatuses;
  }

  async rescan(): Promise<ProviderStatus[]> {
    rescanExecutables();
    const out: ProviderStatus[] = [];
    for (const p of this.providers) {
      try {
        out.push(await p.detect());
      } catch (err) {
        out.push({ id: p.id, name: p.name, available: false, detail: `detect failed: ${(err as Error).message}` });
      }
    }
    this.lastStatuses = out;
    return out;
  }

  private available(id: ProviderId): boolean {
    return this.lastStatuses.some((s) => s.id === id && s.available);
  }

  /** 'auto' = first available in PROVIDER_ORDER; explicit choice only if available. */
  pickProvider(): BrainProvider | null {
    const choice = this.getSettings().brainProvider;
    const byId = new Map(this.providers.map((p) => [p.id, p]));
    if (choice !== 'auto') {
      const p = byId.get(choice as ProviderId);
      return p && this.available(p.id) ? p : null;
    }
    for (const id of PROVIDER_ORDER) {
      const p = byId.get(id);
      if (p && this.available(id)) return p;
    }
    return null;
  }

  private warn(msg: string): void {
    const t = this.now();
    if (t - this.lastWarnAt < WARN_INTERVAL_MS) return;
    this.lastWarnAt = t;
    this.warnFn(`[brain] ${msg}`);
  }

  /** Sync: a cached pre-generated line (or an offline seed) for a tap-like trigger. */
  quickLine(species: string, trigger: BrainContext['event'], mood?: Mood): ParsedReply | null {
    return this.cache.take(species, trigger, mood);
  }

  needsRefill(species: string, trigger: BrainContext['event']): boolean {
    return this.cache.needsRefill(species, trigger);
  }

  /** Acquire the single in-flight slot and a rate-limit token. */
  private begin(): boolean {
    const settings = this.getSettings();
    if (!settings.smartReplies && !this.fake) return false;
    if (this.inFlight) return false;
    this.limiter.configure({ maxPerHour: settings.brainMaxPerHour });
    if (!this.limiter.take()) return false;
    this.inFlight = true;
    return true;
  }

  /** Live reply. null = use local fallback. Never throws. */
  async ask(ctx: BrainContext): Promise<BrainReply | null> {
    if (!this.begin()) return null;
    const started = this.now();
    try {
      if (this.fake) {
        await this.sleep(FAKE_DELAY_MS);
        const action = ctx.allowedActions.includes('wave') ? 'wave' : (ctx.allowedActions[0] ?? 'none');
        return { say: FAKE_SAY[ctx.event] ?? FAKE_SAY.tap, action, mood: 'silly', provider: 'fake', latencyMs: this.now() - started };
      }
      const provider = this.pickProvider();
      if (!provider || provider.id === 'local') return null;
      const prompt = buildPrompt(ctx);
      const model = this.getSettings().brainModels[provider.id] || undefined;
      const raw = await withTimeout(provider.ask(prompt, { model, timeoutMs: this.timeoutMs, schema: replySchema(ctx) }), this.timeoutMs + 1000);
      const parsed = parseReply(raw, ctx);
      if (!parsed) {
        this.warn(`${provider.id} returned unparseable reply: ${raw.slice(0, 120)}`);
        return null;
      }
      return { ...parsed, provider: provider.id, latencyMs: this.now() - started };
    } catch (err) {
      this.warn(`ask failed: ${(err as Error).message}`);
      return null;
    } finally {
      this.inFlight = false;
    }
  }

  /**
   * Background batch refill of the (species, event) bucket: one provider call for ~10 lines.
   * Returns the number of lines added (0 when skipped, rate limited or failed). Never throws.
   */
  async refill(ctx: BrainContext, species: string, count = REFILL_COUNT): Promise<number> {
    if (!this.begin()) return 0;
    try {
      if (this.fake) {
        await this.sleep(FAKE_DELAY_MS);
        const lines: ParsedReply[] = Array.from({ length: count }, (_, i) => ({
          say: `${FAKE_SAY[ctx.event] ?? FAKE_SAY.tap} (#${i + 1})`,
          action: ctx.allowedActions.includes('wave') ? 'wave' : (ctx.allowedActions[0] ?? 'none'),
          mood: 'silly',
        }));
        return this.cache.add(species, ctx.event, lines);
      }
      const provider = this.pickProvider();
      if (!provider || provider.id === 'local') return 0;
      const prompt = buildBatchPrompt(ctx, count, this.cache.recent(species, ctx.event));
      const model = this.getSettings().brainModels[provider.id] || undefined;
      const timeoutMs = Math.max(this.timeoutMs, REFILL_TIMEOUT_MS);
      const raw = await withTimeout(provider.ask(prompt, { model, timeoutMs, schema: batchSchema(ctx, count) }), timeoutMs + 1000);
      const lines = parseReplyBatch(raw, ctx);
      if (lines.length === 0) {
        this.warn(`${provider.id} refill returned no usable lines: ${raw.slice(0, 120)}`);
        return 0;
      }
      return this.cache.add(species, ctx.event, lines);
    } catch (err) {
      this.warn(`refill failed: ${(err as Error).message}`);
      return 0;
    } finally {
      this.inFlight = false;
    }
  }
}

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`timed out after ${ms} ms`)), ms);
    p.then(
      (v) => {
        clearTimeout(t);
        resolve(v);
      },
      (e) => {
        clearTimeout(t);
        reject(e);
      },
    );
  });
}
