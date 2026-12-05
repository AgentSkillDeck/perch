/**
 * Coats and markings (src/shared/coat.ts, src/renderer/overlay/pets/coat.ts): the cat coats, the long-hair switch, the
 * markings painter's data (add, undo, rubber, the cap), a photo twin's starting coat, and the rest-pose bake the
 * painter picks through.
 */
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import {
  addPatch,
  BRUSH_COLOURS,
  CAT_COATS,
  coatFromColours,
  COAT_PATTERNS,
  COAT_SPECIES,
  erasePatches,
  MAX_PATCHES,
  PATCH_R_MAX,
  PATCH_R_MIN,
  PATTERN_INDEX,
  sanitizeCoat,
  sanitizePatch,
  undoPatch,
  type CoatPatch,
} from '../src/shared/coat.js';
import { requireSpecies } from '../src/shared/species/index.js';
import { PET_COLORS } from '../src/shared/pet-colors.js';
import { defaultSettings, sanitizePetInstance, type Settings } from '../src/shared/settings.js';
import { applyPetsAction, parseAdoptRequest, parsePetsAction } from '../src/shared/household/pets-actions.js';
import { getRig } from '../src/renderer/overlay/pets/index.js';
import { idlePose } from '../src/renderer/overlay/pets/types.js';
import { restPointOf } from '../src/renderer/overlay/pets/coat.js';

const patch = (x: number, c = '#f8f4ec', r = 0.1): CoatPatch => ({ p: [x, 0.5, 0.2], r, c: c as CoatPatch['c'] });

describe('cat coats', () => {
  it('offers the eight-plus coats asked for, each a real pattern and a real cat colour', () => {
    expect(CAT_COATS.map((c) => c.id)).toEqual(['tabby', 'mackerel', 'tortie', 'tuxedo', 'calico', 'colourpoint', 'ginger', 'black', 'grey']);
    const catColours = new Set(requireSpecies('cat').colors.map((c) => c.id));
    for (const c of CAT_COATS) {
      expect(COAT_PATTERNS).toContain(c.pattern);
      expect(PATTERN_INDEX[c.pattern]).toBeGreaterThan(0);
      expect(catColours.has(c.color), `${c.id} → ${c.color}`).toBe(true);
      expect(c.blurb.length).toBeGreaterThan(4);
    }
    // the coat colours have swatches in the Den too
    const swatches = new Set(PET_COLORS.cat.map((c) => c.id));
    for (const c of CAT_COATS) expect(swatches.has(c.color), c.color).toBe(true);
  });

  it('pattern shader ids are unique and 0 is left for the rig’s own look', () => {
    const ids = Object.values(PATTERN_INDEX);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).not.toContain(0);
  });

  it('cats and every dog can wear markings; brush colours are proper hex', () => {
    for (const s of ['cat', 'dog', 'retriever', 'doodle']) expect(COAT_SPECIES.has(s)).toBe(true);
    expect(BRUSH_COLOURS.length).toBeGreaterThanOrEqual(4);
    for (const b of BRUSH_COLOURS) expect(b.hex).toMatch(/^#[0-9a-f]{6}$/);
  });
});

describe('sanitising a coat', () => {
  it('keeps a good coat and drops the empty one', () => {
    expect(sanitizeCoat({ coat: 'tuxedo', longHair: true, patches: [patch(0.1)] })).toEqual({ coat: 'tuxedo', longHair: true, patches: [patch(0.1)] });
    expect(sanitizeCoat({})).toBeNull();
    expect(sanitizeCoat({ coat: 'leopard' })).toBeNull();
    expect(sanitizeCoat({ longHair: 'yes' })).toBeNull();
    expect(sanitizeCoat(null)).toBeNull();
    expect(sanitizeCoat([1])).toBeNull();
  });

  it('rejects bad patches and clamps the radius', () => {
    expect(sanitizePatch({ p: [0, 0], r: 0.1, c: '#ffffff' })).toBeNull();
    expect(sanitizePatch({ p: [0, Number.NaN, 0], r: 0.1, c: '#ffffff' })).toBeNull();
    expect(sanitizePatch({ p: [0, 9, 0], r: 0.1, c: '#ffffff' })).toBeNull();
    expect(sanitizePatch({ p: [0, 0, 0], r: 0.1, c: 'red; drop' })).toBeNull();
    expect(sanitizePatch({ p: [0, 0, 0], r: 5, c: '#ffffff' })!.r).toBe(PATCH_R_MAX);
    expect(sanitizePatch({ p: [0, 0, 0], r: 0, c: '#ffffff' })!.r).toBe(PATCH_R_MIN);
  });

  it('keeps the newest patches past the cap', () => {
    const many = Array.from({ length: MAX_PATCHES + 5 }, (_, i) => patch(i / 100));
    const c = sanitizeCoat({ patches: many })!;
    expect(c.patches).toHaveLength(MAX_PATCHES);
    expect(c.patches![MAX_PATCHES - 1]).toEqual(many[many.length - 1]);
  });
});

