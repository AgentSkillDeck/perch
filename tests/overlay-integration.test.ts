import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { capFps, effectiveQuality } from '../src/shared/power.js';
import { derivePalette } from '../src/shared/pet-palette.js';
import { BEHAVIOUR_LOOP, DOG_PANT_CLIP, PETTING_LOOP } from '../src/shared/sound-map.js';

const overlay = readFileSync(join(process.cwd(), 'src/renderer/overlay/main.ts'), 'utf8');
const manifest = JSON.parse(readFileSync(join(process.cwd(), 'resources/sounds/manifest.json'), 'utf8')) as Record<string, Record<string, unknown>>;

describe('overlay applies the power profile (merge of feat/perf-main)', () => {
  it('caps the render tiers and renders with the effective quality, never writing it back', () => {
    expect(overlay).toMatch(/return capFps\(fps, config\?\.powerProfile\)/);
    expect(overlay).toMatch(/new Pet3D\(pet3dCanvas, quality\)/);
    expect(overlay).not.toMatch(/quality:\s*['"]low['"]/); // no settings write of the override
    expect(capFps(30, 'low')).toBe(10);
    expect(capFps(30, 'battery')).toBe(20);
    expect(capFps(0, 'low')).toBe(0);
    expect(capFps(30, undefined)).toBe(30);
    expect(effectiveQuality('high', 'battery')).toBe('low');
    expect(effectiveQuality('high', 'normal')).toBe('high');
  });
});

describe('overlay audio uses only the shared, idle-closing context', () => {
  it('has no fallback AudioContext of its own', () => {
    expect(overlay).not.toMatch(/new AudioContext/);
    expect(overlay).not.toMatch(/fallbackAudio/);
  });

  it('every long-running sound (purr, tooth purr, wheel, pant) is a manifest clip, so ClipPlayer tracks it', () => {
    const loops = [...Object.values(PETTING_LOOP), ...Object.values(BEHAVIOUR_LOOP).flatMap((m) => Object.values(m)), DOG_PANT_CLIP];
    expect(loops.length).toBeGreaterThanOrEqual(4);
    for (const key of loops) {
      const [sp, id] = key.split('/');
      expect(manifest[sp]?.[id], key).toBeTruthy();
    }
  });
});

describe('chat sender dot', () => {
  it('uses the custom colour’s derived body colour', () => {
    expect(overlay).toMatch(/derivePalette\(species\(\), choice\.custom\)\.base/);
    expect(derivePalette('cat', { body: '#3366cc' }).base).toMatch(/^#[0-9a-f]{6}$/i);
  });
});

describe('behaviour store without a file (demo mode)', () => {
  it('never writes a stray tmp file into the cwd', async () => {
    const { BehaviourStore } = await import('../src/main/behaviour-store.js');
    const { readdirSync } = await import('node:fs');
    const before = readdirSync(process.cwd()).filter((f) => f.endsWith('.tmp'));
    const b = new BehaviourStore('');
    (b as unknown as { pending: unknown }).pending = { version: 1 };
    b.flushSync();
    expect(readdirSync(process.cwd()).filter((f) => f.endsWith('.tmp'))).toEqual(before);
  });
});

describe('Chromium feature switches (src/main/index.ts)', () => {
  it('appends enable-features and disable-features once each (last call wins in Chromium)', () => {
    const main = readFileSync(join(process.cwd(), 'src/main/index.ts'), 'utf8');
    expect(main.match(/appendSwitch\('enable-features'/g)?.length).toBe(1);
    expect(main.match(/appendSwitch\('disable-features'/g)?.length).toBe(1);
  });
});
