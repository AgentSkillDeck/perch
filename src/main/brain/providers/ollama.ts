/**
 * Ollama provider (BRAIN_CALLS.md §4): HTTP only via Node's global fetch. Nothing is spawned.
 *   detect: GET  /api/tags  (1.5 s timeout) -> models + on-disk sizes; no models pulled = unavailable.
 *           Detection never loads a model.
 *   ask:    POST /api/chat  { model, stream:false, think:false, keep_alive:'5m', format:<schema>, options, messages }
 * Small models follow chat-format examples better, so the few-shots go in as message turns
 * and the system text is rendered WITHOUT the <examples> block (opts.fewShot).
 *
 * Safety (beta.2, "the whole system hangs with Ollama installed"):
 *  - no warm-up request. The first /api/chat loads the model; it gets a longer, cold-start deadline instead.
 *  - auto model pick: only a model of at most OLLAMA_MAX_AUTO_BYTES on disk, preferring OLLAMA_SAFE_MODELS. When
 *    nothing qualifies Ollama is available but needs a choice (`autoModel: null`) and is never called until the
 *    user picks a model in the Den. An explicit choice of a bigger model is honoured (the Den warns).
 *  - one request at a time: POSTs are serialised; a queued request whose deadline passes, or whose signal aborts,
 *    is never sent.
 *  - every request has a timeout and aborts its fetch.
 */
import { OLLAMA_MAX_AUTO_BYTES, formatModelSize, type ProviderStatus } from '../../../shared/brain-types.js';
import { schemaForCli } from '../../../shared/brain-schema.js';
import type { AskOptions, BrainProvider, Prompt } from './types.js';
import { ProviderUnavailable } from './types.js';

export const OLLAMA_BASE_URL = 'http://127.0.0.1:11434';
export const OLLAMA_DETECT_TIMEOUT_MS = 1500;
export const OLLAMA_DEFAULT_MODEL = 'qwen2.5:3b';
export const OLLAMA_LIVE_TIMEOUT_MS = 8000;
export const OLLAMA_BATCH_TIMEOUT_MS = 40000;
export { OLLAMA_MAX_AUTO_BYTES, formatModelSize };
/** extra time for a live call when the model is probably not loaded yet (the first call loads it) */
export const OLLAMA_COLD_START_EXTRA_MS = 15000;
/** at most 5 minutes: Ollama unloads the model after that, so it never sits in RAM/VRAM for long */
export const OLLAMA_KEEP_ALIVE = '5m';
const KEEP_ALIVE_MS = 5 * 60_000;
/** Known-good small chat models, in order of preference (names without `:latest`). */
export const OLLAMA_SAFE_MODELS: readonly string[] = ['qwen2.5:3b', 'llama3.2:3b', 'gemma2:2b', 'phi3:mini', 'qwen2.5:1.5b', 'llama3.2:1b', 'gemma3:1b', 'qwen2.5:0.5b'];
/** `:latest` tags that are the same small model as a known-good name. */
const SAFE_ALIASES: Readonly<Record<string, string>> = { 'llama3.2': 'llama3.2:3b', phi3: 'phi3:mini' };
/** not chat models: never auto-picked */
const NON_CHAT_RE = /embed|minilm|bge-|rerank|nomic/i;

export const OLLAMA_LIVE_OPTIONS = { temperature: 0.9, top_p: 0.95, repeat_penalty: 1.15, num_predict: 120, num_ctx: 2048 } as const;
export const OLLAMA_BATCH_OPTIONS = { temperature: 1.0, top_p: 0.95, repeat_penalty: 1.15, num_predict: 1400, num_ctx: 4096 } as const;

type FetchLike = typeof fetch;

export interface OllamaModel {
  name: string;
  /** bytes on disk, when /api/tags reports it */
  size?: number;
}

/** `llama3.2:latest` -> `llama3.2`, trimmed and lowercased. */
export function normalizeOllamaName(name: string): string {
  return name.trim().toLowerCase().replace(/:latest$/, '');
}

function safeName(name: string): string {
  const n = normalizeOllamaName(name);
  return SAFE_ALIASES[n] ?? n;
}

