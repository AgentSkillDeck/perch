import { describe, expect, it } from 'vitest';
import { FALL_SHADOW_FAR_GAP, FALL_SHADOW_MIN_GAP, fallGroundY, fallShadow } from '../src/shared/fall-shadow.js';
import { createPet, floorY, step, type DisplayInfo, type PetEnv, type PetState } from '../src/shared/state-machine.js';

const D1: DisplayInfo = { id: 1, bounds: { x: 0, y: 0, width: 1470, height: 956 }, workArea: { x: 0, y: 33, width: 1470, height: 923 } };
const env = (over: Partial<PetEnv> = {}): PetEnv => ({
  displays: [D1],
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
  ...over,
});

describe('fall shadow: size and darkness', () => {
  it('none when the pet is on (or within a hair of) its ground: the contact shadow does that', () => {
    expect(fallShadow(0, 110)).toBeNull();
    expect(fallShadow(FALL_SHADOW_MIN_GAP - 0.5, 110)).toBeNull();
    expect(fallShadow(NaN, 110)).toBeNull();
    expect(fallShadow(50, 0)).toBeNull();
  });

  it('grows and darkens as the pet comes down, and stays small and faint high up', () => {
    let prev = fallShadow(FALL_SHADOW_FAR_GAP * 2, 110)!;
    expect(prev).toEqual(fallShadow(FALL_SHADOW_FAR_GAP, 110));
    for (let gap = FALL_SHADOW_FAR_GAP; gap >= FALL_SHADOW_MIN_GAP; gap -= 7) {
      const s = fallShadow(gap, 110)!;
      expect(s.width).toBeGreaterThanOrEqual(prev.width);
      expect(s.opacity).toBeGreaterThanOrEqual(prev.opacity);
      expect(s.height).toBeCloseTo(s.width * 0.26);
      prev = s;
    }
    const near = fallShadow(FALL_SHADOW_MIN_GAP, 110)!;
    const far = fallShadow(FALL_SHADOW_FAR_GAP, 110)!;
    expect(near.width).toBeGreaterThan(far.width * 1.8);
    expect(near.opacity).toBeGreaterThan(far.opacity * 3);
    expect(near.opacity).toBeLessThanOrEqual(0.4);
  });
});

describe('fall shadow: the ground it waits on', () => {
  const pet = (y: number, x = 700): Pick<PetState, 'x' | 'y' | 'fallIgnore'> => ({ x, y, fallIgnore: null });

  it('the display floor, with no window in the way', () => {
    expect(fallGroundY(pet(500), D1, env())).toBe(floorY(D1));
    expect(fallGroundY(pet(500), D1, env({ ledges: [] }))).toBe(floorY(D1));
  });

  it('a window top below the pet (Perch on windows) catches the shadow; one above, beside or left behind does not', () => {
    const ledge = { id: 7, displayId: 1, y: 700, left: 500, right: 900, winX: 500 };
    expect(fallGroundY(pet(500), D1, env({ ledges: [ledge] }))).toBe(700);
    expect(fallGroundY(pet(750), D1, env({ ledges: [ledge] }))).toBe(floorY(D1)); // already below it
    expect(fallGroundY(pet(500, 300), D1, env({ ledges: [ledge] }))).toBe(floorY(D1)); // not over it
    expect(fallGroundY({ ...pet(500), fallIgnore: 7 }, D1, env({ ledges: [ledge] }))).toBe(floorY(D1)); // hopped off it
  });

  it('a dropped pet: the shadow stays on the floor and only grows until it lands', () => {
    let s: PetState = { ...createPet([D1], { x: 700, displayId: 1 }), y: floorY(D1) - 300 };
    let prevW = 0;
    for (let t = 0; t < 1500 && s.mode === 'fall'; t += 16) {
      const ground = fallGroundY(s, D1, env());
      expect(ground).toBe(floorY(D1));
      if (s.vy >= 0) {
        // coming down (not the little bounce back up): never smaller than the frame before
        const sh = fallShadow(ground - s.y, 110);
        if (sh) {
          expect(sh.width).toBeGreaterThanOrEqual(prevW);
          prevW = sh.width;
        }
      } else prevW = 0;
      s = step(s, 16, env(), () => 0.5).state;
    }
    expect(s.y).toBe(floorY(D1));
  });
});
