/**
 * The eleventh pet: Banjo the kangaroo (design/species/kangaroo.json). Species data, food, sounds, lines, the
 * shadow-box trick, and a rig that hops instead of walking, stands tall on its tail, boings, and carries a joey that
 * only shows while it peeks. (Every rig also runs through jump-clipping, zzz-anchor, micro-keyframes, wardrobe and
 * gallery-fixes via RIGS.)
 */
import * as THREE from 'three';
import { describe, expect, it, vi } from 'vitest';
import { chooseBehaviour, emptyMemory, type ChooserCtx } from '../../src/shared/behaviour/chooser.js';
import { DEFAULT_NEEDS, type Needs } from '../../src/shared/behaviour/needs.js';
import { deriveMood } from '../../src/shared/behaviour/mood.js';
import { defaultBudget } from '../../src/shared/behaviour/budget.js';
import { BEHAVIOUR_FX, SIGNATURES } from '../../src/shared/behaviour/temperament.js';
import { getSeedLines, requireSpecies, SPECIES_IDS } from '../../src/shared/species/index.js';
import { STRIDE_FRACTION } from '../../src/shared/gait.js';
import { emojiAllowlist, SPECIES_EMOJI } from '../../src/shared/emoji.js';
import { PET_COLORS } from '../../src/shared/pet-colors.js';
import { PROCEDURAL_MODELS } from '../../src/shared/pet-format.js';
import { favouriteFor, foodFor, foodIdForWord, foodsFor } from '../../src/shared/food.js';
import { CLIP_FOR, PETTING_LOOP, reactionSfxFor, sfxIdFor } from '../../src/shared/sound-map.js';
import { SLOT_ANCHORS } from '../../src/shared/wardrobe-fit.js';
import { getTrick, TRICKS } from '../../src/shared/tricks/index.js';
import type { ParticleSpec, TrickContext } from '../../src/shared/tricks/types.js';
import { getRig } from '../../src/renderer/overlay/pets/index.js';
import { idlePose, type PetPose, type PetRig } from '../../src/renderer/overlay/pets/types.js';

const T0 = Date.UTC(2026, 0, 5, 12, 0, 0);
const roo = requireSpecies('kangaroo');

function ctx(over: Partial<ChooserCtx> = {}): ChooserCtx {
  const needs: Needs = over.needs ?? { ...DEFAULT_NEEDS, boredom: 0.9, curiosity: 0.8 };
  return {
    now: T0, needs, mood: deriveMood(needs, 0), personality: roo.personality, travelAllowed: true, reducedMotion: false, mischief: false,
    cursorOnDisplay: true, awakeMs: 3_600_000, activity: 'present', budget: defaultBudget(T0), flavour: {}, ...over,
  };
}

