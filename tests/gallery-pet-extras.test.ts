/**
 * Gallery and imported pets: a pet.json `voice`, hats on glTF pets (perch_hat nodes) and `glow*` materials that
 * brighten at night or in dark mode (src/shared/gltf-extras.ts, docs/PET_FORMAT.md "Extras inside the model").
 */
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { PACK_VOICES, packVoiceFor, validateManifest } from '../src/shared/pet-format.js';
import { GLOW_BOOST_NIGHT, glowBoost, isGlowMaterialName, isNightHour, WEAR_SPOT_NODES, wearSpotScale } from '../src/shared/gltf-extras.js';
import { SFX_IDS } from '../src/renderer/voice/sfx.js';
import { dress, undress } from '../src/renderer/overlay/accessories.js';
import { GltfRig } from '../src/renderer/overlay/gltf-rig.js';
import { defaultPetName } from '../src/shared/species/index.js';
import type { PetRig } from '../src/renderer/overlay/pets/types.js';

const gltfPack = (extra: Record<string, unknown> = {}) => ({
  format: 1,
  id: 'reindeer',
  name: 'Comet',
  type: 'gltf',
  model: 'reindeer.glb',
  clips: { idle: 'Idle', walk: 'Walk' },
  ...extra,
});

describe('pet.json voice', () => {
  it('is optional and kept in the normalised manifest (the importer writes that, not the original)', () => {
    const none = validateManifest(gltfPack());
    expect(none.ok && none.manifest.voice).toBe(undefined);
    const v = validateManifest(gltfPack({ voice: 'jingle' }));
    expect(v.ok).toBe(true);
    if (v.ok) expect(v.manifest.voice).toBe('jingle');
  });

  it('must be one of the built-in pack voices', () => {
    for (const bad of ['fire', 'bonk', '../x.mp3', 3, '']) {
      const v = validateManifest(gltfPack({ voice: bad }));
      expect(v.ok).toBe(false);
      if (!v.ok) expect(v.errors.join(' ')).toMatch(/"voice" must be one of/);
    }
  });

  it('only names sounds the synth can play', () => {
    for (const id of PACK_VOICES) expect(SFX_IDS).toContain(id);
    expect(SFX_IDS).toContain('jingle');
  });

  it('answers taps, double taps, throws and squish releases only', () => {
    const m = { voice: 'jingle' as const };
    for (const k of ['tap', 'doubleTap', 'throwAir', 'squishRelease']) expect(packVoiceFor(m, k)).toBe('jingle');
    for (const k of ['bonk1', 'petting', 'throwLand', 'squish']) expect(packVoiceFor(m, k)).toBe(null);
    expect(packVoiceFor({}, 'tap')).toBe(null);
  });
});

describe('glow', () => {
  it('matches glow material names', () => {
    for (const n of ['glow', 'glow_nose', 'Glow-lamp', 'glow.001']) expect(isGlowMaterialName(n)).toBe(true);
    for (const n of ['glowworm', 'nose_glow', '', undefined, null]) expect(isGlowMaterialName(n)).toBe(false);
  });

  it('is brighter from 19:00 to 06:59 or in dark mode', () => {
    expect(isNightHour(19)).toBe(true);
    expect(isNightHour(6)).toBe(true);
    expect(isNightHour(7)).toBe(false);
    expect(isNightHour(18)).toBe(false);
    expect(glowBoost(false, 12)).toBe(1);
    expect(glowBoost(undefined, 12)).toBe(1);
    expect(glowBoost(true, 12)).toBe(GLOW_BOOST_NIGHT);
    expect(glowBoost(false, 22)).toBe(GLOW_BOOST_NIGHT);
  });
});

describe('wear spots', () => {
  it('cancel the scales between the rig root and the spot', () => {
    expect(wearSpotScale([])).toBe(1);
    expect(wearSpotScale([0.5])).toBe(2);
    expect(wearSpotScale([0.5, 0.25])).toBe(8);
    expect(wearSpotScale([0, Number.NaN])).toBe(1);
  });

  it('dress a rig with spots on each spot, and undress it again', () => {
    const root = new THREE.Group();
    const hat = new THREE.Object3D();
    root.add(hat);
    const rig = { root, wearSpots: { head: { node: hat, s: 2 } } } as unknown as PetRig;
    dress(rig, 'gltf:reindeer', { head: 'party-hat', face: 'sunglasses' });
    const g = hat.getObjectByName('perch-wear') ?? hat.children[0];
    expect(g).toBeTruthy();
    expect(g!.children).toHaveLength(1); // no face spot: the sunglasses are skipped
    expect(g!.children[0].scale.x).toBe(2);
    dress(rig, 'gltf:reindeer', { head: 'party-hat' }); // replaces, never stacks
    expect(hat.children).toHaveLength(1);
    undress(rig);
    expect(hat.children).toHaveLength(0);
  });

  it('leave a glTF rig without spots bare', () => {
    const rig = { root: new THREE.Group() } as unknown as PetRig;
    dress(rig, 'gltf:plain', { head: 'party-hat' });
    expect(rig.root.children).toHaveLength(0);
  });
});

