/**
 * Per-sound variation so a repeated sound never sounds identical: each play draws a small pitch offset (± cents) and,
 * for the behaviour sounds that allow it, a short start delay. A clip's own range comes from its manifest entry
 * (`jitter`, written by scripts/sounds/make-pack.mjs); older clips get DEFAULT_JITTER. Loops and explicit detunes
 * (the lyrebird's copies) are never jittered. Pure.
 */
export interface Jitter {
  /** pitch varies uniformly within ± this many cents */
  cents: number;
  /** the start is delayed by up to this many ms */
  ms: number;
}

/** Older clips: a gentle ±30 cents, no delay (they answer touches, which must feel instant). */
export const DEFAULT_JITTER: Jitter = { cents: 30, ms: 0 };
/** Upper bounds a manifest entry may ask for (tests/species-sounds.test.ts). */
export const MAX_JITTER: Jitter = { cents: 200, ms: 150 };

/** Synth voices with their own range (the kangaroo's species-sounds-2 voices). */
export const SYNTH_JITTER: Readonly<Record<string, Jitter>> = {
  'roo-lick': { cents: 100, ms: 60 },
  'roo-alarm': { cents: 60, ms: 0 },
  'roo-hop': { cents: 120, ms: 0 },
  'roo-snuffle': { cents: 80, ms: 60 },
};

export function isJitter(x: unknown): x is Jitter {
  const j = x as Jitter;
  return !!j && typeof j === 'object' && Number.isFinite(j.cents) && Number.isFinite(j.ms) && j.cents >= 0 && j.ms >= 0;
}

/** One draw: a detune in semitones (what ClipPlayer / Sfx take) and a start delay in ms, both clamped to MAX_JITTER. */
export function drawJitter(j: Jitter, rng: () => number = Math.random): { detune: number; delayMs: number } {
  const cents = Math.min(MAX_JITTER.cents, j.cents);
  const ms = Math.min(MAX_JITTER.ms, j.ms);
  return { detune: ((rng() * 2 - 1) * cents) / 100, delayMs: Math.round(rng() * ms) };
}
