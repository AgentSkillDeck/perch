/**
 * The overlay's render scheduler (perf/REPORT.md "Opus pass"): no frames at rest or asleep, a bounded number of
 * frames per micro twitch, a speed-driven rate while travelling, and main's tick in step with it.
 */
import { describe, expect, it } from 'vitest';
import { DEFAULT_MICROS, defaultMicroState, dueMicros, type MicroDef, type MicroState } from '../src/shared/behaviour/micro.js';
import {
  FPS,
  microKeyframes,
  nextMicroAt,
  nextWake,
  planStep,
  scaleMicros,
  SETTLE_MS,
  targetFps,
  travelFps,
  type LoopInput,
  type TierInput,
} from '../src/renderer/overlay/render-tiers.js';
import { fastTickMs, HIDDEN_TICK_MS, QUIET_TICK_MS, tickInterval, travelTickMs } from '../src/main/pet-controller.js';
import { getSpecies } from '../src/shared/species/index.js';
import { STROLL_FPS } from '../src/shared/travel.js';

const base: TierInput = { visible: true, paused: false, low: false, mode: 'idle', anim: 'idle', moving: false, interacting: false, settled: true };

describe('render tiers', () => {
  it('0 when hidden or paused', () => {
    expect(targetFps({ ...base, visible: false })).toBe(0);
    expect(targetFps({ ...base, paused: true })).toBe(0);
  });
  it('a pet at rest or asleep draws nothing (each presented frame costs ~0.6-1 % of a core on macOS)', () => {
    expect(targetFps(base)).toBe(0);
    expect(targetFps({ ...base, low: true })).toBe(0);
    expect(targetFps({ ...base, mode: 'sit', anim: 'loaf' })).toBe(0);
    expect(targetFps({ ...base, mode: 'sleep', anim: 'sleep' })).toBe(0);
    expect(FPS.rest).toBe(0);
    expect(FPS.asleep).toBe(0);
  });
  it('a stationary ambient anim at most 10 fps (5 on Low)', () => {
    expect(targetFps({ ...base, mode: 'sit', anim: 'knead' })).toBeLessThanOrEqual(10);
    expect(targetFps({ ...base, mode: 'sit', anim: 'groom', low: true })).toBeLessThanOrEqual(5);
  });
  it('tricks and touch get the full rate; a settling spring the wake tier', () => {
    expect(targetFps({ ...base, mode: 'trick', anim: 'backflip' })).toBe(30);
    expect(targetFps({ ...base, moving: true })).toBe(30);
    expect(targetFps({ ...base, interacting: true, low: true })).toBe(24);
    expect(targetFps({ ...base, settled: false })).toBe(FPS.wake);
    expect(targetFps({ ...base, settled: false, low: true })).toBe(FPS.wakeLow);
  });
});

describe('travel frame rate', () => {
  // a cat stroll at size 1: 48 px/s, stride 0.5 x 96 px → 1 leg cycle a second
  it('a slow stroll caps at 15 fps', () => {
    expect(travelFps(48, 1, 'walk', 'normal')).toBe(STROLL_FPS);
    expect(travelFps(85, 1.8, 'walk', 'normal')).toBe(STROLL_FPS);
    expect(targetFps({ ...base, mode: 'walk', anim: 'walk', moving: true, speedPx: 48, cyclesPerS: 1 })).toBe(15);
  });
  it('Low Power Mode: ~6 px and 1/8 stride per frame (8 fps for the stroll), runs capped at the profile 10', () => {
    expect(travelFps(48, 1, 'walk', 'low', true)).toBe(8);
    expect(travelFps(28, 0.6, 'walk', 'low', true)).toBe(6); // lazy speed: the floor
    expect(travelFps(180, 3.75, 'run', 'low', true)).toBe(10);
    expect(travelFps(48, 1, 'walk', 'battery', true)).toBe(12);
  });
  it('faster travel gets more frames, never more than the motion tier', () => {
    expect(travelFps(180, 3.75, 'run', 'normal')).toBe(30);
    expect(travelFps(120, 2.5, 'run', 'normal')).toBe(30);
    expect(travelFps(60, 1.2, 'run', 'normal')).toBe(20);
    expect(travelFps(1000, 20, 'run', 'normal', true)).toBe(24);
  });
  it('main ticks at the same rate while travelling (one snapshot per drawn frame)', () => {
    expect(travelTickMs(travelFps(48, 1, 'walk', 'low', true))).toBe(125);
    expect(travelTickMs(travelFps(48, 1, 'walk', 'normal'))).toBe(67);
    expect(travelTickMs(60)).toBe(33); // never faster than the 30 Hz fast tick
  });
});

