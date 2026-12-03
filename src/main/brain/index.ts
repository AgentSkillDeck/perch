/**
 * The Brain: two lanes (BRAIN_CALLS.md §5) plus the sync line pool.
 *
 *  - quickLine(species, trigger, q): sync, from the LineCache (seed pack + generated lines).
 *    Taps, squishes, bonks, idle, morning, welcomeBack NEVER call a model.
 *  - askLive(req): the live lane, for typed/spoken chat only. The caller runs the pre-flight
 *    first (src/shared/brain-pipeline.ts `prepareChat`): detectDistress on the RAW text, then
 *    parseIntent, and only a plain chat reaches this method. Here: sanitizeUserText → LLM →
 *    validateReply → crisis check → filterOutput → fallback seed line.
 *  - runBatch(req) / maybeRunBatch(env): the batch lane that refills (trigger, mood) buckets.
 *    Separate in-flight flag and RateLimiter, so a batch never swallows a chat.
 *
 * Resource rules (beta.2 fix for "the whole system hangs when Ollama is installed"):
 *  - no model call of any kind unless Smart replies is on, and only through the provider the user picked (or the
 *    one 'auto' resolves to). Detection never warms or loads a model and never starts an AI CLI unless Smart replies
 *    is on (CLI detection then only locates the executable).
 *  - one model call at a time across both lanes: a chat aborts a running batch refill and waits for it to stop.
 *  - every call has a deadline and is aborted (fetch cancelled, CLI child killed) when it passes.
 *  - an Ollama batch runs only on AC power with the normal power profile, while the user is idle, at most once per
 *    OLLAMA_BATCH_MIN_GAP_MS.
 *
 * Fake mode (PERCH_FAKE_BRAIN) serves canned text for both lanes and spawns nothing.
 */
import { readFile as fsReadFile, writeFile as fsWriteFile, mkdir } from 'node:fs/promises';
import { dirname } from 'node:path';
import type { BrainReply, BrainSettings, BrainTurn, PerchReply, ProviderId, ProviderStatus } from '../../shared/brain-types.js';
import { MOODS, MOOD_PREFERENCE, type BodyMood, type Mood, type Trigger } from '../../shared/behaviour/vocab.js';
import { getBible, getSpecies, type SpeciesDef } from '../../shared/species/index.js';
import {
  BATCH_TRIGGERS,
  fewShotMessages,
  renderBatchPrompt,
  renderSystemPrompt,
  renderSystemPromptWithoutExamples,
  renderUserPromptWithMeta,
  sanitizeName,
  sanitizeUserText,
  timeOfDay,
  type BatchTrigger,
} from '../../shared/brain-prompt.js';
import { batchSchema, mapActionForReducedMotion, parseObjectWith, replySchema, validateReply } from '../../shared/brain-schema.js';
import { crisisCopy, filterOutput } from '../../shared/safety.js';
import { acceptBatch } from '../../shared/batch.js';
import type { Line, Slots } from '../../shared/lines.js';
import type { Rng } from '../../shared/state-machine.js';
import type { PowerProfile } from '../../shared/power.js';
import { RateLimiter } from './rate-limit.js';
import { rescan as rescanExecutables } from './detect.js';
import { LineCache } from './line-cache.js';
import type { AskOptions, BrainProvider, Prompt } from './providers/types.js';
import { ProviderUnavailable } from './providers/types.js';
import { ClaudeProvider, CLAUDE_BATCH_TIMEOUT_MS, CLAUDE_LIVE_TIMEOUT_MS } from './providers/claude.js';
import { CodexProvider, CODEX_BATCH_TIMEOUT_MS, CODEX_LIVE_TIMEOUT_MS } from './providers/codex.js';
import { GeminiProvider, GEMINI_BATCH_TIMEOUT_MS, GEMINI_LIVE_TIMEOUT_MS } from './providers/gemini.js';
import { OllamaProvider, OLLAMA_BATCH_TIMEOUT_MS, OLLAMA_COLD_START_EXTRA_MS, OLLAMA_LIVE_TIMEOUT_MS } from './providers/ollama.js';
import { LocalProvider } from './providers/local.js';

export type { BrainProvider, Prompt, AskOptions } from './providers/types.js';
export { ProviderUnavailable } from './providers/types.js';
export { RateLimiter } from './rate-limit.js';
export { LineCache, DEFAULT_LOW_WATER, DEFAULT_MAX_PER_BUCKET } from './line-cache.js';
export { ClaudeProvider, CodexProvider, GeminiProvider, OllamaProvider, LocalProvider };
export { Helplines, helplinesFromApp } from './helplines.js';

