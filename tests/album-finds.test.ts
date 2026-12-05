/**
 * The album, round two (v0.1.8): the seeded draw, drop rates and the pity timer over many seeded albums, the third
 * edition (24 items), the draw-seed migration, the calm-moment gate and the grantFind hook.
 */
import { describe, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({ dialog: { showMessageBox: vi.fn() }, shell: { openExternal: vi.fn() } }));

import { albumPages, drawFind, findOdds, findRng, findsUntilRare, revealMomentOk, revealParts, REVEAL_MAX_WAIT_MS, grantedGift, newSeed, nextGift, seededRng } from '../src/shared/album.js';
import {
  defaultWardrobe,
  editionOf,
  FOUND_ACCESSORIES,
  getAccessory,
  isRareOrBetter,
  markFound,
  pageOf,
  PITY_FINDS,
  rarityOf,
  recordActiveDay,
  sanitizeWardrobe,
  type WardrobeState,
} from '../src/shared/wardrobe.js';
import { defaultSettings, migrate, type Settings } from '../src/shared/settings.js';
import { WardrobeKeeper } from '../src/main/wardrobe.js';
import { applyPetsAction, type PetsAction } from '../src/shared/household/pets-actions.js';
import type { SettingsStore } from '../src/main/settings-store.js';
import { defaultBudget, silence, spend, type Gates } from '../src/shared/behaviour/budget.js';
import { WARDROBE_ICONS } from '../src/renderer/settings/wardrobe-icons.js';

const NONE = { events: [] };
const day = (n: number) => new Date(2026, 0, 1 + n, 12, 0, 0).getTime();

/** Live `days` days of use with the seeded draw (as the keeper does), handing over every due find. */
function live(days: number, seed: number): { w: WardrobeState; everyday: string[]; rareInDraw: boolean[] } {
  let w: WardrobeState = { ...defaultWardrobe(), seed };
  const everyday: string[] = [];
  // per everyday find: was a rare (or better) in the draw at the time?
  const rareInDraw: boolean[] = [];
  for (let n = 0; n < days; n++) {
    w = recordActiveDay(w, day(n));
    const g = nextGift(w, NONE, findRng(w));
    if (g) {
      if (!g.seasonal) {
        everyday.push(g.item.id);
        rareInDraw.push(findsUntilRare(w) !== null);
      }
      w = markFound(w, g.item.id);
    }
  }
  return { w, everyday, rareInDraw };
}

describe('the seeded draw', () => {
  it('seededRng is repeatable and in [0, 1)', () => {
    const a = seededRng(42);
    const b = seededRng(42);
    const xs = Array.from({ length: 1000 }, () => a());
    expect(Array.from({ length: 1000 }, () => b())).toEqual(xs);
    for (const x of xs) expect(x >= 0 && x < 1).toBe(true);
    expect(seededRng(43)()).not.toBe(xs[0]);
  });

  it('newSeed is a non-zero uint32', () => {
    expect(newSeed(() => 0)).toBe(1);
    expect(newSeed(() => 0.999999999)).toBeLessThanOrEqual(0xffffffff);
    for (let i = 0; i < 50; i++) expect(newSeed()).toBeGreaterThan(0);
  });

  it('the same album state always gives the same next find; another seed may not', () => {
    const w: WardrobeState = { ...defaultWardrobe(), seed: 7, found: ['party-hat', 'bandana'], activeDays: 9, lastFindDay: 4, lastGiftDay: 4 };
    const a = drawFind(w, findRng(w))!.id;
    for (let i = 0; i < 10; i++) expect(drawFind(w, findRng({ ...w }))!.id).toBe(a);
    const seen = new Set(Array.from({ length: 40 }, (_, s) => drawFind({ ...w, seed: s + 1 }, findRng({ ...w, seed: s + 1 }))!.id));
    expect(seen.size).toBeGreaterThan(3);
  });

  it('a whole album over a year is the same every time for one seed', () => {
    expect(live(365, 99).w.found).toEqual(live(365, 99).w.found);
    expect(live(365, 99).w.found).not.toEqual(live(365, 100).w.found);
  });
});

