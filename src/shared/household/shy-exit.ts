/**
 * Privacy shy: everyone leaves together (design/multi-pet/SPEC.md §3.8, A.2). Pure.
 * Per display, the pet nearest an edge leads and the others follow 120 ms apart, all through that edge OF THEIR OWN
 * display. A pet's overlay part is hidden only once its whole box is past the edge: no teleport. Reduced motion: all
 * fade out together in 400 ms. Return: reverse order, 400 ms apart; the leader peeks first.
 */
import type { Floor, WorldPet } from './world.js';

export const SHY_STAGGER_MS = 120;
export const RETURN_STAGGER_MS = 400;
export const FADE_MS = 400;

export interface ShyExit {
  petId: string;
  /** 'fade': both walls of this display are shared, so walking off would draw the pet on a neighbour */
  edge: 'left' | 'right' | 'fade';
  /** walk (run) here: the box fully past the edge */
  exitX: number;
  delayMs: number;
  leader: boolean;
}

export function planShyExit(pets: readonly WorldPet[], floors: Record<number, Floor>): ShyExit[] {
  const out: ShyExit[] = [];
  const byDisplay = new Map<number, WorldPet[]>();
  for (const p of pets) byDisplay.set(p.displayId, [...(byDisplay.get(p.displayId) ?? []), p]);
  for (const [displayId, group] of byDisplay) {
    const f = floors[displayId];
    if (!f) continue;
    const walls: ('left' | 'right')[] = [];
    if (!f.sharedLeft) walls.push('left');
    if (!f.sharedRight) walls.push('right');
    if (walls.length === 0) {
      for (const p of group) out.push({ petId: p.id, edge: 'fade', exitX: p.x, delayMs: 0, leader: false });
      continue;
    }
    const dist = (p: WorldPet) => Math.min(...walls.map((w) => (w === 'left' ? p.x - f.left : f.right - p.x)));
    const leader = [...group].sort((a, b) => dist(a) - dist(b))[0];
    const edge: 'left' | 'right' = walls.length === 1 ? walls[0] : leader.x - f.left <= f.right - leader.x ? 'left' : 'right';
    const order = [leader, ...group.filter((p) => p !== leader).sort((a, b) => (edge === 'left' ? a.x - b.x : b.x - a.x))];
    order.forEach((p, i) => {
      out.push({ petId: p.id, edge, exitX: edge === 'left' ? f.left - p.width / 2 - 2 : f.right + p.width / 2 + 2, delayMs: i * SHY_STAGGER_MS, leader: i === 0 });
    });
  }
  return out;
}

/** Hide a pet's part of the overlay only once its whole box has passed the edge. */
export function pastEdge(p: Pick<WorldPet, 'x' | 'width'>, exit: Pick<ShyExit, 'edge'>, f: Floor): boolean {
  if (exit.edge === 'fade') return true;
  return exit.edge === 'left' ? p.x + p.width / 2 <= f.left : p.x - p.width / 2 >= f.right;
}

/** Return order: reverse of the exit, 400 ms apart, the (old) leader first to peek. */
export function planShyReturn(exits: readonly ShyExit[]): { petId: string; delayMs: number; peekFirst: boolean }[] {
  const leaders = exits.filter((e) => e.leader);
  const rest = exits.filter((e) => !e.leader).reverse();
  return [...leaders, ...rest].map((e, i) => ({ petId: e.petId, delayMs: i * RETURN_STAGGER_MS, peekFirst: e.leader }));
}
