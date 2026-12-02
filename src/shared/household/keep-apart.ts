/**
 * The floor is shared (design/multi-pet/SPEC.md §2.1). Wander and patrol targets are post-filtered so a pet does not
 * settle overlapping another; passing while walking is fine. Targets stay on the pet's own display. Pure.
 */
import { SOCIAL } from './social-generated.js';
import { clampToFloor, type Floor } from './world.js';

export interface ApartPet {
  x: number;
  width: number;
  displayId: number;
}

/** Move `targetX` to the nearest spot at least `gap × max(width)` from every other pet on the same display. */
export function keepApart(targetX: number, self: ApartPet, others: readonly ApartPet[], floors: Record<number, Floor>, gapMul = SOCIAL.limits.keepApartGap): number {
  const same = others.filter((o) => o.displayId === self.displayId);
  const clamp = (x: number) => clampToFloor(x, self, floors);
  const ok = (x: number) => same.every((o) => Math.abs(x - o.x) >= (self.width + o.width) / 2 + gapMul * Math.max(self.width, o.width) - 0.5);
  const start = clamp(targetX);
  if (ok(start)) return start;
  // search outward from the target, both directions, in small steps
  const step = Math.max(4, self.width / 8);
  for (let d = step; d < 4000; d += step) {
    for (const x of [start + d, start - d]) {
      const c = clamp(x);
      if (c === x && ok(c)) return c;
    }
  }
  return start;
}