function rng(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Step a rig through `n` frames of one anim at 30 fps; `each` sees the rig after every frame. */
function play(rig: PetRig, anim: string, n: number, over: Partial<PetPose> = {}, each?: (i: number) => void, t0 = 0): void {
  const pose: PetPose = { ...idlePose(), anim, ...over };
  for (let i = 0; i < n; i++) {
    pose.t = i / 30;
    pose.time = t0 + i / 30;
    if (anim === 'walk' || anim === 'run') pose.gait = i * 0.3;
    rig.update(pose, 1 / 30);
    each?.(i);
  }
}

const worldY = (o: THREE.Object3D, v = new THREE.Vector3()) => {
  o.updateWorldMatrix(true, false);
  return v.setFromMatrixPosition(o.matrixWorld).y;
};

describe('kangaroo: species data', () => {
  it('is the eleventh species, Banjo, with its colours, stride and a procedural pack', () => {
    expect(SPECIES_IDS).toContain('kangaroo');
    expect(SPECIES_IDS.length).toBeGreaterThanOrEqual(11);
    expect(roo.defaultName).toBe('Banjo');
    expect(roo.locomotion.gait).toBe('hop');
    expect(PET_COLORS.kangaroo.map((c) => c.id)).toEqual(roo.colors.map((c) => c.id));
    expect(PET_COLORS.kangaroo.map((c) => c.id)).toEqual(['red', 'grey', 'sandy', 'albino']);
    expect(STRIDE_FRACTION.kangaroo).toBeGreaterThan(0);
    expect(PROCEDURAL_MODELS).toContain('kangaroo');
  });

  it('has the kangaroo behaviours: hops, stands tall, boings, the pouch check and the shadow-box', () => {
    const anim = (id: string) => roo.behaviours.find((b) => b.id === id)?.anim;
    expect(anim('hopAbout')).toBe('walk');
    expect(anim('standTall')).toBe('reach');
    expect(anim('bigBoing')).toBe('hop');
    expect(anim('pouchPeek')).toBe('groom');
    expect(anim('shadowBox')).toBe('knead');
    expect(anim('lounge')).toBe('melt');
    expect(roo.reactions.throwLand.anim).toBe('hop'); // the big boing on landing
    expect(roo.reactions.doubleTap.anim).toBe('knead');
    expect(SIGNATURES.kangaroo).toEqual(expect.arrayContaining(['bigBoing', 'standTall', 'shadowBox']));
  });

  it('curious: stands tall a lot; never boings or shadow-boxes when motion is reduced', () => {
    const out: Record<string, number> = {};
    const r = rng(11);
    for (let i = 0; i < 800; i++) {
      const id = chooseBehaviour(roo, ctx(), emptyMemory(), r).def.id;
      out[id] = (out[id] ?? 0) + 1;
    }
    expect(out.standTall ?? 0).toBeGreaterThan(0);
    expect(out.hopAbout ?? 0).toBeGreaterThan(0);
    const calm: Record<string, number> = {};
    for (let i = 0; i < 800; i++) {
      const id = chooseBehaviour(roo, ctx({ reducedMotion: true }), emptyMemory(), r).def.id;
      calm[id] = (calm[id] ?? 0) + 1;
    }
    expect(calm.bigBoing ?? 0).toBe(0);
    expect(calm.shadowBox ?? 0).toBe(0);
    expect(calm.zoomies ?? 0).toBe(0);
  });

  it('food: sweet potato first, carrot ok, bread politely refused; the refused bread never decorates a line', () => {
    expect(favouriteFor('kangaroo').id).toBe('sweetpotato');
    expect(foodFor('kangaroo', 'carrot')?.kind).toBe('ok');
    expect(foodFor('kangaroo', 'bread')?.kind).toBe('dislike');
    expect(foodFor('duck', 'bread')?.kind).toBe('fav'); // the duck still loves it
    expect(foodsFor('kangaroo').some((f) => f.id === 'cookie')).toBe(true);
    expect(foodIdForWord('sweet potato')).toBe('sweetpotato');
    expect(foodIdForWord('kumara')).toBe('sweetpotato');
    expect(SPECIES_EMOJI.kangaroo).toEqual(expect.arrayContaining(['🦘', '🍠', '🥊']));
    expect(emojiAllowlist('kangaroo')).not.toContain('🍞');
  });

  it('280 seed lines in the usual split, 3-9 words, about 40% with emoji, British spelling', () => {
    const pack = getSeedLines('kangaroo').filter((l) => /^kangaroo-\d{3}$/.test(l.id));
    expect(pack.length).toBe(280);
    const count: Record<string, number> = {};
    for (const l of pack) count[l.trigger] = (count[l.trigger] ?? 0) + 1;
    expect(count).toEqual({ tap: 60, doubleTap: 20, squish: 25, pet: 25, bonk: 30, throw: 20, fetch: 15, idle: 45, morning: 15, welcomeBack: 15, fallback: 10 });
    for (let lv = 1; lv <= 5; lv++) expect(pack.filter((l) => l.trigger === 'bonk' && l.level === lv).length).toBe(6);
    for (const l of pack) {
      const n = l.say.trim().split(/\s+/).length;
      expect(n, l.id).toBeGreaterThanOrEqual(3);
      expect(n, l.id).toBeLessThanOrEqual(9);
      expect(l.say, l.id).not.toMatch(/[*()]|,\s*though\.|\bAnyway\b/);
      // charming, not violent; and Australian / British spelling
      expect(l.say, l.id).not.toMatch(/\b(punch\w*|fight\w*|hit|hits|knock ?out)\b/i);
      expect(l.say, l.id).not.toMatch(/\b(color|favorite|cozy|mom)\b/i);
    }
    const ratio = pack.filter((l) => l.emoji.length > 0).length / pack.length;
    expect(ratio).toBeGreaterThan(0.35);
    expect(ratio).toBeLessThan(0.45);
  });

  it('sounds: his own synth voice, no borrowed clips; a cluck on tap, a chuff on the double tap, a foot thump on landing', () => {
    expect(CLIP_FOR.kangaroo).toBeUndefined();
    expect(sfxIdFor('kangaroo', 'call')).toBe('roo-click');
    expect(reactionSfxFor('kangaroo', 'doubleTap', roo.reactions.doubleTap.sound?.id)).toBe('roo-chuff');
    expect(reactionSfxFor('kangaroo', 'throwLand', roo.reactions.throwLand.sound?.id)).toBe('thump');
    expect(reactionSfxFor('kangaroo', 'bonk2', roo.reactions.bonk2.sound?.id)).toBe('thump'); // a warning foot thump
    expect(reactionSfxFor('kangaroo', 'bonk3', roo.reactions.bonk3.sound?.id)).toBe('roo-huff');
    expect(PETTING_LOOP.kangaroo).toBeUndefined(); // petting clucks once (tests/roo-sounds.test.ts)
  });

  it('the wardrobe has a hat, face and neck anchor for the small skull between the tall ears', () => {
    expect(SLOT_ANCHORS.kangaroo!.head.y).toBeGreaterThan(0.1);
    expect(SLOT_ANCHORS.kangaroo!.head.s).toBeGreaterThan(0.4);
  });
});

describe('kangaroo: the shadow-box trick', () => {
  it('is a hidden double-tap trick (never in the menus or Random) that plays the gloves anim', () => {
    const t = getTrick(roo.doubleTapTrick)!;
    expect(t.id).toBe('shadowbox');
    expect(t.hidden).toBe(true);
    expect(t.anim).toBe('knead');
    expect(TRICKS.some((x) => x.id === 'shadowbox')).toBe(false);
    expect(BEHAVIOUR_FX.kangaroo!.shadowBox!.trick).toBe('shadowbox');
  });

  it('puffs of air off the jabs, a sparkle at the bow, and a boing; it never shakes the screen', () => {
    const spawned: ParticleSpec[] = [];
    const sounds: string[] = [];
    let shook = false;
    const later: (() => void)[] = [];
    const fake = {
      pet: { x: 0, y: 0, width: 110, height: 110, cx: 55, cy: 55, feetY: 110, facing: 1 },
      view: { width: 800, height: 600 },
      scale: 1,
      rng: rng(3),
      spawn: (p: ParticleSpec) => spawned.push(p),
      sound: (id: string) => sounds.push(id),
      shake: () => (shook = true),
      after: (_ms: number, fn: () => void) => later.push(fn),
    } as unknown as TrickContext;
    getTrick('shadowbox')!.run(fake);
    for (const fn of later) fn();
    expect(sounds).toEqual(['boing']);
    expect(spawned.filter((p) => p.kind === 'puff').length).toBe(6);
    expect(spawned.filter((p) => p.kind === 'spark').length).toBeGreaterThan(0);
    expect(spawned.every((p) => p.kind === 'puff' || p.kind === 'spark')).toBe(true);
    // the jabs go out ahead of the pet, away from it
    for (const p of spawned.filter((x) => x.kind === 'puff')) expect(p.vx).toBeGreaterThan(0);
    expect(shook).toBe(false);
  });
});

describe('kangaroo rig', () => {
  it('exposes a head (bubble / Zzz / hat anchor), a mouth and two hind legs', () => {
    const rig = getRig('kangaroo')!.create();
    expect(rig.head).toBeDefined();
    expect(rig.mouth).toBeDefined();
    expect(rig.legs?.length).toBe(2);
    rig.dispose();
  });

  it('hops instead of walking: the whole pet leaves the floor each stride and lands with a squash, both feet together', () => {
    const rig = getRig('kangaroo')!.create();
    let maxY = 0;
    let minY = 1;
    let minScaleY = 2;
    const legX: number[] = [];
    play(rig, 'walk', 90, { speed: 60 }, () => {
      maxY = Math.max(maxY, rig.root.position.y);
      minY = Math.min(minY, rig.root.position.y);
      minScaleY = Math.min(minScaleY, rig.root.scale.y);
      legX.push(rig.legs![0]!.rotation.x);
    });
    expect(maxY).toBeGreaterThan(0.12); // airborne
    expect(minY).toBeLessThan(0.03); // and back on the ground between hops
    expect(minScaleY).toBeLessThan(0.97); // squash on landing
    expect(Math.max(...legX) - Math.min(...legX)).toBeGreaterThan(0.3);
    // both legs move together (a two-footed bound, not a walk)
    expect(rig.legs![0]!.rotation.x).toBeCloseTo(rig.legs![1]!.rotation.x, 5);
    rig.dispose();
  });

  it('stands tall on its tail when curious: the head rises well above its resting height', () => {
    const rig = getRig('kangaroo')!.create();
    play(rig, 'idle', 30);
    const rest = worldY(rig.head!);
    play(rig, 'reach', 45);
    const tall = worldY(rig.head!);
    expect(tall - rest).toBeGreaterThan(0.08);
    rig.dispose();
  });

  it('the big boing jumps high and lands with a deep squash', () => {
    const rig = getRig('kangaroo')!.create();
    let maxY = 0;
    let minScaleY = 2;
    play(rig, 'hop', 54, {}, () => {
      maxY = Math.max(maxY, rig.root.position.y);
      minScaleY = Math.min(minScaleY, rig.root.scale.y);
    });
    expect(maxY).toBeGreaterThan(0.3);
    expect(minScaleY).toBeLessThan(0.85);
    rig.dispose();
  });

  it('the joey is hidden at rest (nothing drawn), peeks out during the pouch check, and tucks back in', () => {
    // the eyes blink on a Math.random timer, and a blink hides the two eye highlights for a frame: they are small
    // spheres too, so a blink landing on a counted frame made this fail about 1 run in 250. Fixed timing: one blink
    // at 3.5 s (or when the eyes next open), the next 4.5 s later, both clear of the frames counted (2 s and 6.5 s).
    const random = vi.spyOn(Math, 'random').mockReturnValue(0.5);
    const rig = getRig('kangaroo')!.create();
    const visibleSmall = () => {
      let n = 0;
      rig.root.traverseVisible((o) => {
        const m = o as THREE.Mesh;
        if (m.isMesh && (m.geometry as THREE.SphereGeometry).parameters?.radius !== undefined && (m.geometry as THREE.SphereGeometry).parameters.radius <= 0.052) n++;
      });
      return n;
    };
    play(rig, 'idle', 60);
    const atRest = visibleSmall();
    let peeked = 0;
    play(rig, 'groom', 75, {}, () => (peeked = Math.max(peeked, visibleSmall())), 2);
    expect(peeked - atRest).toBeGreaterThanOrEqual(6); // head, two ears, two eyes, nose
    play(rig, 'idle', 60, {}, undefined, 5);
    expect(visibleSmall()).toBe(atRest);
    rig.dispose();
    random.mockRestore();
  });

  it('the boxing gloves appear only for the shadow-box', () => {
    const rig = getRig('kangaroo')!.create();
    const gloves = () => {
      let n = 0;
      rig.root.traverseVisible((o) => {
        const m = o as THREE.Mesh;
        if (m.isMesh && (m.material as THREE.MeshPhysicalMaterial).clearcoat > 0) n++;
      });
      return n;
    };
    play(rig, 'idle', 30);
    expect(gloves()).toBe(0);
    play(rig, 'knead', 30);
    expect(gloves()).toBe(2);
    play(rig, 'idle', 30);
    expect(gloves()).toBe(0);
    rig.dispose();
  });

  it('adds no scene objects while it animates (no per-frame allocation of meshes)', () => {
    const rig = getRig('kangaroo')!.create();
    const count = () => {
      let n = 0;
      rig.root.traverse(() => n++);
      return n;
    };
    const before = count();
    for (const anim of ['walk', 'run', 'hop', 'reach', 'knead', 'groom', 'melt', 'faint', 'offended', 'gulp', 'tumble', 'yawn']) play(rig, anim, 40, { speed: 60 });
    expect(count()).toBe(before);
    rig.dispose();
  });
});

describe('kangaroo rig: lying poses stay on the floor', () => {
  for (const anim of ['melt', 'coma', 'faint']) {
    it(`${anim}: nothing sinks below the floor`, () => {
      for (const facing of [1, -1] as const) {
        const rig = getRig('kangaroo')!.create();
        let minY = 1;
        play(rig, anim, 75, { facing }, (i) => {
          if (i < 30) return; // after the roll has settled
          rig.root.updateMatrixWorld(true);
          minY = Math.min(minY, new THREE.Box3().setFromObject(rig.root, true).min.y);
        });
        expect(minY, `${anim} facing ${facing}`).toBeGreaterThanOrEqual(-0.01);
        rig.dispose();
      }
    });
  }
});