// ---------------------------------------------------------------- a simulated render loop (what main.ts tick3d does)

function rng(seed = 7): () => number {
  let s = seed;
  return () => {
    s = (s * 48271) % 2147483647;
    return s / 2147483647;
  };
}

interface Sim {
  draws: number[];
  updates: number[];
  fired: string[];
}

/** Run the loop at rest for `ms`, starting with a settle window (a state change at t=0). */
function simulateRest(opts: { ms: number; defs: MicroDef[]; asleep?: boolean; species?: string; settle?: boolean; seed?: number }): Sim {
  const random = rng(opts.seed);
  let micro: MicroState = defaultMicroState();
  const keyframes: number[] = [];
  const out: Sim = { draws: [], updates: [], fired: [] };
  const ctx = { asleep: !!opts.asleep, reducedMotion: false, busyBody: false };
  let now = 1000;
  const settleUntil = opts.settle === false ? 0 : now + SETTLE_MS;
  const input = (t: number): LoopInput => ({ now: t, fps: 0, drawable: true, settleUntil, wakeFps: FPS.wakeLow, keyframes, microAt: nextMicroAt(t, micro, opts.defs, ctx) });
  // the micro timers are armed by the first frame after the pet appeared
  micro = dueMicros(micro, opts.defs, now - 1, ctx, random).state;
  let next: number | null = now;
  let guard = 0;
  while (next !== null && next < 1000 + opts.ms && guard++ < 100_000) {
    now = next;
    const step = planStep(input(now));
    if (step.draw || step.update) {
      const due = dueMicros(micro, opts.defs, now, ctx, random);
      micro = due.state;
      for (const id of due.fire) {
        out.fired.push(id);
        for (const off of microKeyframes(id, opts.species)) keyframes.push(now + off);
      }
      keyframes.sort((a, b) => a - b);
      (step.draw ? out.draws : out.updates).push(now);
    }
    while (keyframes.length && keyframes[0] <= step.consumedUpTo) keyframes.shift();
    next = nextWake(input(now));
  }
  return out;
}

