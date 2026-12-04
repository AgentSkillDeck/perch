import { describe, expect, it } from 'vitest';
import { gridDelay } from '../src/shared/tick-grid.js';
import { quietTickDelay, tickInterval } from '../src/main/pet-controller.js';

describe('quiet timers share a wall-clock grid (one main wakeup for every pet and the pointer rescue)', () => {
  it('lands on the next multiple of the period', () => {
    expect(gridDelay(1_000_010, 250)).toBe(240);
    expect(gridDelay(1_000_249, 250)).toBe(1);
    expect(gridDelay(1_000_000, 250)).toBe(250); // on the grid: a whole period, never 0
    expect((1_000_010 + gridDelay(1_000_010, 1000)) % 1000).toBe(0);
  });

  it('never sooner than minMs, and never later than period + minMs', () => {
    expect(gridDelay(1_000_240, 250, 50)).toBe(260);
    for (let now = 5_000_000; now < 5_000_500; now += 7) {
      const d = gridDelay(now, 250, 50);
      expect((now + d) % 250).toBe(0);
      expect(d).toBeGreaterThanOrEqual(50);
      expect(d).toBeLessThan(300);
    }
  });

  it('two pets ticking at different phases fire on the same instants', () => {
    const fires = (start: number, period: number) => {
      const out: number[] = [];
      let t = start;
      for (let i = 0; i < 8; i++) {
        t += 3; // the tick's work; the delay is computed after it, as pet-controller does
        out.push((t += quietTickDelay(t, period)));
      }
      return out.slice(2);
    };
    const a = fires(1_000_013, 250);
    const b = fires(1_000_171, 250);
    for (const t of [...a, ...b]) expect(t % 250).toBe(0); // exactly on the grid, as the rescue's backstop
    expect(a.filter((t) => b.includes(t)).length).toBeGreaterThanOrEqual(5);
  });

  it('the steady cadence is unchanged: one quiet tick per period on average', () => {
    for (const period of [tickInterval({ paused: false, shy: false, asleep: false, active: false }), tickInterval({ paused: false, shy: false, asleep: true, active: false })]) {
      let t = 7_777_777;
      const start = t;
      for (let i = 0; i < 40; i++) t += quietTickDelay(t + 2, period) + 2;
      expect(Math.abs((t - start) / 40 - period)).toBeLessThan(period * 0.05);
    }
  });
});
