/**
 * The tenth pet: Nugget the guinea pig (design/species/guineapig.json). Species data, food, sound, lines, and a rig
 * that reads as a guinea pig rather than the hamster: longer than tall, no tail, no cheek pouches, a popcorn jump.
 * (Every rig also runs through jump-clipping, zzz-anchor, micro-keyframes and gallery-fixes via RIGS.)
 */
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { chooseBehaviour, emptyMemory, type ChooserCtx } from '../../src/shared/behaviour/chooser.js';
import { DEFAULT_NEEDS, type Needs } from '../../src/shared/behaviour/needs.js';
import { deriveMood } from '../../src/shared/behaviour/mood.js';
import { defaultBudget } from '../../src/shared/behaviour/budget.js';
import { getSeedLines, requireSpecies, SPECIES_IDS } from '../../src/shared/species/index.js';
import { STRIDE_FRACTION } from '../../src/shared/gait.js';
import { emojiAllowlist, SPECIES_EMOJI } from '../../src/shared/emoji.js';
import { PET_COLORS } from '../../src/shared/pet-colors.js';
import { favouriteFor, foodFor, foodIdForWord, foodsFor } from '../../src/shared/food.js';
import { getRig } from '../../src/renderer/overlay/pets/index.js';
import { idlePose } from '../../src/renderer/overlay/pets/types.js';

const T0 = Date.UTC(2026, 0, 5, 12, 0, 0);
const gp = requireSpecies('guineapig');

