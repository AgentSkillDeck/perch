import { describe, expect, it } from 'vitest';
import {
  ACCESSORIES,
  ACCESSORY_IDS,
  dayKey,
  defaultWardrobe,
  effectiveWear,
  equip,
  FOUND_ACCESSORIES,
  GIFT_EVERY_DAYS,
  giftLine,
  isWearable,
  markFound,
  recordActiveDay,
  sanitizeWardrobe,
  sanitizeWear,
  SUPPORTER_ACCESSORIES,
  unequip,
  WEAR_SLOTS,
  type WardrobeState,
} from '../src/shared/wardrobe.js';
import { daysUntilNextGift, nextGift, FIRST_FIND } from '../src/shared/album.js';
import { accessoryFit, allFits, SLOT_ANCHORS } from '../src/shared/wardrobe-fit.js';
import { SPECIES_IDS } from '../src/shared/species/index.js';
import { RIGS } from '../src/renderer/overlay/pets/index.js';
import { BUILT_ACCESSORIES, buildAccessory, dress, wearAnchor } from '../src/renderer/overlay/accessories.js';
import { WARDROBE_ICONS } from '../src/renderer/settings/wardrobe-icons.js';
import { defaultSettings, migrate, sanitizePetInstance, sanitizeSettings, pickIpcWritable, IPC_READONLY_KEYS } from '../src/shared/settings.js';
import { applyPetsAction, parsePetsAction } from '../src/shared/household/pets-actions.js';

const DAY = 86_400_000;
/** noon local time, n days after 2026-01-01 (noon keeps DST shifts inside the same day) */
const day = (n: number) => new Date(2026, 0, 1 + n, 12, 0, 0).getTime();

const NO_EVENTS = { events: [] };
/** a fixed rng (the album's draw is tested in tests/album.test.ts) */
const rng = () => 0.5;

/** Run the keeper's daily step for `days` distinct days, handing over every due gift. */
function live(days: number, w: WardrobeState = defaultWardrobe()): WardrobeState {
  for (let n = 0; n < days; n++) {
    w = recordActiveDay(w, day(n));
    for (let g = nextGift(w, NO_EVENTS, rng); g; g = nextGift(w, NO_EVENTS, rng)) w = markFound(w, g.item.id);
  }
  return w;
}

describe('wardrobe catalogue', () => {
  it('has at least 12 found items, a 3-item supporter set, unique ids and three slots', () => {
    expect(FOUND_ACCESSORIES.length).toBeGreaterThanOrEqual(12);
    expect(SUPPORTER_ACCESSORIES).toHaveLength(3);
    expect(new Set(ACCESSORY_IDS).size).toBe(ACCESSORY_IDS.length);
    for (const a of ACCESSORIES) expect(WEAR_SLOTS).toContain(a.slot);
    for (const slot of WEAR_SLOTS) expect(FOUND_ACCESSORIES.some((a) => a.slot === slot), slot).toBe(true);
  });

  it('every accessory has a mesh builder and a Den icon', () => {
    expect([...BUILT_ACCESSORIES].sort()).toEqual([...ACCESSORY_IDS].sort());
    expect(Object.keys(WARDROBE_ICONS).sort()).toEqual([...ACCESSORY_IDS].sort());
    for (const id of ACCESSORY_IDS) expect(buildAccessory(id)?.children.length, id).toBeGreaterThan(0);
  });
});

describe('unlock scheduling', () => {
  it('counts each local day once; a clock moved backwards never counts twice', () => {
    let w = recordActiveDay(defaultWardrobe(), day(0));
    expect(w.activeDays).toBe(1);
    expect(w.lastActiveDay).toBe(dayKey(day(0)));
    expect(recordActiveDay(w, day(0) + 3_600_000)).toBe(w); // same day: unchanged object
    w = recordActiveDay(w, day(1));
    expect(w.activeDays).toBe(2);
    expect(recordActiveDay(w, day(-5))).toBe(w); // clock went back
    expect(recordActiveDay(w, day(1) - DAY)).toBe(w);
    // a gap of unused days counts as one day of use, not the calendar gap
    expect(recordActiveDay(w, day(30)).activeDays).toBe(3);
  });

  it('first find on day 1 (always the party hat), then one every 3 days of use', () => {
    expect(GIFT_EVERY_DAYS).toBe(3);
    expect(live(0).found).toEqual([]);
    expect(live(1).found).toEqual([FIRST_FIND]);
    expect(live(3).found).toHaveLength(1);
    expect(live(4).found).toHaveLength(2);
    expect(live(7).found).toHaveLength(3);
    expect(live(10).found).toHaveLength(4);
  });

  it('one find at a time, never twice, and they stop when the everyday catalogue runs out', () => {
    const w = recordActiveDay(recordActiveDay(defaultWardrobe(), day(0)), day(1));
    expect(nextGift(w, NO_EVENTS, rng)?.item.id).toBe(FIRST_FIND);
    const after = markFound(w, FIRST_FIND);
    expect(nextGift(after, NO_EVENTS, rng)).toBeNull(); // the same day: nothing more
    const everyday = FOUND_ACCESSORIES.filter((a) => !a.page);
    const all = live(1 + GIFT_EVERY_DAYS * everyday.length + 30);
    expect([...all.found].sort()).toEqual(everyday.map((a) => a.id).sort());
    expect(nextGift(all, NO_EVENTS, rng)).toBeNull();
    expect(daysUntilNextGift(all)).toBeNull();
  });

  it('days until the next find', () => {
    expect(daysUntilNextGift(defaultWardrobe())).toBe(1); // a fresh install: the first find comes once today is counted
    const w1 = live(1);
    expect(daysUntilNextGift(w1)).toBe(3); // next on day 4
    expect(daysUntilNextGift(live(3))).toBe(1);
    expect(daysUntilNextGift(live(4))).toBe(3);
  });

  it('a supporter item never comes from the time schedule', () => {
    const all = live(GIFT_EVERY_DAYS * (FOUND_ACCESSORIES.length + 5));
    for (const a of SUPPORTER_ACCESSORIES) expect(all.found).not.toContain(a.id);
    expect(isWearable(all, SUPPORTER_ACCESSORIES[0].id)).toBe(false);
    expect(isWearable({ ...all, supporter: true }, SUPPORTER_ACCESSORIES[0].id)).toBe(true);
  });

  it('the gift line names the item and is deterministic', () => {
    const a = FOUND_ACCESSORIES[0];
    expect(giftLine(a, 0)).toContain(a.name.toLowerCase());
    expect(giftLine(a, 0)).toBe("I found something for you! A party hat. Look, I'm wearing it.");
    expect(giftLine(a, 5)).toBe(giftLine(a, 1));
    expect(giftLine(a, -1)).toBeTruthy();
  });
});

