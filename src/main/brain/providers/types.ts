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
}

export interface BrainProvider {
  id: ProviderId;
  name: string;
  detect(): Promise<ProviderStatus>;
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
