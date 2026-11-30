import type { TrickMotion } from '../state-machine.js';

/** Where the pet is, in overlay-local CSS pixels. */
export interface PetRectInfo {
  x: number;
  y: number;
  width: number;
  height: number;
  /** horizontal centre */
  cx: number;
  /** vertical centre */
  cy: number;
  /** bottom of the sprite (feet) */
  feetY: number;
  facing: 1 | -1;
}

export type ParticleKind = 'heart' | 'confetti' | 'spark' | 'emoji' | 'sprite' | 'puff' | 'star';

export interface ParticleSpec {
  kind: ParticleKind;
  x: number;
  y: number;
  vx: number;
  vy: number;
  /** DIP/s², default 0 */
  gravity?: number;
  /** per-second velocity damping 0..1, default 0 */
  drag?: number;
  ttlMs: number;
  size: number;
  color?: string;
  /** for `emoji` */
  text?: string;
  rotation?: number;
  /** radians per second */
  spin?: number;
  /** fade out during the last part of the life (default true) */
  fade?: boolean;
  /** floor to bounce on (overlay y). undefined = no floor */
  floorY?: number;
  /** restitution when hitting floorY, default 0.4 */
  bounce?: number;
  delayMs?: number;
  /** sine wobble on x, amplitude in px */
  wobble?: number;
}

export interface StickerSpec {
  x: number;
  y: number;
  text: string;
  size: number;
  ttlMs: number;
  rotation?: number;
}

export interface BallSpec {
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  color: string;
  floorY: number;
}

export interface PetTransform {
  dx?: number;
  dy?: number;
  /** degrees */
  rotate?: number;
  scaleX?: number;
  scaleY?: number;
}

/**
 * Everything a trick may do. The overlay renderer implements this on top of
 * its effects canvas; unit tests use a recording fake.
 */
export interface TrickContext {
  pet: PetRectInfo;
  view: { width: number; height: number };
  /** pet display scale (pack scale × size setting) to size effects consistently */
  scale: number;
  quips: string[];
  rng(): number;

  spawn(p: ParticleSpec): void;
  sticker(s: StickerSpec): void;
  /** Throw a ball. `onLand` fires with the overlay x where it came to rest. */
  ball(b: BallSpec, onLand: (x: number) => void): void;
  bubble(text: string, ms: number): void;
  /** Procedural squash/jump/spin of the sprite, t goes 0 → 1 over `ms`. */
  petTransform(ms: number, fn: (t: number) => PetTransform): void;
  /** Shake the overlay contents (never other windows). */
  shake(ms: number, amplitude: number): void;
  after(ms: number, fn: () => void): void;
  /** Tell the state machine where the ball landed (fetch). */
  fetchTarget(x: number): void;
}

export interface Trick {
  id: string;
  name: string;
  description: string;
  /** What the pet's body does while the trick runs. */
  motion: TrickMotion;
  /** For `hold`: how long the pet stands still. For `fetch`: how long to wait for the ball. */
  holdMs: number;
  run(ctx: TrickContext): void;
}

export function pick<T>(ctx: Pick<TrickContext, 'rng'>, items: readonly T[]): T {
  return items[Math.floor(ctx.rng() * items.length) % items.length];
}

export function range(ctx: Pick<TrickContext, 'rng'>, lo: number, hi: number): number {
  return lo + ctx.rng() * (hi - lo);
}
