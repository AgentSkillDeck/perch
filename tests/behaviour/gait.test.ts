import { describe, it, expect } from 'vitest';
import { advanceGait, gaitCycle, strideFor, TAU } from '../../src/shared/gait.js';
import { allSpecies } from '../../src/shared/species/index.js';
import { TRAVEL_ANIMS, animationFor, apply, createPet, step, type DisplayInfo, type PetEnv } from '../../src/shared/state-machine.js';
import { mulberry32 } from '../helpers/rng.js';

const D: DisplayInfo = { id: 1, bounds: { x: 0, y: 0, width: 1600, height: 900 }, workArea: { x: 0, y: 0, width: 1600, height: 860 } };

function env(over: Partial<PetEnv> = {}): PetEnv {
  return {
    displays: [D], width: 110, height: 110, walkSpeed: 90, runSpeed: 260, walkAround: true, sleepWhenIdle: false, idleToSleepMs: 1e9,
    chaseCursor: true, cursor: { x: 1200, y: 800 }, paused: false, travelAllowed: true, nowMs: 1_000_000, ...over,
  };
}

describe('gait phase', () => {
  it('advances with distance ÷ stride, never with time', () => {
    const stride = strideFor('cat', 110);
    expect(advanceGait(0, stride, stride)).toBeCloseTo(TAU);
    expect(advanceGait(1, 0, stride)).toBe(1);
    expect(advanceGait(1, -stride / 2, stride)).toBeCloseTo(1 + Math.PI);
    expect(advanceGait(1, NaN, stride)).toBe(1);
    expect(advanceGait(1, 10, 0)).toBe(1);
    expect(gaitCycle(TAU * 2.25)).toBeCloseTo(0.25);
    expect(strideFor('unknown', 100)).toBe(80);
    expect(strideFor('frog', 100)).toBeLessThan(strideFor('slime', 100)); // a quick hop (see jump-clipping.test.ts)
  });
});

describe('a moving pet always shows a locomotion anim', () => {
  const travelBodies = new Set(['wander', 'patrol', 'approachCursor', 'zoomies']);
  for (const sp of allSpecies()) {
    for (const def of sp.behaviours.filter((b) => travelBodies.has(b.body))) {
      it(`${sp.id}/${def.id} (${def.body}) → walk or run while x changes`, () => {
        const rng = mulberry32(7);
        let s = createPet([D], { x: 800, displayId: 1 });
        // settle on the floor first
        for (let i = 0; i < 40; i++) s = step(s, 33, env(), rng).state;
        s = apply(s, { type: 'behave', pick: { def, variant: 0, durationMs: 5000, score: 1 } }, env(), rng).state;
        let moved = 0;
        for (let i = 0; i < 30; i++) {
          const before = s.x;
          s = step(s, 33, env(), rng).state;
          if (s.x !== before) {
            moved++;
            // walk / run, or the behaviour's own travel anim (the penguin's belly slide)
            const ok = ['walk', 'run', ...(TRAVEL_ANIMS.has(def.anim) ? [def.anim] : [])];
            expect(ok, `${def.id} anim while moving was ${animationFor(s)} (mode ${s.mode})`).toContain(animationFor(s));
          }
        }
        expect(moved, `${def.id} never moved`).toBeGreaterThan(0);
      });
    }
  }

  it('travelAllowed:false never moves and never shows walk/run', () => {
    const rng = mulberry32(3);
    const sp = allSpecies()[0];
    const def = sp.behaviours.find((b) => b.body === 'wander')!;
    let s = createPet([D], { x: 800, displayId: 1 });
    for (let i = 0; i < 40; i++) s = step(s, 33, env({ travelAllowed: false }), rng).state;
    s = apply(s, { type: 'behave', pick: { def, variant: 0, durationMs: 5000, score: 1 } }, env({ travelAllowed: false }), rng).state;
    for (let i = 0; i < 30; i++) {
      const before = s.x;
      s = step(s, 33, env({ travelAllowed: false }), rng).state;
      expect(s.x).toBe(before);
      expect(['walk', 'run']).not.toContain(animationFor(s));
    }
  });
});