describe('drop rates and the pity timer over many seeded albums', () => {
  it('draws follow the 75 / 20 / 5 weights over 20,000 seeded albums (a missing tier shares its weight out)', () => {
    // late in edition 2 only the goggles (rare) and the tiara (very rare) are left: 20 : 5
    const base: WardrobeState = {
      ...defaultWardrobe(),
      found: FOUND_ACCESSORIES.filter((a) => editionOf(a) === 1 || (editionOf(a) === 2 && pageOf(a) === 'everyday' && rarityOf(a) === 'common')).map((a) => a.id),
      activeDays: 100,
      lastFindDay: 90,
      lastGiftDay: 90,
    };
    const odds = findOdds(base);
    expect([...odds.keys()].sort()).toEqual(['opal-tiara', 'pilot-goggles']);
    let tiara = 0;
    for (let s = 1; s <= 20_000; s++) if (drawFind(base, findRng({ ...base, seed: s }))!.id === 'opal-tiara') tiara++;
    expect(tiara / 20_000).toBeCloseTo(5 / 25, 1);
    // the second find ever (edition 1: commons and two rares, no very rare): 75 : 20
    const counts: Record<string, number> = { common: 0, rare: 0, veryRare: 0 };
    const N = 20_000;
    const fresh: WardrobeState = { ...defaultWardrobe(), found: ['party-hat'], activeDays: 4, lastFindDay: 1, lastGiftDay: 1 };
    for (let s = 1; s <= N; s++) counts[rarityOf(drawFind(fresh, findRng({ ...fresh, seed: s }))!)]++;
    // edition 1: common 11 items at 75, rare 2 at 20, no very rare (its weight is shared out): 75/95 vs 20/95
    expect(counts.common / N).toBeCloseTo(75 / 95, 1);
    expect(counts.rare / N).toBeCloseTo(20 / 95, 1);
    expect(counts.veryRare).toBe(0);
  });

  it('never PITY_FINDS commons in a row while a rare is in the draw (500 seeded albums)', () => {
    let forced = 0;
    for (let seed = 1; seed <= 500; seed++) {
      const { everyday, rareInDraw } = live(400, seed);
      let run = 0;
      everyday.forEach((id, i) => {
        if (isRareOrBetter(getAccessory(id)!)) {
          if (run === PITY_FINDS - 1) forced++;
          run = 0;
        } else if (rareInDraw[i]) {
          run++;
          expect(run, `seed ${seed}, find ${i}`).toBeLessThan(PITY_FINDS);
        }
      });
    }
    expect(forced).toBeGreaterThan(0); // the timer really did step in
  });

  it('every everyday item is found in the end, each once, editions in order', () => {
    for (const seed of [1, 2, 3, 1234, 99999]) {
      const { everyday } = live(400, seed);
      const all = FOUND_ACCESSORIES.filter((a) => pageOf(a) === 'everyday').map((a) => a.id);
      expect([...everyday].sort()).toEqual([...all].sort());
      const eds = everyday.map((id) => editionOf(getAccessory(id)!));
      expect([...eds].sort((a, b) => a - b)).toEqual(eds); // never dilute: an older edition is finished first
    }
  });
});

