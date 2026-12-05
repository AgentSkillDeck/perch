/**
 * More ways to touch a pet: headpats, belly rubs, a pat while it naps (BEHAVIOUR_SPEC §6 additions). Pure: the
 * overlay feeds hover samples taken over a pet's box with the button up (the same samples the rub detector gets),
 * main decides what the pet does with what this module recognises.
 *
 * A stroke is told apart from the other pointer gestures like this:
 * - tap, double tap, hold and drag need the button down (gestures.ts); a stroke is button-up hover, and any press
 *   resets it
 * - a pass-through (the pointer crossing the pet on its way somewhere) is too fast, too short or goes one way only
 * - the existing rub (petting) is back-and-forth anywhere at 80..1500 px/s; a headpat is a slower stroke over the head,
 *   a belly rub is a rub over the lower body. Both can run alongside the rub: the petting loop keeps purring.
 */

/** One hover sample, in pet-box CSS px (0,0 = the box's top-left). */
export interface HoverSample {
  x: number;
  y: number;
  t: number;
}

/**
 * Where the head and belly are in the pet's box, CSS px from the top. `headLine`: samples above it are on the head;
 * `bellyLine`: samples below it are on the belly or chin. Taken once when a stroke starts (from the rig's projected
 * head on a 3D pet, from box fractions otherwise) so a bobbing head never moves the zones mid-stroke.
 */
export interface StrokeBox {
  width: number;
  height: number;
  headLine: number;
  bellyLine: number;
}

export type StrokeKind = 'headpat' | 'bellyRub';

/** Samples older than this are forgotten. */
export const STROKE_WINDOW_MS = 1500;
/** A pause this long ends the stroke (the zones are measured again for the next one). */
export const STROKE_GAP_MS = 400;
/** A stroke shorter than this is a brush past, never a pat. */
export const STROKE_MIN_MS = 500;
export const STROKE_MIN_SAMPLES = 5;
/** Share of samples that must land in the zone. */
export const STROKE_ZONE_SHARE = 0.7;
/** A headpat is slow: between these mean speeds (px/s). Faster back-and-forth over the head is ordinary petting. */
export const HEADPAT_MIN_SPEED = 30;
export const HEADPAT_MAX_SPEED = 450;
/** A headpat goes there and back at least once (a single slow pass is the pointer moving on). */
export const HEADPAT_MIN_REVERSALS = 1;
/** A headpat's path covers at least this much of the box width (and never less than HEADPAT_MIN_PATH_PX). */
export const HEADPAT_MIN_PATH_SHARE = 0.6;
export const HEADPAT_MIN_PATH_PX = 40;
/** A belly rub is a rub: back and forth at least this often, at rub speed. */
export const BELLY_MIN_REVERSALS = 3;
export const BELLY_MIN_SPEED = 80;
export const BELLY_MAX_SPEED = 1500;
/** After a stroke is recognised, the same pet waits this long before another (one reaction per pat, not a stutter). */
export const STROKE_COOLDOWN_MS = 4000;

/** Zones from box fractions: the sprite and Codex pets, and a 3D pet before its head is measured. */
export function boxZones(width: number, height: number): StrokeBox {
  return { width, height, headLine: height * 0.42, bellyLine: height * 0.55 };
}

/**
 * Zones around a measured head centre (box px): the head reaches a little below its centre; the belly starts a
 * little further down, never above 45% of the box (a tall pet's head is high, its belly still mid-body).
 */
export function headZones(width: number, height: number, headY: number): StrokeBox {
  if (!Number.isFinite(headY)) return boxZones(width, height);
  const headLine = Math.min(height * 0.7, Math.max(height * 0.15, headY + height * 0.12));
  const bellyLine = Math.min(height * 0.9, Math.max(height * 0.45, headLine + height * 0.1));
  return { width, height, headLine, bellyLine };
}