describe('the markings painter', () => {
  it('paints, undoes and rubs out', () => {
    let c = addPatch(null, patch(0.1));
    c = addPatch(c, patch(0.4, '#2b2728'));
    expect(c.patches).toHaveLength(2);
    const once = undoPatch(c)!;
    expect(once.patches).toEqual([patch(0.1)]);
    // undo all the way: nothing left to say
    expect(undoPatch(once)).toBeNull();
    // undo on nothing is harmless
    expect(undoPatch(null)).toBeNull();
    // the rubber takes the patch near the brush and leaves the far one
    const rubbed = erasePatches(c, [0.1, 0.5, 0.2], 0.05)!;
    expect(rubbed.patches).toEqual([patch(0.4, '#2b2728')]);
  });

  it('undo keeps the coat and long hair', () => {
    const c = addPatch({ coat: 'calico', longHair: true }, patch(0));
    expect(undoPatch(c)).toEqual({ coat: 'calico', longHair: true });
  });

  it('adding past the cap drops the oldest', () => {
    let c = null as ReturnType<typeof addPatch> | null;
    for (let i = 0; i <= MAX_PATCHES; i++) c = addPatch(c, patch(i / 100));
    expect(c!.patches).toHaveLength(MAX_PATCHES);
    expect(c!.patches![0].p[0]).toBe(0.01);
  });
});

describe('a photo twin’s starting coat', () => {
  it('reads the usual coats from photo colours', () => {
    expect(coatFromColours({ body: '#1f1d1e', belly: '#f6f4f0' })).toBe('tuxedo');
    expect(coatFromColours({ body: '#f4f1ea', markings: '#d9802f' })).toBe('calico');
    expect(coatFromColours({ body: '#26201d', markings: '#c9742d' })).toBe('tortie');
    expect(coatFromColours({ body: '#26201d', markings: '#c9742d', belly: '#f6f4f0' })).toBe('calico');
    expect(coatFromColours({ body: '#efe3cf', markings: '#4a3a30' })).toBe('colourpoint');
    expect(coatFromColours({ body: '#de8a3e' })).toBe('ginger');
    expect(coatFromColours({ body: '#9a9a9c', markings: '#4f4f52' })).toBe('mackerel');
    expect(coatFromColours({ body: '#9a7a58', markings: '#4a3524' })).toBe('tabby');
    expect(coatFromColours({ body: '#1c1b1d' })).toBe('black');
    expect(coatFromColours({ body: '#8d9196' })).toBe('grey');
  });

  it('always lands on a coat the Den offers', () => {
    const ids = new Set(CAT_COATS.map((c) => c.id));
    for (let i = 0; i < 200; i++) {
      const h = () => `#${Math.floor(Math.random() * 0xffffff).toString(16).padStart(6, '0')}`;
      expect(ids.has(coatFromColours({ body: h(), belly: h(), markings: h() }))).toBe(true);
    }
  });

  it('an adopt request carries the starting coat; a junk one is cleaned', () => {
    const base = { target: 'new', species: 'cat', name: 'Pepper', color: { custom: { body: '#1f1d1e', belly: '#f6f4f0' } }, profile: null };
    expect(parseAdoptRequest({ ...base, coat: { coat: 'tuxedo' } })?.coat).toEqual({ coat: 'tuxedo' });
    expect(parseAdoptRequest({ ...base, coat: { coat: 'leopard' } })?.coat).toBeNull();
    expect(parseAdoptRequest(base)?.coat).toBeUndefined();
  });
});