describe('the third edition', () => {
  it('24 finds in all: three new ones (two commons and a rare) with a 3D build and a Den icon', () => {
    expect(FOUND_ACCESSORIES).toHaveLength(24);
    const ed3 = FOUND_ACCESSORIES.filter((a) => editionOf(a) === 3);
    expect(ed3.map((a) => a.id)).toEqual(['acorn-cap', 'daisy-chain', 'starry-specs']);
    expect(ed3.filter((a) => rarityOf(a) === 'rare').map((a) => a.id)).toEqual(['starry-specs']);
    for (const a of FOUND_ACCESSORIES) expect(WARDROBE_ICONS[a.id], a.id).toBeTruthy();
  });

  it('edition 3 waits until every older everyday item is found', () => {
    const olderEveryday = FOUND_ACCESSORIES.filter((a) => editionOf(a) < 3 && pageOf(a) === 'everyday');
    const w: WardrobeState = { ...defaultWardrobe(), found: olderEveryday.slice(0, -1).map((a) => a.id), activeDays: 80, lastFindDay: 70, lastGiftDay: 70 };
    expect([...findOdds(w).keys()]).toEqual([olderEveryday[olderEveryday.length - 1].id]);
    const done = { ...w, found: olderEveryday.map((a) => a.id) };
    expect([...findOdds(done).keys()].sort()).toEqual(['acorn-cap', 'daisy-chain', 'starry-specs']);
  });

  it('the album groups 24 slots by season: Everyday 22, Festive season 1, Halloween 1', () => {
    const pages = albumPages({ ...defaultWardrobe(), found: ['party-hat', 'santa-hat'] }, { seasonalEvents: true });
    expect(pages.map((p) => [p.page, p.slots.length, p.found])).toEqual([
      ['everyday', 22, 1],
      ['festive', 1, 1],
      ['halloween', 1, 0],
    ]);
    expect(pages[0].slots[1]).toMatchObject({ found: false, hint: 'Common' });
  });
});

describe('the draw-seed migration', () => {
  it('a v0.1.2–0.1.7 save (no seed) keeps every find, its schedule and its pity timer; the seed starts unset', () => {
    const saved = { found: ['party-hat', 'bandana', 'tiny-crown', 'bow'], activeDays: 12, lastActiveDay: '2026-11-30', supporter: true, lastFindDay: 10, lastGiftDay: 11, sinceRare: 1 };
    const w = sanitizeWardrobe(saved);
    expect(w).toEqual({ ...saved, seed: 0 });
  });

  it('a v0.1.1 save (no album fields, no seed) still migrates and keeps every id', () => {
    const old13 = FOUND_ACCESSORIES.slice(0, 13).map((a) => a.id);
    const w = sanitizeWardrobe({ found: old13, activeDays: 59, lastActiveDay: '2026-11-03', supporter: false });
    expect(w.found).toEqual(old13);
    expect(w.seed).toBe(0);
  });

  it('a saved seed survives; a bad one is dropped', () => {
    expect(sanitizeWardrobe({ seed: 123456 }).seed).toBe(123456);
    for (const bad of [-1, 0, 1.5, 2 ** 33, '7', null]) expect(sanitizeWardrobe({ seed: bad }).seed).toBe(0);
  });
});

// ---- the keeper: the calm moment and grantFind ----

function fakeStore(init: Settings) {
  let s = init;
  return { get: () => s, update: (p: Partial<Settings>) => (s = { ...s, ...p }) } as unknown as SettingsStore & { get(): Settings };
}

function setup(opts: { calm?: () => boolean; momentOk?: (heldForMs: number) => boolean; rng?: () => number } = {}) {
  const store = fakeStore(defaultSettings());
  const revealed: string[] = [];
  let now = new Date(2026, 10, 4, 12).getTime(); // before the festive season
  const k = new WardrobeKeeper({
    store,
    holdGifts: () => false,
    momentOk: opts.momentOk ?? opts.calm,
    reveal: (item) => revealed.push(item.id),
    rng: opts.rng,
    timeZone: () => 'Australia/Brisbane',
    petsAction: (a: PetsAction) => {
      const r = applyPetsAction(store.get(), a, 0, () => 0.5);
      if (r.ok) store.update({ pets: r.settings.pets });
      return r;
    },
    now: () => now,
  });
  return { store, revealed, k, advance: (days: number) => (now += days * 86_400_000), advanceMs: (ms: number) => (now += ms) };
}

