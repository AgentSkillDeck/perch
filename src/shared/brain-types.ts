/**
 * Brain (smart replies) shared types.
 * Must compile under both the node and DOM tsconfigs: no Node imports here.
 *
 * Prompt rendering lives in ./brain-prompt.ts, the reply schema and validator in
 * ./brain-schema.ts, the safety layer in ./safety.ts, batch acceptance in ./batch.ts.
 */
import type { Action, Mood, Sound } from './behaviour/vocab.js';

export { MOODS, type Mood } from './behaviour/vocab.js';

/** Events the controller can hand to the brain. Live calls use only 'message' and 'voice'. */
export type BrainEvent = 'tap' | 'squish' | 'bonk' | 'message' | 'idle' | 'morning' | 'voice';

export interface BrainTurn {
  role: 'user' | 'pet';
  text: string;
}

/** A schema-valid, locally validated reply (prompts/schema.json). */
export interface PerchReply {
  say: string;
  action: Action;
  mood: Mood;
  sound: Sound | null;
  crisis: boolean;
  /** 0–2 allowlisted emoji (src/shared/emoji.ts) shown with the line */
  emoji: string[];
}

/** What `Brain.askLive` resolves with. */
export interface BrainReply extends PerchReply {
  provider: string;
  latencyMs: number;
  /** true when the text is a seed line served instead of a model reply */
  fallback?: boolean;
}

export type ProviderId = 'claude' | 'codex' | 'gemini' | 'ollama' | 'local';

export interface ProviderStatus {
  id: ProviderId;
  name: string;
  available: boolean;
  /** e.g. path, version, 'not found', 'not logged in' */
  detail: string;
  models?: string[];
  /** Ollama: on-disk size in bytes per pulled model (from /api/tags), when the server reports it */
  modelSizes?: Record<string, number>;
  /**
   * Ollama: the model Perch would use without an explicit choice (a small one, under the size cap), or null when
   * no pulled model qualifies. Then Ollama is available but needs the user to choose a model in the Den.
   */
  autoModel?: string | null;
  /** median latency over the last 20 calls, local only */
  p50Ms?: number;
}

/** The slice of Settings the Brain needs. */
export interface BrainSettings {
  smartReplies: boolean;
  brainProvider: string;
  brainModels: Record<string, string>;
  brainMaxPerHour: number;
  /** defaults to true when absent (safety.md §5) */
  kidMode?: boolean;
  /** user-given pet names per species id */
  petNames?: Record<string, string>;
}

export const SAY_MAX_CHARS = 140;
export const SAY_MAX_WORDS = 20;

/** Largest on-disk size Perch picks for Ollama on its own (4 GB, decimal like `ollama list` shows). */
export const OLLAMA_MAX_AUTO_BYTES = 4_000_000_000;

/** Human size for a model, e.g. "1.9 GB", "4 GB". */
export function formatModelSize(bytes: number): string {
  return bytes >= 1e9 ? `${(bytes / 1e9).toFixed(1).replace(/\.0$/, '')} GB` : `${Math.max(1, Math.round(bytes / 1e6))} MB`;
}

/**
 * Can smart replies use this provider? Available, and for Ollama a model to call: the user's explicit model
 * (if pulled) or the safe auto pick. Ollama with only big models and no choice is "available but needs a choice".
 */
export function providerUsable(status: ProviderStatus | undefined, explicitModel?: string): boolean {
  if (!status?.available) return false;
  if (status.id !== 'ollama') return true;
  if (explicitModel) {
    const want = explicitModel.trim().toLowerCase().replace(/:latest$/, '');
    return (status.models ?? []).some((m) => m.toLowerCase().replace(/:latest$/, '') === want);
  }
  return !!status.autoModel;
}
