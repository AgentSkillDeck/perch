import { describe, expect, it } from 'vitest';
import {
  albumPages,
  daysUntilNextGift,
  drawFind,
  drawPool,
  findOdds,
  findsUntilRare,
  FIRST_FIND,
  nextGift,
  nextGiftText,
  pityText,
  RARITY_WEIGHTS,
} from '../src/shared/album.js';
import {
  defaultWardrobe,
  editionOf,
  FOUND_ACCESSORIES,
  getAccessory,
  giftLine,
  markFound,
  migrateLegacyWardrobe,
  pageOf,
  PITY_FINDS,
  rarityOf,
  recordActiveDay,
  sanitizeWardrobe,
  withArticle,
  type Accessory,
  type WardrobeState,
} from '../src/shared/wardrobe.js';
import { migrate } from '../src/shared/settings.js';

const NONE = { events: [] };
const day = (n: number) => new Date(2026, 0, 1 + n, 12, 0, 0).getTime();

/** a small seeded rng (mulberry32) */
function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Live `days` days of use, handing over every due find. */
function live(days: number, rng: () => number, w: WardrobeState = defaultWardrobe(), events: string[] = []): WardrobeState {
  for (let n = 0; n < days; n++) {
    w = recordActiveDay(w, day(n));
    const g = nextGift(w, { events: events as never[] }, rng);
    if (g) w = markFound(w, g.item.id);
  }
  return w;
}

const sum = (m: Map<string, number>) => [...m.values()].reduce((a, b) => a + b, 0);
const found = (ids: string[], extra: Partial<WardrobeState> = {}): WardrobeState => ({ ...defaultWardrobe(), found: ids, activeDays: 30, lastFindDay: 28, lastGiftDay: 28, ...extra });

describe('album catalogue', () => {
  it('keeps all 13 original finds, in order, and adds 8 new ones: 2–3 rares and 1 very rare', () => {
    const old = ['party-hat', 'bandana', 'sunglasses', 'bow', 'beanie', 'scarf', 'flower-crown', 'round-specs', 'bell-collar', 'chef-hat', 'headphones', 'tiny-crown', 'wizard-hat'];
    expect(FOUND_ACCESSORIES.slice(0, 13).map((a) => a.id)).toEqual(old);
    for (const a of FOUND_ACCESSORIES.slice(0, 13)) expect(editionOf(a)).toBe(1);
    const added = FOUND_ACCESSORIES.slice(13, 21);
    expect(added).toHaveLength(8);
    for (const a of added) expect(editionOf(a)).toBe(2);
    const rares = added.filter((a) => rarityOf(a) === 'rare').length;
    expect(rares).toBeGreaterThanOrEqual(2);
    expect(rares).toBeLessThanOrEqual(3);
    expect(added.filter((a) => rarityOf(a) === 'veryRare')).toHaveLength(1);
  });

  it('seasonal pages tie to the existing seasons: a festive-season item and a Halloween item', () => {
    expect(FOUND_ACCESSORIES.filter((a) => pageOf(a) === 'festive').map((a) => a.id)).toEqual(['santa-hat']);
    expect(FOUND_ACCESSORIES.filter((a) => pageOf(a) === 'halloween').map((a) => a.id)).toEqual(['pumpkin-hat']);
  });

  it('lines use the right article and never say "a sunglasses"', () => {
    expect(withArticle(getAccessory('opal-tiara')!)).toBe('an opal tiara');
    expect(withArticle(getAccessory('sunglasses')!)).toBe('a pair of sunglasses');
    expect(withArticle(getAccessory('santa-hat')!)).toBe('a Santa hat');
    expect(giftLine(getAccessory('pilot-goggles')!, 0)).toBe('Ooh, a rare find! A pair of pilot goggles, just for you.');
    expect(giftLine(getAccessory('opal-tiara')!, 3)).toBe("I can't believe it. An opal tiara! The rarest find of all.");
    expect(giftLine(getAccessory('pumpkin-hat')!, 1)).toBe('A spooky find: a pumpkin hat! Boo.');
    for (const a of FOUND_ACCESSORIES) for (let n = 0; n < 4; n++) expect(giftLine(a, n)).not.toMatch(/\ba [aeiou]/i);
  });
});

