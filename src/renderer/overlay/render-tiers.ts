/**
 * The 3D pet's frame-rate tiers and the render loop's next wake-up (pure, unit-tested; perf/REPORT.md fixes 3 and 6).
 *
 * - 30 fps (24 on Low quality) while the pet travels, does a trick, or is touched, squished, petted or chatted to
 * - 12 fps (8 on Low) for a stationary ambient anim (groom, knead, stare, stretch): they read fine at 12
 * - 12 fps for a micro twitch (blink ≈ 120 ms) or a settling spring on a resting body (6 asleep)
 * - 5 fps at rest (breathing), 2 fps asleep
 * - 0 when hidden, off-screen or paused
 */
import { eligible, MICRO_STAGGER_MS, type MicroCtx, type MicroDef, type MicroState } from '../../shared/behaviour/micro.js';

export const REST_ANIMS: ReadonlySet<string> = new Set(['idle', 'sit', 'sleep', 'loaf']);

export const FPS = { motion: 30, motionLow: 24, ambient: 12, ambientLow: 8, micro: 12, microAsleep: 6, rest: 5, asleep: 2 } as const;

export interface TierInput {
  /** pet drawn on this display, 3D, document visible */
  visible: boolean;
  paused: boolean;
  /** quality === 'low' */
  low: boolean;
  mode: string;
  anim: string;
  /** translating right now, or legs still catching up with the distance walked */
  moving: boolean;
  /** squish, petting, tumble, effects alive, chat open, listening, thinking */
  interacting: boolean;
  /** a micro twitch fired in the last ~350 ms */
  microBusy: boolean;
  /** the body spring and recent micro twitches have come to rest */
  settled: boolean;
}

export function targetFps(i: TierInput): number {
  if (!i.visible || i.paused) return 0;
  const restingBody = i.mode === 'idle' || i.mode === 'sit' || i.mode === 'sleep';
  if (!restingBody || i.moving || i.interacting) return i.low ? FPS.motionLow : FPS.motion;
  if (!REST_ANIMS.has(i.anim)) return i.low ? FPS.ambientLow : FPS.ambient;
  // a sleeping twitch (ear flick, tail) reads at 6 fps; 12 fps bursts doubled the asleep frame rate
  if (i.microBusy || !i.settled) return i.mode === 'sleep' ? FPS.microAsleep : FPS.micro;
  return i.mode === 'sleep' ? FPS.asleep : FPS.rest;
}

/**
 * Milliseconds until the loop should run again: the tier's frame interval, or earlier when a micro twitch that can
 * actually fire now is due. A micro that the context suppresses (asleep, reduced motion, dragged) never wakes the
 * loop; dueMicros reschedules it on the next frame (asleep used to run at 5 fps for twitches that never fired).
 */
export function nextDelay(fps: number, now: number, micro: Readonly<MicroState>, defs: readonly MicroDef[], ctx: MicroCtx): number {
  let delay = 1000 / Math.max(fps, FPS.asleep);
  // nothing can fire before the stagger gap has passed
  const earliest = Math.max(16, micro.lastFireAt + MICRO_STAGGER_MS - now);
  for (const d of defs) {
    if (!eligible(d, ctx)) continue;
    const due = micro.next[d.id];
    if (due !== undefined) delay = Math.min(delay, Math.max(earliest, due - now));
  }
  return delay;
}
