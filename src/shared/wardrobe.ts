/**
 * The wardrobe (design/research/next-level-love-and-donate.md §3 #2): small procedural accessories the pet finds and
 * gives you after time together. Never bought, never traded, never online. A find arrives about every 3 days of use;
 * since v0.1.2 the album (src/shared/album.ts) picks which one, with rarities, a pity timer and seasonal pages. The
 * supporter set is on the honour system (one tick box in the Den; no check, no network).
 *
 * Pure: shared by main (gift schedule, validation), the overlay (what to draw) and the Den (the collection grid).
 */

export const WEAR_SLOTS = ['head', 'face', 'neck'] as const;
export type WearSlot = (typeof WEAR_SLOTS)[number];

/** One equipped item per slot; a missing slot is bare. */
export type Wear = Partial<Record<WearSlot, string>>;

export interface Accessory {
  id: string;
  name: string;
  slot: WearSlot;
  /**
   * 'found' items arrive as gifts over time; 'supporter' items unlock with the honour-system tick; 'keepsake' items
   * are always wearable and offered where they belong (the halo: "Make one like my pet" for a pet no longer with us)
   */
  set: 'found' | 'supporter' | 'keepsake';
  /** found items: how rare the find is (default common) */
  rarity?: Rarity;
  /** found items: the album page; a seasonal page's items are found only while its event is on (default everyday) */
  page?: AlbumPage;
  /**
   * found items: the catalogue release that added it (default 1). Never dilute: a newer edition's everyday items join
   * the draw only once every older everyday item is found, so adding items never lowers the odds of one being chased.
   */
  edition?: number;
  /** how the pet says it, with no article ("pair of sunglasses"); default the name in lower case */
  called?: string;
}

export const RARITIES = ['common', 'rare', 'veryRare'] as const;
export type Rarity = (typeof RARITIES)[number];
export const RARITY_LABELS: Record<Rarity, string> = { common: 'Common', rare: 'Rare', veryRare: 'Very rare' };

export const ALBUM_PAGES = ['everyday', 'festive', 'halloween'] as const;
export type AlbumPage = (typeof ALBUM_PAGES)[number];

/** Found items, in the order the pets find them. */
export const FOUND_ACCESSORIES: readonly Accessory[] = [
  { id: 'party-hat', name: 'Party hat', slot: 'head', set: 'found' },
  { id: 'bandana', name: 'Bandana', slot: 'neck', set: 'found' },
  { id: 'sunglasses', name: 'Sunglasses', slot: 'face', set: 'found', called: 'pair of sunglasses' },
  { id: 'bow', name: 'Bow', slot: 'head', set: 'found' },
  { id: 'beanie', name: 'Beanie', slot: 'head', set: 'found' },
  { id: 'scarf', name: 'Scarf', slot: 'neck', set: 'found' },
  { id: 'flower-crown', name: 'Flower crown', slot: 'head', set: 'found' },
  { id: 'round-specs', name: 'Round specs', slot: 'face', set: 'found', called: 'pair of round specs' },
  { id: 'bell-collar', name: 'Bell collar', slot: 'neck', set: 'found' },
  { id: 'chef-hat', name: 'Chef hat', slot: 'head', set: 'found' },
  { id: 'headphones', name: 'Headphones', slot: 'head', set: 'found', called: 'pair of headphones' },
  { id: 'tiny-crown', name: 'Tiny crown', slot: 'head', set: 'found', rarity: 'rare' },
  { id: 'wizard-hat', name: 'Wizard hat', slot: 'head', set: 'found', rarity: 'rare' },
  // v0.1.2 (edition 2): the album
  { id: 'bucket-hat', name: 'Bucket hat', slot: 'head', set: 'found', edition: 2 },
  { id: 'gum-leaf', name: 'Gum leaf clip', slot: 'head', set: 'found', edition: 2 },
  { id: 'heart-specs', name: 'Heart specs', slot: 'face', set: 'found', edition: 2, called: 'pair of heart specs' },
  { id: 'bow-tie', name: 'Bow tie', slot: 'neck', set: 'found', edition: 2 },
  { id: 'pilot-goggles', name: 'Pilot goggles', slot: 'face', set: 'found', edition: 2, rarity: 'rare', called: 'pair of pilot goggles' },
  { id: 'opal-tiara', name: 'Opal tiara', slot: 'head', set: 'found', edition: 2, rarity: 'veryRare' },
  { id: 'santa-hat', name: 'Santa hat', slot: 'head', set: 'found', edition: 2, rarity: 'rare', page: 'festive', called: 'Santa hat' },
  { id: 'pumpkin-hat', name: 'Pumpkin hat', slot: 'head', set: 'found', edition: 2, rarity: 'rare', page: 'halloween' },
  // edition 3: a few more for the album (24 in all)
  { id: 'acorn-cap', name: 'Acorn cap', slot: 'head', set: 'found', edition: 3 },
  { id: 'daisy-chain', name: 'Daisy chain', slot: 'neck', set: 'found', edition: 3 },
  { id: 'starry-specs', name: 'Starry specs', slot: 'face', set: 'found', edition: 3, rarity: 'rare', called: 'pair of starry specs' },
];

