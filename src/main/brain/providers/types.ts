import type { ProviderId, ProviderStatus } from '../../../shared/brain-types.js';

export interface Prompt {
  system: string;
  user: string;
}

export interface AskOptions {
  model?: string;
  timeoutMs: number;
  /** optional JSON Schema for providers that support structured output */
  schema?: Record<string, unknown>;
}

export interface BrainProvider {
  id: ProviderId;
  name: string;
  detect(): Promise<ProviderStatus>;
  /** returns the raw model text */
  ask(prompt: Prompt, opts: AskOptions): Promise<string>;
  /** pure, testable: the argv used for a given prompt/model (no shell strings) */
  buildArgs?(prompt: Prompt, model?: string): { cmd: string; args: string[] };
}

export class ProviderUnavailable extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ProviderUnavailable';
  }
}