/** True when the model is over the auto-pick cap (unknown size = not known to be big). */
export function isBigOllamaModel(size: number | undefined): boolean {
  return typeof size === 'number' && size > OLLAMA_MAX_AUTO_BYTES;
}

/**
 * The model Perch may use without an explicit choice, or null. Pure.
 *  1. the first OLLAMA_SAFE_MODELS entry that is pulled and at most the cap (a missing size is accepted only here,
 *     for an exact known-good name; variants like `qwen2.5:3b-fp16` are not exact and are size-checked)
 *  2. else the largest other chat model whose reported size is at most the cap
 */
export function pickOllamaModel(models: readonly OllamaModel[], maxBytes: number = OLLAMA_MAX_AUTO_BYTES): string | null {
  for (const want of OLLAMA_SAFE_MODELS) {
    const m = models.find((x) => safeName(x.name) === want);
    if (m && (m.size === undefined || m.size <= maxBytes)) return m.name;
  }
  const rest = models.filter((m) => typeof m.size === 'number' && m.size > 0 && m.size <= maxBytes && !NON_CHAT_RE.test(m.name));
  rest.sort((a, b) => (b.size ?? 0) - (a.size ?? 0));
  return rest[0]?.name ?? null;
}

export function ollamaChatBody(prompt: Prompt, model: string, opts: Pick<AskOptions, 'schema' | 'kind' | 'fewShot'> = {}): Record<string, unknown> {
  const messages: { role: string; content: string }[] = opts.fewShot
    ? [{ role: 'system', content: opts.fewShot.system }, ...opts.fewShot.messages, { role: 'user', content: prompt.user }]
    : [
        { role: 'system', content: prompt.system },
        { role: 'user', content: prompt.user },
      ];
  return {
    model,
    stream: false,
    think: false,
    keep_alive: OLLAMA_KEEP_ALIVE,
    format: opts.schema ? schemaForCli(opts.schema) : 'json',
    options: opts.kind === 'batch' ? { ...OLLAMA_BATCH_OPTIONS } : { ...OLLAMA_LIVE_OPTIONS },
    messages,
  };
}

function abortError(): Error {
  const e = new Error('aborted');
  e.name = 'AbortError';
  return e;
}

/** Resolves when `p` settles, rejects as soon as `signal` aborts. */
function untilOrAbort(p: Promise<unknown>, signal: AbortSignal): Promise<void> {
  if (signal.aborted) return Promise.reject(abortError());
  return new Promise<void>((resolve, reject) => {
    const onAbort = () => reject(abortError());
    signal.addEventListener('abort', onAbort, { once: true });
    p.then(
      () => {
        signal.removeEventListener('abort', onAbort);
        resolve();
      },
      () => {
        signal.removeEventListener('abort', onAbort);
        resolve();
      },
    );
  });
}

export class OllamaProvider implements BrainProvider {
  readonly id = 'ollama' as const;
  readonly name = 'Ollama';
  private models: OllamaModel[] = [];
  private autoModel: string | null = null;
  /** single-flight: the tail of the request queue */
  private tail: Promise<void> = Promise.resolve();
  private inFlightCount = 0;
  /** model -> last successful response (ms epoch), to tell a warm model from a cold one */
  private lastOk = new Map<string, number>();

  constructor(
    private readonly fetchFn: FetchLike = (...a) => fetch(...a),
    private readonly baseUrl: string = OLLAMA_BASE_URL,
    private readonly now: () => number = () => Date.now(),
  ) {}

  /** Requests currently being sent or queued (tests). */
  get pendingRequests(): number {
    return this.inFlightCount;
  }

  /** Pure description of the request (no cmd; HTTP). Useful for tests. Empty model when none qualifies. */
  buildArgs(prompt: Prompt, model?: string, schema?: Record<string, unknown>): { cmd: string; args: string[] } {
    return { cmd: `POST ${this.baseUrl}/api/chat`, args: [JSON.stringify(ollamaChatBody(prompt, this.resolveModel(model) ?? '', { schema }))] };
  }

