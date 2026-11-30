import { describe, it, expect } from 'vitest';
import { mulberry32 } from '../helpers/rng.js';
import { defaultMicroState, dueMicros, nextInterval, type MicroDef, type MicroState } from '../../src/shared/behaviour/micro.js';

const DEFS: MicroDef[] = [
  { id: 'blink', meanMs: 4500, sleepOk: false, recipe: '' },
  { id: 'glance', meanMs: 9000, sleepOk: false, recipe: '' },
  { id: 'earFlick', meanMs: 7000, sleepOk: true, recipe: '' },
  { id: 'tailTwitch', meanMs: 6000, sleepOk: true, recipe: '' },
];

const AWAKE = { asleep: false, reducedMotion: false, busyBody: false };

/** Run the scheduler every `stepMs` for `totalMs`; returns [time, id] pairs. */
function run(defs: MicroDef[], ctx: typeof AWAKE, totalMs: number, seed = 1, stepMs = 16): Array<[number, string]> {
  const rng = mulberry32(seed);
  let s: MicroState = defaultMicroState();
  const out: Array<[number, string]> = [];
  for (let t = 0; t <= totalMs; t += stepMs) {
    const r = dueMicros(s, defs, t, ctx, rng);
    s = r.state;
    for (const id of r.fire) out.push([t, id]);
  }
  return out;
}

describe('nextInterval (spec test 33)', () => {
  it('always falls within [0.4·mean, 3·mean]', () => {
    const rng = mulberry32(7);
    for (let i = 0; i < 10_000; i++) {
      const v = nextInterval(5000, rng);
      expect(v).toBeGreaterThanOrEqual(2000);
      expect(v).toBeLessThanOrEqual(15000);
    }
  });

  it('sample mean over 10k draws is within ±10% of the clamped expected value', () => {
    const mean = 5000;
    // E[clamp(X, 0.4m, 3m)] for X ~ Exp(mean m) = m · (0.4·(1 − e^-0.4) + 1.4·e^-0.4 − e^-3)
    const expected = mean * (0.4 * (1 - Math.exp(-0.4)) + 1.4 * Math.exp(-0.4) - Math.exp(-3));
    const rng = mulberry32(42);
    let sum = 0;
    const n = 10_000;
    for (let i = 0; i < n; i++) sum += nextInterval(mean, rng);
    const avg = sum / n;
    expect(Math.abs(avg - expected) / expected).toBeLessThan(0.1);
  });
});

describe('dueMicros (spec test 34)', () => {
  it('fires every kind while awake, roughly at its mean rate', () => {
    const fired = run(DEFS, AWAKE, 10 * 60_000);
    const ids = new Set(fired.map(([, id]) => id));
    expect(ids).toEqual(new Set(['blink', 'glance', 'earFlick', 'tailTwitch']));
    const blinks = fired.filter(([, id]) => id === 'blink').length;
    // 600 s / 4.5 s ≈ 133 expected; the clamp and stagger shave a little
    expect(blinks).toBeGreaterThan(90);
    expect(blinks).toBeLessThan(180);
  });

  it('asleep: only sleepOk micros fire', () => {
    const fired = run(DEFS, { ...AWAKE, asleep: true }, 5 * 60_000, 3);
    expect(fired.length).toBeGreaterThan(10);
    for (const [, id] of fired) expect(['earFlick', 'tailTwitch']).toContain(id);
  });

  it('reduced motion: only blink', () => {
    const fired = run(DEFS, { ...AWAKE, reducedMotion: true }, 5 * 60_000, 5);
    expect(fired.length).toBeGreaterThan(10);
    for (const [, id] of fired) expect(id).toBe('blink');
  });

  it('busy body (drag/fall): nothing fires', () => {
    const fired = run(DEFS, { ...AWAKE, busyBody: true }, 2 * 60_000, 9);
    expect(fired).toEqual([]);
  });

  it('at most one fires per 400 ms', () => {
    // many fast timers so several are due at once
    const dense: MicroDef[] = Array.from({ length: 8 }, (_, i) => ({ id: (i % 2 ? 'glance' : 'blink') as MicroDef['id'], meanMs: 500, sleepOk: false, recipe: '' }));
    const fired = run(dense, AWAKE, 60_000, 11, 16);
    expect(fired.length).toBeGreaterThan(50);
    for (let i = 1; i < fired.length; i++) expect(fired[i][0] - fired[i - 1][0]).toBeGreaterThanOrEqual(400);
    for (const r of [...run(DEFS, AWAKE, 60_000, 12)]) expect(r[1]).toBeTypeOf('string');
  });

  it('a suppressed timer is rescheduled instead of bursting when the gate opens', () => {
    const rng = mulberry32(2);
    let s = defaultMicroState();
    s = dueMicros(s, DEFS, 0, AWAKE, rng).state; // arm
    const blinkDue = s.next.blink;
    // sleep through the blink's due time
    const r = dueMicros(s, DEFS, blinkDue + 1, { ...AWAKE, asleep: true }, rng);
    expect(r.fire).not.toContain('blink');
    expect(r.state.next.blink).toBeGreaterThan(blinkDue + 1);
    // waking the next frame does not fire a blink immediately
    const r2 = dueMicros(r.state, DEFS, blinkDue + 17, AWAKE, rng);
    expect(r2.fire).not.toContain('blink');
  });

  it('is pure', () => {
    const s = defaultMicroState();
    dueMicros(s, DEFS, 0, AWAKE, mulberry32(1));
    expect(s).toEqual(defaultMicroState());
  });
});
