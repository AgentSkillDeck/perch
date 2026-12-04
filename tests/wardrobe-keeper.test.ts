import { describe, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({ dialog: { showMessageBox: vi.fn() }, shell: { openExternal: vi.fn() } }));

import { WardrobeKeeper } from '../src/main/wardrobe.js';
import { defaultSettings, type Settings } from '../src/shared/settings.js';
import { applyPetsAction, type PetsAction } from '../src/shared/household/pets-actions.js';
import { FOUND_ACCESSORIES, getAccessory } from '../src/shared/wardrobe.js';
import { migrate } from '../src/shared/settings.js';
import type { SettingsStore } from '../src/main/settings-store.js';

function fakeStore(init: Settings) {
  let s = init;
  return { get: () => s, update: (p: Partial<Settings>) => (s = { ...s, ...p }) } as unknown as SettingsStore & { get(): Settings };
}

function setup(hold = false) {
  const store = fakeStore(defaultSettings());
  const spoken: string[] = [];
  // (seasonal events are on by default: start in late November, before the festive season)
  let now = new Date(2026, 10, 4, 12).getTime();
  const k = new WardrobeKeeper({
    store,
    holdGifts: () => hold,
    reveal: (_item, line) => spoken.push(line),
    rng: () => 0.5,
    timeZone: () => 'Australia/Brisbane',
    petsAction: (a: PetsAction) => {
      const r = applyPetsAction(store.get(), a, 0, () => 0.5);
      if (r.ok) store.update({ pets: r.settings.pets });
      return r;
    },
    now: () => now,
  });
  return { store, spoken, k, advance: (days: number) => (now += days * 86_400_000) };
}

describe('WardrobeKeeper', () => {
  it('day 1: the lead finds the first item, wears it and says so', () => {
    const { store, spoken, k } = setup();
    expect(k.check()).toBe(FOUND_ACCESSORIES[0].id);
    k.stop();
    expect(store.get().wardrobe.found).toEqual([FOUND_ACCESSORIES[0].id]);
    expect(store.get().wardrobe.activeDays).toBe(1);
    expect(store.get().pets[0].wear).toEqual({ [FOUND_ACCESSORIES[0].slot]: FOUND_ACCESSORIES[0].id });
    expect(spoken).toHaveLength(1);
    expect(spoken[0]).toContain(FOUND_ACCESSORIES[0].name.toLowerCase());
    expect(k.check()).toBeNull(); // same day: nothing more
    k.stop();
  });

  it('quiet, shy or paused: the day still counts, the gift waits', () => {
    const { store, spoken, k } = setup(true);
    expect(k.check()).toBeNull();
    k.stop();
    expect(store.get().wardrobe.activeDays).toBe(1);
    expect(store.get().wardrobe.found).toEqual([]);
    expect(spoken).toEqual([]);
  });

  it('a supporter item left on after the box is unticked never blocks a gift', () => {
    const { store, k, advance } = setup();
    k.check();
    store.update({ wardrobe: { ...store.get().wardrobe, supporter: true } });
    store.update({ pets: [{ ...store.get().pets[0], wear: { head: 'golden-bow' } }] });
    store.update({ wardrobe: { ...store.get().wardrobe, supporter: false } });
    for (let d = 0; d < 2; d++) {
      advance(1);
      k.check();
    }
    advance(1);
    const id = k.check();
    k.stop();
    expect(id).toBeTruthy();
    expect(id).not.toBe(FOUND_ACCESSORIES[0].id);
    const slot = getAccessory(id)!.slot;
    expect(store.get().pets[0].wear?.[slot]).toBe(id);
    expect(Object.values(store.get().pets[0].wear ?? {})).not.toContain('golden-bow');
  });

  it('the next gift comes on the 4th day of use', () => {
    const { store, k, advance } = setup();
    k.check();
    for (let d = 0; d < 2; d++) {
      advance(1);
      expect(k.check()).toBeNull();
    }
    advance(1);
    expect(k.check()).toBeTruthy();
    k.stop();
    expect(store.get().wardrobe.found).toHaveLength(2);
  });

  it('in the festive season the Santa hat comes as an extra find, one find a day', () => {
    const { store, spoken, k, advance } = setup();
    k.check(); // day 1: the party hat
    advance(1);
    k.check();
    advance(1);
    k.check();
    advance(28); // day 4 (an everyday find is due) and 4 December: the festive season is on
    expect(k.check()).toBe('santa-hat');
    expect(spoken[1]).toBe('A festive find: a Santa hat! Happy holidays.');
    expect(k.check()).toBeNull(); // the same day: nothing more
    advance(1);
    const id = k.check(); // the everyday find was due: it comes the next day
    k.stop();
    expect(id).toBeTruthy();
    expect(id).not.toBe('santa-hat');
    expect(store.get().wardrobe.sinceRare).toBe(2); // the seasonal extra never moves the pity timer
  });

  it('seasonal events off: no seasonal find, ever', () => {
    const { store, k, advance } = setup();
    store.update({ seasonalEvents: false });
    k.check();
    advance(30);
    for (let d = 0; d < 40; d++) {
      advance(1);
      k.check();
    }
    k.stop();
    expect(store.get().wardrobe.found).not.toContain('santa-hat');
    expect(store.get().wardrobe.found).not.toContain('pumpkin-hat');
  });

  it('an upgrade with all 13 v0.1.1 items: they all stay, one new find comes at once, then the usual pace', () => {
    const { store, spoken, k, advance } = setup();
    const old13 = FOUND_ACCESSORIES.slice(0, 13).map((a) => a.id);
    // a v0.1.1 save, as written to disk (no album fields), on day 60
    const s = migrate({ ...JSON.parse(JSON.stringify(store.get())), wardrobe: { found: old13, activeDays: 59, lastActiveDay: '2026-11-03', supporter: false } });
    store.update({ wardrobe: s.wardrobe });
    expect(store.get().wardrobe.found).toEqual(old13);
    const first = k.check();
    expect(first).toBeTruthy();
    expect(old13).not.toContain(first);
    expect(spoken).toHaveLength(1);
    for (let d = 0; d < 2; d++) {
      advance(1);
      expect(k.check()).toBeNull(); // no flood of new finds
    }
    advance(1);
    expect(k.check()).toBeTruthy();
    k.stop();
    expect(store.get().wardrobe.found.slice(0, 13)).toEqual(old13);
  });
});
