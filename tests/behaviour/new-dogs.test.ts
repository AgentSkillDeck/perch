/**
 * Two more dog shapes built on the corgi's rig (src/renderer/overlay/pets/dog.ts DogShape): Goldie the retriever (a
 * Labrador or golden, or a mixed-breed of that build) and Teddy the doodle (a Cavoodle-style poodle cross). Each is
 * its own species, so it has its own lines, behaviours, colours, voice and a place in the picker, but no new rig.
 * (Every rig also runs through jump-clipping, zzz-anchor, micro-keyframes and gallery-fixes via RIGS.)
 */
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { getSeedLines, requireSpecies, SPECIES_IDS } from '../../src/shared/species/index.js';
import { PET_COLORS } from '../../src/shared/pet-colors.js';
import { PET_ORDER, PROCEDURAL_MODELS } from '../../src/shared/pet-format.js';
import { CLIP_VOICE, clipFor, clipOwner, isDog, splitVoice, voiced, WELCOME_SFX, OFFENDED_SFX } from '../../src/shared/sound-map.js';
import { SPECIES_EMOJI } from '../../src/shared/emoji.js';
import { CORGI, DOG_SHAPES, DOODLE, RETRIEVER } from '../../src/renderer/overlay/pets/dog.js';
import { getRig, RIGS } from '../../src/renderer/overlay/pets/index.js';
import { idlePose } from '../../src/renderer/overlay/pets/types.js';

const NEW = ['retriever', 'doodle'] as const;

function size(id: string): THREE.Vector3 {
  const rig = getRig(id)!.create();
  rig.root.rotation.set(0, 0, 0);
  rig.update({ ...idlePose(), anim: 'idle', facing: 1 }, 1 / 30);
  rig.root.rotation.set(0, 0, 0);
  const s = new THREE.Box3().setFromObject(rig.root).getSize(new THREE.Vector3());
  rig.dispose();
  return s;
}

describe('new dogs: in the registry', () => {
  it('are real species with rigs, in the picker order right after the corgi', () => {
    for (const id of NEW) {
      expect(SPECIES_IDS).toContain(id);
      expect(RIGS.some((r) => r.id === id)).toBe(true);
      expect(PROCEDURAL_MODELS).toContain(id);
      expect(isDog(id)).toBe(true);
    }
    expect(PET_ORDER.slice(0, 4)).toEqual(['cat', 'dog', 'retriever', 'doodle']);
    expect(getRig('retriever')!.name).toMatch(/retriever/i);
    expect(getRig('doodle')!.name).toMatch(/doodle/i);
  });

  it('come in their real breed colours, with swatches', () => {
    const ids = (s: string) => requireSpecies(s).colors.map((c) => c.id);
    expect(ids('retriever')).toEqual(expect.arrayContaining(['golden', 'yellow', 'black', 'chocolate']));
    expect(ids('doodle')).toEqual(expect.arrayContaining(['apricot', 'cream', 'chocolate', 'black']));
    for (const id of NEW) expect(PET_COLORS[id].map((c) => c.id).sort()).toEqual(ids(id).sort());
  });

  it('have their own emoji and lines', () => {
    expect(SPECIES_EMOJI.retriever).toContain('🎾');
    expect(SPECIES_EMOJI.doodle).toContain('🧸');
    for (const id of NEW) expect(getSeedLines(id).length).toBeGreaterThan(40);
  });
});

describe('new dogs: real breed behaviour', () => {
  const has = (id: string, b: string) => requireSpecies(id).behaviours.some((x) => x.id === b);

  it('a retriever brings you things, leans in and stares hopefully at food', () => {
    for (const b of ['bringGift', 'leanIn', 'hopefulStare']) expect(has('retriever', b), b).toBe(true);
    // not a herder: no ankle nipping and no corgi aroo
    expect(has('retriever', 'herdCursor')).toBe(false);
  });

  it('a doodle prances, follows you room to room and tilts its teddy-bear head', () => {
    for (const b of ['happyPrance', 'velcroFollow', 'teddyTilt']) expect(has('doodle', b), b).toBe(true);
    expect(has('doodle', 'herdCursor')).toBe(false);
  });
});