describe('odds', () => {
  it('the first find is always the party hat', () => {
    expect(findOdds(defaultWardrobe())).toEqual(new Map([[FIRST_FIND, 1]]));
    for (const seed of [1, 2, 3]) expect(drawFind(defaultWardrobe(), seeded(seed))?.id).toBe(FIRST_FIND);
  });

  it('odds sum to 1 and follow the rarity weights among what is left', () => {
    const w = found(['party-hat']);
    const odds = findOdds(w);
    expect(sum(odds)).toBeCloseTo(1, 10);
    // edition 1 after the party hat: 10 commons share 75, 2 rares share 20 (no very rare in edition 1: 95 in all)
    expect(odds.get('bandana')).toBeCloseTo(75 / 95 / 10, 10);
    expect(odds.get('wizard-hat')).toBeCloseTo(20 / 95 / 2, 10);
    expect(odds.has('opal-tiara')).toBe(false); // a later edition waits
    expect(RARITY_WEIGHTS).toEqual({ common: 75, rare: 20, veryRare: 5 });
  });

  it('the draw matches the odds over many runs', () => {
    const w = found(FOUND_ACCESSORIES.slice(0, 13).map((a) => a.id)); // into edition 2
    const odds = findOdds(w);
    expect(odds.get('opal-tiara')).toBeCloseTo(0.05, 10);
    expect(odds.get('pilot-goggles')).toBeCloseTo(0.2, 10);
    const rng = seeded(42);
    const n = 40_000;
    const counts = new Map<string, number>();
    for (let i = 0; i < n; i++) {
      const a = drawFind(w, rng)!;
      counts.set(a.id, (counts.get(a.id) ?? 0) + 1);
    }
    for (const [id, p] of odds) expect(Math.abs((counts.get(id) ?? 0) / n - p), id).toBeLessThan(0.01);
    expect([...counts.keys()].every((id) => odds.has(id))).toBe(true);
  });

  it('nothing is ever found twice, and everything everyday is found in the end', () => {
    for (const seed of [7, 8, 9, 10]) {
      const w = live(200, seeded(seed));
      expect(new Set(w.found).size).toBe(w.found.length);
      expect(w.found.length).toBe(FOUND_ACCESSORIES.filter((a) => pageOf(a) === 'everyday').length);
      expect(drawPool(w)).toEqual([]);
    }
  });
});

describe('pity timer', () => {
  it(`by the ${PITY_FINDS}th everyday find in a row, one is rare or better`, () => {
    for (let seed = 1; seed <= 300; seed++) {
      const w = live(120, seeded(seed));
      let run = 0;
      for (const id of w.found) {
        const a = getAccessory(id)!;
        if (pageOf(a) !== 'everyday') continue;
        run = rarityOf(a) === 'common' ? run + 1 : 0;
        // only while a rare is left in the draw; edition 1 has 2 rares, edition 2 two more
        if (run >= PITY_FINDS) {
          const idx = w.found.indexOf(id);
          const before = { ...defaultWardrobe(), found: w.found.slice(0, idx) };
          expect(drawPool(before).some((x) => rarityOf(x) !== 'common'), `seed ${seed}: ${run} commons in a row with a rare left`).toBe(false);
        }
      }
    }
  });

  it('a due pity find only draws rares (and the very rare), at their own relative odds', () => {
    const w = found(FOUND_ACCESSORIES.slice(0, 13).map((a) => a.id), { sinceRare: PITY_FINDS - 1 });
    const odds = findOdds(w);
    expect([...odds.keys()].sort()).toEqual(['opal-tiara', 'pilot-goggles']);
    expect(odds.get('pilot-goggles')).toBeCloseTo(20 / 25, 10);
    expect(odds.get('opal-tiara')).toBeCloseTo(5 / 25, 10);
  });

  it('counts down, resets on a rare and never goes past the limit', () => {
    let w = found(['party-hat']);
    w = { ...w, sinceRare: 0 };
    expect(findsUntilRare(w)).toBe(PITY_FINDS);
    w = markFound(w, 'bandana');
    expect(w.sinceRare).toBe(1);
    expect(findsUntilRare(w)).toBe(PITY_FINDS - 1);
    w = markFound(w, 'tiny-crown');
    expect(w.sinceRare).toBe(0);
    for (const id of ['bow', 'beanie', 'scarf', 'flower-crown', 'round-specs', 'chef-hat']) w = markFound(w, id);
    expect(w.sinceRare).toBe(PITY_FINDS - 1);
    expect(findsUntilRare(w)).toBe(1);
    // no rare left in the draw: the Den says nothing about it
    w = markFound(w, 'wizard-hat');
    expect(findsUntilRare(w)).toBeNull();
    expect(pityText(w)).toBe('');
  });

  it('the Den says it plainly', () => {
    expect(pityText(found(['party-hat'], { sinceRare: 1 }))).toBe('A rare find is sure to come within 4 finds.');
    expect(pityText(found(['party-hat'], { sinceRare: 4 }))).toBe('The next find is sure to be rare.');
  });
});

