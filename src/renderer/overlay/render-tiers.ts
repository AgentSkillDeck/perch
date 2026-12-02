/**
 * The 3D pet's render scheduler (pure, unit-tested; perf/REPORT.md "Opus pass").
 *
 * On macOS every presented frame of the transparent, always-on-top overlay costs about 0.6-1 % of a core, mostly in
 * the GPU process, whatever is drawn; an isolated frame costs the most because the display link spins up for it
 * (perf/REPORT.md "Platform floor": 0.07 % at 0 fps, 1.0-1.6 % at 1 fps). So a pet at rest draws NOTHING: the last
 * frame stays on the transparent window. The loop wakes only for discrete events and draws a bounded number of
 * frames for each:
 *
 * - a micro twitch (blink, ear flick, tail twitch, glance): fired in an update-only step (nothing presented), then
 *   two keyframes, the twitch's peak and its end (`microKeyframes`)
 * - a state change (new anim, mode, size, facing, position) or a hover near the pet: a short settle window at the
 *   wake tier so the rig's pose eases finish, then nothing
 * - asleep: nothing at all; the Zzz is a static DOM ladder
 *
 * While the pet moves the frame rate follows its on-screen speed (`travelFps`): enough frames that each one moves the
 * pet a few px and the legs a fraction of a stride, capped at 15 for a stroll and by the power profile.
 */
import { eligible, MICRO_STAGGER_MS, type MicroCtx, type MicroDef, type MicroState } from '../../shared/behaviour/micro.js';
import type { PowerProfile } from '../../shared/power.js';
import { travelFps } from '../../shared/travel.js';

export { travelFps } from '../../shared/travel.js';

export const REST_ANIMS: ReadonlySet<string> = new Set(['idle', 'sit', 'sleep', 'loaf']);

export const FPS = { motion: 30, motionLow: 24, stroll: 15, ambient: 10, ambientLow: 5, wake: 10, wakeLow: 6, rest: 0, asleep: 0 } as const;

/** After a state change the rig's pose eases (approach) settle within about this long; render through it. */
export const SETTLE_MS = 1200;
/** A hover near the pet (glance follows the cursor) keeps the wake tier this long after the last move. */
export const HOVER_MS = 400;
/** The cursor glance reaches this far from the pet (main.ts frame3d); farther moves change no pixel. */
export const GLANCE_RADIUS_PX = 420;

export interface TierInput {
  /** pet drawn on this display, 3D, document visible */
  visible: boolean;
  paused: boolean;
  /** quality === 'low' (the setting, or a battery / Low Power Mode profile) */
  low: boolean;
  mode: string;
  anim: string;
  /** translating right now, or legs still catching up with the distance walked */
  moving: boolean;
  /** squish, petting, tumble, effects alive, chat open, listening, thinking */
  interacting: boolean;
  /** the body spring has come to rest */
  settled: boolean;
  /** on-screen speed, CSS px/s (travel tier) */
  speedPx?: number;
  /** leg cycles per second (gait phase rate, travel tier) */
  cyclesPerS?: number;
  profile?: PowerProfile;
}

export function targetFps(i: TierInput): number {
  if (!i.visible || i.paused) return 0;
  const restingBody = i.mode === 'idle' || i.mode === 'sit' || i.mode === 'sleep';
  const top = i.low ? FPS.motionLow : FPS.motion;
  if (i.interacting) return top;
  // walking or running on the ground: speed-driven (tricks, drags and falls keep the full rate)
  if ((i.mode === 'walk' || i.mode === 'run') && i.speedPx !== undefined) return travelFps(i.speedPx, i.cyclesPerS ?? 0, i.anim, i.profile, i.low);
  if (!restingBody || i.moving) return top;
  if (!REST_ANIMS.has(i.anim)) return i.low ? FPS.ambientLow : FPS.ambient;
  if (!i.settled) return i.low ? FPS.wakeLow : FPS.wake;
  return i.mode === 'sleep' ? FPS.asleep : FPS.rest;
}

/**
 * Duration (ms) of each micro twitch, the longest any rig plays it (rigs read `tw.k(id, dur)` / `eyes.blink(dur)`):
 * the end keyframe must land after the twitch is over, or the pet freezes mid-blink until the next event.
 */
export const MICRO_MS: Readonly<Record<string, number>> = {
  blink: 120,
  glance: 400,
  earFlick: 250,
  tailTwitch: 500,
  sniff: 300,
  shiver: 300,
  feather: 600,
  throatPulse: 400,
  jiggle: 300,
  smokePuff: 600,
};
/** Rigs whose blink is longer than the 120 ms default (eyes.blink(durS) in pets/*.ts). */
export const BLINK_MS: Readonly<Record<string, number>> = { bunny: 210, frog: 250, penguin: 160 };
const DEFAULT_MICRO_MS = 400;
/** Slack after a twitch's end before the end keyframe (timer jitter; the rig clock advances by real dt). */
export const KEYFRAME_SLACK_MS = 40;

export function microDurationMs(id: string, species?: string): number {
  if (id === 'blink' && species && BLINK_MS[species]) return BLINK_MS[species];
  return MICRO_MS[id] ?? DEFAULT_MICRO_MS;
}

