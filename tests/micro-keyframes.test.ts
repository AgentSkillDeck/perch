/**
 * At rest the overlay draws a micro twitch as two keyframes, its peak and its end, then nothing until the next event.
 * The end frame stays on screen, so it must show the pet fully back at rest: a frozen mid-blink (eyes shut until the
 * next event) or a tail stuck mid-flick is the failure. For every rig and every twitch its species uses, a rig that
 * fired the twitch and stepped only at the keyframe times must end in the same pose as a twin that never fired it.
 */
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { RIGS } from '../src/renderer/overlay/pets/index.js';
import { idlePose, type PetPose, type PetRig } from '../src/renderer/overlay/pets/types.js';
import { getSpecies } from '../src/shared/species/index.js';
import { DEFAULT_MICROS } from '../src/shared/behaviour/micro.js';
import { microKeyframes } from '../src/renderer/overlay/render-tiers.js';
import { substeps } from '../src/renderer/overlay/pets/rig-utils.js';

/** Every transform and visibility flag in the rig, flattened. */
function poseOf(rig: PetRig): number[] {
  const out: number[] = [];
  // hidden parts (a smoke puff that is off) may keep any transform: only what is drawn counts
  rig.root.traverseVisible((o: THREE.Object3D) => {
    out.push(o.position.x, o.position.y, o.position.z, o.rotation.x, o.rotation.y, o.rotation.z, o.scale.x, o.scale.y, o.scale.z);
  });
  return out;
}

/** Pet3D's clock: the rig sees time = clock, advancing at dt x tempo. */
class Driver {
  clock = 0;
  anim = 0;
  constructor(
    readonly rig: PetRig,
    readonly pose: PetPose,
  ) {}
  /** As Pet3D.frame: long steps in ~30 Hz substeps, twitches fired on the last one. */
  step(dt: number, micro: string[] = []): void {
    // rigs pick variants with Math.random (which ear flicks): the same value for both twins keeps them comparable
    const random = Math.random;
    Math.random = () => 0.5;
    try {
      this.stepInner(dt, micro);
    } finally {
      Math.random = random;
    }
  }
  private stepInner(dt: number, micro: string[]): void {
    const tempo = this.pose.tempo;
    const n = substeps(dt);
    for (let i = 0; i < n; i++) {
      this.clock += (dt / n) * tempo;
      this.anim += (dt / n) * tempo;
      this.pose.time = this.clock / tempo;
      this.pose.t = this.anim / tempo;
      this.pose.micro = i === n - 1 ? micro : [];
      this.rig.update(this.pose, dt / n);
    }
    this.pose.micro = [];
  }
}

const REST_ANIMS = ['sit', 'idle'];

describe('micro twitch keyframes leave the pet at rest', () => {
  for (const def of RIGS) {
    const species = getSpecies(def.id);
    const micros = (species?.micro ?? DEFAULT_MICROS).map((m) => m.id);
    for (const tempo of [1, 0.6]) {
      it(`${def.id} (tempo ${tempo}): ${micros.join(', ')}`, () => {
        for (const anim of REST_ANIMS) {
          for (const id of micros) {
            const make = () => {
              const pose: PetPose = { ...idlePose(), anim, tempo, glance: { x: 0.6, y: 0.1 } };
              const d = new Driver(def.create(), pose);
              // hand the eyes to the external scheduler (no random internal blinks), then settle
              d.step(1 / 30, ['blink']);
              for (let i = 0; i < 8; i++) d.step(0.6);
              return d;
            };
            const a = make();
            const b = make();
            const kf = microKeyframes(id, def.id, tempo);
            // the fire step (update only, at rest dt can be up to 0.6 s), then the keyframes at their real gaps
            a.step(0.6, [id]);
            b.step(0.6);
            let last = 0;
            for (const k of kf) {
              a.step((k - last) / 1000);
              b.step((k - last) / 1000);
              last = k;
            }
            const pa = poseOf(a.rig);
            const pb = poseOf(b.rig);
            expect(pa.length).toBe(pb.length);
            let worst = 0;
            for (let i = 0; i < pa.length; i++) worst = Math.max(worst, Math.abs(pa[i] - pb[i]));
            // 0.01 rad / 1 % scale: below a device pixel on a ~100 px pet
            expect(worst, `${def.id} ${anim} ${id}: still mid-twitch at the end keyframe`).toBeLessThan(0.01);
            a.rig.dispose();
            b.rig.dispose();
          }
        }
      });
    }
  }

  it('the blink is shut at its peak keyframe (the twitch is visible, not skipped)', () => {
    const cat = RIGS.find((r) => r.id === 'cat');
    if (!cat) throw new Error('no cat rig');
    const mk = () => {
      const d = new Driver(cat.create(), { ...idlePose(), anim: 'sit' });
      d.step(1 / 30, ['blink']);
      for (let i = 0; i < 8; i++) d.step(0.6);
      return d;
    };
    const a = mk();
    const b = mk();
    const [peak] = microKeyframes('blink', 'cat');
    a.step(0.6, ['blink']);
    b.step(0.6);
    a.step(peak / 1000);
    b.step(peak / 1000);
    const pa = poseOf(a.rig);
    const pb = poseOf(b.rig);
    let diff = 0;
    for (let i = 0; i < pa.length; i++) diff = Math.max(diff, Math.abs(pa[i] - pb[i]));
    expect(diff).toBeGreaterThan(0.5); // eye scale y ~0.05 vs 1
  });
});
