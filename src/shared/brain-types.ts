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