export const PROVIDER_ORDER: readonly ProviderId[] = ['claude', 'codex', 'gemini', 'ollama', 'local'];

// Live lane (§5.2)
export const LIVE_MIN_GAP_MS = 3000;
export const LIVE_RETRY_WINDOW_MS = 6000;
export const RETRY_SUFFIX = 'Return ONLY the JSON object.';
// Batch lane (§5.3)
export const BATCH_MIN_UPTIME_MS = 5 * 60_000;
export const BATCH_IDLE_MS = 60_000;
export const BATCH_MIN_GAP_MS = 10 * 60_000;
export const BATCH_MAX_GAP_MS = 2 * 60 * 60_000;
export const BATCH_PER_HOUR = 4;
export const BATCH_PER_DAY = 20;
export const BATCH_UNAVAILABLE_PAUSE = 3;
/** Ollama runs on this machine: at most one batch refill per this many ms (4 h) */
export const OLLAMA_BATCH_MIN_GAP_MS = 4 * 60 * 60_000;
export const FAKE_DELAY_MS = 300;
const WARN_INTERVAL_MS = 60_000;
const LATENCY_KEEP = 20;

const LIVE_TIMEOUTS: Record<ProviderId, number> = { claude: CLAUDE_LIVE_TIMEOUT_MS, codex: CODEX_LIVE_TIMEOUT_MS, gemini: GEMINI_LIVE_TIMEOUT_MS, ollama: OLLAMA_LIVE_TIMEOUT_MS, local: 1000 };
const BATCH_TIMEOUTS: Record<ProviderId, number> = { claude: CLAUDE_BATCH_TIMEOUT_MS, codex: CODEX_BATCH_TIMEOUT_MS, gemini: GEMINI_BATCH_TIMEOUT_MS, ollama: OLLAMA_BATCH_TIMEOUT_MS, local: 1000 };

export interface BrainOptions {
  getSettings(): BrainSettings;
  /** canned replies, never spawns anything (PERCH_FAKE_BRAIN=1) */
  fake?: boolean;
  providers?: BrainProvider[];
  /** JSON file for the generated line cache (e.g. <userData>/brain-lines.json) */
  cacheFile?: string;
  lineCache?: LineCache;
  /** JSON file for batch usage (e.g. <userData>/brain-usage.json); memory only when omitted */
  usageFile?: string;
  readFile?: (file: string) => Promise<string>;
  writeFile?: (file: string, text: string) => Promise<void>;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  /** overrides every provider timeout (tests) */
  timeoutMs?: number;
  /** live lane minimum gap; default 3 s */
  minGapMs?: number;
  warn?: (msg: string) => void;
  rng?: Rng;
}

export interface LiveRequest {
  species: string;
  /** user text (raw is fine; it is sanitised here) */
  text: string;
  event: 'message' | 'voice';
  bodyMood?: BodyMood;
  tapCount?: number;
  sessionMin?: number;
  /** last ≤ 8 lines the pet said */
  recentLines?: readonly string[];
  /** last ≤ 4 chat turns */
  history?: readonly BrainTurn[];
  reducedMotion?: boolean;
  now?: Date;
  /** this pet's name (a second pet's own name); default: the species' saved name */
  petName?: string;
  /** "Make one like my pet": the <your_life> block (memoriesPromptBlock), '' for an ordinary pet. Live chat only. */
  memories?: string;
}

export interface BatchRequest {
  species: string;
  trigger: BatchTrigger;
  mood: Mood;
}

export interface BatchResult {
  added: number;
  /** error or fewer than 8 accepted lines (counts toward backoff) */
  failed: boolean;
  error?: string;
  unavailable?: boolean;
  provider?: string;
  skipped?: string;
}

export interface BatchEnv {
  smartReplies: boolean;
  uptimeMs: number;
  /** BEHAVIOUR_SPEC §8 activity class */
  activity: 'active' | 'present' | 'away' | string;
  systemIdleMs: number;
  /** null when the battery check is unavailable */
  onBattery: boolean | null;
  /** src/shared/power.ts profile: 'low' = Low Power Mode or thermal throttling. Absent = treated as 'normal'. */
  powerProfile?: PowerProfile;
  quietHours: boolean;
  dnd: boolean;
  species: string;
  bodyMood: BodyMood;
  /** ms epoch */
  now: number;
}

export interface BatchUsage {
  /** local calendar day, YYYY-MM-DD */
  day: string;
  count: number;
  lastAt: number;
  gapMs: number;
  unavailableStreak: number;
  /** ms epoch of the last batch that ran on Ollama (0 = never) */
  ollamaLastAt?: number;
}

