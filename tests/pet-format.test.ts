import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { checkSheetFits, petBox, readPngSize, resolveAnimation, resolveClip, validateManifest } from '../src/shared/pet-format.js';

const good = () => ({
  format: 1,
  id: 'pixel-cat',
  name: 'Pixel Cat',
  author: 'you',
  sheet: 'sheet.png',
  frameWidth: 64,
  frameHeight: 64,
  scale: 1,
  animations: {
    idle: { row: 0, frames: 4, fps: 6 },
    walk: { row: 1, frames: 6, fps: 10 },
  },
  quips: ['meow', ' feed me '],
});

describe('validateManifest', () => {
  it('accepts the documented example and normalises quips', () => {
    const r = validateManifest(good());
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.manifest.id).toBe('pixel-cat');
      expect(r.manifest.quips).toEqual(['meow', 'feed me']);
      expect(r.manifest.scale).toBe(1);
    }
  });

  it('defaults scale to 1 and quips to []', () => {
    const m = good() as Record<string, unknown>;
    delete m.scale;
    delete m.quips;
    const r = validateManifest(m);
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.manifest.scale).toBe(1);
      expect(r.manifest.quips).toEqual([]);
    }
  });

  it('rejects non-objects', () => {
    expect(validateManifest(null).ok).toBe(false);
    expect(validateManifest('x').ok).toBe(false);
    expect(validateManifest([]).ok).toBe(false);
  });

  it('requires format 1', () => {
    const r = validateManifest({ ...good(), format: 2 });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors.join()).toMatch(/"format" must be 1/);
  });

  it('rejects bad ids', () => {
    for (const id of ['', 'Pixel Cat', '../x', 'a/b', 'UPPER', '-lead']) {
      const r = validateManifest({ ...good(), id });
      expect(r.ok, id).toBe(false);
    }
  });

  it('rejects sheet paths and wrong extensions', () => {
    for (const sheet of ['../sheet.png', 'sub/sheet.png', 'sheet.gif', '.hidden.png', 'C:\\x.png']) {
      const r = validateManifest({ ...good(), sheet });
      expect(r.ok, sheet).toBe(false);
    }
    expect(validateManifest({ ...good(), sheet: 'Sheet.WEBP' }).ok).toBe(true);
  });

  it('requires idle and walk', () => {
    const r = validateManifest({ ...good(), animations: { idle: { row: 0, frames: 1, fps: 1 } } });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors).toContain('animations.walk is required');
  });

  it('reports every animation problem with a readable message', () => {
    const r = validateManifest({
      ...good(),
      animations: { idle: { row: -1, frames: 0, fps: 999 }, walk: 'nope' },
    });
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.errors.some((e) => e.startsWith('animations.idle:') && e.includes('row') && e.includes('frames') && e.includes('fps'))).toBe(true);
      expect(r.errors.some((e) => e.startsWith('animations.walk must be an object'))).toBe(true);
    }
  });

  it('checks frame sizes', () => {
    expect(validateManifest({ ...good(), frameWidth: 4 }).ok).toBe(false);
    expect(validateManifest({ ...good(), frameHeight: 64.5 }).ok).toBe(false);
    expect(validateManifest({ ...good(), frameHeight: 2048 }).ok).toBe(false);
  });

  it('rejects non-string quips', () => {
    expect(validateManifest({ ...good(), quips: ['ok', 3] }).ok).toBe(false);
  });
});

describe('checkSheetFits', () => {
  it('passes when rows and frames fit', () => {
    const r = validateManifest(good());
    if (!r.ok) throw new Error('bad fixture');
    expect(checkSheetFits(r.manifest, 384, 512)).toEqual([]);
  });
  it('fails when a row or frame count exceeds the sheet', () => {
    const r = validateManifest(good());
    if (!r.ok) throw new Error('bad fixture');
    const errs = checkSheetFits(r.manifest, 256, 64);
    expect(errs.length).toBe(2);
    expect(errs.join()).toMatch(/row 1 is past/);
    expect(errs.join()).toMatch(/6 frames do not fit in 4 columns/);
  });
  it('fails when the sheet is smaller than one frame', () => {
    const r = validateManifest(good());
    if (!r.ok) throw new Error('bad fixture');
    expect(checkSheetFits(r.manifest, 32, 32).length).toBe(1);
  });
});

