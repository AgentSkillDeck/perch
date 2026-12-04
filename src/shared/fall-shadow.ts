/**
 * The shadow of a falling pet stays on the ground it will land on (the floor or a window top), and grows and darkens
 * as the pet comes down. Pure: main sends the ground line (PetSnapshot.groundY), the overlay draws the ellipse.
 */
import { floorY, landingLedge, type DisplayInfo, type PetEnv, type PetState } from './state-machine.js';

/**
 * The ground under a falling pet: the window top it will come down on (the same ledge the fall itself lands on, see
 * state-machine.ts landingLedge), else its display's floor.
 */
export function fallGroundY(st: Pick<PetState, 'x' | 'y' | 'fallIgnore'>, d: DisplayInfo, env: PetEnv): number {
  const floor = floorY(d);
  const ledge = landingLedge(env, st, st.y, floor);
  return ledge ? ledge.y : floor;
}

/** Closer than this the pet's own contact shadow (pet3d) is right: no floor shadow. */
export const FALL_SHADOW_MIN_GAP = 3;
/** At or above this height the shadow is at its smallest and faintest. */
export const FALL_SHADOW_FAR_GAP = 320;

export interface FallShadow {
  /** ellipse size, CSS px */
  width: number;
  height: number;
  /** 0..1 */
  opacity: number;
}

/** The floor shadow for a pet `gap` px above its ground, or null when it is (nearly) standing on it. */
export function fallShadow(gap: number, petWidth: number): FallShadow | null {
  if (!Number.isFinite(gap) || gap < FALL_SHADOW_MIN_GAP || petWidth <= 0) return null;
  const near = 1 - Math.min(1, gap / FALL_SHADOW_FAR_GAP); // 1 on the ground .. 0 far up
  const width = petWidth * (0.45 + 0.5 * near);
  return { width, height: width * 0.26, opacity: 0.1 + 0.3 * near };
}
