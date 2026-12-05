/**
 * The collection album (v0.1.2; ~/.orca research "perch-next-level" #3): which find comes next. Pure: main draws
 * (src/main/wardrobe.ts), the Den shows the album and the odds (src/renderer/settings/wardrobe.ts), tests pin it.
 *
 * - A find is due about every GIFT_EVERY_DAYS days of use, at most one a day. The very first is always the party hat.
 * - Everyday finds are drawn by rarity: common 75, rare 20, very rare 5 (only tiers with something left to find; their
 *   weights are shared out among what is left). Nothing ever comes twice.
 * - Pity timer: by the PITY_FINDS-th everyday find in a row, one is rare or better, while any rare is left to find.
 * - Never dilute: only the oldest edition with an everyday item still to find is in the draw. Items added later wait
 *   behind it, so adding items never lowers the odds of an item someone is chasing.
 * - Seasonal pages (festive season, Halloween) tie to the seasonal events (src/shared/seasons/events.ts): their items
 *   come only while the event is on, as an extra find that never takes an everyday find's place or moves the pity.
 * Nothing is paid, tradable or online.
 */
import type { EventId } from './seasons/events.js';
import {
  editionOf,
  FOUND_ACCESSORIES,
  GIFT_EVERY_DAYS,
  isRareOrBetter,
  pageOf,
  PITY_FINDS,
  rarityOf,
  type Accessory,
  type AlbumPage,
  type Rarity,
  type WardrobeState,
} from './wardrobe.js';

/** Draw weights (out of 100) per rarity. */
export const RARITY_WEIGHTS: Readonly<Record<Rarity, number>> = { common: 75, rare: 20, veryRare: 5 };

/** The first find ever: always this one, so the very first day is the same for everyone. */
export const FIRST_FIND = 'party-hat';

/** The event that opens each seasonal page. */
export const PAGE_EVENTS: Readonly<Record<Exclude<AlbumPage, 'everyday'>, EventId>> = { festive: 'festive', halloween: 'halloween' };

export const PAGE_LABELS: Readonly<Record<AlbumPage, string>> = { everyday: 'Everyday', festive: 'Festive season', halloween: 'Halloween' };

/** What the silhouette says about an item still to find. */
export const PAGE_HINTS: Readonly<Record<Exclude<AlbumPage, 'everyday'>, string>> = {
  festive: 'Found in the festive season',
  halloween: 'Found at Halloween',
};

export interface FindContext {
  /** the seasonal events on now (activeEvents(...).map(e => e.id)); empty when seasonal events are off */
  events: readonly EventId[];
}

const RARITY_ORDER: readonly Rarity[] = ['common', 'rare', 'veryRare'];

const has = (w: WardrobeState) => new Set(w.found);

/** Everyday items in the draw now: the oldest edition with anything left to find. */
export function drawPool(w: WardrobeState, catalogue: readonly Accessory[] = FOUND_ACCESSORIES): Accessory[] {
  const got = has(w);
  const left = catalogue.filter((a) => pageOf(a) === 'everyday' && !got.has(a.id));
  if (left.length === 0) return [];
  const edition = Math.min(...left.map(editionOf));
  return left.filter((a) => editionOf(a) === edition);
}

/** Is the pity timer forcing this find to be rare or better? */
export function pityDue(w: WardrobeState): boolean {
  return w.sinceRare >= PITY_FINDS - 1;
}

/**
 * The chance of each item being the next everyday find (sums to 1; empty when nothing is left). The first find is
 * the party hat for certain.
 */
export function findOdds(w: WardrobeState, catalogue: readonly Accessory[] = FOUND_ACCESSORIES): Map<string, number> {
  const odds = new Map<string, number>();
  const pool = drawPool(w, catalogue);
  if (pool.length === 0) return odds;
  const first = pool.find((a) => a.id === FIRST_FIND);
  if (first && !w.found.some((id) => catalogue.some((a) => a.id === id && pageOf(a) === 'everyday'))) {
    odds.set(first.id, 1);
    return odds;
  }
  let tiers = RARITY_ORDER.filter((r) => pool.some((a) => rarityOf(a) === r));
  if (pityDue(w) && tiers.some((r) => r !== 'common')) tiers = tiers.filter((r) => r !== 'common');
  const total = tiers.reduce((t, r) => t + RARITY_WEIGHTS[r], 0);
  for (const r of tiers) {
    const items = pool.filter((a) => rarityOf(a) === r);
    for (const a of items) odds.set(a.id, RARITY_WEIGHTS[r] / total / items.length);
  }
  return odds;
}

/** Draw the next everyday find with `rng` (0 ≤ rng() < 1), or null when nothing is left. */
export function drawFind(w: WardrobeState, rng: () => number, catalogue: readonly Accessory[] = FOUND_ACCESSORIES): Accessory | null {
  const odds = [...findOdds(w, catalogue)];
  if (odds.length === 0) return null;
  let r = rng();
  for (const [id, p] of odds) {
    r -= p;
    if (r < 0) return catalogue.find((a) => a.id === id) ?? null;
  }
  return catalogue.find((a) => a.id === odds[odds.length - 1][0]) ?? null; // rounding
}

/** The activeDays count on which the next everyday find is due (day 1 for the first). */
export function nextFindDay(w: WardrobeState): number {
  return w.lastFindDay === 0 ? 1 : w.lastFindDay + GIFT_EVERY_DAYS;
}