describe('saving a coat on a pet', () => {
  const pet = { id: 'p_aaaaaa', species: 'cat', color: null, name: 'Mochi', size: null, position: null, addedAt: 1 };
  const base = (): Settings => {
    const s = defaultSettings();
    return { ...s, pets: [{ ...s.pets[0], id: 'p_aaaaaa', species: 'cat', addedAt: 1 }] };
  };

  it('survives the settings round trip and cleans junk', () => {
    expect(sanitizePetInstance({ ...pet, coat: { coat: 'tortie', patches: [patch(0.2)] } })?.coat).toEqual({ coat: 'tortie', patches: [patch(0.2)] });
    expect(sanitizePetInstance({ ...pet, coat: { coat: 'nope' } })?.coat).toBeUndefined();
    // an old pet with no coat looks as it always did
    expect(sanitizePetInstance(pet)?.coat).toBeUndefined();
  });

  it('the Den’s update sets and clears it', () => {
    const a = parsePetsAction('pets:update', { id: 'p_aaaaaa', coat: { coat: 'calico', longHair: true } })!;
    const r = applyPetsAction(base(), a, 2, Math.random);
    expect(r.ok && r.settings.pets[0].coat).toEqual({ coat: 'calico', longHair: true });
    const s1 = r.ok ? r.settings : base();
    const r2 = applyPetsAction(s1, parsePetsAction('pets:update', { id: 'p_aaaaaa', coat: null })!, 3, Math.random);
    expect(r2.ok && r2.settings.pets[0].coat).toBeUndefined();
    expect(parsePetsAction('pets:update', { id: 'p_aaaaaa', coat: 'tabby' })).toBeNull();
  });
});

describe('the rig side', () => {
  it('long hair adds a ruff and a plumed tail to the cat, and takes them off again', () => {
    const rig = getRig('cat')!.create();
    const visible = () => {
      let n = 0;
      rig.root.traverse((o) => {
        if ((o as THREE.Mesh).isMesh && o.visible) n++;
      });
      return n;
    };
    const short = visible();
    rig.setCoat!({ longHair: true });
    expect(visible()).toBeGreaterThan(short);
    rig.setCoat!(null);
    expect(visible()).toBe(short);
    rig.dispose();
  });

  for (const id of ['cat', 'dog', 'retriever', 'doodle']) {
    it(`${id}: fur carries its rest pose, and a hit on the posed pet maps back to it`, () => {
      const rig = getRig(id)!.create();
      expect(rig.setCoat).toBeTypeOf('function');
      const coated: THREE.Mesh[] = [];
      rig.root.traverse((o) => {
        const m = o as THREE.Mesh;
        if (m.isMesh && (m.material as THREE.Material).userData?.perchCoat) coated.push(m);
      });
      expect(coated.length).toBeGreaterThan(3);
      for (const m of coated) expect(m.geometry.getAttribute('aRest')?.itemSize).toBe(4);
      // pose it (walking moves the legs and the body), then pick a vertex of a coat mesh as if the brush hit it
      for (let i = 0; i < 12; i++) rig.update({ ...idlePose(), anim: 'walk', t: i / 30, time: i / 30, facing: 1 }, 1 / 30);
      rig.root.updateMatrixWorld(true);
      const mesh = coated[Math.floor(coated.length / 2)];
      const pos = mesh.geometry.getAttribute('position') as THREE.BufferAttribute;
      const rest = mesh.geometry.getAttribute('aRest') as THREE.BufferAttribute;
      const world = new THREE.Vector3().fromBufferAttribute(pos, 0).applyMatrix4(mesh.matrixWorld);
      const back = restPointOf(mesh, world)!;
      expect(back.x).toBeCloseTo(rest.getX(0), 3);
      expect(back.y).toBeCloseTo(rest.getY(0), 3);
      expect(back.z).toBeCloseTo(rest.getZ(0), 3);
      // painting doesn't throw and the coat clears
      rig.setCoat!({ patches: [{ p: [back.x, back.y, back.z], r: 0.1, c: '#f8f4ec' }] });
      rig.setCoat!(null);
      rig.dispose();
    });
  }
});