describe('resolveAnimation', () => {
  const m = { animations: { idle: { row: 0, frames: 1, fps: 1 }, walk: { row: 1, frames: 1, fps: 1 } } };
  it('falls back run → walk, others → idle', () => {
    expect(resolveAnimation(m, 'walk')).toBe('walk');
    expect(resolveAnimation(m, 'run')).toBe('walk');
    expect(resolveAnimation(m, 'sleep')).toBe('idle');
    expect(resolveAnimation(m, 'nonsense')).toBe('idle');
  });
});

describe('3D pack types', () => {
  it('accepts a procedural pack and reports its box', () => {
    const r = validateManifest({ format: 1, id: 'cat', name: 'Mochi', type: 'procedural', model: 'cat', width: 110, height: 110 });
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.manifest.type).toBe('procedural');
      expect(petBox(r.manifest)).toEqual({ width: 110, height: 110 });
      expect(checkSheetFits(r.manifest, 1, 1)).toEqual([]);
    }
  });
  it('rejects unknown procedural models and types', () => {
    expect(validateManifest({ format: 1, id: 'x', name: 'x', type: 'procedural', model: 'unicorn' }).ok).toBe(false);
    expect(validateManifest({ format: 1, id: 'x', name: 'x', type: 'hologram', model: 'cat' }).ok).toBe(false);
  });
  it('accepts a glTF pack with idle and walk clips, defaults the box to 96', () => {
    const r = validateManifest({ format: 1, id: 'robo', name: 'Robo', type: 'gltf', model: 'robo.glb', clips: { idle: 'Idle', walk: 'Walk', run: 'Run' }, rotation: { x: 0, y: 90, z: 0 } });
    expect(r.ok, JSON.stringify(r)).toBe(true);
    if (r.ok) {
      expect(petBox(r.manifest)).toEqual({ width: 96, height: 96 });
      expect(resolveClip(r.manifest.clips!, 'run')).toBe('Run');
      expect(resolveClip(r.manifest.clips!, 'sleep')).toBe('Idle');
      expect(resolveClip({ idle: 'I', walk: 'W' }, 'run')).toBe('W');
    }
  });
  it('rejects glTF packs with bad model names or missing clips', () => {
    expect(validateManifest({ format: 1, id: 'x', name: 'x', type: 'gltf', model: '../x.glb', clips: { idle: 'a', walk: 'b' } }).ok).toBe(false);
    expect(validateManifest({ format: 1, id: 'x', name: 'x', type: 'gltf', model: 'x.obj', clips: { idle: 'a', walk: 'b' } }).ok).toBe(false);
    const r = validateManifest({ format: 1, id: 'x', name: 'x', type: 'gltf', model: 'x.glb', clips: { idle: 'a' } });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors).toContain('clips.walk is required');
  });
});

describe('built-in packs and example', () => {
  const root = path.resolve(__dirname, '..');
  for (const dir of ['resources/pets/cat', 'resources/pets/slime', 'resources/pets/dog', 'resources/pets/dragon', 'resources/pets/duck', 'resources/pets/penguin', 'resources/pets/frog']) {
    it(`${dir} is a valid procedural 3D pack`, () => {
      const json = JSON.parse(readFileSync(path.join(root, dir, 'pet.json'), 'utf8'));
      const r = validateManifest(json);
      expect(r.ok, JSON.stringify(r)).toBe(true);
      if (r.ok) expect(r.manifest.type).toBe('procedural');
    });
  }
  for (const dir of ['resources/pets/pixel-cat', 'resources/pets/pixel-slime', 'resources/pets/pixel-duck', 'examples/my-first-pet']) {
    it(`${dir} validates and its sheet fits`, () => {
      const json = JSON.parse(readFileSync(path.join(root, dir, 'pet.json'), 'utf8'));
      const r = validateManifest(json);
      expect(r.ok, JSON.stringify(r)).toBe(true);
      if (!r.ok) return;
      const png = new Uint8Array(readFileSync(path.join(root, dir, r.manifest.sheet!)));
      const size = readPngSize(png);
      expect(size).not.toBeNull();
      expect(checkSheetFits(r.manifest, size!.width, size!.height)).toEqual([]);
    });
  }
  it('readPngSize rejects non-PNG bytes', () => {
    expect(readPngSize(new Uint8Array(100))).toBeNull();
  });
});