/** The thank-you set: nothing in it is better than a found item. */
export const SUPPORTER_ACCESSORIES: readonly Accessory[] = [
  { id: 'heart-pin', name: 'Heart pin', slot: 'neck', set: 'supporter' },
  { id: 'golden-bow', name: 'Golden bow', slot: 'head', set: 'supporter' },
  { id: 'kofi-cup-hat', name: 'Coffee cup hat', slot: 'head', set: 'supporter' },
];

/** Never gifted and not in the Wardrobe grids: offered by the feature they belong to. */
export const KEEPSAKE_ACCESSORIES: readonly Accessory[] = [{ id: 'halo', name: 'Little halo', slot: 'head', set: 'keepsake' }];

export const ACCESSORIES: readonly Accessory[] = [...FOUND_ACCESSORIES, ...SUPPORTER_ACCESSORIES, ...KEEPSAKE_ACCESSORIES];
export const ACCESSORY_IDS: readonly string[] = ACCESSORIES.map((a) => a.id);

export function getAccessory(id: unknown): Accessory | undefined {
  return typeof id === 'string' ? ACCESSORIES.find((a) => a.id === id) : undefined;
}

/** A new item about every this many days of use. */
export const GIFT_EVERY_DAYS = 3;

/** The shared, main-owned wardrobe state (settings.wardrobe). */
export interface WardrobeState {
  /** found item ids, in the order they were found */
  found: string[];
  /** distinct local days Perch has run */
  activeDays: number;
  /** the last counted day, local 'YYYY-MM-DD'; null = never */
  lastActiveDay: string | null;
  /** "I've supported Perch ♥" (honour system) */
  supporter: boolean;
  /** the activeDays count on the day of the last everyday find (0 = none yet); the next is due GIFT_EVERY_DAYS later */
  lastFindDay: number;
  /** the activeDays count on the day of the last find of any kind (0 = none): at most one find a day */
  lastGiftDay: number;
  /** everyday finds since the last rare or very rare one (the pity timer) */
  sinceRare: number;
  /**
   * this install's draw seed (uint32; 0 = not chosen yet, the keeper picks one on its first check): with the album's
   * seeded draw (src/shared/album.ts findRng) the same state always gives the same find, so finds are testable
   */
  seed: number;
}

export function defaultWardrobe(): WardrobeState {
  return { found: [], activeDays: 0, lastActiveDay: null, supporter: false, lastFindDay: 0, lastGiftDay: 0, sinceRare: 0, seed: 0 };
}

export function rarityOf(a: Accessory): Rarity {
  return a.rarity ?? 'common';
}

export function pageOf(a: Accessory): AlbumPage {
  return a.page ?? 'everyday';
}

export function editionOf(a: Accessory): number {
  return a.edition ?? 1;
}

/** A rare or very rare find resets the pity timer. */
export function isRareOrBetter(a: Accessory): boolean {
  return rarityOf(a) !== 'common';
}

/** The pity timer: by this many everyday finds in a row, one is rare or better (while any are left to find). */
export const PITY_FINDS = 5;

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

