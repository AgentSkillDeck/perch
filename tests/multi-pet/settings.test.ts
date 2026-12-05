import { describe, expect, it } from 'vitest';
import {
  defaultSettings,
  effectiveBreakReminders,
  ensurePets,
  IPC_READONLY_KEYS,
  LEAD_PET_ID,
  MAX_PETS_NOW,
  migrate,
  pickIpcWritable,
  sanitizePets,
  sanitizeSettings,
  SETTINGS_VERSION,
  withLegacyMirrors,
  type PetInstance,
} from '../../src/shared/settings.js';
import { newPetId, pairKey } from '../../src/shared/household/ids.js';
import { mulberry32 } from '../helpers/rng.js';

const pet = (over: Partial<PetInstance> = {}): PetInstance => ({ id: 'p_abc123', species: 'dog', color: null, name: '', size: null, position: null, addedAt: 5, ...over });

describe('multi-pet settings (SPEC §1.5, A.3)', () => {
  it('1. a v6 single-pet file migrates to one dog named Rex in red, position kept', () => {
    const s = migrate({ version: 6, petId: 'dog', petNames: { dog: 'Rex' }, petColors: { dog: 'red' }, petPosition: { x: 400, y: 800, displayId: 1 } });
    expect(s.version).toBe(SETTINGS_VERSION);
    expect(s.pets).toHaveLength(1);
    expect(s.pets[0]).toMatchObject({ id: LEAD_PET_ID, species: 'dog', name: 'Rex', color: 'red', size: null, position: { x: 400, y: 800, displayId: 1 } });
    expect(s.petId).toBe('dog');
  });

  it('2. migration is idempotent (deep equal on a second pass, also through JSON)', () => {
    const once = migrate({ version: 9, petId: 'frog', petNames: { frog: 'Moss' } });
    expect(migrate(once)).toEqual(once);
    expect(migrate(JSON.parse(JSON.stringify(once)))).toEqual(once);
  });

  it('3. a file with pets at an unknown higher version keeps its pets', () => {
    const pets = [pet({ id: 'p_aaaaaa', species: 'cat' }), pet({ id: 'p_bbbbbb', species: 'duck', name: 'Doris' })];
    const s = migrate({ version: 42, petId: 'cat', pets });
    expect(s.pets.map((p) => p.id)).toEqual(['p_aaaaaa', 'p_bbbbbb']);
    expect(s.pets[1].name).toBe('Doris');
  });

  it('4. bad entries dropped, duplicate ids deduped, clamped to the cap; nothing valid falls back to migration', () => {
    const list = [pet({ id: 'nope' }), pet({ id: 'p_aaaaaa', species: 'BAD SPECIES' }), pet({ id: 'p_cccccc' }), pet({ id: 'p_cccccc', species: 'cat' }), pet({ id: 'p_dddddd' }), pet({ id: 'p_eeeeee' })];
    expect(sanitizePets(list, 5).map((p) => p.id)).toEqual(['p_cccccc', 'p_dddddd', 'p_eeeeee']);
    expect(sanitizePets(list, 2).map((p) => p.id)).toEqual(['p_cccccc', 'p_dddddd']);
    const s = migrate({ petId: 'slime', pets: [{ id: 42 }, 'x', null] });
    expect(s.pets).toEqual([expect.objectContaining({ id: LEAD_PET_ID, species: 'slime' })]);
    const five = [1, 2, 3, 4, 5].map((i) => pet({ id: `p_00000${i}` }));
    const capped = migrate({ petId: 'cat', maxPets: 5, pets: five });
    expect(capped.pets).toHaveLength(MAX_PETS_NOW);
    expect(capped.maxPets).toBe(5);
    // a file from v0.1.8 or earlier saved the then-forced 2: it lifts to this build's cap of three
    const old = migrate({ petId: 'cat', maxPets: 2, pets: five.slice(0, 4) });
    expect(old.maxPets).toBe(MAX_PETS_NOW);
    expect(old.pets).toHaveLength(MAX_PETS_NOW);
  });

  it('4b. names, sizes, colours and positions are sanitised per pet', () => {
    const [p] = sanitizePets([{ ...pet(), name: '<b>Rex</b>!!', size: 7, color: { custom: { body: 'nope' } }, position: { x: NaN, y: 1, displayId: 1 } }], 2);
    expect(p.name).toBe('bRexb');
    expect(p.size).toBeNull();
    expect(p.position).toBeNull();
  });

  it('5. petId and petPosition mirror pets[0]; the lead follows a legacy writer', () => {
    const pets = [pet({ id: 'p_aaaaaa', species: 'penguin', position: { x: 1, y: 2, displayId: 9 }, name: 'Mabel' }), pet({ id: 'p_bbbbbb', species: 'cat' })];
    const s = migrate({ pets });
    expect(s.petId).toBe('penguin');
    expect(s.petPosition).toEqual({ x: 1, y: 2, displayId: 9 });
    expect(s.petNames.penguin).toBe('Mabel');
    // an older build moved the pet and changed species (it dropped nothing because pets survived a hand edit)
    const legacy = migrate({ ...s, petId: 'bunny', petPosition: { x: 5, y: 6, displayId: 9 } });
    expect(legacy.pets[0]).toMatchObject({ id: 'p_aaaaaa', species: 'bunny', position: { x: 5, y: 6, displayId: 9 } });
    expect(legacy.pets[1].id).toBe('p_bbbbbb');
  });

  it('6. renderers cannot write pets or petsAway', () => {
    expect(IPC_READONLY_KEYS).toContain('pets');
    expect(IPC_READONLY_KEYS).toContain('petsAway');
    const w = pickIpcWritable({ pets: [pet()], petsAway: [], attention: 'clingy', social: { banter: false } });
    expect('pets' in w).toBe(false);
    expect('petsAway' in w).toBe(false);
    expect(w.attention).toBe('clingy');
    const s = sanitizeSettings(w, defaultSettings());
    expect(s.social).toEqual({ enabled: true, frequency: 'normal', banter: false, roughPlay: true, jealousy: true });
  });

  it('petsAway never repeats a live pet and keeps at most 6', () => {
    const live = pet({ id: 'p_live00' });
    const away = Array.from({ length: 9 }, (_, i) => pet({ id: `p_away0${i}` }));
    const s = migrate({ petId: 'dog', pets: [live], petsAway: [live, ...away] });
    expect(s.petsAway.map((p) => p.id)).toEqual(away.slice(0, 6).map((p) => p.id));
  });

  it('the migrated lead never reuses an id that "Bring back" still holds', () => {
    const s = migrate({ petId: 'cat', petsAway: [pet({ id: LEAD_PET_ID, species: 'dog' })] });
    expect(s.pets[0].id).not.toBe(LEAD_PET_ID);
    expect(s.pets[0].id).toMatch(/^p_[a-z0-9]{6}$/);
    expect(migrate(s)).toEqual(s);
  });

  it('ensurePets on a settings object with no pets key builds the lead from petId', () => {
    const base = { ...defaultSettings(), petId: 'hamster', petNames: { hamster: 'Hazel' } };
    expect(ensurePets(base, {}).pets[0]).toMatchObject({ species: 'hamster', name: 'Hazel' });
  });

  it('newPetId and pairKey', () => {
    const rng = mulberry32(3);
    const taken = new Set<string>();
    for (let i = 0; i < 500; i++) {
      const id = newPetId(rng, taken);
      expect(id).toMatch(/^p_[a-z0-9]{6}$/);
      expect(taken.has(id)).toBe(false);
      taken.add(id);
    }
    expect(newPetId(() => 0, ['p_000000'])).not.toBe('p_000000');
    expect(pairKey('p_b', 'p_a')).toBe('p_a|p_b');
    expect(pairKey('p_a', 'p_b')).toBe(pairKey('p_b', 'p_a'));
  });
});

