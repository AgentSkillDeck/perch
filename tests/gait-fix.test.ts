/**
 * "The cat doesn't walk with its legs" (real-app report). Cause: pose weights (sitK, sleepK…) eased towards 0 but
 * never reached it, and `if (sitK > 0) rx = 0.35 * sitK` then replaced the gait for ever once the pet had sat.
 */
import { describe, expect, it } from 'vitest';
import { MAX_GAIT_STEP, STRIDE_FRACTION, TAU, legSwing, stepGaitShown } from '../src/shared/gait.js';
import { TRAVEL_ANIMS, animationFor, createPet, isTravelling, type PetState, type TrickState } from '../src/shared/state-machine.js';
import { APPROACH_EPS, approach } from '../src/renderer/overlay/pets/rig-utils.js';
import { createCat } from '../src/renderer/overlay/pets/cat.js';
import { createDog } from '../src/renderer/overlay/pets/dog.js';
import { idlePose, type PetPose, type PetRig } from '../src/renderer/overlay/pets/types.js';

describe('gait phase drawn per frame', () => {
  it('advances at most a quarter cycle per rendered frame', () => {
    expect(MAX_GAIT_STEP).toBeCloseTo(Math.PI / 2);
    expect(stepGaitShown(0, 0.2)).toBeCloseTo(0.2);
    expect(stepGaitShown(0, 3)).toBeCloseTo(MAX_GAIT_STEP);
    let shown = 0;
    for (let i = 0; i < 100; i++) {
      const next = stepGaitShown(shown, 5);
      expect(next - shown).toBeLessThanOrEqual(MAX_GAIT_STEP + 1e-9);
      shown = next;
    }
    expect(shown).toBeCloseTo(5);
  });

  it('drops a backlog of whole cycles instead of spinning the legs, and never runs backwards', () => {
    const next = stepGaitShown(1, 1 + TAU * 3 + 0.4);
    expect(next).toBeCloseTo(1 + TAU * 3 + 0.4); // three cycles skipped, the remaining 0.4 walked
    expect(stepGaitShown(9, 4)).toBe(9);
    expect(stepGaitShown(2, Number.NaN)).toBe(2);
  });

  it('a sparse snapshot stream (one stride per update) still shows intermediate leg poses', () => {
    // hypothesis (a): the target jumps 2π per snapshot; the drawn phase must not land on the same pose every time
    let shown = 0;
    const seen = new Set<number>();
    for (let snap = 1; snap <= 4; snap++) {
      for (let f = 0; f < 6; f++) {
        shown = stepGaitShown(shown, snap * TAU);
        seen.add(Math.round(Math.sin(shown) * 100));
      }
    }
    expect(seen.size).toBeGreaterThan(2);
  });

  it('a paw lifts only while it travels forward', () => {
    for (let th = 0; th < TAU; th += 0.1) {
      const a = legSwing(th);
      const b = legSwing(th + 0.01);
      const movingForward = b.swing < a.swing; // negative swing = foot forward
      if (a.lift > 0.05) expect(movingForward).toBe(true);
      expect(a.lift).toBeGreaterThanOrEqual(0);
      expect(a.lift).toBeLessThanOrEqual(1);
    }
    expect(legSwing(0, Math.PI).swing).toBeCloseTo(0);
  });

  it('quadruped strides match the paw travel of the walk swing (no sliding, about two steps a second)', () => {
    expect(STRIDE_FRACTION.cat).toBeLessThanOrEqual(0.6);
    expect(STRIDE_FRACTION.dog).toBeLessThanOrEqual(0.6);
  });
});