describe('sanitising', () => {
  it('wardrobe state: drops unknown, duplicate and supporter ids, clamps days, keeps a valid day', () => {
    expect(sanitizeWardrobe(undefined)).toEqual(defaultWardrobe());
    expect(sanitizeWardrobe('x')).toEqual(defaultWardrobe());
    const w = sanitizeWardrobe({ found: ['party-hat', 'party-hat', 'nope', 7, 'golden-bow', 'scarf'], activeDays: 12.7, lastActiveDay: '2026-12-04', supporter: true, extra: 1 });
    // (an old save: the album's schedule fields are filled in by the migration; tests/album.test.ts)
    expect(w).toMatchObject({ found: ['party-hat', 'scarf'], activeDays: 12, lastActiveDay: '2026-12-04', supporter: true });
    expect(sanitizeWardrobe({ activeDays: -4, lastActiveDay: 'yesterday', supporter: 'yes' })).toEqual(defaultWardrobe());
    expect(sanitizeWardrobe({ activeDays: Infinity }).activeDays).toBe(0);
  });

  it('wear: known ids in their own slot only', () => {
    expect(sanitizeWear({ head: 'party-hat', face: 'sunglasses', neck: 'scarf' })).toEqual({ head: 'party-hat', face: 'sunglasses', neck: 'scarf' });
    expect(sanitizeWear({ head: 'scarf', face: 'nope', neck: 3, tail: 'bow' })).toEqual({});
    expect(sanitizeWear(null)).toEqual({});
    expect(sanitizeWear(['party-hat'])).toEqual({});
  });

  it('effective wear hides what is not found and supporter items without the tick', () => {
    const w: WardrobeState = { ...defaultWardrobe(), found: ['party-hat'] };
    expect(effectiveWear({ head: 'party-hat', neck: 'scarf' }, w)).toEqual({ head: 'party-hat' });
    expect(effectiveWear({ head: 'golden-bow' }, w)).toEqual({});
    expect(effectiveWear({ head: 'golden-bow' }, { ...w, supporter: true })).toEqual({ head: 'golden-bow' });
    expect(effectiveWear(undefined, w)).toEqual({});
  });

  it('equip replaces the slot, unequip clears it', () => {
    expect(equip({ head: 'party-hat' }, 'beanie')).toEqual({ head: 'beanie' });
    expect(equip({ head: 'party-hat' }, 'scarf')).toEqual({ head: 'party-hat', neck: 'scarf' });
    expect(equip({}, 'nope')).toEqual({});
    expect(unequip({ head: 'party-hat', neck: 'scarf' }, 'head')).toEqual({ neck: 'scarf' });
  });

  it('settings: missing wardrobe falls back to the default; per-pet wear is sanitised and absent when bare', () => {
    expect(defaultSettings().wardrobe).toEqual(defaultWardrobe());
    const s = sanitizeSettings({ wardrobe: { found: ['bow', 'zzz'], activeDays: 5 } });
    expect(s.wardrobe.found).toEqual(['bow']);
    expect(sanitizeSettings({}).wardrobe).toEqual(defaultWardrobe());
    const m = migrate({ version: 9, pets: [{ id: 'p_000000', species: 'cat', color: null, name: '', size: null, position: null, addedAt: 0, wear: { head: 'bow', neck: 'party-hat' } }] });
    expect(m.pets[0].wear).toEqual({ head: 'bow' });
    const bare = sanitizePetInstance({ id: 'p_000000', species: 'cat', wear: { head: 'nope' } });
    expect(bare && 'wear' in bare).toBe(false);
  });

  it('the wardrobe is main-owned: the Den cannot write it through settings:set', () => {
    expect(IPC_READONLY_KEYS).toContain('wardrobe');
    expect(pickIpcWritable({ wardrobe: { found: ['wizard-hat'] }, sounds: false })).toEqual({ sounds: false });
  });
});

