/**
 * Ollama provider: HTTP only via Node's global fetch. Nothing is spawned.
 *   detect: GET  /api/tags  (1.5 s timeout) -> models list
 *   ask:    POST /api/chat  { model, messages, format: 'json', stream: false, options: { num_predict: 120 } }
 */
import type { ProviderStatus } from '../../../shared/brain-types.js';
import type { AskOptions, BrainProvider, Prompt } from './types.js';
import { ProviderUnavailable } from './types.js';

export const OLLAMA_BASE_URL = 'http://127.0.0.1:11434';
export const OLLAMA_DETECT_TIMEOUT_MS = 1500;

type FetchLike = typeof fetch;

export function ollamaChatBody(prompt: Prompt, model: string): Record<string, unknown> {
  return {
    model,
    messages: [
      { role: 'system', content: prompt.system },
      { role: 'user', content: prompt.user },
    ],
    format: 'json',
    stream: false,
    options: { num_predict: 120 },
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
  buildArgs(prompt: Prompt, model?: string): { cmd: string; args: string[] } {
    return { cmd: `POST ${this.baseUrl}/api/chat`, args: [JSON.stringify(ollamaChatBody(prompt, model || this.models[0] || ''))] };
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

  async ask(prompt: Prompt, opts: AskOptions): Promise<string> {
    const model = opts.model || this.models[0];
    if (!model) throw new ProviderUnavailable('no ollama model');
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), opts.timeoutMs);
    try {
      const res = await this.fetchFn(`${this.baseUrl}/api/chat`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(ollamaChatBody(prompt, model)),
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