/** Direction changes along one axis, counting only segments of at least `minSeg` px (jitter is not a stroke). */
export function reversalsAlong(samples: readonly HoverSample[], axis: 'x' | 'y', minSeg: number): number {
  let dir = 0;
  let segStart = samples.length ? samples[0][axis] : 0;
  let last = segStart;
  let n = 0;
  for (let i = 1; i < samples.length; i++) {
    const v = samples[i][axis];
    const d = v - last;
    if (d !== 0) {
      const nd = d > 0 ? 1 : -1;
      if (dir === 0) dir = nd;
      else if (nd !== dir) {
        if (Math.abs(last - segStart) >= minSeg) {
          n++;
          segStart = last;
        }
        dir = nd;
      }
    }
    last = v;
  }
  return n;
}

/** What a run of hover samples over one pet is, or null (nothing yet, or not a stroke). */
export function classifyStroke(samples: readonly HoverSample[], box: StrokeBox): StrokeKind | null {
  if (samples.length < STROKE_MIN_SAMPLES) return null;
  const first = samples[0];
  const last = samples[samples.length - 1];
  const durMs = last.t - first.t;
  if (durMs < STROKE_MIN_MS) return null;
  let path = 0;
  let head = 0;
  let belly = 0;
  for (let i = 0; i < samples.length; i++) {
    const s = samples[i];
    if (s.y <= box.headLine) head++;
    if (s.y >= box.bellyLine) belly++;
    if (i > 0) {
      const dx = s.x - samples[i - 1].x;
      const dy = s.y - samples[i - 1].y;
      path += Math.hypot(dx, dy);
    }
  }
  const speed = path / (durMs / 1000);
  // strokes go side to side or front to back (down the head on screen): count turns on whichever axis has them; a
  // turn needs a segment of a tenth of the box, so hand jitter on the other axis never counts
  const reversals = Math.max(reversalsAlong(samples, 'x', Math.max(6, box.width * 0.1)), reversalsAlong(samples, 'y', Math.max(6, box.height * 0.1)));
  const n = samples.length;

  if (
    head / n >= STROKE_ZONE_SHARE &&
    speed >= HEADPAT_MIN_SPEED &&
    speed <= HEADPAT_MAX_SPEED &&
    reversals >= HEADPAT_MIN_REVERSALS &&
    path >= Math.max(HEADPAT_MIN_PATH_PX, box.width * HEADPAT_MIN_PATH_SHARE)
  ) {
    return 'headpat';
  }
  if (belly / n >= STROKE_ZONE_SHARE && speed >= BELLY_MIN_SPEED && speed <= BELLY_MAX_SPEED && reversals >= BELLY_MIN_REVERSALS) {
    return 'bellyRub';
  }
  return null;
}

export interface StrokeState {
  samples: HoverSample[];
  /** the zones for the stroke in progress; null between strokes */
  box: StrokeBox | null;
  /** when the last stroke was recognised (-Infinity: never) */
  firedAt: number;
}

export function defaultStrokeState(): StrokeState {
  return { samples: [], box: null, firedAt: -Infinity };
}

/**
 * Feed one hover sample (box px). `zones` is called only when a new stroke starts. Returns the next state and what
 * this sample completed, if anything (at most once per STROKE_COOLDOWN_MS).
 */
export function strokeStep(s: StrokeState, x: number, y: number, t: number, zones: () => StrokeBox): { state: StrokeState; fired: StrokeKind | null } {
  const prev = s.samples[s.samples.length - 1];
  const fresh = !prev || t - prev.t > STROKE_GAP_MS || t < prev.t;
  const box = fresh || !s.box ? zones() : s.box;
  const kept = fresh ? [] : s.samples.filter((p) => t - p.t <= STROKE_WINDOW_MS);
  if (prev && !fresh && prev.x === x && prev.y === y) return { state: s, fired: null };
  const samples = [...kept, { x, y, t }];
  if (t - s.firedAt < STROKE_COOLDOWN_MS) return { state: { samples, box, firedAt: s.firedAt }, fired: null };
  const fired = classifyStroke(samples, box);
  if (fired) return { state: { samples: [], box: null, firedAt: t }, fired };
  return { state: { samples, box, firedAt: s.firedAt }, fired: null };
}