describe('pets:update wear', () => {
  const base = () => {
    const s = defaultSettings();
    return { ...s, wardrobe: { ...s.wardrobe, found: ['party-hat', 'scarf'] } };
  };
  const rng = () => 0.5;

  it('equips found items and clears with an empty outfit', () => {
    const r = applyPetsAction(base(), { type: 'update', id: 'p_000000', wear: { head: 'party-hat', neck: 'scarf' } }, 0, rng);
    expect(r.ok && r.settings.pets[0].wear).toEqual({ head: 'party-hat', neck: 'scarf' });
    const s2 = r.ok ? r.settings : base();
    const r2 = applyPetsAction({ ...s2, wardrobe: base().wardrobe }, { type: 'update', id: 'p_000000', wear: {} }, 0, rng);
    expect(r2.ok && 'wear' in r2.settings.pets[0]).toBe(false);
  });

  it('rejects not-found, wrong-slot and unknown items, and supporter items without the tick', () => {
    for (const wear of [{ head: 'wizard-hat' }, { neck: 'party-hat' }, { head: 'nope' }, { head: 'golden-bow' }]) {
      expect(applyPetsAction(base(), { type: 'update', id: 'p_000000', wear }, 0, rng).ok, JSON.stringify(wear)).toBe(false);
    }
    const sup = { ...base(), wardrobe: { ...base().wardrobe, supporter: true } };
    expect(applyPetsAction(sup, { type: 'update', id: 'p_000000', wear: { head: 'golden-bow' } }, 0, rng).ok).toBe(true);
  });

  it('parses the IPC payload: an object or nothing', () => {
    expect(parsePetsAction('pets:update', { id: 'p_000000', wear: { head: 'bow' } })).toEqual({ type: 'update', id: 'p_000000', wear: { head: 'bow' } });
    expect(parsePetsAction('pets:update', { id: 'p_000000', wear: 'bow' })).toBeNull();
    expect(parsePetsAction('pets:update', { id: 'p_000000', wear: null })).toBeNull();
  });
});

describe('anchor table coverage', () => {
  it('the fit table covers exactly the built-in species, and they are the rigs', () => {
    expect(Object.keys(SLOT_ANCHORS).sort()).toEqual([...SPECIES_IDS].sort());
    expect(RIGS.map((r) => r.id).sort()).toEqual([...SPECIES_IDS].sort());
  });

  it('every species × slot has an explicit anchor row', () => {
    for (const species of SPECIES_IDS) for (const slot of WEAR_SLOTS) expect(SLOT_ANCHORS[species]?.[slot], `${species}.${slot}`).toBeDefined();
  });

  it('every species × accessory has a sane fit', () => {
    const fits = allFits();
    expect(fits).toHaveLength(SPECIES_IDS.length * ACCESSORIES.length);
    for (const { species, accessory, fit } of fits) {
      const k = `${species} × ${accessory}`;
      expect(fit, k).not.toBeNull();
      for (const v of [fit!.x, fit!.y, fit!.z, fit!.s, fit!.sx ?? 1, fit!.rx ?? 0]) expect(Number.isFinite(v), k).toBe(true);
      expect(fit!.s, k).toBeGreaterThan(0.4);
      expect(fit!.s * (fit!.sx ?? 1), k).toBeLessThan(2.5);
      expect(Math.abs(fit!.rx ?? 0), k).toBeLessThan(Math.PI / 2);
    }
    expect(accessoryFit('nope', 'party-hat')).toBeNull();
    expect(accessoryFit('cat', 'nope')).toBeNull();
  });

  it('every rig exposes a head anchor and wears a full outfit under it, replaced cleanly', () => {
    for (const def of RIGS) {
      const rig = def.create();
      const anchor = wearAnchor(rig);
      expect(anchor, def.id).toBeTruthy();
      let root: typeof anchor = anchor;
      while (root && root.parent) root = root.parent;
      expect(root, `${def.id}: anchor is inside the rig (follows its squash)`).toBe(rig.root);
      dress(rig, def.id, { head: 'party-hat', face: 'sunglasses', neck: 'scarf' });
      const worn = anchor!.getObjectByName('perch-wear');
      expect(worn?.children.map((c) => c.name).sort(), def.id).toEqual(['wear:party-hat', 'wear:scarf', 'wear:sunglasses']);
      dress(rig, def.id, { head: 'beanie' });
      expect(anchor!.getObjectByName('perch-wear')?.children.map((c) => c.name), def.id).toEqual(['wear:beanie']);
      dress(rig, def.id, {});
      expect(anchor!.getObjectByName('perch-wear'), def.id).toBeUndefined();
      rig.dispose();
    }
  });
});
