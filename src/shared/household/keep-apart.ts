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
  id?: string;
}

/**
 * Move `targetX` to the nearest spot at least `gap × max(width)` from every other pet on the same display. `gapMul`
 * may be per pet (friends sit closer: director.ts sitGap).
 */
export function keepApart(targetX: number, self: ApartPet, others: readonly ApartPet[], floors: Record<number, Floor>, gapMul: number | ((o: ApartPet) => number) = SOCIAL.limits.keepApartGap): number {
  const same = others.filter((o) => o.displayId === self.displayId);
  const clamp = (x: number) => clampToFloor(x, self, floors);
  const gap = (o: ApartPet) => (typeof gapMul === 'number' ? gapMul : gapMul(o));
  const ok = (x: number) => same.every((o) => Math.abs(x - o.x) >= (self.width + o.width) / 2 + gap(o) * Math.max(self.width, o.width) - 0.5);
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

/** Pets overlap more than this share of the narrower box: one of them steps aside after a joint behaviour. */
export const OVERLAP_SHARE = 0.3;

/**
 * After a joint behaviour (a scuffle ends nose to nose, a pounce lands on top): pets of `ids` that overlap another
 * pet on their display by more than OVERLAP_SHARE of the narrower box step aside to the nearest free spot. Sleeping
 * pets and `fixed` pets never move. Returns the moves (pet id → x), on each pet's own floor.
 */
export function spreadApart(ids: readonly string[], pets: readonly (ApartPet & { id: string; asleep?: boolean })[], floors: Record<number, Floor>, fixed: readonly string[] = []): Record<string, number> {
  const moves: Record<string, number> = {};
  const placed = pets.map((p) => ({ ...p }));
  for (const id of ids) {
    const me = placed.find((p) => p.id === id);
    if (!me || me.asleep || fixed.includes(id)) continue;
    const others = placed.filter((o) => o.id !== id && o.displayId === me.displayId);
    const overlaps = others.some((o) => (me.width + o.width) / 2 - Math.abs(me.x - o.x) > OVERLAP_SHARE * Math.min(me.width, o.width));
    if (!overlaps) continue;
    const x = keepApart(me.x, me, others, floors, 0.1);
    if (Math.abs(x - me.x) < 2) continue;
    moves[id] = x;
    me.x = x;
  }
  return moves;
}