describe('render scheduler at rest', () => {
  it('with nothing due, the loop stops: no timer, no frames', () => {
    const i: LoopInput = { now: 5000, fps: 0, drawable: true, settleUntil: 0, wakeFps: 6, keyframes: [], microAt: null };
    expect(planStep(i)).toMatchObject({ draw: false, update: false });
    expect(nextWake(i)).toBeNull();
    expect(nextWake({ ...i, drawable: false, microAt: 6000 })).toBeNull(); // hidden: nothing at all
  });

  it('a due micro is fired by an update-only step (nothing presented), then drawn as two keyframes', () => {
    const i: LoopInput = { now: 5000, fps: 0, drawable: true, settleUntil: 0, wakeFps: 6, keyframes: [], microAt: 5000 };
    expect(planStep(i)).toMatchObject({ draw: false, update: true });
    const kf = microKeyframes('blink').map((o) => 5000 + o);
    expect(kf).toEqual([5060, 5160]);
    expect(nextWake({ ...i, microAt: 9000, keyframes: kf })).toBe(5060);
    expect(planStep({ ...i, now: 5060, microAt: 9000, keyframes: kf })).toMatchObject({ draw: true, update: false });
    expect(nextWake({ ...i, now: 5060, microAt: 9000, keyframes: [5160] })).toBe(5160);
    expect(nextWake({ ...i, now: 5160, microAt: 9000, keyframes: [] })).toBe(9000);
  });

  it('one blink wakes exactly two presented frames', () => {
    const defs: MicroDef[] = [{ id: 'blink', meanMs: 4500, sleepOk: false, recipe: '' }];
    const sim = simulateRest({ ms: 20_000, defs, settle: false });
    expect(sim.fired.length).toBeGreaterThan(0);
    expect(sim.fired.every((f) => f === 'blink')).toBe(true);
    expect(sim.draws.length).toBe(2 * sim.fired.length);
    expect(sim.updates.length).toBe(sim.fired.length);
  });

  it('every twitch, for every species, draws at most two frames', () => {
    for (const sp of ['cat', 'dog', 'duck', 'frog', 'dragon', 'penguin', 'slime', 'bunny', 'hamster']) {
      const defs = getSpecies(sp)?.micro ?? DEFAULT_MICROS;
      const sim = simulateRest({ ms: 60_000, defs, species: sp, settle: false, seed: 11 });
      expect(sim.draws.length, sp).toBeLessThanOrEqual(2 * sim.fired.length);
      for (const d of defs) {
        const kf = microKeyframes(d.id, sp);
        expect(kf.length, `${sp} ${d.id}`).toBe(2);
        expect(kf[0], `${sp} ${d.id}`).toBeGreaterThan(0);
        for (let i = 1; i < kf.length; i++) expect(kf[i], `${sp} ${d.id}`).toBeGreaterThan(kf[i - 1]);
      }
    }
  });

  it('a minute at rest under Low Power Mode presents well under one frame a second (cat)', () => {
    const defs = scaleMicros(getSpecies('cat')?.micro ?? DEFAULT_MICROS, 'low');
    const sim = simulateRest({ ms: 60_000, defs, species: 'cat' });
    const settleFrames = Math.ceil((SETTLE_MS / 1000) * FPS.wakeLow) + 1;
    expect(sim.draws.length).toBeLessThan(40 + settleFrames);
    expect(sim.draws.length).toBeLessThanOrEqual(2 * sim.fired.length + settleFrames);
  });

  it('asleep: after the settle window, nothing at all (no twitch wakes a sleeping pet)', () => {
    const defs = getSpecies('cat')?.micro ?? DEFAULT_MICROS;
    const sim = simulateRest({ ms: 120_000, defs, asleep: true, species: 'cat' });
    expect(sim.draws.every((t) => t < 1000 + SETTLE_MS)).toBe(true);
    expect(sim.draws.length).toBeLessThanOrEqual(Math.ceil((SETTLE_MS / 1000) * FPS.wakeLow) + 1);
    expect(sim.updates.length).toBe(0);
    expect(nextMicroAt(5000, { ...defaultMicroState(), next: { earFlick: 5100 } }, defs, { asleep: true, reducedMotion: false, busyBody: false })).toBeNull();
  });

  it('the stagger gap delays the next micro; suppressed micros never wake the loop', () => {
    const m = { next: { blink: 100_040 }, lastFireAt: 99_900 };
    expect(nextMicroAt(100_000, m, DEFAULT_MICROS, { asleep: false, reducedMotion: false, busyBody: false })).toBe(100_300);
    expect(nextMicroAt(100_000, { ...m, lastFireAt: -Infinity }, DEFAULT_MICROS, { asleep: false, reducedMotion: false, busyBody: false })).toBe(100_040);
    expect(nextMicroAt(100_000, { ...m, next: { glance: 100_010 } }, DEFAULT_MICROS, { asleep: false, reducedMotion: true, busyBody: false })).toBeNull();
    expect(nextMicroAt(100_000, m, DEFAULT_MICROS, { asleep: false, reducedMotion: false, busyBody: true })).toBeNull();
  });

  it('power saving spaces the twitches out (fewer wake-ups on battery and in Low Power Mode)', () => {
    const cat = getSpecies('cat')?.micro ?? DEFAULT_MICROS;
    expect(scaleMicros(cat, 'normal').map((d) => d.meanMs)).toEqual(cat.map((d) => d.meanMs));
    expect(scaleMicros(cat, 'low').map((d) => d.meanMs)).toEqual(cat.map((d) => d.meanMs * 2));
    expect(scaleMicros(cat, 'battery')[0].meanMs).toBe(cat[0].meanMs * 1.5);
  });

  it('keyframes follow the body tempo for rig-clock twitches, not for blinks', () => {
    expect(microKeyframes('tailTwitch', 'cat', 0.5)[1]).toBeGreaterThan(microKeyframes('tailTwitch', 'cat', 1)[1] * 1.8);
    expect(microKeyframes('blink', 'cat', 0.5)).toEqual(microKeyframes('blink', 'cat', 1));
    expect(microKeyframes('blink', 'frog')[1]).toBeGreaterThan(250);
  });

  it('a settle window draws at the wake tier, then stops', () => {
    const i: LoopInput = { now: 1000, fps: 0, drawable: true, settleUntil: 1000 + SETTLE_MS, wakeFps: 6, keyframes: [], microAt: null };
    expect(planStep(i).draw).toBe(true);
    expect(nextWake(i)).toBeCloseTo(1000 + 1000 / 6);
    expect(planStep({ ...i, now: 1000 + SETTLE_MS }).draw).toBe(false);
    expect(nextWake({ ...i, now: 1000 + SETTLE_MS })).toBeNull();
  });

  it('a moving tier draws every tick and wakes early only for a micro', () => {
    const i: LoopInput = { now: 1000, fps: 10, drawable: true, settleUntil: 0, wakeFps: 6, keyframes: [], microAt: null };
    expect(planStep(i).draw).toBe(true);
    expect(nextWake(i)).toBe(1100);
    expect(nextWake({ ...i, microAt: 1040 })).toBe(1040);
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
