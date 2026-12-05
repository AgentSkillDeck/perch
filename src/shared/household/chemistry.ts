/**
 * Pair chemistry (temperament between two pets). Pure.
 *
 * Which pair games two species like: a cat and a dog scuffle, a duck gets chased (or chases) whoever is around, a
 * dragon or a duck shows off, the hamster and the guinea pig only ever play gently (a pillow-bonk, never a tumble),
 * a cat ambushes. The director multiplies a joint behaviour's score by `chemistryMul`; nothing here starts anything.
 *
 * Friendliness is a view of the persisted relationship (familiarity, fondness, playfulness, rivalry: see
 * relationship.ts), so it drifts with every outcome and survives restarts without a stored field of its own, and it
 * keeps the "no negativity spiral" rule: fondness never drops, rivalry is capped and decays.
 */
import type { Rng } from '../state-machine.js';
import type { Relationship } from './relationship.js';
import type { WorldPet } from './world.js';

export interface Temper {
  /** likes rough-and-tumble play (0..1.5) */
  rough: number;
  /** a small, gentle pet: scuffles become pillow-bonks, nobody pounces on it hard */
  gentle: boolean;
  /** loves being chased / chasing (tag) */
  chaser: number;
  /** shows off for an audience */
  showoff: number;
  /** stalks and ambushes */
  pouncer: number;
  /** unimpressed by other pets' tricks */
  aloof: boolean;
  /** a herding breed: rounds the others up (the corgi). Absent = 0, never herds */
  herder?: number;
  /** loves a ball game with the others (absent: from `chaser`) */
  baller?: number;
  /** grooms and nuzzles its friends (absent: 1) */
  groomer?: number;
}

export const TEMPERS: Record<string, Temper> = {
  cat: { rough: 1.2, gentle: false, chaser: 0.9, showoff: 0.6, pouncer: 1.6, aloof: true, groomer: 1.4 },
  dog: { rough: 1.3, gentle: false, chaser: 1.3, showoff: 0.9, pouncer: 0.8, aloof: false, herder: 1.4, baller: 1.6 },
  // a retriever: soft and gentle with everyone, mad about a ball game; a doodle: a bouncy show-off and a chaser
  retriever: { rough: 0.8, gentle: true, chaser: 1.2, showoff: 0.8, pouncer: 0.5, aloof: false, baller: 2.0, groomer: 1.3 },
  doodle: { rough: 1.0, gentle: false, chaser: 1.4, showoff: 1.4, pouncer: 0.7, aloof: false, baller: 1.5 },
  dragon: { rough: 1.0, gentle: false, chaser: 0.8, showoff: 1.6, pouncer: 0.5, aloof: false },
  duck: { rough: 0.7, gentle: false, chaser: 1.6, showoff: 1.3, pouncer: 0.3, aloof: false },
  penguin: { rough: 0.6, gentle: false, chaser: 1.0, showoff: 1.2, pouncer: 0.2, aloof: false },
  frog: { rough: 0.5, gentle: false, chaser: 0.7, showoff: 1.0, pouncer: 1.2, aloof: false },
  slime: { rough: 0.8, gentle: false, chaser: 0.9, showoff: 0.9, pouncer: 0.6, aloof: false },
  bunny: { rough: 0.5, gentle: true, chaser: 1.1, showoff: 1.0, pouncer: 0.3, aloof: false, groomer: 1.3 },
  hamster: { rough: 0.3, gentle: true, chaser: 0.9, showoff: 0.7, pouncer: 0.2, aloof: false },
  guineapig: { rough: 0.3, gentle: true, chaser: 0.8, showoff: 0.9, pouncer: 0.1, aloof: false, groomer: 1.3 },
  // a playful sparring roo, but the scuffle stays a cartoon dust cloud; loves an audience
  kangaroo: { rough: 0.9, gentle: false, chaser: 1.1, showoff: 1.4, pouncer: 0.4, aloof: false },
  // the show-off of the household: never rough, loves an audience, copies everyone's sounds
  lyrebird: { rough: 0.3, gentle: true, chaser: 0.8, showoff: 1.8, pouncer: 0.2, aloof: false },
  // a cheeky squabbler and a ball thief, but its play-fights stay a cartoon flap and squawk
  cockatoo: { rough: 0.6, gentle: false, chaser: 1.3, showoff: 1.7, pouncer: 0.4, aloof: false },
};

const DEFAULT_TEMPER: Temper = { rough: 0.7, gentle: false, chaser: 1, showoff: 1, pouncer: 0.5, aloof: false };

export function temperOf(species: string): Temper {
  return TEMPERS[species] ?? DEFAULT_TEMPER;
}

/**
 * Species that copy other pets' sounds (copycat: they answer the performer's call in that pet's own voice). The
 * lyrebird joins this set when it lands; nothing else needs to change for it.
 */
export const SOUND_MIMICS: Set<string> = new Set(['lyrebird']);

export function isSoundMimic(species: string): boolean {
  return SOUND_MIMICS.has(species);
}

/** Either pet gentle: the pair only plays gently (bonks and giggles, no tumble cloud, no hard pounce). */
export function gentlePair(a: string, b: string): boolean {
  return temperOf(a).gentle || temperOf(b).gentle;
}

/** Pairs with extra spark (either order). */
const SPARK: Record<string, Partial<Record<'scuffle' | 'pounce' | 'tag' | 'showOff', number>>> = {
  'cat|dog': { scuffle: 1.8, tag: 1.2 },
  'cat|duck': { pounce: 1.4 },
  'cat|frog': { pounce: 1.2 },
  'dog|duck': { tag: 1.4 },
  'dragon|penguin': { showOff: 1.3 },
  'dog|dog': { scuffle: 1.4 },
  'cat|cat': { scuffle: 1.3, pounce: 1.2 },
};

