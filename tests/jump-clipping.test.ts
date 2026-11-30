/**
 * "The top of the pet is cut off while it jumps" (real-app report). The jump arc is now a canvas offset and the canvas
 * grows to fit rotated / lying poses (src/renderer/overlay/pets/stage.ts). For every rig and every anim, plus the
 * backflip and the throw tumble, the posed model's bounding box, projected through the real camera, stays inside the
 * canvas on every frame.
 */
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { ANIMS } from '../src/shared/behaviour/vocab.js';
import { backflip } from '../src/shared/tricks/backflip.js';
import type { PetTransform, TrickContext } from '../src/shared/tricks/types.js';
import { RIGS } from '../src/renderer/overlay/pets/index.js';
import { fitHeightFor } from '../src/renderer/overlay/pets/fit.js';
import { idlePose, type PetPose } from '../src/renderer/overlay/pets/types.js';
import { PetStage, overhangFor, unitsPerPx, visibleRegion, OVERHANG_MAX } from '../src/renderer/overlay/pets/stage.js';

const BOX = 110; // the built-in pets' box at size 1 (CSS px)
const DT = 1 / 30;

/** The backflip trick's transform curve, sampled by running the trick against a capturing context. */
function backflipCurve(): { ms: number; fn: (t: number) => PetTransform } {
  let out: { ms: number; fn: (t: number) => PetTransform } | null = null;
  const ctx = {
    scale: 1,
    pet: { x: 0, y: 0, width: BOX, height: BOX, cx: 0, cy: 0, feetY: 0, facing: 1 },
    petTransform: (ms: number, fn: (t: number) => PetTransform) => (out = { ms, fn }),
    after: () => undefined,
    spawn: () => undefined,
    rng: () => 0.5,
  } as unknown as TrickContext;
  backflip.run(ctx);
  if (!out) throw new Error('backflip set no transform');
  return out;
}

/** Worst NDC overflow of the group's box corners through the camera (0 = inside). */
function overflow(stage: PetStage, camera: THREE.PerspectiveCamera, box: THREE.Box3, v: THREE.Vector3): number {
  box.setFromObject(stage.group);
  let worst = 0;
  for (const x of [box.min.x, box.max.x])
    for (const y of [box.min.y, box.max.y])
      for (const z of [box.min.z, box.max.z]) {
        v.set(x, y, z).project(camera);
        worst = Math.max(worst, Math.abs(v.x) - 1, Math.abs(v.y) - 1);
      }
  return worst;
}

function run(rigId: string, frames: (i: number) => { pose: Partial<PetPose>; t: PetTransform | null }, n: number): { worst: number; at: string; maxOver: number } {
  const def = RIGS.find((r) => r.id === rigId)!;
  const rig = def.create();
  const stage = new PetStage();
  stage.setBox(BOX, BOX);
  stage.attach(rig, fitHeightFor(rig));
  const camera = new THREE.PerspectiveCamera(28, 1, 0.05, 60);
  const box = new THREE.Box3();
  const v = new THREE.Vector3();
  const pose = idlePose();
  let worst = 0;
  let at = '';
  let maxOver = 0;
  for (let i = 0; i < n; i++) {
    const f = frames(i);
    Object.assign(pose, f.pose, { t: i * DT, time: 10 + i * DT });
    rig.update(pose, DT);
    stage.place(f.t);
    stage.applyCamera(camera);
    const o = overflow(stage, camera, box, v);
    maxOver = Math.max(maxOver, stage.over.side, stage.over.top, stage.over.bottom);
    if (o > worst) {
      worst = o;
      at = `${pose.anim} frame ${i}`;
    }
  }
  rig.dispose();
  return { worst, at, maxOver };
}

describe('jump clipping: the posed pet stays inside its canvas', () => {
  for (const def of RIGS) {
    it(`${def.id}: every anim for 3 s, facing both ways`, () => {
      for (const facing of [1, -1] as const) {
        for (const anim of ANIMS) {
          const r = run(def.id, (i) => ({ pose: { anim, facing, gait: i * 0.35, speed: anim === 'run' ? 180 : anim === 'walk' || anim === 'hop' ? 48 : 0 }, t: null }), 90);
          expect(r.worst, `${def.id} ${r.at} facing ${facing}`).toBeLessThanOrEqual(0.001);
        }
      }
    });

    it(`${def.id}: backflip and throw tumble`, () => {
      const flip = backflipCurve();
      const frames = Math.ceil(flip.ms / 1000 / DT) + 1;
      const r = run(def.id, (i) => ({ pose: { anim: 'idle' }, t: flip.fn(Math.min(1, (i * DT * 1000) / flip.ms)) }), frames);
      expect(r.worst, `${def.id} backflip ${r.at}`).toBeLessThanOrEqual(0.001);
      const tumble = run(def.id, (i) => ({ pose: { anim: 'tumble' }, t: { rotate: i * 23 } }), 60);
      expect(tumble.worst, `${def.id} tumble ${tumble.at}`).toBeLessThanOrEqual(0.001);
      expect(tumble.maxOver).toBeLessThanOrEqual(BOX * OVERHANG_MAX);
    });
  }

  it('a hop is an offset, not a move inside the canvas', () => {
    const def = RIGS.find((r) => r.id === 'frog')!;
    const rig = def.create();
    const stage = new PetStage();
    stage.setBox(BOX, BOX);
    stage.attach(rig, fitHeightFor(rig));
    const pose = idlePose();
    let maxUp = 0;
    for (let i = 0; i < 60; i++) {
      Object.assign(pose, { anim: 'hop', t: i * DT, time: i * DT });
      rig.update(pose, DT);
      stage.place(null);
      maxUp = Math.max(maxUp, -stage.offset.y);
    }
    expect(maxUp).toBeGreaterThan(5); // the canvas rose with the hop
    rig.dispose();
  });

  it('overhang grows in steps, is capped, and is zero for a pose that fits the box', () => {
    const fitH = 1;
    const base = visibleRegion(fitH, BOX, BOX, { side: 0, top: 0, bottom: 0 });
    expect(overhangFor({ minX: -0.2, maxX: 0.2, minY: 0, maxY: 0.9 }, fitH, BOX, BOX)).toEqual({ side: 0, top: 0, bottom: 0 });
    const up = overhangFor({ minX: -0.2, maxX: 0.2, minY: 0, maxY: base.maxY + 0.3 }, fitH, BOX, BOX);
    expect(up.top % Math.round(BOX * 0.25)).toBe(0);
    expect(up.top * unitsPerPx(fitH, BOX)).toBeGreaterThan(0.3);
    expect(overhangFor({ minX: -99, maxX: 99, minY: -99, maxY: 99 }, fitH, BOX, BOX).top).toBe(BOX * OVERHANG_MAX);
  });
});

describe('hop strides', () => {
  it('frog, bunny and dragon hop at a natural pace at walk speed (0.6-0.9 s per hop), not in slow motion', async () => {
    const { strideFor } = await import('../src/shared/gait.js');
    const { speedsFor } = await import('../src/shared/state-machine.js');
    const walk = speedsFor('normal', 1).walkSpeed;
    for (const id of ['frog', 'bunny', 'dragon']) {
      const secs = strideFor(id, BOX) / walk;
      expect(secs, id).toBeGreaterThanOrEqual(0.6);
      expect(secs, id).toBeLessThanOrEqual(0.9);
    }
  });
});
