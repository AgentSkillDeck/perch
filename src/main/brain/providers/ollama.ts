/**
 * Ollama provider (BRAIN_CALLS.md §4): HTTP only via Node's global fetch. Nothing is spawned.
 *   detect: GET  /api/tags  (1.5 s timeout) -> models list; no models pulled = unavailable
 *   ask:    POST /api/chat  { model, stream:false, think:false, keep_alive:'30m', format:<schema>, options, messages }
 * Small models follow chat-format examples better, so the few-shots go in as message turns
 * and the system text is rendered WITHOUT the <examples> block (opts.fewShot).
 */
import type { ProviderStatus } from '../../../shared/brain-types.js';
import { schemaForCli } from '../../../shared/brain-schema.js';
import type { AskOptions, BrainProvider, Prompt } from './types.js';
import { ProviderUnavailable } from './types.js';

export const OLLAMA_BASE_URL = 'http://127.0.0.1:11434';
export const OLLAMA_DETECT_TIMEOUT_MS = 1500;
export const OLLAMA_DEFAULT_MODEL = 'qwen2.5:3b';
export const OLLAMA_LIVE_TIMEOUT_MS = 8000;
export const OLLAMA_BATCH_TIMEOUT_MS = 40000;
export const OLLAMA_KEEP_ALIVE = '30m';

export const OLLAMA_LIVE_OPTIONS = { temperature: 0.9, top_p: 0.95, repeat_penalty: 1.15, num_predict: 120, num_ctx: 2048 } as const;
export const OLLAMA_BATCH_OPTIONS = { temperature: 1.0, top_p: 0.95, repeat_penalty: 1.15, num_predict: 1400, num_ctx: 4096 } as const;

type FetchLike = typeof fetch;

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

export class OllamaProvider implements BrainProvider {
  readonly id = 'ollama' as const;
  readonly name = 'Ollama';
  private models: string[] = [];

  constructor(
    private readonly fetchFn: FetchLike = (...a) => fetch(...a),
    private readonly baseUrl: string = OLLAMA_BASE_URL,
  ) {}

  /** Pure description of the request (no cmd; HTTP). Useful for tests. */
  buildArgs(prompt: Prompt, model?: string, schema?: Record<string, unknown>): { cmd: string; args: string[] } {
    return { cmd: `POST ${this.baseUrl}/api/chat`, args: [JSON.stringify(ollamaChatBody(prompt, model || this.models[0] || OLLAMA_DEFAULT_MODEL, { schema }))] };
  }

  async detect(): Promise<ProviderStatus> {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), OLLAMA_DETECT_TIMEOUT_MS);
    try {
      const res = await this.fetchFn(`${this.baseUrl}/api/tags`, { signal: ctrl.signal });
      if (!res.ok) return { id: this.id, name: this.name, available: false, detail: `HTTP ${res.status}` };
      const data = (await res.json()) as { models?: { name?: string }[] };
      this.models = (data.models ?? []).map((m) => m.name).filter((n): n is string => typeof n === 'string');
      if (this.models.length === 0) {
        return { id: this.id, name: this.name, available: false, detail: 'running, no models pulled', models: [] };
      }
      return { id: this.id, name: this.name, available: true, detail: `${this.baseUrl} (${this.models.length} models)`, models: this.models };
    } catch {
      return { id: this.id, name: this.name, available: false, detail: 'not running' };
    } finally {
      clearTimeout(timer);
    }
  }

  private resolveModel(model?: string): string {
    if (model) return model;
    if (this.models.includes(OLLAMA_DEFAULT_MODEL)) return OLLAMA_DEFAULT_MODEL;
    return this.models[0] ?? '';
  }

  /** One keep_alive ping with an empty prompt so the model is warm (BRAIN_CALLS §5.4). Never throws. */
  async warm(model?: string, timeoutMs = 15000): Promise<boolean> {
    const m = this.resolveModel(model);
    if (!m) return false;
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const res = await this.fetchFn(`${this.baseUrl}/api/generate`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ model: m, prompt: '', keep_alive: OLLAMA_KEEP_ALIVE, stream: false }),
        signal: ctrl.signal,
      });
      return res.ok;
    } catch {
      return false;
    } finally {
      clearTimeout(timer);
    }
  }

  async ask(prompt: Prompt, opts: AskOptions): Promise<string> {
    const model = this.resolveModel(opts.model);
    if (!model) throw new ProviderUnavailable('no ollama model');
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), opts.timeoutMs);
    try {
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
      return text;
    } finally {
      clearTimeout(timer);
    }
  }
}
