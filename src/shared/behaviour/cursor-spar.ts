/**
 * Banjo shadow-boxes the mouse cursor when it lingers beside him (pure; main/pet-controller.ts feeds it the 500 ms
 * cursor samples). Only beside him: a cursor ON his body is a pat, a rub or a tap about to happen, never a target.
 *
 * Rare on purpose, so it stays a surprise: the cursor has to sit still in the ring around him for a few seconds,
 * he only answers one linger in two, and never more than once per cooldown. Never while he is busy, asleep, in a
 * play-together run, under reduced motion, DND, quiet hours or a focus session (the caller's `allowed`).
 */

/** Seconds the cursor must sit still beside him. */
export const CURSOR_SPAR_DWELL_MS = 2500;
/** A cursor that drifts more than this from where it settled has not lingered (DIP). */
export const CURSOR_SPAR_STILL_PX = 36;
/** Between two shadow-boxes. */
export const CURSOR_SPAR_COOLDOWN_MS = 15 * 60_000;
/** Of the lingers that qualify, the share he answers. */
export const CURSOR_SPAR_CHANCE = 0.5;

export interface CursorSparState {
  /** where the cursor settled, and when; null while it is away or moving */
  anchor: { x: number; y: number; at: number } | null;
  /** this linger has been rolled for already (answered or not) */
  rolled: boolean;
  lastAt: number;
}

export function initialCursorSpar(): CursorSparState {
  return { anchor: null, rolled: false, lastAt: -Infinity };
}

export interface CursorSparInput {
  now: number;
  /** global DIP; null when off his display */
  cursor: { x: number; y: number } | null;
  /** his box: centre x, feet y, width, height (global DIP) */
  pet: { x: number; y: number; width: number; height: number };
  /** idle, awake, not in a run, motion and sounds of this kind allowed right now */
  allowed: boolean;
}

/** Is the cursor in the ring beside him (in front, at his height, not on his body)? Returns the side, or 0. */
export function besideSide(cursor: { x: number; y: number }, pet: CursorSparInput['pet']): -1 | 0 | 1 {
  const dx = cursor.x - pet.x;
  const half = pet.width / 2;
  const top = pet.y - pet.height * 1.1;
  if (cursor.y < top || cursor.y > pet.y + 8) return 0;
  const ax = Math.abs(dx);
  if (ax < half * 0.9 || ax > half + pet.width * 1.6) return 0;
  return dx > 0 ? 1 : -1;
}

export interface CursorSparStep {
  state: CursorSparState;
  /** shadow-box now, facing this way */
  fire: -1 | 1 | null;
}

export function stepCursorSpar(s: CursorSparState, i: CursorSparInput, rng: () => number): CursorSparStep {
  const side = i.cursor ? besideSide(i.cursor, i.pet) : 0;
  if (!i.cursor || side === 0) return { state: { ...s, anchor: null, rolled: false }, fire: null };
  const a = s.anchor;
  if (!a || Math.hypot(i.cursor.x - a.x, i.cursor.y - a.y) > CURSOR_SPAR_STILL_PX) {
    // it moved: a new linger starts here
    return { state: { ...s, anchor: { x: i.cursor.x, y: i.cursor.y, at: i.now }, rolled: false }, fire: null };
  }
  if (s.rolled || i.now - a.at < CURSOR_SPAR_DWELL_MS) return { state: s, fire: null };
  if (!i.allowed || i.now - s.lastAt < CURSOR_SPAR_COOLDOWN_MS) return { state: s, fire: null };
  // one roll per linger: he answers about half of them
  if (rng() >= CURSOR_SPAR_CHANCE) return { state: { ...s, rolled: true }, fire: null };
  return { state: { ...s, rolled: true, lastAt: i.now }, fire: side };
}
