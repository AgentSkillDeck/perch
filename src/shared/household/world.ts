/**
 * The household's per-tick picture of every pet (design/multi-pet/SPEC.md §2.1). Pure data, rebuilt each tick.
 */
import type { BodyMood, Needs, Personality } from '../behaviour/vocab.js';

export interface WorldPet {
  id: string;
  species: string;
  name: string;
  /** feet centre x and feet y, global DIP */
  x: number;
  y: number;
  width: number;
  height: number;
  displayId: number;
  facing: -1 | 1;
  asleep: boolean;
  /** awake, grounded, idle/sit or a calm behaviour ≥ 3 s, not reacting/held/eating/chatting, not in a JointRun or game */
  available: boolean;
  needs: Needs;
  personality: Personality;
  mood: BodyMood;
}

export interface Floor {
  /** walls of the pet's own display (the pet never crosses on its own) */
  left: number;
  right: number;
  y: number;
  /** another display touches this wall (bottoms overlapping): anything past it would be drawn over there */
  sharedLeft?: boolean;
  sharedRight?: boolean;
}

export interface World {
  now: number;
  pets: WorldPet[];
  floors: Record<number, Floor>;
}

export function petById(w: World, id: string): WorldPet | undefined {
  return w.pets.find((p) => p.id === id);
}

/** Centre distance in multiples of the larger box width. Infinity across displays. */
export function distanceWidths(a: WorldPet, b: WorldPet): number {
  if (a.displayId !== b.displayId) return Infinity;
  return Math.abs(a.x - b.x) / Math.max(1, a.width, b.width);
}

/** Clamp an x target to the pet's own display (half a box inside each wall). */
export function clampToFloor(x: number, pet: Pick<WorldPet, 'width' | 'displayId'>, floors: Record<number, Floor>): number {
  const f = floors[pet.displayId];
  if (!f) return x;
  const lo = f.left + pet.width / 2;
  const hi = f.right - pet.width / 2;
  return Math.min(hi, Math.max(lo, x));
}
