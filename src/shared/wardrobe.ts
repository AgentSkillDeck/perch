/**
 * The wardrobe (design/research/next-level-love-and-donate.md §3 #2): small procedural accessories the pet finds and
 * gives you after time together. Never bought, never random: the n-th found item arrives on a fixed day of use, in a
 * fixed order. The supporter set is on the honour system (one tick box in the Den; no check, no network).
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
}

/** Found items, in the order the pets find them. */
export const FOUND_ACCESSORIES: readonly Accessory[] = [
  { id: 'party-hat', name: 'Party hat', slot: 'head', set: 'found' },
  { id: 'bandana', name: 'Bandana', slot: 'neck', set: 'found' },
  { id: 'sunglasses', name: 'Sunglasses', slot: 'face', set: 'found' },
  { id: 'bow', name: 'Bow', slot: 'head', set: 'found' },
  { id: 'beanie', name: 'Beanie', slot: 'head', set: 'found' },
  { id: 'scarf', name: 'Scarf', slot: 'neck', set: 'found' },
  { id: 'flower-crown', name: 'Flower crown', slot: 'head', set: 'found' },
  { id: 'round-specs', name: 'Round specs', slot: 'face', set: 'found' },
  { id: 'bell-collar', name: 'Bell collar', slot: 'neck', set: 'found' },
  { id: 'chef-hat', name: 'Chef hat', slot: 'head', set: 'found' },
  { id: 'headphones', name: 'Headphones', slot: 'head', set: 'found' },
  { id: 'tiny-crown', name: 'Tiny crown', slot: 'head', set: 'found' },
  { id: 'wizard-hat', name: 'Wizard hat', slot: 'head', set: 'found' },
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
}

export function defaultWardrobe(): WardrobeState {
  return { found: [], activeDays: 0, lastActiveDay: null, supporter: false };
}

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
 * How many found items `activeDays` days of use have earned: the first on day 1 (so the Wardrobe is never empty for
 * long), then one more every GIFT_EVERY_DAYS days (days 4, 7, 10, …), up to the whole catalogue.
 */
export function earnedCount(activeDays: number): number {
  if (!(activeDays > 0)) return 0;
  return Math.min(FOUND_ACCESSORIES.length, Math.floor((activeDays - 1) / GIFT_EVERY_DAYS) + 1);
}

/** The next gift due now (the first found-set item not yet found, while fewer have been found than earned), or null. */
export function nextGift(w: WardrobeState): Accessory | null {
  const have = new Set(w.found);
  const foundCount = FOUND_ACCESSORIES.filter((a) => have.has(a.id)).length;
  if (foundCount >= earnedCount(w.activeDays)) return null;
  return FOUND_ACCESSORIES.find((a) => !have.has(a.id)) ?? null;
}

/** Days of use until the next gift (0 = due now), or null when everything has been found. */
export function daysUntilNextGift(w: WardrobeState): number | null {
  const have = new Set(w.found);
  const foundCount = FOUND_ACCESSORIES.filter((a) => have.has(a.id)).length;
  if (foundCount >= FOUND_ACCESSORIES.length) return null;
  if (foundCount < earnedCount(w.activeDays)) return 0;
  // the (foundCount+1)-th item arrives on day 1 + foundCount * GIFT_EVERY_DAYS
  return Math.max(1, 1 + foundCount * GIFT_EVERY_DAYS - w.activeDays);
}

/** Mark a gift found (idempotent). */
export function markFound(w: WardrobeState, id: string): WardrobeState {
  if (w.found.includes(id) || !getAccessory(id)) return w;
  return { ...w, found: [...w.found, id] };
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
  return out;
}

/** The pet's line when it hands over a gift (deterministic: the n-th gift uses the n-th line). */
const GIFT_LINES: readonly ((item: string) => string)[] = [
  (item) => `I found something for you! A ${item}. Look, I'm wearing it.`,
  (item) => `look what I found under your desk: a ${item}! it's ours now.`,
  (item) => `a present, for spending time with me: one ${item}.`,
  (item) => `I've been saving this. A ${item}! Ta-da.`,
];

export function giftLine(item: Accessory, n: number): string {
  const f = GIFT_LINES[((n % GIFT_LINES.length) + GIFT_LINES.length) % GIFT_LINES.length];
  return f(item.name.toLowerCase());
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
