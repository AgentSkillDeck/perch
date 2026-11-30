/**
 * Mood derivation (BEHAVIOUR_SPEC §4). Body mood is derived from needs and a
 * short-lived `ruffle` value; it is never stored long-term.
 */
import type { BodyMood, Needs, Personality } from './vocab.js';

/** Ruffle halves every 30 s. */
export const RUFFLE_HALF_LIFE_MS = 30_000;
export const RUFFLE_PER_BONK = 0.25;
export const RUFFLE_PER_THROW = 0.1;

export function clampRuffle(r: number): number {
  return Math.min(1, Math.max(0, Number.isFinite(r) ? r : 0));
}

export function decayRuffle(ruffle: number, dtMs: number): number {
  const dt = Number.isFinite(dtMs) && dtMs > 0 ? dtMs : 0;
  return clampRuffle(ruffle) * Math.pow(0.5, dt / RUFFLE_HALF_LIFE_MS);
}

/** Rules in order; the first match wins. */
export function deriveMood(n: Needs, ruffle: number): BodyMood {
  if (ruffle >= 0.4) return 'ruffled';
  if (n.tiredness >= 0.7) return 'sleepy';
  if (n.boredom >= 0.6 && n.tiredness < 0.5) return 'playful';
  if (n.affection >= 0.6) return 'affectionate';
  if (n.curiosity >= 0.6) return 'curious';
  return 'content';
}

/** Animation-speed multiplier, clamped to [0.6, 1.4]. */
export function tempoFor(n: Needs, ruffle: number, p: Personality): number {
  const t = 0.8 + 0.4 * p.energetic - 0.35 * n.tiredness + 0.25 * ruffle;
  return Math.min(1.4, Math.max(0.6, t));
}