export interface BrainStatus {
  state: 'idle' | 'thinking' | 'refilling';
  lastError: string | null;
  lastBatchAt: number | null;
  batchesToday: number;
  /** batch lane paused after repeated ProviderUnavailable (until rescan) */
  paused: boolean;
}

export interface QuickLineOptions {
  level?: number;
  bodyMood?: BodyMood;
  kidMode?: boolean;
  slots?: Partial<Slots>;
  recent?: string[];
}

export function defaultProviders(): BrainProvider[] {
  return [new ClaudeProvider(), new CodexProvider(), new GeminiProvider(), new OllamaProvider(), new LocalProvider()];
}

const FAKE_SAY: Record<string, string> = {
  message: 'I heard you. Mostly. Say it again with snacks?',
  voice: 'You talked. Out loud. To me. Best day.',
};
const FAKE_WORDS = ['Alpha', 'Bravo', 'Charlie', 'Delta', 'Echo', 'Foxtrot', 'Golf', 'Hotel', 'India', 'Juliet', 'Kilo', 'Lima', 'Mike', 'November', 'Oscar', 'Papa', 'Quebec', 'Romeo', 'Sierra', 'Tango', 'Uniform', 'Victor', 'Whiskey', 'Xray'];

function localDay(ms: number): string {
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function freshUsage(now: number): BatchUsage {
  return { day: localDay(now), count: 0, lastAt: 0, gapMs: BATCH_MIN_GAP_MS, unavailableStreak: 0 };
}

export class Brain {
  private readonly getSettings: () => BrainSettings;
  private readonly fake: boolean;
  private readonly providers: BrainProvider[];
  private readonly now: () => number;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly timeoutOverride?: number;
  private readonly warnFn: (msg: string) => void;
  private readonly rng: Rng;
  private readonly usageFile?: string;
  private readonly readFileFn: (file: string) => Promise<string>;
  private readonly writeFileFn: (file: string, text: string) => Promise<void>;
  private readonly liveLimiter: RateLimiter;
  private readonly batchLimiter: RateLimiter;
  readonly cache: LineCache;
  private lastStatuses: ProviderStatus[] = [];
  private lastWarnAt = -Infinity;
  private liveInFlight = false;
  private batchInFlight = false;
  private pending: { req: LiveRequest; resolve: (r: BrainReply | null) => void } | null = null;
  private prevAngle: string | null = null;
  private latencies = new Map<string, number[]>();
  private usage: BatchUsage | null = null;
  private lastError: string | null = null;
  private lastBatchAt: number | null = null;
  private scanning: Promise<ProviderStatus[]> | null = null;
  private scanned = false;
  /** single-flight for model calls across both lanes */
  private modelTail: Promise<void> = Promise.resolve();
  private modelHolders = 0;
  private batchAbort: AbortController | null = null;

  constructor(opts: BrainOptions) {
    this.getSettings = opts.getSettings;
    this.fake = opts.fake ?? false;
    this.providers = opts.providers ?? defaultProviders();
    this.now = opts.now ?? (() => Date.now());
    this.sleep = opts.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
    this.timeoutOverride = opts.timeoutMs;
    this.warnFn = opts.warn ?? ((m) => console.warn(m));
    this.rng = opts.rng ?? Math.random;
    this.usageFile = opts.usageFile;
    this.readFileFn = opts.readFile ?? ((f) => fsReadFile(f, 'utf8'));
    this.writeFileFn =
      opts.writeFile ??
      (async (f, text) => {
        await mkdir(dirname(f), { recursive: true }).catch(() => undefined);
        await fsWriteFile(f, text, 'utf8');
      });
    this.cache = opts.lineCache ?? new LineCache({ file: opts.cacheFile, rng: this.rng, now: this.now });
    this.liveLimiter = new RateLimiter({ minGapMs: opts.minGapMs ?? LIVE_MIN_GAP_MS, maxPerHour: opts.getSettings().brainMaxPerHour, now: this.now });
    this.batchLimiter = new RateLimiter({ minGapMs: 0, maxPerHour: BATCH_PER_HOUR, now: this.now });
  }

  // ---- lifecycle -----------------------------------------------------------

  get busy(): boolean {
    return this.liveInFlight;
  }
  get liveBusy(): boolean {
    return this.liveInFlight;
  }
  get batchBusy(): boolean {
    return this.batchInFlight;
  }

  /** Load the on-disk line cache and batch usage (call once at startup). */
  async loadCache(): Promise<void> {
    await this.cache.load();
    await this.loadUsage();
  }

  /** Flush the line cache and usage to disk (call on quit). */
  async flushCache(): Promise<void> {
    await this.cache.flush();
    await this.saveUsage();
  }

  /** Last scan (sync). Empty until `rescan()` has run once. Includes p50 latency per provider. */
  statuses(): ProviderStatus[] {
    return this.lastStatuses.map((s) => {
      const p50 = this.p50(s.id);
      return p50 === undefined ? s : { ...s, p50Ms: p50 };
    });
  }

  status(): BrainStatus {
    const usage = this.usage ?? freshUsage(this.now());
    return {
      state: this.liveInFlight ? 'thinking' : this.batchInFlight ? 'refilling' : 'idle',
      lastError: this.lastError,
      lastBatchAt: this.lastBatchAt,
      batchesToday: usage.day === localDay(this.now()) ? usage.count : 0,
      paused: usage.unavailableStreak >= BATCH_UNAVAILABLE_PAUSE,
    };
  }

  /**
   * Detect the providers. Detection only: Ollama gets a GET /api/tags (never a model load), and the AI CLIs are
   * only located on disk unless Smart replies is on (then `--version` runs for the Den's detail line). Concurrent
   * calls share one scan. Runs on demand only: startup when Smart replies is on, the smart-replies consent flow,
   * the Den's AI brain pane (once per session), and the Rescan buttons. Never on a timer.
   */
  rescan(): Promise<ProviderStatus[]> {
    if (this.scanning) return this.scanning;
    const run = async (): Promise<ProviderStatus[]> => {
      rescanExecutables();
      // no `--version` child while a model call (possibly a CLI child) is running: one AI CLI at a time
      const spawn = this.getSettings().smartReplies && !this.fake && this.modelHolders === 0;
      const out: ProviderStatus[] = [];
      for (const p of this.providers) {
        try {
          out.push(await p.detect({ spawn }));
        } catch (err) {
          out.push({ id: p.id, name: p.name, available: false, detail: `detect failed: ${(err as Error).message}` });
        }
      }
      this.lastStatuses = out;
      this.scanned = true;
      if (this.usage) this.usage.unavailableStreak = 0;
      return out;
    };
    this.scanning = run().finally(() => {
      this.scanning = null;
    });
    return this.scanning;
  }

  /** The last scan, scanning first if nothing has been scanned yet this session. */
  async ensureScanned(): Promise<ProviderStatus[]> {
    if (!this.scanned) await this.rescan();
    return this.statuses();
  }

  get hasScanned(): boolean {
    return this.scanned;
  }

  private available(id: ProviderId): boolean {
    return this.lastStatuses.some((s) => s.id === id && s.available);
  }

  /** available AND able to answer with the current model setting (Ollama: a small or explicitly chosen model) */
  private usable(p: BrainProvider): boolean {
    if (!this.available(p.id)) return false;
    return p.usable ? p.usable(this.getSettings().brainModels[p.id] || undefined) : true;
  }

  /**
   * 'auto' = first usable in PROVIDER_ORDER; an explicit choice only if usable. Ollama with no model under the size
   * cap and no explicit model choice is skipped (auto) or yields null (explicit), so it is never called.
   */
  pickProvider(): BrainProvider | null {
    const choice = this.getSettings().brainProvider;
    const byId = new Map(this.providers.map((p) => [p.id, p]));
    if (choice !== 'auto') {
      const p = byId.get(choice as ProviderId);
      return p && this.usable(p) ? p : null;
    }
    for (const id of PROVIDER_ORDER) {
      const p = byId.get(id);
      if (p && this.usable(p)) return p;
    }
    return null;
  }

  /** Batch lane: the same provider as chat (never Ollama just because it is reachable), never 'local'. */
  pickBatchProvider(): BrainProvider | null {
    const p = this.pickProvider();
    return p && p.id !== 'local' ? p : null;
  }

  /**
   * Run one model call under the single-flight lock with a deadline. The deadline starts before queueing; when it
   * passes (or `outer` aborts) the signal handed to `fn` aborts, so the provider cancels its fetch or kills its
   * child, and a call still queued is never started.
   */
  private async modelCall<T>(timeoutMs: number, outer: AbortSignal | null, fn: (signal: AbortSignal) => Promise<T>): Promise<T> {
    const ctrl = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      ctrl.abort();
    }, timeoutMs);
    const onOuter = () => ctrl.abort();
    if (outer?.aborted) ctrl.abort();
    else outer?.addEventListener('abort', onOuter, { once: true });
    let release!: () => void;
    const mine = new Promise<void>((r) => (release = r));
    const prev = this.modelTail;
    const queued = this.modelHolders > 0;
    this.modelHolders++;
    this.modelTail = prev.then(() => mine);
    // resolves with fn's result, rejects as soon as the signal aborts (a provider that ignores it cannot hold us)
    const race = <V>(p: () => Promise<V>): Promise<V> =>
      new Promise<V>((resolve, reject) => {
        if (ctrl.signal.aborted) return reject(new Error('aborted'));
        const onAbort = () => reject(new Error('aborted'));
        ctrl.signal.addEventListener('abort', onAbort, { once: true });
        p().then(
          (v) => {
            ctrl.signal.removeEventListener('abort', onAbort);
            resolve(v);
          },
          (e: unknown) => {
            ctrl.signal.removeEventListener('abort', onAbort);
            reject(e);
          },
        );
      });
    try {
      if (queued) await race(() => prev);
      return await race(() => fn(ctrl.signal));
    } catch (err) {
      if (timedOut) throw new Error(`timed out after ${timeoutMs} ms`);
      throw err;
    } finally {
      clearTimeout(timer);
      outer?.removeEventListener('abort', onOuter);
      this.modelHolders--;
      release();
    }
  }

  private warn(msg: string): void {
    this.lastError = msg;
    const t = this.now();
    if (t - this.lastWarnAt < WARN_INTERVAL_MS) return;
    this.lastWarnAt = t;
    this.warnFn(`[brain] ${msg}`);
  }

  private recordLatency(id: string, ms: number): void {
    const arr = this.latencies.get(id) ?? [];
    arr.push(ms);
    while (arr.length > LATENCY_KEEP) arr.shift();
    this.latencies.set(id, arr);
  }

  private p50(id: string): number | undefined {
    const arr = this.latencies.get(id);
    if (!arr || arr.length === 0) return undefined;
    const s = [...arr].sort((a, b) => a - b);
    return s[Math.floor((s.length - 1) / 2)];
  }

  private kidMode(): boolean {
    return this.getSettings().kidMode ?? true;
  }

  private petName(species: SpeciesDef): string {
    return sanitizeName(this.getSettings().petNames?.[species.id], species.defaultName);
  }

  private slotsFor(species: SpeciesDef, partial: Partial<Slots> | undefined, now: Date): Slots {
    // keep every slot the caller filled ({agent} for agent lines, {other} for banter), defaults for the rest
    return { ...partial, name: partial?.name ?? this.petName(species), tap_count: partial?.tap_count ?? 0, time_of_day: partial?.time_of_day ?? timeOfDay(now) };
  }

  // ---- sync line pool --------------------------------------------------------

  /**
   * Sync: a line for a tap-like trigger from the pool. Never spawns anything.
   * With smart replies off only seed lines are served.
   */
  quickLine(species: string, trigger: Trigger, opts: QuickLineOptions = {}): Line | null {
    const sp = getSpecies(species);
    if (!sp) return null;
    const settings = this.getSettings();
    return this.cache.quickLine(species, trigger, {
      level: opts.level,
      bodyMood: opts.bodyMood ?? 'content',
      kidMode: opts.kidMode ?? this.kidMode(),
      slots: this.slotsFor(sp, opts.slots, new Date(this.now())),
      recent: opts.recent,
      smartReplies: settings.smartReplies || this.fake,
    });
  }

  needsRefill(species: string, trigger: Trigger, mood?: Mood): boolean {
    return this.cache.needsRefill(species, trigger, mood);
  }

  // ---- live lane -------------------------------------------------------------

  /** @deprecated alias of askLive, kept until the controller is rewired */
  ask(req: LiveRequest): Promise<BrainReply | null> {
    return this.askLive(req);
  }

  /**
   * Live reply for a chat/voice message. Resolves with a validated, filtered reply, or a
   * fallback seed line (`fallback: true`), or null when the lane is off/limited. Never throws.
   * If a call is in flight the LATEST request is queued (older queued ones resolve null).
   */
  askLive(req: LiveRequest): Promise<BrainReply | null> {
    const settings = this.getSettings();
    if (!settings.smartReplies && !this.fake) return Promise.resolve(null);
    if (this.liveInFlight) {
      return new Promise<BrainReply | null>((resolve) => {
        if (this.pending) this.pending.resolve(null);
        this.pending = { req, resolve };
      });
    }
    this.liveLimiter.configure({ maxPerHour: settings.brainMaxPerHour });
    if (!this.liveLimiter.take()) return Promise.resolve(null);
    this.liveInFlight = true;
    return this.runLive(req).finally(() => {
      this.liveInFlight = false;
      const next = this.pending;
      this.pending = null;
      if (next) void this.askLive(next.req).then(next.resolve, () => next.resolve(null));
    });
  }

  private fallbackLine(species: SpeciesDef, req: LiveRequest, started: number): BrainReply | null {
    const line = this.quickLine(species.id, 'fallback', { bodyMood: req.bodyMood, slots: { tap_count: req.tapCount ?? 0 } });
    if (!line) return null;
    return { say: line.say, action: line.action, mood: line.mood, sound: null, crisis: false, emoji: line.emoji ?? [], provider: 'fallback', latencyMs: this.now() - started, fallback: true };
  }

  private async runLive(req: LiveRequest): Promise<BrainReply | null> {
    const started = this.now();
    const species = getSpecies(req.species);
    if (!species) return null;
    const kidMode = this.kidMode();
    const name = req.petName ? sanitizeName(req.petName, species.defaultName) : this.petName(species);
    const memories = req.memories || undefined;
    const text = sanitizeUserText(req.text);
    if (!text) return this.fallbackLine(species, req, started);
    try {
      let reply: PerchReply | null = null;
      let providerId = 'fake';
      if (this.fake) {
        await this.sleep(FAKE_DELAY_MS);
        reply = validateReply({ say: FAKE_SAY[req.event] ?? FAKE_SAY.message, action: 'wave', mood: 'silly', sound: null, crisis: false, emoji: ['✨'] }, species);
      } else {
        const provider = this.pickProvider();
        if (!provider || provider.id === 'local') return this.fallbackLine(species, req, started);
        providerId = provider.id;
        const system = renderSystemPrompt(species, { petName: name, kidMode, memories });
        const rendered = renderUserPromptWithMeta({
          species,
          petName: name,
          kidMode,
          now: req.now ?? new Date(this.now()),
          bodyMood: req.bodyMood ?? 'content',
          tapCount: req.tapCount ?? 0,
          sessionMin: req.sessionMin ?? 0,
          event: req.event,
          recentLines: req.recentLines ?? [],
          history: req.history ?? [],
          userText: text,
          rng: this.rng,
          prevAngle: this.prevAngle,
        });
        this.prevAngle = rendered.angle;
        const model = this.getSettings().brainModels[provider.id] || undefined;
        let timeoutMs = this.timeoutOverride ?? LIVE_TIMEOUTS[provider.id];
        // no warm-up request: the first chat loads the model, so it gets a longer deadline instead
        if (provider instanceof OllamaProvider && !provider.isWarm(model)) timeoutMs += OLLAMA_COLD_START_EXTRA_MS;
        // a chat beats a refill: stop the running batch so only one model call runs at a time
        this.batchAbort?.abort();
        const askOpts: AskOptions = {
          model,
          timeoutMs,
          schema: replySchema(species),
          kind: 'live',
          fewShot: provider.id === 'ollama' ? { system: renderSystemPromptWithoutExamples(species, { petName: name, kidMode, memories }), messages: fewShotMessages(species) } : undefined,
          extraCall: () => this.liveLimiter.take(),
        };
        const prompt: Prompt = { system, user: rendered.text };
        const raw = await this.modelCall(timeoutMs, null, (signal) => provider.ask(prompt, { ...askOpts, signal }));
        reply = validateReply(parseObjectWith(raw, 'say'), species);
        // the "Return ONLY the JSON" retry is a second model call: it takes from the same hourly budget (review M6)
        if (!reply && this.now() - started < LIVE_RETRY_WINDOW_MS && this.liveLimiter.take()) {
          const raw2 = await this.modelCall(timeoutMs, null, (signal) => provider.ask({ system, user: `${rendered.text}\n${RETRY_SUFFIX}` }, { ...askOpts, signal }));
          reply = validateReply(parseObjectWith(raw2, 'say'), species);
        }
        if (!reply) {
          // never the text itself: replies echo what the user said (review L14)
          this.warn(`${provider.id} returned an unparseable reply (${String(raw).length} chars)`);
          return this.fallbackLine(species, req, started);
        }
        this.recordLatency(provider.id, this.now() - started);
      }
      if (!reply) return this.fallbackLine(species, req, started);
      const latencyMs = this.now() - started;
      if (reply.crisis) {
        return { say: crisisCopy('selfharm', kidMode, name), action: species.actions.includes('breathe') ? 'breathe' : species.actionFallback, mood: 'concerned', sound: null, crisis: true, emoji: [], provider: providerId, latencyMs };
      }
      const bible = getBible(species.id);
      const f = filterOutput(reply.say, { kidMode, bannedMatch: bible?.bannedMatch ?? [], inReplyToUser: true, allowStage: species.id === 'cat' ? ['(slow blink)'] : [], species: species.id });
      if (!f.ok) {
        this.warn(`${providerId} reply blocked (${f.reason})`);
        return this.fallbackLine(species, req, started);
      }
      return { ...reply, say: f.text, action: mapActionForReducedMotion(reply.action, req.reducedMotion === true), provider: providerId, latencyMs };
    } catch (err) {
      this.warn(`ask failed: ${(err as Error).message}`);
      return this.fallbackLine(species, req, started);
    }
  }

  // ---- batch lane ------------------------------------------------------------

  /** One batch refill for a (species, trigger, mood) bucket. Never throws. */
  async runBatch(req: BatchRequest): Promise<BatchResult> {
    if (this.batchInFlight) return { added: 0, failed: false, skipped: 'busy' };
    const settings = this.getSettings();
    if (!settings.smartReplies && !this.fake) return { added: 0, failed: false, skipped: 'off' };
    const species = getSpecies(req.species);
    if (!species) return { added: 0, failed: false, skipped: 'unknown species' };
    this.batchInFlight = true;
    const abort = new AbortController();
    this.batchAbort = abort;
    try {
      const kidMode = this.kidMode();
      const name = this.petName(species);
      const pool = this.cache.pool(species.id, req.trigger, true);
      let raw: unknown;
      let providerId = 'fake';
      if (this.fake) {
        await this.sleep(FAKE_DELAY_MS);
        raw = { lines: FAKE_WORDS.map((w, i) => ({ say: `${w} is my ${req.trigger} word number ${i + 1} today.`, action: species.actions.includes('wave') ? 'wave' : species.actionFallback, mood: req.mood, emoji: i % 3 === 0 ? ['✨'] : [] })) };
      } else {
        const provider = this.pickBatchProvider();
        if (!provider) throw new ProviderUnavailable('no provider for batch');
        providerId = provider.id;
        const system = renderSystemPrompt(species, { petName: name, kidMode });
        const user = renderBatchPrompt({ species, petName: name, trigger: req.trigger, mood: req.mood, existing: pool.map((l) => l.say), rng: this.rng });
        const timeoutMs = this.timeoutOverride ?? BATCH_TIMEOUTS[provider.id];
        if (provider.id === 'ollama') this.usageFor(this.now()).ollamaLastAt = this.now();
        raw = await this.modelCall(timeoutMs, abort.signal, (signal) =>
          provider.ask(
            { system, user },
            {
              model: settings.brainModels[provider.id] || undefined,
              timeoutMs,
              schema: batchSchema(species),
              kind: 'batch',
              fewShot: provider.id === 'ollama' ? { system: renderSystemPromptWithoutExamples(species, { petName: name, kidMode }), messages: fewShotMessages(species) } : undefined,
              signal,
            },
          ),
        );
      }
      const res = acceptBatch(raw, species, { trigger: req.trigger, mood: req.mood }, pool, { kidMode, now: this.now() });
      const added = this.cache.add(species.id, req.trigger, res.lines);
      this.lastBatchAt = this.now();
      if (res.failed) this.warn(`${providerId} batch for ${species.id}/${req.trigger}/${req.mood} accepted only ${res.lines.length} lines`);
      return { added, failed: res.failed, provider: providerId };
    } catch (err) {
      // a chat came in and stopped this refill: not a failure, no backoff
      if (abort.signal.aborted) return { added: 0, failed: false, skipped: 'interrupted by chat' };
      const unavailable = err instanceof ProviderUnavailable;
      this.warn(`batch failed: ${(err as Error).message}`);
      return { added: 0, failed: true, error: (err as Error).message, unavailable };
    } finally {
      this.batchInFlight = false;
      if (this.batchAbort === abort) this.batchAbort = null;
    }
  }

  /** Which (trigger, mood) bucket to fill next, or null when nothing needs it. */
  pickBucket(species: string, bodyMood: BodyMood): { trigger: BatchTrigger; mood: Mood } | null {
    const preferred = MOOD_PREFERENCE[bodyMood] ?? [];
    const moods: Mood[] = [...preferred, ...MOODS.filter((m) => !preferred.includes(m))];
    for (const trigger of BATCH_TRIGGERS) {
      if (this.cache.isFull(species, trigger)) continue;
      for (const mood of moods) {
        if (this.cache.needsRefill(species, trigger, mood)) return { trigger, mood };
      }
    }
    return null;
  }

  /** Why a batch may not run now (BRAIN_CALLS §5.3 preconditions and limits), or null if it may. */
  batchBlocker(env: BatchEnv): string | null {
    if (!env.smartReplies && !this.fake) return 'smart replies off';
    if (env.uptimeMs < BATCH_MIN_UPTIME_MS) return 'uptime';
    const idleEnough = env.activity === 'away' || (env.activity === 'present' && env.systemIdleMs >= BATCH_IDLE_MS);
    if (!idleEnough) return 'user active';
    if (env.onBattery === true) return 'on battery';
    if (env.powerProfile === 'low') return 'low power';
    if (env.powerProfile === 'battery') return 'on battery';
    if (env.quietHours && env.dnd) return 'quiet hours + dnd';
    if (this.liveInFlight) return 'live lane busy';
    if (this.batchInFlight) return 'batch in flight';
    const usage = this.usageFor(env.now);
    if (usage.unavailableStreak >= BATCH_UNAVAILABLE_PAUSE) return 'paused until rescan';
    if (usage.count >= BATCH_PER_DAY) return 'daily cap';
    if (usage.lastAt && env.now - usage.lastAt < usage.gapMs) return 'min gap';
    if (!this.batchLimiter.allowed()) return 'hourly cap';
    if (!this.fake && this.pickBatchProvider()?.id === 'ollama') {
      // a local model uses this machine's RAM and GPU: only on known AC power, and rarely
      if (env.onBattery !== false) return 'ollama: not on AC power';
      if (usage.ollamaLastAt && env.now - usage.ollamaLastAt < OLLAMA_BATCH_MIN_GAP_MS) return 'ollama: min gap';
    }
    return null;
  }

  /** Scheduler tick: run one batch if every precondition and limit allows it. Never throws. */
  async maybeRunBatch(env: BatchEnv): Promise<{ ran: boolean; reason?: string; result?: BatchResult }> {
    const blocker = this.batchBlocker(env);
    if (blocker) return { ran: false, reason: blocker };
    const bucket = this.pickBucket(env.species, env.bodyMood);
    if (!bucket) return { ran: false, reason: 'buckets full' };
    const usage = this.usageFor(env.now);
    this.batchLimiter.take();
    usage.count++;
    usage.lastAt = env.now;
    await this.saveUsage();
    const result = await this.runBatch({ species: env.species, ...bucket });
    if (result.failed) {
      usage.gapMs = Math.min(BATCH_MAX_GAP_MS, Math.max(BATCH_MIN_GAP_MS, usage.gapMs) * 2);
      usage.unavailableStreak = result.unavailable ? usage.unavailableStreak + 1 : 0;
    } else {
      usage.gapMs = BATCH_MIN_GAP_MS;
      usage.unavailableStreak = 0;
    }
    await this.saveUsage();
    return { ran: true, result };
  }

  // ---- usage persistence -------------------------------------------------------

  private usageFor(now: number): BatchUsage {
    if (!this.usage) this.usage = freshUsage(now);
    if (this.usage.day !== localDay(now)) {
      this.usage = { ...freshUsage(now), gapMs: this.usage.gapMs, unavailableStreak: this.usage.unavailableStreak, ollamaLastAt: this.usage.ollamaLastAt };
    }
    return this.usage;
  }

  private async loadUsage(): Promise<void> {
    if (!this.usageFile) return;
    try {
      const u = JSON.parse(await this.readFileFn(this.usageFile)) as Partial<BatchUsage>;
      if (u && typeof u === 'object' && typeof u.day === 'string') {
        this.usage = {
          day: u.day,
          count: typeof u.count === 'number' ? u.count : 0,
          lastAt: typeof u.lastAt === 'number' ? u.lastAt : 0,
          gapMs: typeof u.gapMs === 'number' ? Math.min(BATCH_MAX_GAP_MS, Math.max(BATCH_MIN_GAP_MS, u.gapMs)) : BATCH_MIN_GAP_MS,
          unavailableStreak: typeof u.unavailableStreak === 'number' ? u.unavailableStreak : 0,
          ollamaLastAt: typeof u.ollamaLastAt === 'number' ? u.ollamaLastAt : 0,
        };
      }
    } catch {
      /* start fresh */
    }
  }

  private async saveUsage(): Promise<void> {
    if (!this.usageFile || !this.usage) return;
    try {
      await this.writeFileFn(this.usageFile, JSON.stringify(this.usage));
    } catch {
      /* best effort */
    }
  }
}
