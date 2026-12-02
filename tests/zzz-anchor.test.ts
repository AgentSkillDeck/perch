/**
 * "While sleeping, the zzz is too far from the pet" (user report). The Zzz was placed by CSS at 70 % / -10 % of the pet
 * box, and the stage grows for flips and lying poses, so it floated well above the head. Now it hangs off the projected
 * head top (PetStage.headTopPx, zzz.ts). For every species, settled into its sleep pose through the real camera, the
 * first z sits just above the head, on the facing side, and near the head anchor.
 */
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { RIGS } from '../src/renderer/overlay/pets/index.js';
import { fitHeightFor } from '../src/renderer/overlay/pets/fit.js';
import { idlePose } from '../src/renderer/overlay/pets/types.js';
import { PetStage } from '../src/renderer/overlay/pets/stage.js';
import { ZZZ_GAP_PX, zzzPlacement } from '../src/renderer/overlay/zzz.js';

const BOX = 110; // the built-in pets' box at size 1 (CSS px)
const DT = 1 / 30;

function asleep(rigId: string, facing: 1 | -1) {
  const def = RIGS.find((r) => r.id === rigId)!;
  const rig = def.create();
  const stage = new PetStage();
  stage.setBox(BOX, BOX);
  stage.attach(rig, fitHeightFor(rig));
  const pose = { ...idlePose(), anim: 'sleep', facing };
  for (let i = 0; i < 120; i++) {
    Object.assign(pose, { t: i * DT, time: 10 + i * DT });
    rig.update(pose, DT); // 4 s: the sleep curl has settled
  }
  stage.place(null);
  stage.applyCamera();
  const head = stage.headObject();
  expect(head, `${rigId} has a head group (mouth anchor parent)`).not.toBeNull();
  head!.updateWorldMatrix(true, false);
  const centre = stage.projectPx(new THREE.Vector3().setFromMatrixPosition(head!.matrixWorld));
  const top = stage.headTopPx()!;
  return { stage, centre, top, dispose: () => rig.dispose() };
}

describe('the sleeping Zzz hangs off the head', () => {
  for (const def of RIGS) {
    it(def.id, () => {
      for (const facing of [1, -1] as const) {
        const { centre, top, dispose } = asleep(def.id, facing);
        const z = zzzPlacement(top, facing);
        // just above the head top: 4-8 px of air between the head and the first z
        expect(top.y - z.base.y, `${def.id} gap`).toBeGreaterThanOrEqual(4);
        expect(top.y - z.base.y, `${def.id} gap`).toBeLessThanOrEqual(8);
        expect(z.base.y).toBeCloseTo(top.y - ZZZ_GAP_PX, 5);
        // on the facing side, a few px out
        expect(Math.sign(z.base.x - top.x), `${def.id} side`).toBe(facing);
        expect(Math.abs(z.base.x - top.x), `${def.id} side`).toBeLessThanOrEqual(12);
        // near the head: within half a pet box of the head anchor (it used to sit ~35-60 px above the head)
        expect(Math.hypot(z.base.x - centre.x, z.base.y - centre.y), `${def.id} distance to head anchor`).toBeLessThanOrEqual(BOX * 0.45);
        // the ladder rises away from the head on the facing side
        expect(Math.sign(z.rungs[2].x)).toBe(facing);
        expect(z.rungs[2].y).toBeLessThan(0);
        // and the head top is inside the pet box's drawable area (sanity of the projection)
        expect(top.y).toBeGreaterThan(-BOX);
        expect(top.y).toBeLessThan(BOX);
        dispose();
      }
    });
  }
});