/** The pointer left the pet, pressed, or the pet went away: forget the stroke (the cooldown stays). */
export function endStroke(s: StrokeState): StrokeState {
  return s.samples.length || s.box ? { samples: [], box: null, firedAt: s.firedAt } : s;
}

// ---------------------------------------------------------------- what the pet does

/**
 * The touch reactions main plays (hidden tricks in src/shared/tricks/touch.ts, same ids), with the sound each one
 * makes. `sound` is an existing species reaction key, so every species already has a clip or voice for it
 * (src/shared/sound-map.ts); `packSound` is the key a gallery or imported pet uses instead (its default voice set).
 */
export interface TouchReactionDef {
  /** rig anim while it plays */
  anim: string;
  /** rig anim under reduced motion (no roll, no flop) */
  calmAnim: string;
  holdMs: number;
  sound: 'petting' | 'doubleTap' | 'squishRelease' | 'bonk5' | 'tap' | 'greet';
  packSound: 'petting' | 'doubleTap' | 'tap' | 'greet';
}

export type TouchReactionId = 'headpat' | 'bellyUp' | 'sleepyStretch' | 'rollOver' | 'sitPretty';

export const TOUCH_REACTIONS: Record<TouchReactionId, TouchReactionDef> = {
  // eyes closed, leaning into the hand (the overlay holds pose.pet up while it plays)
  headpat: { anim: 'sit', calmAnim: 'sit', holdMs: 2600, sound: 'petting', packSound: 'petting' },
  // flops belly-up and wriggles
  bellyUp: { anim: 'coma', calmAnim: 'sit', holdMs: 2600, sound: 'doubleTap', packSound: 'greet' },
  // napping, patted: a long sleepy stretch and a sigh, then back to sleep
  sleepyStretch: { anim: 'stretch', calmAnim: 'stretch', holdMs: 2200, sound: 'bonk5', packSound: 'petting' },
  // napping, patted again (or rubbed on the belly): rolls belly-up, still asleep, then curls back up
  rollOver: { anim: 'coma', calmAnim: 'stretch', holdMs: 3000, sound: 'petting', packSound: 'petting' },
  // the pose from the menu: sits pretty and holds still for a photo or a clip
  sitPretty: { anim: 'sit', calmAnim: 'sit', holdMs: 8000, sound: 'tap', packSound: 'greet' },
};

/**
 * A rub starting on a napping pet waits this long before its sleepy reaction: the overlay recognises a belly rub from
 * the same strokes a moment after the rub begins, and a belly rub rolls the pet over instead of stretching it.
 */
export const SLEEPY_RUB_DELAY_MS = 700;

/** The touch reactions a pet plays without waking up: its eyes stay closed through them. */
export const NAP_REACTIONS: readonly string[] = ['sleepyStretch', 'rollOver'];

/** True while a snapshot's reaction is one the pet sleeps through (the overlay sets PetPose.asleep from it). */
export function sleepsThrough(reaction: string | undefined): boolean {
  return reaction !== undefined && NAP_REACTIONS.includes(reaction);
}

/** A pat on a napping pet gets at most one sleepy reaction this often (a long stroke never loops stretches). */
export const SLEEPY_PAT_GAP_MS = 12_000;
/** An awake headpat or belly flop at most this often per pet (the stroke detector's cooldown is per gesture). */
export const TOUCH_REACTION_GAP_MS = 3000;
/**
 * Keep stroking and the pet keeps leaning in (each new headpat restarts the hold), but it makes its happy sound only
 * once in this long: a long stroke is a lean with one purr, not a purr every few seconds.
 */
export const TOUCH_SOUND_GAP_MS = 10_000;

/**
 * What a napping pet does when patted, rubbed or stroked: a stretch, or a roll onto its back. A belly rub always rolls
 * it over; otherwise it takes turns (n counts the sleepy pats so far: 0, 1, 2…).
 */
export function sleepyPatFor(kind: 'rub' | StrokeKind, n: number): 'sleepyStretch' | 'rollOver' {
  if (kind === 'bellyRub') return 'rollOver';
  return n % 2 === 0 ? 'sleepyStretch' : 'rollOver';
}
