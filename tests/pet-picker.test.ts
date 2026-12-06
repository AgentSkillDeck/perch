/**
 * The menu's "Change into" grid (src/shared/pet-picker.ts) lists every built-in pet from the one registry. A cap of
 * 10 once hid Banjo the kangaroo, the 11th pet; the lyrebird is the 12th, then the retriever, the doodle and the cockatoo (15th).
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { PetController } from '../src/main/pet-controller.js';
import { PET_ORDER, PROCEDURAL_MODELS } from '../src/shared/pet-format.js';
import { pickerPacks } from '../src/shared/pet-picker.js';
import { SPECIES_IDS } from '../src/shared/species/index.js';

const ROOT = join(__dirname, '..');
const PETS = join(ROOT, 'resources', 'pets');
const PORTRAITS = join(ROOT, 'docs', 'screenshots', 'pets');

interface Manifest {
  id: string;
  type: string;
  model?: string;
  name: string;
}
const builtIns = readdirSync(PETS)
  .filter((d) => existsSync(join(PETS, d, 'pet.json')))
  .map((d) => ({ manifest: JSON.parse(readFileSync(join(PETS, d, 'pet.json'), 'utf8')) as Manifest, builtIn: true }));
const speciesOf = (m: Manifest) => (m.type === 'procedural' ? (m.model ?? m.id) : m.id);
/** the same rule as PackManager.portraitUrl: a portrait png for the species */
const hasPortrait = (p: { manifest: Manifest }) => existsSync(join(PORTRAITS, `${speciesOf(p.manifest)}.png`));

describe('the Change into picker', () => {
  it('the registry order names every procedural pet and every species', () => {
    expect([...PET_ORDER].sort()).toEqual([...PROCEDURAL_MODELS].sort());
    expect([...PET_ORDER].sort()).toEqual([...SPECIES_IDS].sort());
  });

  it('every built-in procedural pet has a pack and a round portrait', () => {
    for (const id of PROCEDURAL_MODELS) {
      expect(builtIns.some((p) => p.manifest.type === 'procedural' && speciesOf(p.manifest) === id), `${id} pack`).toBe(true);
      expect(existsSync(join(PORTRAITS, `${id}.png`)), `${id} portrait`).toBe(true);
    }
  });

  it('shows every built-in pet, whichever pet is current, in the registry order', () => {
    for (const current of ['cat', 'kangaroo', 'pixel-cat']) {
      const ids = pickerPacks(builtIns, current, hasPortrait).map((p) => p.manifest.id);
      for (const id of PROCEDURAL_MODELS) expect(ids, `${id} with ${current} current`).toContain(id);
      expect(ids.indexOf('kangaroo')).toBeGreaterThanOrEqual(10);
    }
    const ids = pickerPacks(builtIns, 'cat', hasPortrait).map((p) => p.manifest.id);
    expect(ids.slice(0, PET_ORDER.length)).toEqual([...PET_ORDER]);
  });

  it('has no cap: twelve and more pets all show', () => {
    const many = Array.from({ length: 16 }, (_, i) => ({ manifest: { id: `pet${i}` }, builtIn: true }));
    expect(pickerPacks(many, 'pet0', () => true)).toHaveLength(16);
  });

  it('the current pet shows even without a portrait; other sprite pets do not', () => {
    const ids = pickerPacks(builtIns, 'pixel-cat', hasPortrait).map((p) => p.manifest.id);
    expect(ids).toContain('pixel-cat');
    expect(ids).not.toContain('pixel-duck');
  });
});

describe('a pet chosen from the picker keeps its own voice', () => {
  /** the real sound path (playSoundOf → overlay:sfx) on a bare controller holding the built-in pack's manifest */
  function tapSound(id: string): string[] {
    const sent: string[] = [];
    const settings = { sounds: true, dndUntil: null, quietHours: { enabled: false, start: '22:00', end: '08:00' }, reducedMotion: 'off', streamerMode: false };
    const pc = Object.create(PetController.prototype) as Record<string, unknown>;
    Object.assign(pc, {
      store: { get: () => settings },
      pack: { manifest: builtIns.find((p) => p.manifest.id === id)!.manifest },
      overlays: { sendToPetDisplay: (_d: number, ch: string, msg: string) => ch === 'overlay:sfx' && sent.push(msg) },
      hh: null, shy: null, guest: null, state: { displayId: 1, mode: 'idle', behaviour: null }, lastSfxAt: 0, queuedVocal: null,
    });
    vi.useFakeTimers();
    (pc.playSoundOf as (k: string, now: number, h: number) => void)('tap', Date.now(), 0);
    vi.advanceTimersByTime(3000);
    vi.useRealTimers();
    return sent;
  }

  it('Banjo the kangaroo still clucks (his synth voice, no borrowed clip)', () => {
    expect(tapSound('kangaroo')).toEqual(['roo-click']);
  });
});