describe('attention and break reminder settings (design/attention/SPEC.md §0)', () => {
  it('defaults: Normal, break reminders follow the level, 50 min', () => {
    const d = defaultSettings();
    expect(d.attention).toBe('normal');
    expect(d.breakReminders).toBeNull();
    expect(d.stretchIntervalMinutes).toBe(50);
    expect(effectiveBreakReminders(d)).toBe(true);
    expect(effectiveBreakReminders({ ...d, attention: 'chill' })).toBe(false);
    expect(effectiveBreakReminders({ ...d, attention: 'chill', breakReminders: true })).toBe(true);
    expect(effectiveBreakReminders({ ...d, attention: 'clingy', breakReminders: false })).toBe(false);
  });

  it('stretchReminders: true folds into breakReminders: true; false leaves the level in charge', () => {
    expect(migrate({ version: 9, stretchReminders: true, stretchIntervalMinutes: 30 })).toMatchObject({ breakReminders: true, stretchIntervalMinutes: 30 });
    expect(migrate({ version: 9, stretchReminders: false }).breakReminders).toBeNull();
    // an explicit new choice wins over the legacy flag
    expect(migrate({ version: 9, stretchReminders: true, breakReminders: false }).breakReminders).toBe(false);
  });

  it('withLegacyMirrors writes stretchReminders = the effective value (older builds, watch long-session suppression)', () => {
    const d = defaultSettings();
    expect(withLegacyMirrors(d).stretchReminders).toBe(true);
    expect(withLegacyMirrors({ ...d, attention: 'chill' }).stretchReminders).toBe(false);
  });

  it('bad values are rejected', () => {
    const s = sanitizeSettings({ attention: 'needy', breakReminders: 'yes', maxPets: 9 });
    expect(s.attention).toBe('normal');
    expect(s.breakReminders).toBeNull();
    expect(s.maxPets).toBe(MAX_PETS_NOW);
  });
});
