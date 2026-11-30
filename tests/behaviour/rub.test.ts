import { describe, it, expect } from 'vitest';
import { defaultRubState, rubStep, type RubState } from '../../src/shared/behaviour/rub.js';

/** Feed a zig-zag of `n` strokes of `amp` px, one sample every `stepMs`. */
function zigzag(s: RubState, amp: number, strokes: number, stepMs: number, t0 = 0): RubState {
  let st = rubStep(s, 0, 0, t0);
  for (let i = 1; i <= strokes; i++) st = rubStep(st, i % 2 ? amp : 0, 0, t0 + i * stepMs);
  return st;
}

describe('rubStep (spec test 25)', () => {
  it('3 reversals of 10 px within 1 s gives active', () => {
    // 0 → 10 → 0 → 10 → 0: three reversals at 100 px/s
    const s = zigzag(defaultRubState(), 10, 4, 100);
    expect(s.reversals.length).toBe(3);
    expect(s.active).toBe(true);
    expect(s.intensity).toBeGreaterThan(0);
    expect(s.intensity).toBeLessThanOrEqual(1);
  });

  it('3 reversals of 4 px does not', () => {
    // same timing scaled so the speed stays in range (4 px / 40 ms = 100 px/s)
    const s = zigzag(defaultRubState(), 4, 6, 40);
    expect(s.active).toBe(false);
    expect(s.reversals.length).toBe(0);
    expect(s.intensity).toBe(0);
  });

  it('a gap over 700 ms ends it', () => {
    let s = zigzag(defaultRubState(), 10, 4, 100);
    expect(s.active).toBe(true);
    // the pointer rests on the pet: still active within the hold
    s = rubStep(s, 0, 0, 400 + 600);
    expect(s.active).toBe(true);
    s = rubStep(s, 0, 0, 400 + 600 + 800);
    expect(s.active).toBe(false);
    expect(s.intensity).toBe(0);
  });

  it('stays active while reversals keep arriving within 700 ms', () => {
    let s = zigzag(defaultRubState(), 10, 4, 100);
    // slower rhythm now: rest 550 ms, then a quick 10 px stroke → one reversal every 650 ms,
    // so older ones fall out of the 1200 ms window but the 700 ms hold keeps it alive
    let t = 400;
    let x = 0;
    for (let i = 0; i < 6; i++) {
      t += 550;
      s = rubStep(s, x, 0, t); // pointer resting on the pet
      expect(s.active).toBe(true);
      t += 100;
      x = x ? 0 : 10;
      s = rubStep(s, x, 0, t);
      expect(s.active).toBe(true);
      // once the fast opening strokes have aged out, the 1200 ms window holds only 2 reversals
      if (i >= 2) expect(s.reversals.length).toBeLessThan(3);
    }
  });

  it('strokes that are too slow or too fast do not count', () => {
    const slow = zigzag(defaultRubState(), 10, 6, 500); // 20 px/s
    expect(slow.active).toBe(false);
    const fast = zigzag(defaultRubState(), 40, 6, 10); // 4000 px/s
    expect(fast.active).toBe(false);
  });

  it('intensity scales with reversals per second and clamps at 1', () => {
    // 10 reversals per second → clamp(10/4) = 1
    const s = zigzag(defaultRubState(), 10, 12, 100 / 1.0 / 1); // 100 ms per stroke = 10 reversals/s
    expect(s.active).toBe(true);
    expect(s.intensity).toBe(1);
  });

  it('is pure', () => {
    const a = defaultRubState();
    const b = rubStep(a, 5, 0, 10);
    expect(a).toEqual(defaultRubState());
    expect(b).not.toBe(a);
  });
});