  async detect(): Promise<ProviderStatus> {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), OLLAMA_DETECT_TIMEOUT_MS);
    try {
      const res = await this.fetchFn(`${this.baseUrl}/api/tags`, { signal: ctrl.signal });
      if (!res.ok) return { id: this.id, name: this.name, available: false, detail: `HTTP ${res.status}` };
      const data = (await res.json()) as { models?: { name?: unknown; model?: unknown; size?: unknown }[] };
      this.models = (data.models ?? [])
        .map((m) => ({ name: typeof m?.name === 'string' ? m.name : typeof m?.model === 'string' ? m.model : '', size: typeof m?.size === 'number' && Number.isFinite(m.size) ? m.size : undefined }))
        .filter((m) => m.name.length > 0);
      this.autoModel = pickOllamaModel(this.models);
      const names = this.models.map((m) => m.name);
      if (names.length === 0) {
        return { id: this.id, name: this.name, available: false, detail: 'running, no models pulled', models: [], autoModel: null };
      }
      const modelSizes: Record<string, number> = {};
      for (const m of this.models) if (m.size !== undefined) modelSizes[m.name] = m.size;
      const detail = this.autoModel ? `${this.baseUrl} (${names.length} models)` : `${this.baseUrl} (${names.length} models, none under ${formatModelSize(OLLAMA_MAX_AUTO_BYTES)})`;
      return { id: this.id, name: this.name, available: true, detail, models: names, modelSizes, autoModel: this.autoModel };
    } catch {
      return { id: this.id, name: this.name, available: false, detail: 'not running' };
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * The model to call: an explicit choice if it is pulled (any size: the user chose it and the Den warned), else the
   * safe auto pick, else null (needs a choice). Never "the first model in the list".
   */
  resolveModel(model?: string): string | null {
    if (model) {
      const want = normalizeOllamaName(model);
      const m = this.models.find((x) => normalizeOllamaName(x.name) === want);
      return m ? m.name : null;
    }
    return this.autoModel;
  }

  usable(settingsModel?: string): boolean {
    return this.resolveModel(settingsModel || undefined) !== null;
  }

  /** Was this model answered recently enough that Ollama still has it loaded (keep_alive)? */
  isWarm(model?: string): boolean {
    const m = this.resolveModel(model);
    const t = m ? this.lastOk.get(m) : undefined;
    return t !== undefined && this.now() - t < KEEP_ALIVE_MS;
  }

  async ask(prompt: Prompt, opts: AskOptions): Promise<string> {
    const model = this.resolveModel(opts.model);
    if (!model) throw new ProviderUnavailable(opts.model ? `ollama model ${opts.model} is not pulled` : 'no small ollama model (choose one in the Den)');
    // the deadline starts now, before queueing: a request still queued when it passes is never sent
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), opts.timeoutMs);
    const onOuterAbort = () => ctrl.abort();
    if (opts.signal?.aborted) ctrl.abort();
    else opts.signal?.addEventListener('abort', onOuterAbort, { once: true });

    let release!: () => void;
    const mine = new Promise<void>((r) => (release = r));
    const prev = this.tail;
    this.tail = prev.then(() => mine);
    this.inFlightCount++;
    try {
      await untilOrAbort(prev, ctrl.signal);
      const res = await this.fetchFn(`${this.baseUrl}/api/chat`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(ollamaChatBody(prompt, model, opts)),
        signal: ctrl.signal,
      });
      if (!res.ok) throw new Error(`ollama HTTP ${res.status}`);
      const data = (await res.json()) as { message?: { content?: string } };
      const text = data.message?.content ?? '';
      if (!text) throw new Error('ollama returned no content');
      this.lastOk.set(model, this.now());
      return text;
    } catch (err) {
      if (ctrl.signal.aborted) throw new Error(opts.signal?.aborted ? 'ollama request aborted' : `ollama timed out after ${opts.timeoutMs} ms`);
      throw err;
    } finally {
      clearTimeout(timer);
      opts.signal?.removeEventListener('abort', onOuterAbort);
      this.inFlightCount--;
      release();
    }
  }
}
