/**
 * The toy (design/attention/SPEC.md §2.1): a small ball or species toy with gravity, floor bounce and walls. Pure.
 * The toy never leaves the pet's display: a throw toward another display hits the wall and drops.
 */
import { ATTENTION } from './generated.js';
import type { ToyKind } from './types.js';

export interface Toy {
  kind: ToyKind;
  /** centre, global DIP */
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  displayId: number;
  /** the user is dragging it */
  held: boolean;
  /** a pet carries it (drawn at its mouth; physics off) */
  carriedBy: string | null;
  /** on the floor and still */
  resting: boolean;
  /** the hardest floor hit during the last step, px/s (0 or absent: none). The bounce sound plays on it, as it lands. */
  impact?: number;
}

export interface ToyFloor {
  left: number;
  right: number;
  /** floor line (feet y) */
  y: number;
  /** another display touches this wall: hiding past it would draw the pet on the neighbour */
  sharedLeft?: boolean;
  sharedRight?: boolean;
}

const F = ATTENTION.games.fetch;

export function toyKindFor(species: string): ToyKind {
  return ATTENTION.toys.bySpecies[species] ?? ATTENTION.toys.bySpecies['*'] ?? 'ball';
}

export function makeToy(kind: ToyKind, x: number, floor: ToyFloor, displayId: number, scale = 1): Toy {
  const radius = (ATTENTION.toys.kinds[kind]?.radiusPx ?? 7) * scale;
  return { kind, x: Math.min(floor.right - radius, Math.max(floor.left + radius, x)), y: floor.y - radius, vx: 0, vy: 0, radius, displayId, held: false, carriedBy: null, resting: true };
}

/** Integrate one step. Sub-steps keep fast throws from tunnelling through the floor. */
export function stepToy(t: Toy, dtMs: number, floor: ToyFloor): Toy {
  if (t.held || t.carriedBy || t.resting) return t.impact ? { ...t, impact: 0 } : t;
  let { x, y, vx, vy } = t;
  let resting = false;
  let impact = 0;
  const steps = Math.max(1, Math.ceil(dtMs / 16));
  const dt = dtMs / 1000 / steps;
  const ground = floor.y - t.radius;
  for (let i = 0; i < steps; i++) {
    vy += F.gravity * dt;
    x += vx * dt;
    y += vy * dt;
    if (x < floor.left + t.radius) {
      x = floor.left + t.radius;
      vx = Math.abs(vx) * F.restitution;
    } else if (x > floor.right - t.radius) {
      x = floor.right - t.radius;
      vx = -Math.abs(vx) * F.restitution;
    }
    if (y >= ground) {
      y = ground;
      if (Math.abs(vy) > 60) {
        impact = Math.max(impact, Math.abs(vy));
        vy = -Math.abs(vy) * F.restitution;
        vx *= F.friction;
      } else {
        vy = 0;
        vx *= Math.pow(F.friction, dt * 10); // rolling friction
      }
    }
    if (y >= ground && vy === 0 && Math.abs(vx) < F.settleSpeed) {
      vx = 0;
      resting = true;
      break;
    }
  }
  return { ...t, x, y, vx, vy, resting, impact };
}

export interface DragSample {
  t: number;
  x: number;
  y: number;
}

/** Throw velocity from the last `throwWindowMs` of drag samples, capped. */
export function throwVelocity(samples: readonly DragSample[]): { vx: number; vy: number } {
  if (samples.length < 2) return { vx: 0, vy: 0 };
  const last = samples[samples.length - 1];
  const from = [...samples].reverse().find((s) => last.t - s.t >= F.throwWindowMs) ?? samples[0];
  const dt = Math.max(1, last.t - from.t) / 1000;
  let vx = (last.x - from.x) / dt;
  let vy = (last.y - from.y) / dt;
  const sp = Math.hypot(vx, vy);
  if (sp > F.maxThrowSpeed) {
    vx *= F.maxThrowSpeed / sp;
    vy *= F.maxThrowSpeed / sp;
  }
  return { vx, vy };
}

/** Let go of a held toy. */
export function releaseToy(t: Toy, v: { vx: number; vy: number }): Toy {
  return { ...t, held: false, carriedBy: null, vx: v.vx, vy: v.vy, resting: false };
}