describe('locomotion anim wins while the pet travels', () => {
  const base = createPet([{ id: 1, bounds: { x: 0, y: 0, width: 1000, height: 800 }, workArea: { x: 0, y: 25, width: 1000, height: 700 } }]);
  const trick = (over: Partial<TrickState>): TrickState => ({ id: 't', motion: 'hold', holdMs: 1000, phase: 0, targetX: null, homeX: 0, elapsedMs: 0, ...over });
  const st = (over: Partial<PetState>): PetState => ({ ...base, ...over });
  const behaviour = (anim: string) => ({ id: 'b', variant: 0, anim, startedAt: 0, durationMs: 1000 });

  const table: [string, PetState, boolean, string][] = [
    ['walk', st({ mode: 'walk' }), true, 'walk'],
    ['walk with a behaviour anim (sniffWalk)', st({ mode: 'walk', behaviour: behaviour('sniff') }), true, 'walk'],
    ['walk with a hop behaviour', st({ mode: 'walk', behaviour: behaviour('hop') }), true, 'walk'],
    ['run (chase)', st({ mode: 'run', behaviour: behaviour('happy') }), true, 'run'],
    ['zoomies trick', st({ mode: 'trick', trick: trick({ motion: 'zoomies' }) }), true, 'run'],
    ['zoomies trick that carries a pose anim', st({ mode: 'trick', trick: trick({ motion: 'zoomies', anim: 'happy' }) }), true, 'run'],
    ['zoomies as a belly slide', st({ mode: 'trick', trick: trick({ motion: 'zoomies', anim: 'slide' }) }), true, 'slide'],
    ['fetch: waiting for the ball', st({ mode: 'trick', trick: trick({ motion: 'fetch', phase: 0 }) }), false, 'idle'],
    ['fetch: running out', st({ mode: 'trick', trick: trick({ motion: 'fetch', phase: 1 }) }), true, 'run'],
    ['fetch: running back with a pose anim', st({ mode: 'trick', trick: trick({ motion: 'fetch', phase: 2, anim: 'happy' }) }), true, 'run'],
    ['treat run-to-eat', st({ mode: 'trick', trick: trick({ id: 'treat', motion: 'fetch', phase: 1 }) }), true, 'run'],
    ['hold trick', st({ mode: 'trick', trick: trick({ motion: 'hold', anim: 'dance' }) }), false, 'dance'],
    ['idle', st({ mode: 'idle' }), false, 'idle'],
    ['idle behaviour', st({ mode: 'idle', behaviour: behaviour('groom') }), false, 'groom'],
    ['sit behaviour', st({ mode: 'sit', behaviour: behaviour('loaf') }), false, 'loaf'],
    ['sleep', st({ mode: 'sleep' }), false, 'sleep'],
    ['drag', st({ mode: 'drag' }), false, 'drag'],
    ['fall', st({ mode: 'fall' }), false, 'fall'],
  ];
  it.each(table)('%s', (_name, state, travelling, anim) => {
    expect(isTravelling(state)).toBe(travelling);
    expect(animationFor(state)).toBe(anim);
    if (travelling) expect(TRAVEL_ANIMS.has(animationFor(state))).toBe(true);
  });
});

describe('rig legs keep stepping after the pet has sat or slept', () => {
  it('an eased pose weight lands exactly on its target', () => {
    let k = 1;
    for (let i = 0; i < 400; i++) k = approach(k, 0, 5, 1 / 30);
    expect(k).toBe(0);
    expect(approach(0.5, 0.5 + APPROACH_EPS / 2, 5, 1 / 30)).toBe(0.5 + APPROACH_EPS / 2);
  });

  const DT = 1 / 30;
  function run(rig: PetRig, pose: PetPose, anim: string, frames: number, gaitPerFrame = 0): number[] {
    const seen: number[] = [];
    for (let i = 0; i < frames; i++) {
      pose.anim = anim;
      pose.time += DT;
      pose.t += DT;
      pose.gait += gaitPerFrame;
      rig.update(pose, DT);
      seen.push(rig.legs![0]!.rotation.x);
    }
    return seen;
  }

  it.each([
    ['cat', createCat],
    ['dog', createDog],
  ] as const)('%s: sit, sleep, then walk: the legs swing through a full stride', (_id, create) => {
    const rig = create();
    const pose = idlePose();
    run(rig, pose, 'sit', 60);
    run(rig, pose, 'sleep', 60);
    run(rig, pose, 'idle', 10);
    // a third of a second into the walk the legs already swing, although the sit / sleep weights are still fading
    const early = run(rig, pose, 'walk', 45, 0.2).slice(10);
    expect(Math.max(...early) - Math.min(...early)).toBeGreaterThan(0.5);
    const later = run(rig, pose, 'walk', 90, 0.2);
    expect(Math.max(...later)).toBeGreaterThan(0.5);
    expect(Math.min(...later)).toBeLessThan(-0.5);
    rig.dispose();
  });
});