/** A small glTF-like scene: a head with a perch_hat node and a glowing nose, scaled like a model in its own units. */
function reindeerScene(): { scene: THREE.Group; nose: THREE.Mesh; mat: THREE.MeshStandardMaterial } {
  const scene = new THREE.Group();
  const body = new THREE.Mesh(new THREE.BoxGeometry(1, 2, 1), new THREE.MeshStandardMaterial({ name: 'coat' }));
  body.position.y = 1;
  const head = new THREE.Group();
  head.position.y = 2;
  head.scale.setScalar(0.5);
  const hat = new THREE.Object3D();
  hat.name = WEAR_SPOT_NODES.head;
  hat.scale.setScalar(0.6);
  head.add(hat);
  const mat = new THREE.MeshStandardMaterial({ name: 'glow_nose', emissive: 0xff3322, emissiveIntensity: 0.5 });
  const nose = new THREE.Mesh(new THREE.SphereGeometry(0.1), mat);
  head.add(nose);
  scene.add(body, head);
  return { scene, nose, mat };
}

describe('GltfRig extras', () => {
  it('finds the hat spot and sizes items in rig units', () => {
    const { scene } = reindeerScene();
    const rig = new GltfRig(scene, [], { idle: 'Idle', walk: 'Walk' }, {});
    const spot = rig.wearSpots?.head;
    expect(spot?.node.name).toBe('perch_hat');
    // the model is 2.05 units tall (normalised by 1/2.05) and the head is scaled 0.5: the spot cancels both
    expect(spot!.s).toBeCloseTo(2.05 / 0.5, 1);
    expect(rig.wearSpots?.face).toBeUndefined();
  });

  it('has no spots when the model names none', () => {
    const scene = new THREE.Group();
    scene.add(new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial()));
    expect(new GltfRig(scene, [], { idle: 'Idle', walk: 'Walk' }, {}).wearSpots).toBeUndefined();
  });

  it('brightens glow materials and shows the halo at night, and restores them by day', () => {
    const { scene, nose, mat } = reindeerScene();
    const rig = new GltfRig(scene, [], { idle: 'Idle', walk: 'Walk' }, {});
    const halos = nose.children.filter((c) => c.name === 'perch_glow_halo');
    expect(halos.length).toBeGreaterThan(0);
    expect(halos.every((h) => !h.visible)).toBe(true);
    rig.setGlow(GLOW_BOOST_NIGHT);
    expect(mat.emissiveIntensity).toBeCloseTo(0.5 * GLOW_BOOST_NIGHT);
    expect(halos.every((h) => h.visible)).toBe(true);
    rig.setGlow(1);
    expect(mat.emissiveIntensity).toBeCloseTo(0.5);
    expect(halos.every((h) => !h.visible)).toBe(true);
  });

  it('does not add a second halo to a pet-rain copy cloned with one', () => {
    const { scene, nose } = reindeerScene();
    new GltfRig(scene, [], { idle: 'Idle', walk: 'Walk' }, {});
    const before = nose.children.length;
    const copy = scene.clone(true);
    new GltfRig(copy, [], { idle: 'Idle', walk: 'Walk' }, { owns: false });
    const copyNose = copy.children[1].children.find((c) => (c as THREE.Mesh).isMesh && c.name !== 'perch_glow_halo')!;
    expect(copyNose.children.length).toBe(before);
  });
});

describe('names', () => {
  it('an imported pet with no species entry is called by its pet.json name', () => {
    expect(defaultPetName('reindeer', 'Comet')).toBe('Comet');
    expect(defaultPetName('reindeer')).toBe('reindeer');
    expect(defaultPetName('cat', 'Robo Cat')).toBe('Mochi');
  });
});