function spark(a: string, b: string, k: 'scuffle' | 'pounce' | 'tag' | 'showOff'): number {
  return SPARK[`${a}|${b}`]?.[k] ?? SPARK[`${b}|${a}`]?.[k] ?? 1;
}

/** 0..1: how well the pair gets on right now (a view of the persisted relationship). */
export function friendliness(r: Pick<Relationship, 'familiarity' | 'fondness' | 'playfulness' | 'rivalry'>): number {
  const v = 0.45 * r.fondness + 0.25 * r.familiarity + 0.3 * r.playfulness - 0.6 * r.rivalry;
  return Math.min(1, Math.max(0, v));
}

/** Energy of the pair: rested and bored pets play rough, tired ones do not. */
function energy(p: WorldPet): number {
  return Math.max(0, 1 - p.needs.tiredness) * (0.5 + 0.5 * p.needs.boredom);
}

/**
 * The chemistry multiplier for one joint behaviour and an ordered pair (initiator first). 1 for joint behaviours
 * this module does not shape. Never negative; 0 vetoes.
 */
export function chemistryMul(defId: string, a: WorldPet, b: WorldPet, rel: Relationship): number {
  const ta = temperOf(a.species);
  const tb = temperOf(b.species);
  const f = friendliness(rel);
  const e = Math.sqrt(energy(a) * energy(b));
  switch (defId) {
    case 'scuffle': {
      // play-fighting is a friend thing: more with friends, less while a rivalry is fresh, never when worn out
      const rough = Math.sqrt(ta.rough * tb.rough);
      const gentle = gentlePair(a.species, b.species) ? 0.6 : 1; // pillow-bonks instead, a bit rarer
      return rough * gentle * spark(a.species, b.species, 'scuffle') * (0.5 + f) * (1 - Math.min(0.9, rel.rivalry * 1.5)) * (0.3 + e);
    }
    case 'pounce': {
      // the initiator stalks; a gentle little target gets pounced on rarely (and softly)
      const soft = tb.gentle ? 0.3 : 1;
      return ta.pouncer * soft * spark(a.species, b.species, 'pounce') * (0.6 + f) * (0.3 + e);
    }
    case 'tag':
      return Math.max(ta.chaser, tb.chaser) * spark(a.species, b.species, 'tag');
    case 'showOff':
      // the initiator performs; an audience that adores it makes it more likely
      return ta.showoff * spark(a.species, b.species, 'showOff') * (0.7 + 0.6 * f);
    case 'herd':
      // only a herding breed starts it (the corgi), on rested legs
      return (ta.herder ?? 0) * (0.4 + e);
    case 'ballGame': {
      const ball = (t: Temper) => t.baller ?? t.chaser;
      return Math.sqrt(ball(ta) * ball(tb)) * (0.5 + f) * (0.3 + e);
    }
    case 'groomEachOther':
      // a friend thing, and a calm one: tired-ish pets groom more than wired ones
      return Math.sqrt((ta.groomer ?? 1) * (tb.groomer ?? 1)) * (0.3 + 1.2 * f);
    case 'hideSeek':
      return Math.sqrt(ta.chaser * tb.chaser) * (0.5 + f);
    case 'copycat':
      // a sound mimic can't resist a copycat round
      return isSoundMimic(a.species) || isSoundMimic(b.species) ? 1.8 : 1;
    default:
      return 1;
  }
}

export type ScuffleOutcome = { kind: 'tie' } | { kind: 'win'; winner: string; loser: string };

/** P(both end up dizzy) for a decided-looking scuffle. */
export const TIE_CHANCE = 0.4;

/**
 * How a scuffle ends. A gentle pair always ends in a giggling tie. Otherwise a tie (both dizzy) or a winner, weighted
 * by boldness and energy; nobody is hurt either way, and the script always ends in a make-up beat.
 */
export function scuffleOutcome(a: WorldPet, b: WorldPet, rng: Rng): ScuffleOutcome {
  if (gentlePair(a.species, b.species)) return { kind: 'tie' };
  if (rng() < TIE_CHANCE) return { kind: 'tie' };
  const w = (p: WorldPet) => (0.5 + p.personality.bold) * (0.5 + p.personality.energetic) * (0.5 + energy(p));
  const wa = w(a);
  const wb = w(b);
  return rng() * (wa + wb) < wa ? { kind: 'win', winner: a.id, loser: b.id } : { kind: 'win', winner: b.id, loser: a.id };
}

/** What a species does to show off (in place); the fliers fly a loop over their audience instead (joint.ts). */
export const SHOW_OFF_MOVE: Record<string, string> = {
  dragon: 'flap',
  duck: 'flap',
  penguin: 'slide',
  frog: 'hop',
  bunny: 'hop',
  guineapig: 'hop',
  kangaroo: 'hop',
  lyrebird: 'puff',
  cockatoo: 'dance',
  hamster: 'spin',
  slime: 'split',
  cat: 'stretch',
  dog: 'spin',
  retriever: 'spin',
  doodle: 'dance',
};

/** Species that show off with a real flight over the other pet. */
export const SHOW_OFF_FLIERS: ReadonlySet<string> = new Set(['dragon', 'duck']);

/** The audience's verdict: the aloof cat grooms, everyone else is delighted. */
export function audienceReaction(species: string): 'groom' | 'happy' {
  return temperOf(species).aloof ? 'groom' : 'happy';
}
