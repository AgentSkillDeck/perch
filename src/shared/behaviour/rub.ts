/**
 * Hover-rub ("petting") detector, BEHAVIOUR_SPEC §6. Pure: feed pointer
 * samples taken over the pet rect with the button up.
 *
 * Petting starts at >= 3 direction reversals within 1200 ms, each segment
 * >= 6 px, at 80..1500 px/s. It stays active while reversals keep arriving
 * within 700 ms. intensity = clamp(reversalsPerSec / 4, 0, 1).
 */

export const RUB_WINDOW_MS = 1200;
export const RUB_HOLD_MS = 700;
export const RUB_MIN_SEGMENT_PX = 6;
export const RUB_MIN_SPEED = 80;
export const RUB_MAX_SPEED = 1500;
export const RUB_MIN_REVERSALS = 3;

export interface RubState {
  lastX: number;
  lastDir: -1 | 0 | 1;
  segStartX: number;
  /** timestamps (ms) of confirmed reversals, newest last */
  reversals: number[];
  active: boolean;
  intensity: number;
  /** time of the last sample; -1 before the first */
  lastT: number;
}

export function defaultRubState(): RubState {
  return { lastX: 0, lastDir: 0, segStartX: 0, reversals: [], active: false, intensity: 0, lastT: -1 };
}

function finish(s: RubState, x: number, lastDir: -1 | 0 | 1, segStartX: number, reversals: number[], t: number): RubState {
  const recent = reversals.filter((r) => t - r <= RUB_WINDOW_MS);
  const last = recent.length ? recent[recent.length - 1] : -Infinity;
  const active = recent.length >= RUB_MIN_REVERSALS || (s.active && t - last <= RUB_HOLD_MS);
  const perSec = recent.filter((r) => t - r <= 1000).length;
  const intensity = active ? Math.min(1, Math.max(0, perSec / 4)) : 0;
  return { lastX: x, lastDir, segStartX, reversals: recent, active, intensity, lastT: t };
}

/**
 * Feed one hover sample. Call it again with the same x when the pointer rests
 * so the 700 ms hold can expire. `y` is accepted for the signature but the
 * detector only measures horizontal strokes.
 */
export function rubStep(s: RubState, x: number, _y: number, t: number): RubState {
  if (s.lastT < 0) return { ...s, lastX: x, segStartX: x, lastDir: 0, lastT: t };
  const dt = t - s.lastT;
  if (dt < 0) return s;
  // a pause longer than the hold ends the rub and starts a fresh segment
  if (dt > RUB_HOLD_MS) return { lastX: x, lastDir: 0, segStartX: x, reversals: [], active: false, intensity: 0, lastT: t };

  const dx = x - s.lastX;
  if (dx === 0 || dt === 0) return finish(s, x, s.lastDir, s.segStartX, s.reversals, t);

  const speed = Math.abs(dx) / (dt / 1000);
  if (speed < RUB_MIN_SPEED || speed > RUB_MAX_SPEED) {
    // not a rubbing stroke: break the segment, keep the reversal history
    return finish(s, x, 0, x, s.reversals, t);
  }
  const dir: -1 | 1 = dx > 0 ? 1 : -1;
  if (s.lastDir === 0) return finish(s, x, dir, s.lastX, s.reversals, t);
  if (dir === s.lastDir) return finish(s, x, dir, s.segStartX, s.reversals, t);

  // direction flipped: the completed segment must be long enough; otherwise it is jitter
  const seg = Math.abs(s.lastX - s.segStartX);
  if (seg < RUB_MIN_SEGMENT_PX) return finish(s, x, s.lastDir, s.segStartX, s.reversals, t);
  return finish(s, x, dir, s.lastX, [...s.reversals, t], t);
}
