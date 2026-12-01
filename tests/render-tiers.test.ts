/** perf/REPORT.md fixes 3 and 6: lower idle and sleep frame rates, no wake-ups for twitches that cannot fire. */
import { describe, expect, it } from 'vitest';
import { DEFAULT_MICROS, defaultMicroState, type MicroDef } from '../src/shared/behaviour/micro.js';
import { nextDelay, targetFps, type TierInput } from '../src/renderer/overlay/render-tiers.js';
import { fastTickMs, HIDDEN_TICK_MS, QUIET_TICK_MS, tickInterval } from '../src/main/pet-controller.js';

const base: TierInput = { visible: true, paused: false, low: false, mode: 'idle', anim: 'idle', moving: false, interacting: false, microBusy: false, settled: true };

describe('render tiers', () => {
  it('0 when hidden or paused', () => {
    expect(targetFps({ ...base, visible: false })).toBe(0);
    expect(targetFps({ ...base, paused: true })).toBe(0);
  });
  it('asleep at most 0.125 fps, at rest at most 2 (1 on Low): each presented frame costs ~0.5-1 % of a core on macOS', () => {
    expect(targetFps({ ...base, mode: 'sleep', anim: 'sleep' })).toBeLessThanOrEqual(0.125);
    expect(targetFps(base)).toBeLessThanOrEqual(2);
    expect(targetFps({ ...base, low: true })).toBeLessThanOrEqual(1);
  });
  it('a stationary ambient anim at most 10 fps (5 on Low)', () => {
    expect(targetFps({ ...base, mode: 'sit', anim: 'knead' })).toBeLessThanOrEqual(10);
    expect(targetFps({ ...base, mode: 'sit', anim: 'groom', low: true })).toBeLessThanOrEqual(5);
  });
  it('travel, tricks and touch get the full rate', () => {
    expect(targetFps({ ...base, mode: 'walk', anim: 'walk' })).toBe(30);
    expect(targetFps({ ...base, moving: true })).toBe(30);
    expect(targetFps({ ...base, interacting: true, low: true })).toBe(24);
  });
  it('a twitch or a settling spring gets a middle tier', () => {
    expect(targetFps({ ...base, microBusy: true })).toBe(10);
    expect(targetFps({ ...base, settled: false })).toBe(10);
    expect(targetFps({ ...base, microBusy: true, low: true })).toBe(6);
    // asleep, a twitch does not speed the loop up
    expect(targetFps({ ...base, mode: 'sleep', anim: 'sleep', microBusy: true })).toBe(0.125);
  });
});

describe('render loop wake-ups', () => {
  const now = 100_000;
  it('asleep: no micro wakes the loop, not even a sleepOk one (it shows on the next sleep frame)', () => {
    const m = { ...defaultMicroState(), next: { blink: now + 50, glance: now + 80 } }; // neither is sleepOk
    expect(nextDelay(0.125, now, m, DEFAULT_MICROS, { asleep: true, reducedMotion: false, busyBody: false })).toBe(8000);
    const defs: MicroDef[] = [...DEFAULT_MICROS, { id: 'earFlick', meanMs: 8000, sleepOk: true, recipe: '' }];
    expect(nextDelay(0.125, now, { ...m, next: { ...m.next, earFlick: now + 100 } }, defs, { asleep: true, reducedMotion: false, busyBody: false })).toBe(8000);
  });
  it('awake: wakes in time for the next due micro, but not before the stagger gap', () => {
    const m = { next: { blink: now + 40 }, lastFireAt: now - 100 };
    expect(nextDelay(2, now, m, DEFAULT_MICROS, { asleep: false, reducedMotion: false, busyBody: false })).toBe(300);
    expect(nextDelay(5, now, { ...m, lastFireAt: -Infinity }, DEFAULT_MICROS, { asleep: false, reducedMotion: false, busyBody: false })).toBe(40);
  });
});

describe('main tick', () => {
  it('1 Hz asleep, every 5 s paused or shy; fast while moving', () => {
    expect(tickInterval({ paused: false, shy: false, asleep: true, active: false })).toBe(QUIET_TICK_MS);
    expect(tickInterval({ paused: true, shy: false, asleep: false, active: false })).toBe(HIDDEN_TICK_MS);
    expect(tickInterval({ paused: false, shy: true, asleep: false, active: false })).toBe(5000);
    expect(tickInterval({ paused: false, shy: false, asleep: false, active: false })).toBe(250);
    expect(tickInterval({ paused: false, shy: false, asleep: false, active: true })).toBeLessThan(50);
    expect(tickInterval({ paused: true, shy: false, asleep: false, active: true })).toBe(HIDDEN_TICK_MS); // hidden, even mid-fall
  });
  it('the fast tick follows the power profile fps cap (no 30 Hz snapshots to a 12 fps overlay)', () => {
    expect(fastTickMs('normal')).toBe(33);
    expect(fastTickMs(undefined)).toBe(33);
    expect(fastTickMs('battery')).toBe(50);
    expect(fastTickMs('low')).toBe(100);
    expect(tickInterval({ paused: false, shy: false, asleep: false, active: true }, fastTickMs('low'))).toBe(100);
  });
});
