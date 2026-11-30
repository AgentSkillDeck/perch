/**
 * Trick registry. Adding a trick = one new file + one line here.
 */
import type { Trick } from './types.js';
import { hearts } from './hearts.js';
import { confetti } from './confetti.js';
import { backflip } from './backflip.js';
import { bubble } from './bubble.js';
import { fireworks } from './fireworks.js';
import { zoomies } from './zoomies.js';
import { fetch } from './fetch.js';
import { petrain } from './petrain.js';
import { stickers } from './stickers.js';
import { shake } from './shake.js';

export type { Trick, TrickContext, ParticleSpec, StickerSpec, BallSpec, PetTransform, PetRectInfo } from './types.js';

export const TRICKS: readonly Trick[] = [hearts, confetti, backflip, bubble, fireworks, zoomies, fetch, petrain, stickers, shake];

const byId = new Map(TRICKS.map((t) => [t.id, t]));

export function getTrick(id: string): Trick | undefined {
  return byId.get(id);
}

export function trickIds(): string[] {
  return TRICKS.map((t) => t.id);
}

export function enabledTricks(disabled: readonly string[]): Trick[] {
  const off = new Set(disabled);
  return TRICKS.filter((t) => !off.has(t.id));
}

/**
 * Resolve the "Tap does" setting to a concrete trick.
 * - a trick id → that trick (even if it is excluded from Random)
 * - "random" → one of the enabled tricks, avoiding `avoidId` when possible
 * - nothing enabled → null
 */
export function pickTrick(
  tapDoes: string,
  disabled: readonly string[],
  rng: () => number = Math.random,
  avoidId?: string,
): Trick | null {
  if (tapDoes !== 'random') return getTrick(tapDoes) ?? null;
  let pool = enabledTricks(disabled);
  if (pool.length === 0) return null;
  if (pool.length > 1 && avoidId) pool = pool.filter((t) => t.id !== avoidId);
  return pool[Math.floor(rng() * pool.length) % pool.length];
}

/** Gesture defaults from the plan. */
export const DOUBLE_TAP_TRICK = 'confetti';
export const LONG_PRESS_TRICK = 'hearts';