/**
 * Twitches whose pose eases back after the twitch itself (the head follows a glance with a 10/s ease, ears and
 * feathers spring back): the end keyframe waits this much longer (rig-clock ms), so the frame that stays on screen is
 * at rest. Measured per rig, worst case, to within 0.01 rad / 1 % scale (tests/micro-keyframes.test.ts).
 */
export const EASE_TAIL_MS: Readonly<Record<string, number>> = { glance: 480, earFlick: 530, feather: 220, smokePuff: 40 };

/**
 * Render times (ms after the fire) for a twitch at rest: its peak, and its end once the pose is back at rest. Twitches
 * run on the rig clock, which advances at the body mood's tempo (0.6-1.4), so a slow mood stretches them; blinks run
 * on real time (Eyes.update uses dt).
 */
export function microKeyframes(id: string, species?: string, tempo = 1): [number, number] {
  const k = id === 'blink' ? 1 : 1 / Math.max(0.3, tempo);
  const d = microDurationMs(id, species) * k;
  return [Math.round(d / 2), Math.ceil(d + (KEYFRAME_SLACK_MS + (EASE_TAIL_MS[id] ?? 0)) * k)];
}

/**
 * Micro rates under power saving: at rest every twitch is a wake-up of the display link, so on battery they come
 * 1.5x less often, under Low Power Mode 2x (a cat blinks every ~9 s instead of ~4.5 s).
 */
export const MICRO_RATE_SCALE: Readonly<Record<PowerProfile, number>> = { normal: 1, battery: 1.5, low: 2 };

export function scaleMicros(defs: readonly MicroDef[], profile: PowerProfile | undefined): MicroDef[] {
  const k = MICRO_RATE_SCALE[profile ?? 'normal'];
  return k === 1 ? [...defs] : defs.map((d) => ({ ...d, meanMs: d.meanMs * k }));
}

/** When the next micro that can actually fire is due (respecting the stagger gap), or null: none can. */
export function nextMicroAt(now: number, micro: Readonly<MicroState>, defs: readonly MicroDef[], ctx: MicroCtx): number | null {
  // asleep, twitches never wake the loop: the sleeping pet draws no frames at all
  if (ctx.asleep) return null;
  const earliest = micro.lastFireAt + MICRO_STAGGER_MS;
  let at: number | null = null;
  for (const d of defs) {
    if (!eligible(d, ctx)) continue;
    const due = micro.next[d.id];
    if (due === undefined) continue;
    const t = Math.max(earliest, due);
    if (at === null || t < at) at = t;
  }
  return at === null ? null : Math.max(at, now);
}

export interface LoopInput {
  now: number;
  /** targetFps() for this moment */
  fps: number;
  /** the pet is drawable (visible, 3D, document visible, not paused) */
  drawable: boolean;
  /** render at the wake tier until this time (a state change or hover) */
  settleUntil: number;
  /** the wake tier's fps (6 on Low, else 10) */
  wakeFps: number;
  /** pending keyframe render times, ascending */
  keyframes: readonly number[];
  /** nextMicroAt(), or null */
  microAt: number | null;
}

export interface LoopStep {
  /** present a frame now */
  draw: boolean;
  /** advance the rig without presenting (fires a due micro at rest) */
  update: boolean;
  /** drop pending keyframes at or before this time (they are drawn by this step) */
  consumedUpTo: number;
}

/** Keyframes this close to now are drawn now (timer jitter). */
const KEYFRAME_EARLY_MS = 6;

/** What the render loop does now (src/renderer/overlay/main.ts tick3d). */
export function planStep(i: LoopInput): LoopStep {
  const { now } = i;
  if (!i.drawable) return { draw: false, update: false, consumedUpTo: Infinity };
  // a moving or animating tier: every tick draws
  if (i.fps > 0) return { draw: true, update: false, consumedUpTo: now + KEYFRAME_EARLY_MS };
  // at rest (or asleep): nothing is drawn unless something asks for it
  const draw = now < i.settleUntil || (i.keyframes.length > 0 && i.keyframes[0] <= now + KEYFRAME_EARLY_MS);
  const update = !draw && i.microAt !== null && i.microAt <= now + 1;
  return { draw, update, consumedUpTo: draw ? now + KEYFRAME_EARLY_MS : -Infinity };
}

/**
 * When the loop should run next (performance.now() clock), or null: nothing is pending, stop until an event wakes
 * it. Call after the step's frame, with the keyframes and micro timers it produced.
 */
export function nextWake(i: LoopInput): number | null {
  const { now } = i;
  if (!i.drawable) return null;
  if (i.fps > 0) {
    let next = now + 1000 / i.fps;
    // wake early for a due micro so it starts on time
    if (i.microAt !== null) next = Math.min(next, Math.max(now + 16, i.microAt));
    return next;
  }
  let next = Infinity;
  if (now < i.settleUntil) next = Math.min(i.settleUntil, now + 1000 / i.wakeFps);
  if (i.keyframes.length) next = Math.min(next, i.keyframes[0]);
  if (i.microAt !== null) next = Math.min(next, i.microAt);
  return next === Infinity ? null : Math.max(next, now + 1);
}
