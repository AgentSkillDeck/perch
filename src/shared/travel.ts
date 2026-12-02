/**
 * Frame rate while the pet travels (walk / run on the ground), shared by the overlay's render loop and main's tick
 * (perf/REPORT.md "Opus pass"). Pure.
 *
 * Each presented frame of the overlay costs ~0.6-1 % of a core on macOS, so a walk draws only as many frames as its
 * on-screen motion needs: each frame moves the pet at most `stepPx` CSS px and the legs at most 1/`perCycle` of a
 * stride. A slow stroll caps at 15 fps; the power profile tightens both (Low Power Mode: 6 px and 8 frames per stride,
 * so a 48 px/s cat stroll draws 8 frames a second). Main ticks at the same rate and the overlay draws one frame per
 * snapshot, so frames and snapshots stay in step (no judder from two unsynchronised clocks).
 */
import type { PowerProfile } from './power.js';
import { POWER_LIMITS } from './power.js';

export const TRAVEL: Readonly<Record<PowerProfile, { stepPx: number; perCycle: number; min: number }>> = {
  normal: { stepPx: 3, perCycle: 12, min: 8 },
  battery: { stepPx: 4, perCycle: 10, min: 6 },
  low: { stepPx: 6, perCycle: 8, min: 6 },
};

/** A slow stroll (anim 'walk') never needs more than this. */
export const STROLL_FPS = 15;
export const TRAVEL_TOP_FPS = 30;
export const TRAVEL_TOP_FPS_LOW = 24;

/**
 * @param speedPx on-screen speed, CSS px/s
 * @param cyclesPerS leg cycles per second (speed / stride)
 * @param low Low quality (the setting, or a battery / Low Power Mode profile)
 */
export function travelFps(speedPx: number, cyclesPerS: number, anim: string, profile: PowerProfile = 'normal', low = false): number {
  const t = TRAVEL[profile];
  const need = Math.max(t.min, Math.abs(speedPx) / t.stepPx, Math.abs(cyclesPerS) * t.perCycle);
  let cap = low ? TRAVEL_TOP_FPS_LOW : TRAVEL_TOP_FPS;
  if (anim === 'walk') cap = Math.min(cap, STROLL_FPS);
  const profileCap = POWER_LIMITS[profile].fpsCap;
  if (profileCap !== null) cap = Math.min(cap, profileCap);
  return Math.min(cap, Math.ceil(need));
}