/** The local calendar day of `ms`, 'YYYY-MM-DD'. */
export function dayKey(ms: number): string {
  const d = new Date(ms);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/** Count today as a day of use, once. A clock moved backwards never counts a day twice. */
export function recordActiveDay(w: WardrobeState, now: number): WardrobeState {
  const today = dayKey(now);
  if (w.lastActiveDay !== null && today <= w.lastActiveDay) return w;
  return { ...w, activeDays: w.activeDays + 1, lastActiveDay: today };
}

/**
 * Mark a find (idempotent) and keep the album's bookkeeping: an everyday find moves the 3-day schedule and the pity
 * timer; a seasonal find is an extra and moves neither. Either way it is today's one find.
 */
export function markFound(w: WardrobeState, id: string): WardrobeState {
  const a = getAccessory(id);
  if (w.found.includes(id) || !a || a.set !== 'found') return w;
  const out: WardrobeState = { ...w, found: [...w.found, id], lastGiftDay: w.activeDays };
  if (pageOf(a) === 'everyday') {
    out.lastFindDay = w.activeDays;
    out.sinceRare = isRareOrBetter(a) ? 0 : Math.min(PITY_FINDS - 1, w.sinceRare + 1);
  }
  return out;
}

/** May this item be worn now? Found items once found; supporter items while the supporter box is ticked. */
export function isWearable(w: WardrobeState, id: string): boolean {
  const a = getAccessory(id);
  if (!a) return false;
  if (a.set === 'keepsake') return true;
  return a.set === 'supporter' ? w.supporter : w.found.includes(id);
}

/** Known items in their own slot only. Pure shape check (no ownership): ownership is checked on equip and on draw. */
export function sanitizeWear(raw: unknown): Wear {
  const out: Wear = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  const r = raw as Record<string, unknown>;
  for (const slot of WEAR_SLOTS) {
    const a = getAccessory(r[slot]);
    if (a && a.slot === slot) out[slot] = a.id;
  }
  return out;
}

/** What actually shows: the equipped items that are wearable now (a supporter item hides when the box is unticked). */
export function effectiveWear(wear: Wear | undefined, w: WardrobeState): Wear {
  const out: Wear = {};
  if (!wear) return out;
  for (const slot of WEAR_SLOTS) {
    const id = wear[slot];
    if (id && isWearable(w, id) && getAccessory(id)?.slot === slot) out[slot] = id;
  }
  return out;
}

export function wearIsEmpty(wear: Wear | undefined): boolean {
  return !wear || WEAR_SLOTS.every((s) => !wear[s]);
}

export function sameWear(a: Wear | undefined, b: Wear | undefined): boolean {
  return WEAR_SLOTS.every((s) => (a?.[s] ?? null) === (b?.[s] ?? null));
}

/** Put an item on (replacing whatever was in its slot). Unknown ids leave the wear unchanged. */
export function equip(wear: Wear | undefined, id: string): Wear {
  const a = getAccessory(id);
  const out: Wear = { ...(wear ?? {}) };
  if (a) out[a.slot] = a.id;
  return out;
}

export function unequip(wear: Wear | undefined, slot: WearSlot): Wear {
  const out: Wear = { ...(wear ?? {}) };
  delete out[slot];
  return out;
}

export function sanitizeWardrobe(raw: unknown): WardrobeState {
  const out = defaultWardrobe();
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  const r = raw as Record<string, unknown>;
  if (Array.isArray(r.found)) {
    const seen = new Set<string>();
    for (const id of r.found) {
      const a = getAccessory(id);
      if (a && a.set === 'found' && !seen.has(a.id)) {
        seen.add(a.id);
        out.found.push(a.id);
      }
    }
  }
  if (typeof r.activeDays === 'number' && Number.isFinite(r.activeDays)) out.activeDays = Math.min(100_000, Math.max(0, Math.floor(r.activeDays)));
  if (typeof r.lastActiveDay === 'string' && DAY_RE.test(r.lastActiveDay)) out.lastActiveDay = r.lastActiveDay;
  if (typeof r.supporter === 'boolean') out.supporter = r.supporter;
  // the draw seed (v0.1.8): a save without one keeps 0, and the keeper picks one; found ids and the schedule stay as they were
  if (typeof r.seed === 'number' && Number.isInteger(r.seed) && r.seed > 0 && r.seed <= 0xffffffff) out.seed = r.seed;
  const count = (v: unknown, max: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(0, Math.floor(v))) : null);
  const lastFind = count(r.lastFindDay, out.activeDays);
  if (lastFind === null) return migrateLegacyWardrobe(out);
  out.lastFindDay = lastFind;
  out.lastGiftDay = Math.max(lastFind, count(r.lastGiftDay, out.activeDays) ?? lastFind);
  out.sinceRare = count(r.sinceRare, PITY_FINDS - 1) ?? 0;
  return out;
}

