/** perf/REPORT.md fixes 3 and 6: lower idle and sleep frame rates, no wake-ups for twitches that cannot fire. */
import { describe, expect, it } from 'vitest';
import { DEFAULT_MICROS, defaultMicroState, type MicroDef } from '../src/shared/behaviour/micro.js';
import { nextDelay, targetFps, type TierInput } from '../src/renderer/overlay/render-tiers.js';
import { QUIET_TICK_MS, tickInterval } from '../src/main/pet-controller.js';

const base: TierInput = { visible: true, paused: false, low: false, mode: 'idle', anim: 'idle', moving: false, interacting: false, microBusy: false, settled: true };

describe('render tiers', () => {
  it('0 when hidden or paused', () => {
    expect(targetFps({ ...base, visible: false })).toBe(0);
    expect(targetFps({ ...base, paused: true })).toBe(0);
  });
  it('asleep at most 3 fps, at rest at most 6', () => {
    expect(targetFps({ ...base, mode: 'sleep', anim: 'sleep' })).toBeLessThanOrEqual(3);
    expect(targetFps(base)).toBeLessThanOrEqual(6);
  });
  it('a stationary ambient anim at most 12 fps (8 on Low)', () => {
    expect(targetFps({ ...base, mode: 'sit', anim: 'knead' })).toBeLessThanOrEqual(12);
    expect(targetFps({ ...base, mode: 'sit', anim: 'groom', low: true })).toBeLessThanOrEqual(8);
  });
  it('travel, tricks and touch get the full rate', () => {
    expect(targetFps({ ...base, mode: 'walk', anim: 'walk' })).toBe(30);
    expect(targetFps({ ...base, moving: true })).toBe(30);
    expect(targetFps({ ...base, interacting: true, low: true })).toBe(24);
  });
  it('a twitch or a settling spring gets a middle tier', () => {
    expect(targetFps({ ...base, microBusy: true })).toBe(12);
    expect(targetFps({ ...base, settled: false })).toBe(12);
    expect(targetFps({ ...base, mode: 'sleep', anim: 'sleep', microBusy: true })).toBe(6);
  });
});

describe('render loop wake-ups', () => {
  const now = 100_000;
  it('asleep: the delay is >= 300 ms unless a sleepOk micro is due', () => {
    const m = { ...defaultMicroState(), next: { blink: now + 50, glance: now + 80 } }; // neither is sleepOk
    expect(nextDelay(2, now, m, DEFAULT_MICROS, { asleep: true, reducedMotion: false, busyBody: false })).toBeGreaterThanOrEqual(300);
    const defs: MicroDef[] = [...DEFAULT_MICROS, { id: 'earFlick', meanMs: 8000, sleepOk: true, recipe: '' }];
    expect(nextDelay(2, now, { ...m, next: { ...m.next, earFlick: now + 100 } }, defs, { asleep: true, reducedMotion: false, busyBody: false })).toBe(100);
  });
  it('awake: wakes in time for the next due micro, but not before the stagger gap', () => {
    const m = { next: { blink: now + 40 }, lastFireAt: now - 100 };
    expect(nextDelay(2, now, m, DEFAULT_MICROS, { asleep: false, reducedMotion: false, busyBody: false })).toBe(300);
    expect(nextDelay(5, now, { ...m, lastFireAt: -Infinity }, DEFAULT_MICROS, { asleep: false, reducedMotion: false, busyBody: false })).toBe(40);
  });
});

describe('main tick', () => {
  it('1 Hz asleep, paused or shy; fast while moving', () => {
    expect(tickInterval({ paused: false, shy: false, asleep: true, active: false })).toBe(QUIET_TICK_MS);
    expect(tickInterval({ paused: true, shy: false, asleep: false, active: false })).toBe(1000);
    expect(tickInterval({ paused: false, shy: true, asleep: false, active: false })).toBe(1000);
    expect(tickInterval({ paused: false, shy: false, asleep: false, active: false })).toBe(250);
    expect(tickInterval({ paused: false, shy: false, asleep: false, active: true })).toBeLessThan(50);
    expect(tickInterval({ paused: true, shy: false, asleep: false, active: true })).toBe(1000); // hidden, even mid-fall
  });
});
