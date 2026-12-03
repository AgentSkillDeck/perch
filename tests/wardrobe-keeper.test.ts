import { describe, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({ dialog: { showMessageBox: vi.fn() }, shell: { openExternal: vi.fn() } }));

import { WardrobeKeeper } from '../src/main/wardrobe.js';
import { defaultSettings, type Settings } from '../src/shared/settings.js';
import { applyPetsAction, type PetsAction } from '../src/shared/household/pets-actions.js';
import { FOUND_ACCESSORIES } from '../src/shared/wardrobe.js';
import type { SettingsStore } from '../src/main/settings-store.js';

function fakeStore(init: Settings) {
  let s = init;
  return { get: () => s, update: (p: Partial<Settings>) => (s = { ...s, ...p }) } as unknown as SettingsStore & { get(): Settings };
}

function setup(hold = false) {
  const store = fakeStore(defaultSettings());
  const spoken: string[] = [];
  let now = new Date(2026, 11, 4, 12).getTime();
  const k = new WardrobeKeeper({
    store,
    holdGifts: () => hold,
    speak: (text) => spoken.push(text),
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
    expect(id).toBe(FOUND_ACCESSORIES[1].id);
    const slot = FOUND_ACCESSORIES[1].slot;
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
    expect(k.check()).toBe(FOUND_ACCESSORIES[1].id);
    k.stop();
    expect(store.get().wardrobe.found).toHaveLength(2);
  });
});