describe('never dilute', () => {
  const extra: Accessory[] = [
    { id: 'x-common', name: 'X', slot: 'head', set: 'found', edition: 3 },
    { id: 'x-rare', name: 'Y', slot: 'head', set: 'found', edition: 3, rarity: 'rare' },
    { id: 'x-very', name: 'Z', slot: 'head', set: 'found', edition: 3, rarity: 'veryRare' },
  ];
  const bigger = [...FOUND_ACCESSORIES, ...extra];

  it('adding a new edition leaves the odds of every item being chased exactly as they were', () => {
    const states: WardrobeState[] = [
      found(['party-hat']),
      found(['party-hat', 'bandana', 'tiny-crown', 'wizard-hat']),
      found(['party-hat', 'bandana'], { sinceRare: PITY_FINDS - 1 }),
      found(FOUND_ACCESSORIES.slice(0, 13).map((a) => a.id)),
      found([...FOUND_ACCESSORIES.slice(0, 13).map((a) => a.id), 'pilot-goggles', 'bucket-hat'], { sinceRare: PITY_FINDS - 1 }),
    ];
    for (const w of states) {
      expect(findOdds(w, bigger)).toEqual(findOdds(w));
      // and the same rng draws the same item
      for (let s = 1; s <= 30; s++) expect(drawFind(w, seeded(s), bigger)?.id).toBe(drawFind(w, seeded(s))?.id);
    }
  });

  it('the new edition joins only once every older everyday item is found', () => {
    const everyday = FOUND_ACCESSORIES.filter((a) => pageOf(a) === 'everyday').map((a) => a.id);
    const w = found(everyday);
    expect(findOdds(w).size).toBe(0);
    expect([...findOdds(w, bigger).keys()].sort()).toEqual(['x-common', 'x-rare', 'x-very']);
  });

  it('a seasonal item never takes an everyday find or moves the pity timer', () => {
    let w = found(['party-hat', 'bandana'], { sinceRare: 2, activeDays: 30, lastFindDay: 29, lastGiftDay: 29 });
    const g = nextGift(w, { events: ['festive'] }, seeded(1));
    expect(g).toEqual({ item: getAccessory('santa-hat'), seasonal: true });
    w = markFound(w, 'santa-hat');
    expect(w.sinceRare).toBe(2);
    expect(w.lastFindDay).toBe(29);
    expect(daysUntilNextGift(w)).toBe(2);
  });
});

describe('schedule', () => {
  it('at most one find a day', () => {
    let w = found(['party-hat'], { activeDays: 10, lastFindDay: 1, lastGiftDay: 1 });
    const g = nextGift(w, { events: ['festive'] }, seeded(1))!;
    w = markFound(w, g.item.id);
    expect(nextGift(w, { events: ['festive'] }, seeded(1))).toBeNull();
    expect(daysUntilNextGift(w)).toBe(1);
    w = recordActiveDay({ ...w, lastActiveDay: '2026-01-01' }, day(5));
    expect(nextGift(w, NONE, seeded(1))?.seasonal).toBe(false);
  });

  it('a fresh install in the festive season: the party hat on day 1, the Santa hat on day 2, the next everyday find on day 4', () => {
    const festive = { events: ['festive' as const] };
    let w = defaultWardrobe();
    const got: string[] = [];
    for (let n = 0; n < 4; n++) {
      w = recordActiveDay(w, day(n));
      const g = nextGift(w, festive, seeded(5));
      got.push(g ? g.item.id : '-');
      if (g) w = markFound(w, g.item.id);
    }
    expect(got[0]).toBe(FIRST_FIND);
    expect(got[1]).toBe('santa-hat');
    expect(got[2]).toBe('-');
    expect(got[3]).not.toBe('-');
    expect(getAccessory(got[3])!.page).toBeUndefined();
  });

  it('seasonal items wait for their season', () => {
    const w = found(['party-hat'], { activeDays: 2, lastFindDay: 1, lastGiftDay: 1 });
    expect(nextGift(w, NONE, seeded(1))).toBeNull();
    expect(nextGift(w, { events: ['halloween'] }, seeded(1))?.item.id).toBe('pumpkin-hat');
    expect(nextGift(w, { events: ['winter'] }, seeded(1))).toBeNull();
  });

  it('the next-find line', () => {
    expect(nextGiftText(defaultWardrobe())).toBe('Next find: tomorrow-ish.');
    expect(nextGiftText(found(['party-hat'], { activeDays: 4, lastFindDay: 1, lastGiftDay: 1 }))).toBe('A find is on its way.');
    const everyday = FOUND_ACCESSORIES.filter((a) => pageOf(a) === 'everyday').map((a) => a.id);
    expect(nextGiftText(found(everyday))).toBe('Every everyday find is yours. Seasonal ones turn up in their season.');
    expect(nextGiftText(found(FOUND_ACCESSORIES.map((a) => a.id)))).toBe('Everything has been found. What a collection.');
  });
});

