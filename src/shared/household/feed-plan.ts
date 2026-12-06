/**
 * Feeding several pets (design/multi-pet/SPEC.md §3.6). Pure.
 * - Feed all: each awake, visible pet gets its own favourite, dropped in front of it, 250 ms apart.
 * - Feed one: the target eats; others within 4 widths that like it glance.
 * - The dislike trade: a refused food goes to a pet within 4 widths that likes it (cat refuses kibble, dog eats it).
 * Every pet stays on its own display: a trade never crosses displays.
 */
import { favouriteFor, foodFor } from '../food.js';
import { distanceWidths, type WorldPet } from './world.js';

export const FEED_STAGGER_MS = 250;
export const NEAR_WIDTHS = 4;

type FoodId = string;

/** Foods a species takes from a friend although its own menu doesn't list them. */
const ALSO_LIKES: Record<string, readonly string[]> = { dog: ['kibble'], retriever: ['kibble'], doodle: ['kibble'], slime: ['*'] };

/** 'fav' | 'ok' | 'dislike' | null (not on its menu and not accepted from a friend). */
export function foodReaction(species: string, food: FoodId): 'fav' | 'ok' | 'dislike' | null {
  const f = foodFor(species, food);
  if (f) return f.kind;
  const extra = ALSO_LIKES[species] ?? [];
  return extra.includes('*') || extra.includes(food) ? 'ok' : null;
}

export interface FeedDrop {
  petId: string;
  food: FoodId;
  /** drop x, in front of the pet */
  x: number;
  delayMs: number;
}

export function feedAll(pets: readonly WorldPet[]): FeedDrop[] {
  const out: FeedDrop[] = [];
  for (const p of pets) {
    if (p.asleep) continue;
    const food = favouriteFor(p.species).id;
    out.push({ petId: p.id, food, x: p.x + p.facing * p.width * 0.7, delayMs: out.length * FEED_STAGGER_MS });
  }
  return out;
}

function likes(species: string, food: FoodId): boolean {
  const r = foodReaction(species, food);
  return r === 'fav' || r === 'ok';
}

/** Pets that glance at someone else's food: awake, near, same display, and they like it. */
export function onlookers(target: WorldPet, food: FoodId, pets: readonly WorldPet[]): string[] {
  return pets.filter((p) => p.id !== target.id && !p.asleep && distanceWidths(p, target) <= NEAR_WIDTHS && likes(p.species, food)).map((p) => p.id);
}

/**
 * The target refused `food`: who gets it? The nearest awake pet within 4 widths that likes it (fav first), never one
 * that dislikes it. Null = nobody (the refusal plays as today).
 */
export function dislikeTrade(target: WorldPet, food: FoodId, pets: readonly WorldPet[]): string | null {
  if (likes(target.species, food)) return null;
  const cands = pets.filter((p) => p.id !== target.id && !p.asleep && distanceWidths(p, target) <= NEAR_WIDTHS && likes(p.species, food));
  cands.sort((a, b) => {
    const fa = foodReaction(a.species, food) === 'fav' ? 0 : 1;
    const fb = foodReaction(b.species, food) === 'fav' ? 0 : 1;
    return fa - fb || distanceWidths(a, target) - distanceWidths(b, target);
  });
  return cands[0]?.id ?? null;
}