/**
 * v0.1.1 → v0.1.2 (the album): the old state had no schedule fields. Its n-th find came on day 1 + (n - 1) × 3, so the
 * last one counts as found on that day (never later than today): a user who is up to date gets the next find on the
 * usual day, and a user with all 13 gets the first new one at the next check, then one every 3 days (never a flood).
 * The pity timer starts from the commons found since the last rare one. Every found id is kept as it was.
 */
export function migrateLegacyWardrobe(w: WardrobeState): WardrobeState {
  const everyday = w.found.map((id) => getAccessory(id)).filter((a): a is Accessory => !!a && pageOf(a) === 'everyday');
  const k = everyday.length;
  const lastFindDay = k === 0 ? 0 : Math.min(w.activeDays, 1 + (k - 1) * GIFT_EVERY_DAYS);
  let sinceRare = 0;
  for (let i = k - 1; i >= 0 && !isRareOrBetter(everyday[i]); i--) sinceRare++;
  return { ...w, lastFindDay, lastGiftDay: lastFindDay, sinceRare: Math.min(PITY_FINDS - 1, sinceRare) };
}

/** "a party hat", "an opal tiara", "a pair of sunglasses", "a Santa hat". */
export function withArticle(a: Accessory): string {
  const called = a.called ?? a.name.toLowerCase();
  return `${/^[aeiou]/i.test(called) ? 'an' : 'a'} ${called}`;
}

const cap = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);

/** The pet's line when it hands over a find (deterministic: the n-th find uses the n-th line of its kind). */
const GIFT_LINES: readonly ((item: string) => string)[] = [
  (item) => `I found something for you! ${cap(item)}. Look, I'm wearing it.`,
  (item) => `Look what I found under your desk: ${item}! It's ours now.`,
  (item) => `A present, for spending time with me: ${item}.`,
  (item) => `I've been saving this. ${cap(item)}! Ta-da.`,
];
const RARE_LINES: readonly ((item: string) => string)[] = [
  (item) => `Ooh, a rare find! ${cap(item)}, just for you.`,
  (item) => `Look what I found. ${cap(item)}! This one's rare.`,
];
const VERY_RARE_LINES: readonly ((item: string) => string)[] = [(item) => `I can't believe it. ${cap(item)}! The rarest find of all.`];
const PAGE_LINES: Record<Exclude<AlbumPage, 'everyday'>, (item: string) => string> = {
  festive: (item) => `A festive find: ${item}! Happy holidays.`,
  halloween: (item) => `A spooky find: ${item}! Boo.`,
};

export function giftLine(item: Accessory, n: number): string {
  const page = pageOf(item);
  const pool = rarityOf(item) === 'veryRare' ? VERY_RARE_LINES : rarityOf(item) === 'rare' ? RARE_LINES : GIFT_LINES;
  const f = page !== 'everyday' ? PAGE_LINES[page] : pool[((n % pool.length) + pool.length) % pool.length];
  return f(withArticle(item));
}

/** The Den's wardrobe bridge (src/preload/settings.ts → src/main/wardrobe.ts). */
export interface WardrobeApi {
  /** the honour-system tick */
  setSupporter(on: boolean): Promise<{ ok: boolean } | null>;
  /** open Ko-fi in the browser (a grown-up confirms first in kid-safe mode) */
  openKofi(): Promise<{ ok: boolean } | null>;
}

/** The honour-system copy (Den). */
export const SUPPORTER_THANKS = 'Thank you! We trust you.';