describe('WardrobeKeeper: a calm moment', () => {
  it('while the user types (no calm moment) nothing is marked found; it comes at the next calm check', () => {
    let calm = false;
    const { store, revealed, k } = setup({ calm: () => calm });
    expect(k.check()).toBeNull();
    expect(store.get().wardrobe.found).toEqual([]);
    expect(revealed).toEqual([]);
    calm = true;
    expect(k.check()).toBe('party-hat');
    expect(revealed).toEqual(['party-hat']);
    k.stop();
  });

  it('a held find waits only a couple of minutes for the next look, not the usual 15', () => {
    vi.useFakeTimers();
    try {
      let calm = false;
      const { store, k } = setup({ calm: () => calm });
      k.check();
      calm = true;
      vi.advanceTimersByTime(2 * 60_000 + 10);
      expect(store.get().wardrobe.found).toEqual(['party-hat']);
      k.stop();
    } finally {
      vi.useRealTimers();
    }
  });

  it('a find held only by the budget is never starved: the keeper passes how long it has waited', () => {
    const waited: number[] = [];
    // the budget is never there; the policy gates pass: calm only once the cap is reached (as revealMomentOk does)
    const { store, k, advanceMs } = setup({ calm: undefined, momentOk: (ms) => (waited.push(ms), ms >= REVEAL_MAX_WAIT_MS) });
    expect(k.check()).toBeNull();
    for (let t = 0; t < 22; t++) {
      advanceMs(2 * 60_000);
      expect(k.check()).toBeNull();
    }
    advanceMs(2 * 60_000); // 46 min held
    expect(k.check()).toBe('party-hat');
    k.stop();
    expect(waited[0]).toBe(0);
    expect(waited[waited.length - 1]).toBe(46 * 60_000);
    expect(store.get().wardrobe.found).toEqual(['party-hat']);
  });

  it('the first check gives the install its draw seed and leaves the finds alone', () => {
    const { store, k, advance } = setup({ calm: () => false });
    store.update({ wardrobe: { ...sanitizeWardrobe({ found: ['party-hat'], activeDays: 3, lastActiveDay: '2026-11-03', lastFindDay: 1, lastGiftDay: 1, sinceRare: 0 }) } });
    expect(store.get().wardrobe.seed).toBe(0);
    advance(0);
    k.check();
    k.stop();
    expect(store.get().wardrobe.seed).toBeGreaterThan(0);
    expect(store.get().wardrobe.found).toEqual(['party-hat']);
    const seed = store.get().wardrobe.seed;
    k.check();
    k.stop();
    expect(store.get().wardrobe.seed).toBe(seed); // chosen once
  });
});

describe('WardrobeKeeper.grantFind (the hook for other features)', () => {
  it('brings the next everyday find forward, still one find a day', () => {
    const { store, revealed, k, advance } = setup();
    expect(k.check()).toBe('party-hat'); // day 1
    advance(1);
    expect(k.check()).toBeNull(); // day 2: not due till day 4
    const got = k.grantFind('focus');
    expect(got).toBeTruthy();
    expect(store.get().wardrobe.found).toEqual(['party-hat', got]);
    expect(revealed).toHaveLength(2);
    expect(k.grantFind('focus')).toBeNull(); // a second grant the same day waits
    expect(store.get().wardrobe.found).toHaveLength(2);
    advance(1);
    expect(k.check()).toBeTruthy(); // the waiting grant comes the next day
    expect(store.get().wardrobe.found).toHaveLength(3);
    advance(1);
    expect(k.check()).toBeNull(); // and then the usual pace: nothing extra
    k.stop();
  });

  it('a grant on a day with no calm moment waits for one', () => {
    let calm = false;
    const { store, k, advance } = setup({ calm: () => calm });
    calm = true;
    k.check(); // day 1, the party hat
    calm = false;
    advance(1);
    expect(k.grantFind('focus')).toBeNull();
    expect(store.get().wardrobe.found).toEqual(['party-hat']);
    calm = true;
    expect(k.check()).toBeTruthy();
    expect(store.get().wardrobe.found).toHaveLength(2);
    k.stop();
  });

  it('pure: grantedGift is null before day 1, on a day that already had a find, and when everything is found', () => {
    const rng = seededRng(1);
    expect(grantedGift(defaultWardrobe(), rng)).toBeNull();
    const w: WardrobeState = { ...defaultWardrobe(), found: ['party-hat'], activeDays: 2, lastFindDay: 1, lastGiftDay: 2 };
    expect(grantedGift(w, rng)).toBeNull();
    const all = FOUND_ACCESSORIES.filter((a) => pageOf(a) === 'everyday').map((a) => a.id);
    expect(grantedGift({ ...w, found: all, lastGiftDay: 1 }, rng)).toBeNull();
    expect(grantedGift({ ...w, lastGiftDay: 1 }, rng)?.seasonal).toBe(false);
  });

  it('a settings migration keeps the wardrobe seed field', () => {
    const s = migrate({ ...JSON.parse(JSON.stringify(defaultSettings())), wardrobe: { found: ['bow'], activeDays: 5, lastActiveDay: '2026-11-03', supporter: false, lastFindDay: 4, lastGiftDay: 4, sinceRare: 1, seed: 4242 } });
    expect(s.wardrobe.seed).toBe(4242);
    expect(s.wardrobe.found).toEqual(['bow']);
  });
});