function ctx(over: Partial<ChooserCtx> = {}): ChooserCtx {
  const needs: Needs = over.needs ?? { ...DEFAULT_NEEDS, boredom: 0.9 };
  return {
    now: T0, needs, mood: deriveMood(needs, 0), personality: gp.personality, travelAllowed: true, reducedMotion: false, mischief: false,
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

describe('guinea pig: species data', () => {
  it('is the tenth species, Nugget, with its colours and stride', () => {
    expect(SPECIES_IDS).toContain('guineapig');
    expect(SPECIES_IDS.length).toBeGreaterThanOrEqual(10);
    expect(gp.defaultName).toBe('Nugget');
    expect(PET_COLORS.guineapig.map((c) => c.id)).toEqual(gp.colors.map((c) => c.id));
    expect(PET_COLORS.guineapig.map((c) => c.id)).toEqual(['tricolour', 'cream', 'ginger-white', 'black-white', 'abyssinian', 'peruvian']);
    expect(STRIDE_FRACTION.guineapig).toBeGreaterThan(0);
  });

  it('has the species-true behaviours, popcorn as the signature', () => {
    const ids = gp.behaviours.map((b) => b.id);
    for (const id of ['popcorn', 'wheek', 'chutWalk', 'zoomies', 'loaf', 'flop', 'hideout', 'hayChew', 'freeze', 'rumbleStrut']) expect(ids).toContain(id);
    expect(gp.behaviours.find((b) => b.id === 'popcorn')!.anim).toBe('hop');
    expect(gp.reactions.doubleTap.anim).toBe('hop');
    expect(gp.reactions.bonk2.anim).toBe('offended'); // teeth chatter
  });

  it('popcorns and chut-walks when bored, never pops when motion is reduced', () => {
    const out: Record<string, number> = {};
    const r = rng(7);
    for (let i = 0; i < 600; i++) {
      const id = chooseBehaviour(gp, ctx(), emptyMemory(), r).def.id;
      out[id] = (out[id] ?? 0) + 1;
    }
    expect(out.popcorn ?? 0).toBeGreaterThan(0);
    expect(out.chutWalk ?? 0).toBeGreaterThan(0);
    const calm: Record<string, number> = {};
    for (let i = 0; i < 600; i++) {
      const id = chooseBehaviour(gp, ctx({ reducedMotion: true }), emptyMemory(), r).def.id;
      calm[id] = (calm[id] ?? 0) + 1;
    }
    expect(calm.popcorn ?? 0).toBe(0);
    expect(calm.zoomies ?? 0).toBe(0);
  });

  it('food: bell pepper first, cucumber and lettuce also favourites, cheese politely refused', () => {
    expect(favouriteFor('guineapig').id).toBe('bellpepper');
    expect(foodsFor('guineapig').filter((f) => f.kind === 'fav').map((f) => f.id)).toEqual(['bellpepper', 'cucumber', 'lettuce']);
    expect(foodFor('guineapig', 'cheese')?.kind).toBe('dislike');
    expect(foodIdForWord('bell pepper')).toBe('bellpepper');
    expect(foodIdForWord('capsicum')).toBe('bellpepper');
    expect(foodIdForWord('pepper')).toBe('chilli'); // a bare "pepper" stays the dragon's chilli
    expect(foodIdForWord('cucumber')).toBe('cucumber');
  });

  it('emoji: veggies and popcorn on lines, the refused cheese never decorates a line', () => {
    expect(SPECIES_EMOJI.guineapig).toEqual(expect.arrayContaining(['🫑', '🥬', '🥒', '🍿', '💧']));
    expect(emojiAllowlist('guineapig')).not.toContain('🧀');
    expect(SPECIES_EMOJI.slime).toContain('💧'); // shared with the slime, not taken from it
  });

  it('280 seed lines in the rewritten-pack split, 3-9 words, about 40% with emoji', () => {
    const pack = getSeedLines('guineapig').filter((l) => /^guineapig-\d{3}$/.test(l.id));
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
    }
    const ratio = pack.filter((l) => l.emoji.length > 0).length / pack.length;
    expect(ratio).toBeGreaterThan(0.35);
    expect(ratio).toBeLessThan(0.45);
  });
});

describe('guinea pig rig: reads as a guinea pig, not the hamster', () => {
  const sizeOf = (id: string) => {
    const rig = getRig(id)!.create();
    rig.root.rotation.set(0, 0, 0);
    rig.update({ ...idlePose(), anim: 'idle', facing: 1 }, 1 / 30);
    rig.root.rotation.set(0, 0, 0); // measure in the rig's own frame, facing +z
    const s = new THREE.Box3().setFromObject(rig.root).getSize(new THREE.Vector3());
    rig.dispose();
    return s;
  };

  it('a long body: much longer than tall, unlike the round hamster', () => {
    const g = sizeOf('guineapig');
    const h = sizeOf('hamster');
    expect(g.z / g.y).toBeGreaterThan(1.7);
    expect(h.z / h.y).toBeLessThan(1.4);
  });

  it('exposes a head (bubble / Zzz anchor) and four legs that step with the gait', () => {
    const rig = getRig('guineapig')!.create() as ReturnType<NonNullable<ReturnType<typeof getRig>>['create']> & { head?: THREE.Object3D };
    expect(rig.head).toBeDefined();
    expect(rig.legs?.length).toBe(4);
    const pose = { ...idlePose(), anim: 'walk', speed: 60 };
    const seen: number[] = [];
    for (let i = 0; i < 60; i++) {
      Object.assign(pose, { t: i / 30, time: i / 30, gait: i * 0.25 });
      rig.update(pose, 1 / 30);
      seen.push(rig.legs![0]!.rotation.x);
    }
    expect(Math.max(...seen) - Math.min(...seen)).toBeGreaterThan(0.8);
    rig.dispose();
  });

  it('popcorn lifts the whole pet off the floor with a twist, and the hideout appears only while hiding', () => {
    const rig = getRig('guineapig')!.create();
    let maxY = 0;
    for (let i = 0; i < 30; i++) {
      rig.update({ ...idlePose(), anim: 'hop', t: i / 30, time: i / 30 }, 1 / 30);
      maxY = Math.max(maxY, rig.root.position.y);
    }
    expect(maxY).toBeGreaterThan(0.15);
    const visibleHideout = () => rig.root.children.some((c) => c.visible && c.children.length >= 7 && c !== rig.root.children[0]);
    for (let i = 0; i < 30; i++) rig.update({ ...idlePose(), anim: 'shiver', t: i / 30, time: 2 + i / 30 }, 1 / 30);
    expect(visibleHideout()).toBe(true);
    for (let i = 0; i < 60; i++) rig.update({ ...idlePose(), anim: 'idle', t: i / 30, time: 4 + i / 30 }, 1 / 30);
    expect(visibleHideout()).toBe(false);
    rig.dispose();
  });
});
