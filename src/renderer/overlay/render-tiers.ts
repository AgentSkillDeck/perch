/**
 * The 3D pet's frame-rate tiers and the render loop's next wake-up (pure, unit-tested; perf/REPORT.md fixes 3 and 6).
 *
 * - 30 fps (24 on Low quality) while the pet travels, does a trick, or is touched, squished, petted or chatted to
 * - 10 fps (5 on Low) for a stationary ambient anim (groom, knead, stare, stretch)
 * - 10 fps (6 on Low) for a micro twitch (blink ≈ 120 ms) or a settling spring on a resting body
 * - 2 fps at rest (breathing; 1 on Low), 0.125 fps asleep (one frame every 8 s, with the Zzz step; no twitch wake-ups)
 * - "Low" is the Low quality setting or a battery / Low Power Mode power profile (effectiveQuality)
 * - 0 when hidden, off-screen or paused
 *
 * Why so low: on macOS every presented frame of the transparent, display-sized, always-on-top overlay costs about
 * 0.5-1 % of a core in the GPU process and the renderer whatever is drawn (perf/REPORT.md "Platform floor": a minimal
 * Electron window drawing one WebGL clear measured 1.0 % at 1 fps, 1.7-2 % at 2 fps, 3.2 % at 5 fps, 0.07 % at 0 fps).
 * At rest and asleep the frame count is the cost.
 */
import { eligible, MICRO_STAGGER_MS, type MicroCtx, type MicroDef, type MicroState } from '../../shared/behaviour/micro.js';

export const REST_ANIMS: ReadonlySet<string> = new Set(['idle', 'sit', 'sleep', 'loaf']);

export const FPS = { motion: 30, motionLow: 24, ambient: 10, ambientLow: 5, micro: 10, microLow: 6, rest: 2, restLow: 1, asleep: 0.125 } as const;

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
  // asleep, twitches do not speed the loop up: at 4-6 fps they tripled the asleep frame rate (perf/REPORT.md)
  if (i.mode === 'sleep') return FPS.asleep;
  if (i.microBusy || !i.settled) return i.low ? FPS.microLow : FPS.micro;
  return i.low ? FPS.restLow : FPS.rest;
}

/**
 * Milliseconds until the loop should run again: the tier's frame interval, or earlier when a micro twitch that can
 * actually fire now is due. A micro that the context suppresses (asleep, reduced motion, dragged) never wakes the
 * loop; dueMicros reschedules it on the next frame (asleep used to run at 5 fps for twitches that never fired).
 */
export function nextDelay(fps: number, now: number, micro: Readonly<MicroState>, defs: readonly MicroDef[], ctx: MicroCtx): number {
  let delay = 1000 / Math.max(fps, FPS.asleep);
  // asleep, twitches wait for the next sleep frame: a wake-up per ear flick doubled the asleep frame count, and each
  // isolated frame costs the most (the display link spins up for it)
  if (ctx.asleep) return delay;
  // nothing can fire before the stagger gap has passed
  const earliest = Math.max(16, micro.lastFireAt + MICRO_STAGGER_MS - now);
  for (const d of defs) {
    if (!eligible(d, ctx)) continue;
    const due = micro.next[d.id];
    if (due !== undefined) delay = Math.min(delay, Math.max(earliest, due - now));
  }
  return delay;
}
