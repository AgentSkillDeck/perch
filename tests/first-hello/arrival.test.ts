import { describe, expect, it } from 'vitest';
import { ARRIVAL_DROP_PX, ARRIVAL_MIN_DROP_PX, arrivalStartY, type ArrivalCtx } from '../../src/shared/first-hello.js';
import { createPet, floorY, step, type DisplayInfo, type PetEnv, type PetEvent, type PetState } from '../../src/shared/state-machine.js';

describe('first hello: the arrival drop', () => {
  const D1: DisplayInfo = { id: 1, bounds: { x: 0, y: 0, width: 1470, height: 956 }, workArea: { x: 0, y: 33, width: 1470, height: 923 } };
  // a second display above-left, negative coordinates, with a Dock-shortened work area
  const D2: DisplayInfo = { id: 2, bounds: { x: -1920, y: -1080, width: 1920, height: 1080 }, workArea: { x: -1920, y: -1080, width: 1920, height: 1010 } };
  // a very short strip of a display (a squashed virtual screen)
  const SHORT: DisplayInfo = { id: 3, bounds: { x: 0, y: 0, width: 800, height: 170 }, workArea: { x: 0, y: 0, width: 800, height: 170 } };
  const ok: ArrivalCtx = { reducedMotion: false, fullscreen: false, meeting: false, quiet: false };

  it('starts a little above the floor, with the whole pet inside the display', () => {
    for (const d of [D1, D2]) {
      const y = arrivalStartY(d, 138, ok)!;
      expect(floorY(d) - y).toBe(ARRIVAL_DROP_PX);
      expect(y - 138).toBeGreaterThanOrEqual(d.bounds.y);
    }
    // a short display: a shorter drop, the head still on screen
    const y = arrivalStartY(SHORT, 100, ok);
    expect(y).toBe(100);
    expect(arrivalStartY(SHORT, 140, ok)).toBeNull(); // only 30 px to spare: just appear
    expect(floorY(SHORT) - 100).toBeGreaterThanOrEqual(ARRIVAL_MIN_DROP_PX);
  });

  it('just appears under reduced motion, in full screen, in a meeting or Quiet', () => {
    for (const k of ['reducedMotion', 'fullscreen', 'meeting', 'quiet'] as const) expect(arrivalStartY(D1, 138, { ...ok, [k]: true }), k).toBeNull();
  });

  const baseEnv = (): PetEnv => ({
    displays: [D1, D2],
    width: 110,
    height: 138,
    walkSpeed: 50,
    runSpeed: 200,
    walkAround: true,
    sleepWhenIdle: true,
    idleToSleepMs: 60_000,
    chaseCursor: false,
    cursor: null,
    paused: false,
  });
  const drop = (d: DisplayInfo, e: PetEnv) => {
    let s: PetState = createPet([D1, D2], { x: d.workArea.x + d.workArea.width / 2, displayId: d.id });
    s = { ...s, y: arrivalStartY(d, 138, ok)!, vx: 0, vy: 0 };
    const events: PetEvent[] = [];
    let maxY = -Infinity;
    for (let t = 0; t < 2000; t += 33) {
      const r = step(s, 33, e, () => 0.5);
      s = r.state;
      events.push(...r.events);
      maxY = Math.max(maxY, s.y);
    }
    return { s, events, maxY };
  };

  it('with Perch on windows: a window top between the start and the floor catches it, exactly on the edge', () => {
    const x = D1.workArea.width / 2;
    const top = floorY(D1) - 70; // inside the 140 px drop
    const e = { ...baseEnv(), ledges: [{ id: 7, displayId: 1, y: top, left: x - 300, right: x + 300, winX: x - 300 }] };
    const { s, events, maxY } = drop(D1, e);
    expect(maxY).toBeLessThanOrEqual(top);
    expect(s.y).toBe(top);
    expect(s.perch?.id).toBe(7);
    expect(events.filter((ev) => ev.type === 'landed')).toHaveLength(1);
  });

  it('with Perch on windows: a window top above the start is ignored, and it lands on the floor', () => {
    const x = D1.workArea.width / 2;
    const e = { ...baseEnv(), ledges: [{ id: 8, displayId: 1, y: floorY(D1) - 400, left: x - 300, right: x + 300, winX: x - 300 }] };
    const { s, events, maxY } = drop(D1, e);
    expect(maxY).toBeLessThanOrEqual(floorY(D1));
    expect(s.y).toBe(floorY(D1));
    expect(s.perch ?? null).toBeNull();
    expect(events.filter((ev) => ev.type === 'landed')).toHaveLength(1);
  });

  it('falls, bounces a little and lands exactly on the floor (never through it), on every display', () => {
    const env = (d: DisplayInfo): PetEnv => ({
      displays: [D1, D2],
      width: 110,
      height: 138,
      walkSpeed: 50,
      runSpeed: 200,
      walkAround: true,
      sleepWhenIdle: true,
      idleToSleepMs: 60_000,
      chaseCursor: false,
      cursor: null,
      paused: false,
    });
    for (const d of [D1, D2]) {
      let s: PetState = createPet([D1, D2], { x: d.workArea.x + d.workArea.width / 2, displayId: d.id });
      s = { ...s, y: arrivalStartY(d, 138, ok)!, vx: 0, vy: 0 };
      const events: PetEvent[] = [];
      let maxY = -Infinity;
      for (let t = 0; t < 2000; t += 33) {
        const r = step(s, 33, env(d), () => 0.5);
        s = r.state;
        events.push(...r.events);
        maxY = Math.max(maxY, s.y);
        expect(s.displayId).toBe(d.id);
      }
      expect(maxY).toBeLessThanOrEqual(floorY(d));
      expect(s.y).toBe(floorY(d));
      expect(s.mode).not.toBe('fall');
      expect(events.filter((e) => e.type === 'landed')).toHaveLength(1);
      expect(events.some((e) => e.type === 'bounce')).toBe(true);
    }
  });
});