/** Seasonal items to find right now (their event is on). */
export function inSeasonToFind(w: WardrobeState, ctx: FindContext, catalogue: readonly Accessory[] = FOUND_ACCESSORIES): Accessory[] {
  const got = has(w);
  return catalogue.filter((a) => {
    const page = pageOf(a);
    return page !== 'everyday' && !got.has(a.id) && ctx.events.includes(PAGE_EVENTS[page]);
  });
}

export interface DueFind {
  item: Accessory;
  /** an extra from a seasonal page (does not move the everyday schedule) */
  seasonal: boolean;
}

/**
 * The find due now, or null: at most one a day; after the first everyday find, a seasonal item first while its event
 * is on, else the everyday draw once its day has come.
 */
export function nextGift(w: WardrobeState, ctx: FindContext, rng: () => number, catalogue: readonly Accessory[] = FOUND_ACCESSORIES): DueFind | null {
  if (w.activeDays < 1 || w.lastGiftDay >= w.activeDays) return null;
  // the first find is always the everyday party hat; seasonal extras start after it
  const seasonal = w.lastFindDay > 0 ? inSeasonToFind(w, ctx, catalogue)[0] : undefined;
  if (seasonal) return { item: seasonal, seasonal: true };
  if (w.activeDays < nextFindDay(w)) return null;
  const item = drawFind(w, rng, catalogue);
  return item ? { item, seasonal: false } : null;
}

/** Days of use until the next everyday find (0 = due now), or null when every everyday item has been found. */
export function daysUntilNextGift(w: WardrobeState, catalogue: readonly Accessory[] = FOUND_ACCESSORIES): number | null {
  if (drawPool(w, catalogue).length === 0) return null;
  const d = Math.max(0, nextFindDay(w) - w.activeDays);
  // today's find has been handed over (a seasonal one): the everyday one waits for tomorrow
  return d === 0 && w.activeDays > 0 && w.lastGiftDay >= w.activeDays ? 1 : d;
}

/**
 * Everyday finds until the pity timer guarantees a rare one (1 = the next find), or null when no rare is left in the
 * draw (the Den only mentions it when it means something).
 */
export function findsUntilRare(w: WardrobeState, catalogue: readonly Accessory[] = FOUND_ACCESSORIES): number | null {
  if (!drawPool(w, catalogue).some(isRareOrBetter)) return null;
  return Math.max(1, PITY_FINDS - w.sinceRare);
}

/**
 * The Wardrobe's "Dressing" help (the Den). With nothing found yet (and no supporter set) "Tap an item" pointed at a
 * page of locked silhouettes, so a new pet gets a line that says how things turn up instead.
 * `type`: the pet pack's type; undefined when there is no pet.
 */
export function dressingHelpText(name: string, type: string | undefined, w: Pick<WardrobeState, 'found' | 'supporter'>): string {
  if (!type) return '';
  if (type !== 'procedural' && type !== 'gltf') return 'Accessories show on 3D pets only.';
  if (w.found.length === 0 && !w.supporter) return `Nothing to wear yet. ${name} finds things on the days you spend together.`;
  return type === 'procedural' ? `Tap an item to put it on ${name}.` : `Tap an item to put it on ${name}. It shows if its maker gave it a spot for one.`;
}

/** The line under Album: when the next find comes (the Den). */
export function nextGiftText(w: WardrobeState): string {
  const d = daysUntilNextGift(w);
  if (d === null) {
    return w.found.length >= FOUND_ACCESSORIES.length ? 'Everything has been found. What a collection.' : 'Every everyday find is yours. Seasonal ones turn up in their season.';
  }
  if (d === 0) return 'A find is on its way.';
  return d === 1 ? 'Next find: tomorrow-ish.' : `Next find in about ${d} days.`;
}

/** The pity timer, said plainly (the Den): '' when no rare is left to find. */
export function pityText(w: WardrobeState): string {
  const n = findsUntilRare(w);
  if (n === null) return '';
  return n === 1 ? 'The next find is sure to be rare.' : `A rare find is sure to come within ${n} finds.`;
}

export interface AlbumSlot {
  item: Accessory;
  found: boolean;
  /** an unfound item's hint ("Rare", "Found in the festive season"); '' once found */
  hint: string;
}

export interface AlbumPageView {
  page: AlbumPage;
  label: string;
  slots: AlbumSlot[];
  found: number;
}

/** The album: every page with every slot, found ones first in the order they were found, then the rest in catalogue order. */
export function albumPages(w: WardrobeState, opts: { seasonalEvents: boolean }, catalogue: readonly Accessory[] = FOUND_ACCESSORIES): AlbumPageView[] {
  const got = has(w);
  const order = new Map(w.found.map((id, i) => [id, i]));
  const label: Record<Rarity, string> = { common: 'Common', rare: 'Rare', veryRare: 'Very rare' };
  return (['everyday', 'festive', 'halloween'] as const)
    .map((page) => {
      const items = catalogue.filter((a) => pageOf(a) === page);
      const found = items.filter((a) => got.has(a.id)).sort((a, b) => order.get(a.id)! - order.get(b.id)!);
      const rest = items.filter((a) => !got.has(a.id));
      const hint = (a: Accessory) => {
        if (page === 'everyday') return label[rarityOf(a)];
        return opts.seasonalEvents ? PAGE_HINTS[page] : 'Turn on seasonal events to find this';
      };
      return {
        page,
        label: PAGE_LABELS[page],
        found: found.length,
        slots: [...found.map((item) => ({ item, found: true, hint: '' })), ...rest.map((item) => ({ item, found: false, hint: hint(item) }))],
      };
    })
    .filter((p) => p.slots.length > 0);
}