describe('the reveal respects the interruption budget, typing and shy mode', () => {
  const now = 1_000_000_000;
  const gates = (g: Partial<Gates> = {}): Gates => ({ dnd: false, quietHours: false, activity: 'present', sounds: true, speechBubbles: true, invitesEnabled: true, ...g });
  const full = () => defaultBudget(now);

  it('a calm moment: present, not in DND or quiet hours, with a set-piece and a bubble token', () => {
    expect(revealMomentOk(full(), gates(), now)).toBe(true);
    expect(revealMomentOk(full(), gates({ activity: 'active' }), now)).toBe(false); // typing
    expect(revealMomentOk(full(), gates({ activity: 'away' }), now)).toBe(false); // nobody to see it
    expect(revealMomentOk(full(), gates({ dnd: true }), now)).toBe(false); // DND and shy mode (dnd() is true when shy)
    expect(revealMomentOk(full(), gates({ quietHours: true }), now)).toBe(false);
    expect(revealMomentOk(silence(full(), now + 60_000), gates(), now)).toBe(false); // the distress path
  });

  it('a spent set-piece or bubble token holds it; with bubbles off the bubble token does not matter', () => {
    const noSet = spend(full(), 'setPiece', now);
    expect(revealMomentOk(noSet, gates(), now)).toBe(false);
    expect(revealMomentOk(noSet, gates(), now + 16 * 60_000)).toBe(true); // refilled
    const noBubble = spend(full(), 'bubble', now);
    expect(revealMomentOk(noBubble, gates(), now)).toBe(false);
    expect(revealMomentOk(noBubble, gates({ speechBubbles: false }), now)).toBe(true);
  });

  it('after REVEAL_MAX_WAIT_MS the budget stops counting, the policy gates never do', () => {
    const spent = spend(spend(full(), 'setPiece', now), 'bubble', now);
    expect(revealMomentOk(spent, gates(), now, REVEAL_MAX_WAIT_MS - 1)).toBe(false);
    expect(revealMomentOk(spent, gates(), now, REVEAL_MAX_WAIT_MS)).toBe(true);
    for (const g of [{ activity: 'active' as const }, { activity: 'away' as const }, { dnd: true }, { quietHours: true }]) {
      expect(revealMomentOk(spent, gates(g), now, 10 * REVEAL_MAX_WAIT_MS)).toBe(false);
    }
    expect(revealMomentOk(silence(spent, now + 60_000), gates(), now, 10 * REVEAL_MAX_WAIT_MS)).toBe(false);
    // and the reveal then plays only what has a token: no line, no set-piece spend
    expect(revealParts(spent, gates(), now, true)).toEqual({ setPiece: false, sound: true, bubble: false });
  });

  it('the parts: sparkle, happy sound and one line, each only on its own token', () => {
    expect(revealParts(full(), gates(), now, true)).toEqual({ setPiece: true, sound: true, bubble: true });
    expect(revealParts(full(), gates(), now, false).sound).toBe(false); // muted, DND or quiet
    const noSound = spend(spend(full(), 'sound', now), 'sound', now);
    expect(revealParts(noSound, gates(), now, true).sound).toBe(false);
    expect(revealParts(full(), gates({ speechBubbles: false }), now, true).bubble).toBe(false);
  });
});