describe('new dogs: their own voices', () => {
  it('speak the dog recordings, pitched and filtered for their size', () => {
    for (const id of NEW) {
      expect(clipOwner(id)).toBe('dog');
      expect(clipFor(id, 'woof')).toMatch(/^dog\//);
    }
    expect(clipFor('retriever', 'aroo')).toBeNull(); // a retriever doesn't aroo; the corgi and the doodle do
    // a big retriever is lower and darker; a small doodle higher and brighter; the corgi unchanged
    expect(CLIP_VOICE.retriever.semitones).toBeLessThan(0);
    expect(CLIP_VOICE.retriever.lowpassHz).toBeGreaterThan(0);
    expect(CLIP_VOICE.doodle.semitones).toBeGreaterThan(0);
    expect(CLIP_VOICE.doodle.highpassHz).toBeGreaterThan(0);
    expect(CLIP_VOICE.dog).toBeUndefined();
  });

  it('tag each sound with the voice and the overlay reads it back', () => {
    expect(voiced('clip:dog/bark1', 'retriever')).toBe('clip:dog/bark1~retriever');
    expect(splitVoice('clip:dog/bark1~retriever')).toEqual({ msg: 'clip:dog/bark1', voice: CLIP_VOICE.retriever });
    expect(voiced('clip:dog/bark1', 'dog')).toBe('clip:dog/bark1');
    expect(splitVoice('clip:dog/bark1')).toEqual({ msg: 'clip:dog/bark1', voice: null });
    expect(splitVoice('clip:dog/bark1~nobody').voice).toBeNull();
  });

  it('have their own hello and their own grumble', () => {
    for (const id of NEW) {
      expect(WELCOME_SFX[id]).toBeTruthy();
      expect(OFFENDED_SFX[id]).toBeTruthy();
    }
    expect(WELCOME_SFX.retriever).not.toBe(WELCOME_SFX.doodle);
  });
});

describe('new dogs: shapes on the one dog rig', () => {
  it('are options on the corgi rig, not new rigs', () => {
    expect(DOG_SHAPES.map((s) => s.id)).toEqual(['dog', 'retriever', 'doodle']);
    expect(CORGI).toMatchObject({ ears: 'prick', tail: 'nub', coat: 'smooth', leg: 0 });
    expect(RETRIEVER).toMatchObject({ ears: 'drop', tail: 'otter', coat: 'soft' });
    expect(DOODLE).toMatchObject({ ears: 'fluffy', tail: 'plume', coat: 'curly' });
    expect(RETRIEVER.snout).toBeGreaterThan(CORGI.snout);
    expect(DOODLE.snout).toBeLessThan(CORGI.snout);
  });

  it('stand taller than the corgi on longer legs, and are longer in the body than they are tall', () => {
    const h = (id: string) => {
      const rig = getRig(id)!.create();
      const out = rig.height;
      rig.dispose();
      return out;
    };
    expect(h('retriever')).toBeGreaterThan(h('dog') + 0.1);
    expect(h('doodle')).toBeGreaterThan(h('dog') + 0.05);
    expect(h('retriever')).toBeGreaterThan(h('doodle'));
    for (const id of ['dog', 'retriever', 'doodle']) {
      const s = size(id);
      for (const v of s.toArray()) expect(Number.isFinite(v)).toBe(true);
      expect(s.z, id).toBeGreaterThan(s.x);
    }
  });

  it('wag, walk, sit and sleep without coming apart', () => {
    for (const id of NEW) {
      const rig = getRig(id)!.create();
      for (const anim of ['happy', 'walk', 'sit', 'sleep', 'trick']) {
        for (let i = 0; i < 20; i++) rig.update({ ...idlePose(), anim, t: i / 30, time: i / 30, facing: 1 }, 1 / 30);
        rig.root.updateMatrixWorld(true);
        const box = new THREE.Box3().setFromObject(rig.root);
        expect(box.isEmpty(), `${id} ${anim}`).toBe(false);
        expect(box.getSize(new THREE.Vector3()).length(), `${id} ${anim}`).toBeLessThan(4);
      }
      rig.dispose();
    }
  });
});