describe('save migration (v0.1.1 → v0.1.2)', () => {
  const OLD13 = FOUND_ACCESSORIES.slice(0, 13).map((a) => a.id);

  it('a user with all 13 keeps all 13, in order, and the album shows them all in colour', () => {
    const s = migrate({ version: 9, wardrobe: { found: OLD13, activeDays: 60, lastActiveDay: '2026-12-01', supporter: true } });
    expect(s.wardrobe.found).toEqual(OLD13);
    expect(s.wardrobe.supporter).toBe(true);
    expect(s.wardrobe.lastFindDay).toBe(37); // the 13th came on day 1 + 12 × 3
    expect(s.wardrobe.sinceRare).toBe(0); // the last one (the wizard hat) is rare
    const pages = albumPages(s.wardrobe, { seasonalEvents: true });
    const everyday = pages.find((p) => p.page === 'everyday')!;
    expect(everyday.slots.filter((sl) => sl.found).map((sl) => sl.item.id)).toEqual(OLD13);
    expect(everyday.slots.filter((sl) => !sl.found).every((sl) => sl.hint !== '')).toBe(true);
    // due now: the first new find, from edition 2
    const g = nextGift(s.wardrobe, NONE, seeded(3));
    expect(g && editionOf(g.item)).toBe(2);
  });

  it('a user part-way through keeps their schedule: the next find comes on the usual day', () => {
    // 5 found by day 13 (days 1, 4, 7, 10, 13): the 6th is due on day 16
    const w = sanitizeWardrobe({ found: OLD13.slice(0, 5), activeDays: 14, lastActiveDay: '2026-11-20', supporter: false });
    expect(w.lastFindDay).toBe(13);
    expect(daysUntilNextGift(w)).toBe(2);
    expect(w.sinceRare).toBe(PITY_FINDS - 1); // five commons in a row: the next find is a rare one
  });

  it('a held-back gift (fewer found than days allow) is due at once, never a flood', () => {
    const w = sanitizeWardrobe({ found: ['party-hat'], activeDays: 30, lastActiveDay: '2026-11-20', supporter: false });
    expect(w.lastFindDay).toBe(1);
    expect(nextGift(w, NONE, seeded(1))).not.toBeNull();
    const after = markFound(w, nextGift(w, NONE, seeded(1))!.item.id);
    expect(nextGift(after, NONE, seeded(1))).toBeNull();
    expect(daysUntilNextGift(after)).toBe(3);
  });

  it('a brand-new or empty save starts clean, and the migration is idempotent', () => {
    expect(sanitizeWardrobe({})).toEqual(defaultWardrobe());
    expect(migrate({}).wardrobe).toEqual(defaultWardrobe());
    const once = sanitizeWardrobe({ found: OLD13.slice(0, 7), activeDays: 25, lastActiveDay: '2026-11-20', supporter: false });
    expect(sanitizeWardrobe(JSON.parse(JSON.stringify(once)))).toEqual(once);
    expect(migrateLegacyWardrobe(defaultWardrobe())).toEqual(defaultWardrobe());
  });

  it('new fields are sanitised: clamped to the days counted and the pity limit', () => {
    const w = sanitizeWardrobe({ found: ['party-hat'], activeDays: 10, lastActiveDay: '2026-11-20', supporter: false, lastFindDay: 99, lastGiftDay: -3, sinceRare: 50 });
    expect(w.lastFindDay).toBe(10);
    expect(w.lastGiftDay).toBe(10);
    expect(w.sinceRare).toBe(PITY_FINDS - 1);
    expect(sanitizeWardrobe({ found: [], activeDays: 3, lastFindDay: 'x' }).lastFindDay).toBe(0);
  });
});

describe('album pages', () => {
  it('every slot shows: Everyday, Festive season and Halloween, with hints for the unfound', () => {
    const pages = albumPages(found(['party-hat', 'santa-hat']), { seasonalEvents: true });
    expect(pages.map((p) => p.label)).toEqual(['Everyday', 'Festive season', 'Halloween']);
    expect(pages.reduce((t, p) => t + p.slots.length, 0)).toBe(FOUND_ACCESSORIES.length);
    expect(pages[1].slots[0]).toMatchObject({ found: true, hint: '' });
    expect(pages[2].slots[0]).toMatchObject({ found: false, hint: 'Found at Halloween' });
    const hints = new Set(pages[0].slots.filter((s) => !s.found).map((s) => s.hint));
    expect(hints).toEqual(new Set(['Common', 'Rare', 'Very rare']));
    expect(albumPages(defaultWardrobe(), { seasonalEvents: false })[1].slots[0].hint).toBe('Turn on seasonal events to find this');
  });
});
