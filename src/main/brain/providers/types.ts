import type { ProviderId, ProviderStatus } from '../../../shared/brain-types.js';
import type { ChatMessage } from '../../../shared/brain-prompt.js';

export interface Prompt {
  system: string;
  user: string;
}

export interface AskOptions {
  model?: string;
  timeoutMs: number;
  /** strict JSON Schema (prompts/schema.json or batch.schema.json, with the species action list) */
  schema?: Record<string, unknown>;
  /** live (chat) or batch (refill); providers pick token budgets from it */
  kind?: 'live' | 'batch';
  /**
   * Ollama only: the system text WITHOUT the <examples> block plus the few-shots as
   * chat turns (BRAIN_CALLS §4). Other providers ignore it.
   */
  fewShot?: { system: string; messages: ChatMessage[] };
  /**
   * Called before any model call beyond the first within one `ask` (codex effort self-heal ladder). Returns false
   * when the hourly budget has no room: the provider then stops and rethrows the last error (review M6).
   */
  extraCall?: () => boolean;
  /**
   * Aborts the call: an HTTP request is cancelled, a CLI child is killed. The Brain aborts on its own deadline, and
   * aborts a batch refill when a chat comes in, so a timed-out or superseded call never keeps running (or, for
   * Ollama, never starts after it was queued).
   */
  signal?: AbortSignal;
}

export interface DetectOptions {
  /**
   * May detect run the CLI itself (`claude --version`)? False unless Smart replies is on: detection then only
   * locates the executable. Ollama detection is always a GET /api/tags (no model is loaded).
   */
  spawn?: boolean;
}

export interface BrainProvider {
  id: ProviderId;
  name: string;
  detect(opts?: DetectOptions): Promise<ProviderStatus>;
  /**
   * Can this provider answer with the given settings model override (after a detect)? Ollama says no when nothing
   * small enough is pulled and the user has not chosen a model. Absent = yes.
   */
  usable?(settingsModel?: string): boolean;
  /** returns the raw model text (the JSON object text, or an envelope the parser unwraps) */
  ask(prompt: Prompt, opts: AskOptions): Promise<string>;
  /** pure, testable: the argv used for a given prompt/model (no shell strings) */
  buildArgs?(prompt: Prompt, model?: string, schema?: Record<string, unknown>): { cmd: string; args: string[] };
}

export class ProviderUnavailable extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ProviderUnavailable';
  }
}
