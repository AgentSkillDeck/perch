import { describe, expect, it } from 'vitest';
import {
  DEFAULT_NEEDS,
  NEED_CLAMP,
  INTERACTION_EFFECTS,
  applyNeedEffects,
  driftNeeds,
  restoreNeeds,
  scaleEffects,
  type Needs,
} from '../../src/shared/behaviour/needs.js';

const HOUR = 3_600_000;

describe('needs', () => {
  it('1. one awake hour drifts tiredness 0.20 → 0.32 and boredom 0.30 → 0.55', () => {
    const n = driftNeeds(DEFAULT_NEEDS, HOUR, false, {});
    expect(n.tiredness).toBeCloseTo(0.32, 9);
    expect(n.boredom).toBeCloseTo(0.55, 9);
    expect(n.affection).toBeCloseTo(0.45, 9);
    expect(n.curiosity).toBeCloseTo(0.5, 9);
  });

  it('1b. needRateMul multiplies the awake drift only', () => {
    const n = driftNeeds(DEFAULT_NEEDS, HOUR, false, { tiredness: 2 });
    expect(n.tiredness).toBeCloseTo(0.44, 9);
    const asleep = driftNeeds({ ...DEFAULT_NEEDS, tiredness: 0.9 }, HOUR, true, { tiredness: 2 });
    expect(asleep.tiredness).toBeCloseTo(0.3, 9);
  });

  it('2. affection never exceeds 0.80 even after 100 h of drift', () => {
    let n: Needs = { ...DEFAULT_NEEDS };
    for (let h = 0; h < 100; h++) n = driftNeeds(n, HOUR, false, {});
    expect(n.affection).toBeLessThanOrEqual(0.8);
    expect(n.affection).toBe(NEED_CLAMP.affection[1]);
    expect(n.tiredness).toBeLessThanOrEqual(0.95);
    expect(n.boredom).toBeLessThanOrEqual(0.9);
    expect(n.curiosity).toBeLessThanOrEqual(0.85);
    const oneShot = driftNeeds(DEFAULT_NEEDS, 100 * HOUR, false, {});
    expect(oneShot.affection).toBe(0.8);
  });

  it('3. restoreNeeds after 3 days equals 30 min of awake drift (offline cap)', () => {
    const saved: Needs = { tiredness: 0.4, boredom: 0.1, affection: 0.2, curiosity: 0.1 };
    const t0 = 1_700_000_000_000;
    const restored = restoreNeeds(saved, t0, t0 + 3 * 24 * HOUR, { boredom: 1.3 });
    const expected = driftNeeds(saved, 30 * 60_000, false, { boredom: 1.3 });
    expect(restored).toEqual(expected);
    // a short absence drifts only that long
    expect(restoreNeeds(saved, t0, t0 + 60_000, {})).toEqual(driftNeeds(saved, 60_000, false, {}));
    // clock went backwards: no drift
    expect(restoreNeeds(saved, t0, t0 - 60_000, {})).toEqual(saved);
  });

  it('4. asleep for 1 h changes tiredness from 0.9 to 0.3', () => {
    const n = driftNeeds({ ...DEFAULT_NEEDS, tiredness: 0.9 }, HOUR, true, {});
    expect(n.tiredness).toBeCloseTo(0.3, 9);
    expect(n.boredom).toBeCloseTo(0.2, 9);
    expect(n.affection).toBeCloseTo(0.3, 9);
    expect(n.curiosity).toBeCloseTo(0.3, 9);
  });

  it('5. applyNeedEffects clamps at both ends; tiredness never below 0.05', () => {
    const hi = applyNeedEffects(DEFAULT_NEEDS, { tiredness: 5, boredom: 5, affection: 5, curiosity: 5 });
    expect(hi).toEqual({ tiredness: 0.95, boredom: 0.9, affection: 0.8, curiosity: 0.85 });
    const lo = applyNeedEffects(DEFAULT_NEEDS, { tiredness: -5, boredom: -5, affection: -5, curiosity: -5 });
    expect(lo).toEqual({ tiredness: 0.05, boredom: 0, affection: 0, curiosity: 0 });
    const tap = applyNeedEffects(DEFAULT_NEEDS, INTERACTION_EFFECTS.tap);
    expect(tap.boredom).toBeCloseTo(0.25, 9);
    expect(tap.affection).toBeCloseTo(0.22, 9);
    expect(tap.tiredness).toBe(0.2);
    // ignores NaN
    expect(applyNeedEffects(DEFAULT_NEEDS, { boredom: NaN })).toEqual(DEFAULT_NEEDS);
  });

  it('scaleEffects scales pro-rata', () => {
    expect(scaleEffects({ boredom: -0.3, tiredness: 0.04 }, 0.5)).toEqual({ tiredness: 0.02, boredom: -0.15 });
  });
});
