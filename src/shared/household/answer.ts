/**
 * Play together, call and answer (species sounds 2). When one pet calls, another may answer in its own voice: a frog
 * croaks back at a neighbour's call (frogs call in turn, antiphony), a duck answers a quack with a soft "kwek", a guinea
 * pig answers a wheek. And when the kangaroo gives his alarm thump, the others look up. Pure.
 *
 * Kept rare: at most one answer to any call, each pet answers at most once per ANSWER_GAP_MS, the whole household at
 * most once per HOUSE_ANSWER_GAP_MS, and only ANSWER_CHANCE of the calls that qualify get an answer.
 */
import { ANSWER_SFX } from '../sound-map.js';

const MIN = 60_000;
export const ANSWER_GAP_MS = 10 * MIN;
export const HOUSE_ANSWER_GAP_MS = 3 * MIN;
export const ANSWER_CHANCE = 0.5;
/** An answer comes a beat after the call: long enough to hear the call end, short enough to read as a reply. */
export const ANSWER_DELAY_MS: readonly [number, number] = [700, 1400];
/** Sounds that make the other pets look up. */
export const STARTLE_SOUNDS: ReadonlySet<string> = new Set(['roo-alarm']);

export interface Listener {
  id: string;
  species: string;
  /** ms epoch of its last answer, 0 if never */
  lastAnswerAt: number;
}

export interface Answer {
  id: string;
  sfx: string;
  delayMs: number;
}

/**
 * Who answers this call, if anyone. `sound` is the caller's clip key (`duck/quack2`) or synth id; only vocal calls are
 * answered (a landing or a toy is not a call).
 */
export function pickAnswer(
  caller: { id: string; species: string },
  sound: string,
  vocal: boolean,
  listeners: readonly Listener[],
  lastHouseAnswerAt: number,
  now: number,
  rng: () => number,
): Answer | null {
  if (!vocal || now - lastHouseAnswerAt < HOUSE_ANSWER_GAP_MS) return null;
  const able = listeners.filter((l) => {
    if (l.id === caller.id) return false;
    const rule = ANSWER_SFX[l.species];
    return !!rule && rule.hears(sound) && now - l.lastAnswerAt >= ANSWER_GAP_MS;
  });
  if (able.length === 0 || rng() >= ANSWER_CHANCE) return null;
  const who = able[Math.min(able.length - 1, Math.floor(rng() * able.length))]!;
  const [lo, hi] = ANSWER_DELAY_MS;
  return { id: who.id, sfx: ANSWER_SFX[who.species]!.sfx, delayMs: Math.round(lo + rng() * (hi - lo)) };
}

/** Does this sound startle the other pets (they look up)? */
export function startles(sound: string): boolean {
  return STARTLE_SOUNDS.has(sound);
}
