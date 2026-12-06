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
import { spin } from './spin.js';
import { dance } from './dance.js';
import { wave } from './wave.js';
import { breathe } from './breathe.js';
import { bubblewrap } from './bubblewrap.js';
import { party } from './party.js';
import { treat } from './treat.js';
import { SEASON_TRICKS } from './seasonal.js';
import { reveal, revealCalm } from './reveal.js';
import { bellyUp, headpat, rollOver, sitPretty, sleepyStretch } from './touch.js';
import { SPAR_TRICKS } from './spar.js';
import { boing, catchfly, dizzy, faint, firepuff, knock, lyredance, lyredisplay, offended, purr, scuffle, shadowbox, smokering, tailchase } from './reactions.js';
import { cockydance, crestpop } from './cockatoo.js';
import { FLY_TRICKS } from './fly.js';

export type { Trick, TrickContext, ParticleSpec, StickerSpec, BallSpec, ConsumeMode, PetTransform, PetRectInfo } from './types.js';

/** Every trick, including hidden reactions. */
export const ALL_TRICKS: readonly Trick[] = [
  hearts, confetti, backflip, bubble, fireworks, zoomies, fetch, petrain, stickers, shake, spin, dance, wave,
  breathe, bubblewrap, party, sitPretty,
  offended, dizzy, faint, purr, boing, tailchase, firepuff, catchfly, knock, scuffle, shadowbox, lyredisplay, lyredance, smokering, cockydance, crestpop,
  headpat, bellyUp, sleepyStretch, rollOver,
  ...FLY_TRICKS,
  treat,
  reveal, revealCalm,
  ...SPAR_TRICKS,
  ...SEASON_TRICKS,
];
/** Tap tricks offered in menus and to Random (no hidden reactions, no stress-relief items). */
export const TRICKS: readonly Trick[] = ALL_TRICKS.filter((t) => !t.hidden && !t.relief);
/** Stress-relief items (tray "Stress relief" submenu). */
export const RELIEF_TRICKS: readonly Trick[] = ALL_TRICKS.filter((t) => t.relief);

const byId = new Map(ALL_TRICKS.map((t) => [t.id, t]));

export function getTrick(id: string): Trick | undefined {
  return byId.get(id);
}

export function trickIds(): string[] {
  return TRICKS.map((t) => t.id);
}

/** Does this species do this trick? (Every pet does, unless the trick names its species: the birds' Fly.) */
export function trickFits(t: Trick, species: string | undefined): boolean {
  return !t.species || (species !== undefined && t.species.includes(species));
}

/**
 * The tap tricks offered for these species (menus, the tray, the Den): every shared trick, plus the species' own.
 * Several species (a household): a trick any of them does.
 */
export function tricksFor(species: string | readonly string[]): Trick[] {
  const list = typeof species === 'string' ? [species] : species;
  return TRICKS.filter((t) => !t.species || list.some((sp) => t.species!.includes(sp)));
}

/** The Random pool: tap tricks not switched off, without the poses the user asks for from the menu (and, given a
 * species, without another species' own tricks). */
export function enabledTricks(disabled: readonly string[], species?: string): Trick[] {
  const off = new Set(disabled);
  return TRICKS.filter((t) => !off.has(t.id) && !t.menuOnly && (species === undefined ? !t.species : trickFits(t, species)));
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
  /** the last trick, or the last few (most recent last): none of them comes again while others are left */
  avoid?: string | readonly string[],
  /** the pet's species: Random then also picks its own tricks (a bird's Fly), never another species' */
  species?: string,
): Trick | null {
  if (tapDoes !== 'random') return getTrick(tapDoes) ?? null;
  let pool = enabledTricks(disabled, species);
  if (pool.length === 0) return null;
  const recent = avoid === undefined ? [] : typeof avoid === 'string' ? [avoid] : [...avoid];
  // skip as many recent tricks as the pool allows, always at least the very last one
  for (let k = recent.length; k > 0; k--) {
    const skip = new Set(recent.slice(-k));
    const left = pool.filter((t) => !skip.has(t.id));
    if (left.length > 0) {
      pool = left;
      break;
    }
  }
  return pool[Math.floor(rng() * pool.length) % pool.length];
}

/** Gesture defaults from the plan. */
export const DOUBLE_TAP_TRICK = 'confetti';
export const LONG_PRESS_TRICK = 'hearts';
