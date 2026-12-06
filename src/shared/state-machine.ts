/**
 * Pet state machine. Pure TS: no Electron, no DOM, no timers.
 *
 * Coordinates are global DIP (Electron's screen space). `x`/`y` is the pet's
 * feet point (bottom-centre of the sprite). Gravity pulls the pet onto the
 * bottom edge of the current display's work area, so it sits on the Dock or
 * taskbar. The caller (main process) owns the clock and calls `step()`.
 *
 * Designed multi-instance ready: every function takes and returns one PetState,
 * so a controller can hold several pets.
 */

import type { BehaviourPick } from './behaviour/chooser.js';
import { logUniform } from './behaviour/chooser.js';
import type { Ledge } from './perch-windows.js';
import { clampToBounds, flightBounds, flightSpec, pathDurationMs, planFlight, type FlightPoint } from './behaviour/temperament.js';

export type PetMode = 'idle' | 'walk' | 'run' | 'sit' | 'sleep' | 'drag' | 'fall' | 'trick';

/** What the utility chooser committed to (BEHAVIOUR_SPEC §2). null = legacy decide(). */
export interface ActiveBehaviour {
  /** species behaviour id */
  id: string;
  /** index into behaviour.variants (0 if none) */
  variant: number;
  /** rig anim to show while mode is idle/sit/trick-hold */
  anim: string;
  /** ms epoch */
  startedAt: number;
  durationMs: number;
}

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * One display in DIP (Electron's global coordinate space). Displays left of or above the primary have negative
 * origins; mixed scale factors do not change DIP geometry, so nothing here multiplies by `scaleFactor` (it is carried
 * for diagnostics and tests).
 */
export interface DisplayInfo {
  id: number;
  bounds: Rect;
  workArea: Rect;
  scaleFactor?: number;
}

export type TrickMotion = 'none' | 'hold' | 'zoomies' | 'fetch' | 'flight';

export interface TrickState {
  id: string;
  motion: TrickMotion;
  /** For `hold`: how long to stand still (ms). For `fetch`: how long to wait for the ball. */
  holdMs: number;
  /** zoomies: 0 = to first wall, 1 = to other wall, 2 = home. fetch: 0 = waiting for ball, 1 = to ball, 2 = home. */
  phase: number;
  targetX: number | null;
  homeX: number;
  elapsedMs: number;
  /** rig animation while holding (default happy) */
  anim?: string;
  /** flight: the waypoints (feet point, global DIP); `phase` is the index of the next one */
  path?: FlightPoint[];
  /** flight: px/s */
  speed?: number;
  /** flight: ms left hovering at the waypoint just reached */
  waitMs?: number;
}

/** Behaviour ids of a household-scripted walk (`goTo`): the run variant moves at run speed. */
export const SCRIPTED_WALK = 'scripted:walk';
export const SCRIPTED_RUN = 'scripted:run';

export interface PetState {
  mode: PetMode;
  x: number;
  y: number;
  vx: number;
  vy: number;
  facing: 1 | -1;
  displayId: number;
  /** ms spent in the current mode. */
  modeMs: number;
  /** planned ms for idle/sit/walk before the next decision. */
  modeDurationMs: number;
  /** ms since the user last touched the pet. */
  sinceInteractionMs: number;
  walkTargetX: number | null;
  /** When running after the cursor. */
  chasing: boolean;
  trick: TrickState | null;
  /** what the chooser committed to; null = legacy */
  behaviour: ActiveBehaviour | null;
  /** "Perch on windows": the window ledge the pet stands on, as last seen (absent/null = on the floor) */
  perch?: Ledge | null;
  /** the window a falling pet just left: it does not land on it again on the way down */
  fallIgnore?: number | null;
}

export interface PetEnv {
  displays: DisplayInfo[];
  /** Sprite size on screen in DIP (frame size × pack scale × user size). */
  width: number;
  height: number;
  walkSpeed: number;
  runSpeed: number;
  walkAround: boolean;
  sleepWhenIdle: boolean;
  idleToSleepMs: number;
  chaseCursor: boolean;
  cursor: { x: number; y: number } | null;
  paused: boolean;
  /** Utility chooser (§5). When present it replaces the private decide(). */
  choose?: (s: PetState, nowMs: number) => BehaviourPick | null;
  /** From powerMonitor (§8). When defined, hard sleep also needs systemIdleMs ≥ idleToSleepMs. */
  systemIdleMs?: number;
  /** false under DND, reduced motion, user active (§7.3). Never walk/run when false. */
  travelAllowed?: boolean;
  /** a focus session runs (src/shared/focus.ts): no wandering, the pet sits and watches for long stretches */
  focus?: boolean;
  /** ms epoch of this step; feeds ActiveBehaviour.startedAt and the chooser. */
  nowMs?: number;
  /**
   * "Perch on windows" (src/shared/perch-windows.ts). Absent = the mode is off (or not wanted now: shy, full screen):
   * a perched pet drops to the floor. null = on, but no fresh window snapshot yet: a perched pet stays where it is.
   */
  ledges?: Ledge[] | null;
  /** species id: looks up a `flight` behaviour's style (behaviour/temperament.ts FLIGHTS) */
  species?: string;
  /** set by ledgeEnv: the real displays under a perched pet's ledge view (a flight off a window uses the whole screen) */
  groundDisplays?: DisplayInfo[];
  /** "Personality" calm = 0.5: flights go half as far and high (default 1) */
  flightScale?: number;
}

export type PetEvent =
  | { type: 'landed'; impact: number }
  | { type: 'bounce'; impact: number }
  | { type: 'display-changed'; from: number; to: number }
  | { type: 'trick-done'; id: string }
  | { type: 'slept' }
  | { type: 'woke' }
  | { type: 'chase-start' }
  | { type: 'chase-end' }
  /** landed on a window ledge */
  | { type: 'perched'; id: number }
  /** left a window ledge: `gone` = the window closed, minimised, moved away or got covered; `off` = the mode went off */
  | { type: 'unperched'; reason: 'gone' | 'off' | 'hop' | 'sleep' };

export type PetAction =
  | { type: 'dragStart' }
  | { type: 'dragMove'; x: number; y: number }
  | { type: 'dragEnd'; vx: number; vy: number }
  | { type: 'tap' }
  | { type: 'longPress' }
  | { type: 'wake' }
  | { type: 'nap' }
  /** `displayId`: the display the caller means (Bring here: the cursor's; shy / go: the current one; removal: the new one) */
  | { type: 'teleport'; x: number; y: number; displayId?: number }
  | { type: 'startTrick'; id: string; motion: TrickMotion; holdMs: number; anim?: string }
  | { type: 'squish'; amount: number }
  | { type: 'squishEnd' }
  | { type: 'fetchTarget'; x: number }
  | { type: 'cancelTrick' }
  /** start a chosen behaviour (body → mode mapping, §2) */
  | { type: 'behave'; pick: BehaviourPick }
  /** a reaction: startTrick motion 'hold' with anim; id → trick id */
  | { type: 'react'; id: string; anim: string; holdMs: number }
  /** household scripts (joint behaviours, attention steps, games): walk (or run) to x on the pet's own display */
  | { type: 'goTo'; x: number; run?: boolean }
  /** household scripts: turn to face a direction */
  | { type: 'face'; dir: 1 | -1 }
  /** "Perch on windows": leap onto a window ledge (walks below it first when it is out of reach); no id = the frontmost */
  | { type: 'hop'; ledgeId?: number }
  /** "Perch on windows": hop down off the ledge */
  | { type: 'hopDown' }
  /**
   * fly a given path (a household show-off loop); clamped to the work area. Without travel (reduced motion, quiet):
   * `calm` held in place instead. `asked`: the user asked for it (a bird's Fly trick): it flies even with "Walk
   * around" off or the cursor by the pet (the caller already chose the reduced-motion hop and checked quiet).
   */
  | { type: 'fly'; id: string; anim: string; path: FlightPoint[]; calm: string; speedMul?: number; endOnPath?: boolean; asked?: boolean };

/** Longest patrol leg (§2). */
export const PATROL_MAX_PX = 600;

export const GRAVITY = 2400; // DIP/s²
export const BOUNCE_MIN_SPEED = 420; // vertical speed above which landing bounces
export const BOUNCE_RESTITUTION = 0.35;
export const MAX_THROW_SPEED = 2600;
export const CHASE_STOP_DISTANCE = 48;
export const CHASE_MAX_MS = 8000;
export const LONG_PRESS_SIT_MS = 4000;

export type Rng = () => number;

// ---------- geometry helpers ----------

export function rectContains(r: Rect, x: number, y: number): boolean {
  return x >= r.x && x < r.x + r.width && y >= r.y && y < r.y + r.height;
}

export function findDisplay(displays: DisplayInfo[], id: number): DisplayInfo | undefined {
  return displays.find((d) => d.id === id);
}

export function displayAt(displays: DisplayInfo[], x: number, y: number): DisplayInfo | undefined {
  return displays.find((d) => rectContains(d.bounds, x, y));
}

/** Nearest display to a point, measured to the bounds rectangle. */
export function nearestDisplay(displays: DisplayInfo[], x: number, y: number): DisplayInfo {
  let best = displays[0];
  let bestDist = Infinity;
  for (const d of displays) {
    const dx = Math.max(d.bounds.x - x, 0, x - (d.bounds.x + d.bounds.width));
    const dy = Math.max(d.bounds.y - y, 0, y - (d.bounds.y + d.bounds.height));
    const dist = dx * dx + dy * dy;
    if (dist < bestDist) {
      bestDist = dist;
      best = d;
    }
  }
  return best;
}

export function floorY(d: DisplayInfo): number {
  return d.workArea.y + d.workArea.height;
}

/**
 * Horizontal limits for the feet point on a display. If another display is adjacent at floor height, that side has
 * no wall: only a drag or a throw (fall) may carry the pet across. Everything the pet does on its own uses homeWalls.
 */
export function wallsFor(displays: DisplayInfo[], d: DisplayInfo, halfWidth: number): { left: number | null; right: number | null } {
  const y = floorY(d) - 1;
  const leftX = d.workArea.x;
  const rightX = d.workArea.x + d.workArea.width;
  const leftNeighbour = displays.some((o) => o.id !== d.id && rectContains(o.bounds, leftX - 2, y));
  const rightNeighbour = displays.some((o) => o.id !== d.id && rectContains(o.bounds, rightX + 1, y));
  return {
    left: leftNeighbour ? null : leftX + halfWidth,
    right: rightNeighbour ? null : rightX - halfWidth,
  };
}

/**
 * The pet's own limits on its display: the work area minus half its width on both sides, whatever is next door.
 * Every autonomous move (walk, wander, patrol, chase, zoomies, fetch) targets a point inside these, so the pet never
 * changes display on its own (only drag, throw, teleport or the display going away move it to another one).
 */
export function homeWalls(d: DisplayInfo, halfWidth: number): { left: number; right: number } {
  const left = d.workArea.x + halfWidth;
  const right = d.workArea.x + d.workArea.width - halfWidth;
  if (left > right) {
    const mid = d.workArea.x + d.workArea.width / 2;
    return { left: mid, right: mid };
  }
  return { left, right };
}

/** Clamp an x to the pet's own display (homeWalls). */
export function clampToHome(d: DisplayInfo, halfWidth: number, x: number): number {
  const w = homeWalls(d, halfWidth);
  return clamp(x, w.left, w.right);
}

/** The cursor only counts when it is on the pet's display (chase, curiosity, politeness); null otherwise. */
export function cursorOnDisplay(displays: DisplayInfo[], displayId: number, cursor: { x: number; y: number } | null): { x: number; y: number } | null {
  if (!cursor) return null;
  const d = findDisplay(displays, displayId);
  return d && rectContains(d.bounds, cursor.x, cursor.y) ? cursor : null;
}

/** Did a display appear or go away (not just change size or move)? */
export function displaySetChanged(prev: DisplayInfo[], next: DisplayInfo[]): boolean {
  if (prev.length !== next.length) return true;
  const ids = new Set(prev.map((d) => d.id));
  return next.some((d) => !ids.has(d.id));
}

const sameRect = (a: Rect, b: Rect) => a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height;

/**
 * The pet's display went away (unplugged, or no longer chosen in Den › On screen): where it walks back in. The
 * nearest remaining display to its last spot; it appears on that display's floor at the edge facing where it was and
 * walks a few body lengths in (never past the middle).
 */
export function walkBackIn(
  displays: DisplayInfo[],
  pet: { x: number; y: number },
  halfWidth: number,
): { displayId: number; x: number; y: number; targetX: number } | null {
  if (displays.length === 0) return null;
  const to = nearestDisplay(displays, pet.x, pet.y);
  const walls = homeWalls(to, halfWidth);
  const mid = (walls.left + walls.right) / 2;
  const fromLeft = pet.x < mid;
  const x = fromLeft ? walls.left : walls.right;
  const inward = Math.min(Math.max(halfWidth * 6, 120), Math.abs(mid - x));
  return { displayId: to.id, x, y: floorY(to), targetX: fromLeft ? x + inward : x - inward };
}

/**
 * Where the pet goes after the display layout changed (display-added / -removed / -metrics-changed, or the Den's
 * screen choice), as a teleport target with its display named; null = stay put.
 * - its display is gone: the nearest remaining display, at the edge facing where it was, with `walkTo` (walkBackIn);
 * - its display moved or resized (arrangement, resolution, scale): the same relative spot on that display, so its old
 *   global coordinates never land it on a neighbour;
 * - only the work area changed (the Dock / taskbar moved): nothing, the state machine re-floors it on its own display.
 */
export function reconcileDisplays(
  prev: DisplayInfo[],
  next: DisplayInfo[],
  pet: { x: number; y: number; displayId: number },
  halfWidth = 32,
): { x: number; y: number; displayId: number; walkTo?: number } | null {
  if (next.length === 0) return null;
  const now = findDisplay(next, pet.displayId);
  if (!now) {
    const w = walkBackIn(next, pet, halfWidth);
    return w && { x: w.x, y: w.y, displayId: w.displayId, walkTo: w.targetX };
  }
  const before = findDisplay(prev, pet.displayId);
  if (!before || sameRect(before.bounds, now.bounds)) return null;
  const rx = before.bounds.width > 0 ? (pet.x - before.bounds.x) / before.bounds.width : 0.5;
  const onFloor = pet.y >= floorY(before) - 1;
  const ry = before.bounds.height > 0 ? (pet.y - before.bounds.y) / before.bounds.height : 1;
  const x = now.bounds.x + Math.min(1, Math.max(0, rx)) * now.bounds.width;
  const y = onFloor ? floorY(now) : Math.min(floorY(now), now.bounds.y + Math.min(1, Math.max(0, ry)) * now.bounds.height);
  return { x: clamp(x, now.workArea.x, now.workArea.x + now.workArea.width), y, displayId: now.id };
}

/** The display a point belongs to: the preferred one if the point is on it (or on its bottom edge), else the one under it, else the nearest. */
function displayForPoint(displays: DisplayInfo[], x: number, y: number, prefer?: number): DisplayInfo {
  const p = prefer !== undefined ? findDisplay(displays, prefer) : undefined;
  if (p && (rectContains(p.bounds, x, y) || rectContains(p.bounds, x, y - 1))) return p;
  return displayAt(displays, x, y) ?? displayAt(displays, x, y - 1) ?? nearestDisplay(displays, x, y);
}

// ---------- window ledges ("Perch on windows") ----------

/** How high above a ledge a hop peaks before it drops onto it. */
export const HOP_APEX = 40;
/** A hop covers at most this far sideways; farther away the pet walks below the ledge first. */
export const HOP_REACH = 200;
/** The highest ledge a pet will hop up to, DIP above its feet. */
export const MAX_HOP_RISE = 1100;
/** Hopping down: a small bounce up and forward, then gravity. */
export const HOP_DOWN_VX = 150;
export const HOP_DOWN_VY = -320;
/** Air drag in `fall` (vx *= 1 - FALL_DRAG * dt). */
const FALL_DRAG = 0.4;

/** Can a pet of this size stand on the ledge: wide enough, and room above it below the top of the work area? */
export function perchable(l: Ledge, env: Pick<PetEnv, 'displays' | 'width' | 'height'>): boolean {
  const d = findDisplay(env.displays, l.displayId);
  if (!d) return false;
  return l.right - l.left >= env.width && l.y - env.height - HOP_APEX >= d.workArea.y;
}

/** What a perched pet sees: its display's floor is the ledge and the ledge's ends are its walls. */
export function ledgeEnv(env: PetEnv, p: Ledge): PetEnv {
  const displays = env.displays.map((d) =>
    d.id === p.displayId ? { ...d, workArea: { x: p.left, y: d.workArea.y, width: p.right - p.left, height: Math.max(0, p.y - d.workArea.y) } } : d,
  );
  return { ...env, displays, groundDisplays: env.displays };
}

export type RideResult = { kind: 'stay' } | { kind: 'ride'; perch: Ledge; x: number } | { kind: 'drop'; reason: 'gone' | 'off' };

/**
 * Follow the window a pet stands on into the newest snapshot. The window moved: the pet moves with it. The window is
 * gone (closed, minimised, on another Space), its edge under the pet is covered, or the ledge got too narrow or too
 * high: drop. No fresh snapshot (null): stay.
 */
export function ride(p: Ledge, x: number, env: PetEnv): RideResult {
  if (env.ledges === undefined) return { kind: 'drop', reason: 'off' };
  if (env.ledges === null) return { kind: 'stay' };
  const mine = env.ledges.filter((l) => l.id === p.id);
  if (mine.length === 0) return { kind: 'drop', reason: 'gone' };
  const nx = x + (mine[0].winX - p.winX);
  const on = mine.find((l) => nx >= l.left && nx <= l.right && perchable(l, env));
  if (!on) return { kind: 'drop', reason: 'gone' };
  const hw = env.width / 2;
  return { kind: 'ride', perch: on, x: clamp(nx, on.left + hw, on.right - hw) };
}

/** Leave the ledge. A hop (or going to sleep) jumps forward off it; a lost window just lets go. */
function unperch(s: PetState, reason: 'gone' | 'off' | 'hop' | 'sleep', events: PetEvent[]): PetState {
  const id = s.perch?.id ?? null;
  events.push({ type: 'unperched', reason });
  const jump = reason === 'hop' || reason === 'sleep';
  return { ...setMode({ ...s, vx: jump ? s.facing * HOP_DOWN_VX : 0, vy: jump ? HOP_DOWN_VY : 0, trick: null }, 'fall'), perch: null, fallIgnore: id };
}

export interface HopPlan {
  ledge: Ledge;
  /** where the pet lands (or walks to first, when !reach) */
  x: number;
  /** close enough to leap now */
  reach: boolean;
  vx: number;
  vy: number;
}

/**
 * A hop from the floor onto a ledge on the pet's display: the frontmost window's (or `ledgeId`'s) nearest stretch
 * that the pet fits on and can reach (MIN_LEDGE_RISE..MAX_HOP_RISE up). The leap is ballistic with the fall physics:
 * it peaks HOP_APEX above the ledge and comes down on it at `x`. null = nothing suitable.
 */
export function planHop(s: PetState, env: PetEnv, ledgeId?: number): HopPlan | null {
  if (!env.ledges || s.perch) return null;
  const hw = env.width / 2;
  const ok = env.ledges.filter((l) => l.displayId === s.displayId && perchable(l, env) && s.y - l.y >= 40 && s.y - l.y <= MAX_HOP_RISE);
  const id = ledgeId ?? ok[0]?.id;
  const mine = ok.filter((l) => l.id === id);
  let best: { ledge: Ledge; x: number } | null = null;
  for (const l of mine) {
    const margin = Math.min(24, (l.right - l.left - env.width) / 2);
    const x = clamp(s.x, l.left + hw + margin, l.right - hw - margin);
    if (!best || Math.abs(x - s.x) < Math.abs(best.x - s.x)) best = { ledge: l, x };
  }
  if (!best) return null;
  const rise = s.y - best.ledge.y;
  const vy = -Math.sqrt(2 * GRAVITY * (rise + HOP_APEX));
  const t = -vy / GRAVITY + Math.sqrt((2 * HOP_APEX) / GRAVITY);
  const dx = best.x - s.x;
  // x(t) = vx (1 - e^(-k t)) / k with the fall's air drag k
  const vx = dx === 0 ? 0 : (dx * FALL_DRAG) / (1 - Math.exp(-FALL_DRAG * t));
  return { ledge: best.ledge, x: best.x, reach: Math.abs(dx) <= HOP_REACH, vx, vy };
}

/** The first ledge a falling pet crosses on the way down this step (its centre over it, room to stand), or null. */
export function landingLedge(env: PetEnv, s: Pick<PetState, 'x' | 'fallIgnore'>, prevY: number, y: number): Ledge | null {
  if (!env.ledges) return null;
  let best: Ledge | null = null;
  for (const l of env.ledges) {
    if (l.id === s.fallIgnore || l.y < prevY || l.y > y) continue;
    if (s.x < l.left || s.x > l.right || !perchable(l, env)) continue;
    if (!best || l.y < best.y) best = l;
  }
  return best;
}

// ---------- construction ----------

export function createPet(displays: DisplayInfo[], opts?: { x?: number; y?: number; displayId?: number }): PetState {
  const saved = opts?.displayId !== undefined ? findDisplay(displays, opts.displayId) : undefined;
  const d = saved || displays[0];
  // a saved spot that is not on the chosen display (its display is gone) starts in the middle of the chosen one
  const ox = opts?.x;
  const inside = ox !== undefined && rectContains(d.bounds, ox, Math.min(opts?.y ?? floorY(d), floorY(d)) - 1);
  const x = inside ? ox : d.workArea.x + d.workArea.width * 0.5;
  const y = inside ? (opts?.y ?? floorY(d)) : floorY(d);
  return {
    mode: 'fall',
    x,
    y: Math.min(y, floorY(d)),
    vx: 0,
    vy: 0,
    facing: 1,
    displayId: d.id,
    modeMs: 0,
    modeDurationMs: 0,
    sinceInteractionMs: 0,
    walkTargetX: null,
    chasing: false,
    trick: null,
    behaviour: null,
  };
}

/** Which sprite animation to show for a state: trick.anim → behaviour.anim (idle/sit) → the mode. */
/** Anims that are themselves a way of travelling (or flying): they keep showing while the pet translates. */
export const TRAVEL_ANIMS: ReadonlySet<string> = new Set(['walk', 'run', 'slide', 'bellySlide', 'tumble', 'fall', 'drag', 'fly', 'glide', 'hop', 'flap']);

/** Airborne on a planned flight (temperament): no gravity, no floor snapping until it lands. */
export function isFlying(s: Pick<PetState, 'mode' | 'trick'>): boolean {
  return s.mode === 'trick' && s.trick?.motion === 'flight';
}

/** True while the state machine is moving the pet along the ground under its own power. */
export function isTravelling(s: PetState): boolean {
  if (s.mode === 'walk' || s.mode === 'run') return true;
  if (s.mode !== 'trick' || !s.trick) return false;
  if (s.trick.motion === 'zoomies' || s.trick.motion === 'flight') return true;
  return s.trick.motion === 'fetch' && s.trick.phase > 0 && s.trick.phase < 3;
}

/**
 * The rig anim for a state. A pet that is travelling always shows a locomotion anim (walk / run; each rig turns
 * those into its own gait: trot, waddle, hop, bounce), never an idle, behaviour or trick pose, unless the anim is
 * itself a way of travelling (the penguin's belly slide, the throw tumble).
 */
export function animationFor(s: PetState): string {
  if (isTravelling(s)) {
    // a flight path may name its own anim per stretch (the lyrebird beats up with 'fly' and comes down in a 'glide')
    const leg = s.mode === 'trick' && s.trick?.motion === 'flight' ? s.trick.path?.[s.trick.phase]?.anim : undefined;
    if (leg && TRAVEL_ANIMS.has(leg)) return leg;
    const own = s.mode === 'trick' ? s.trick?.anim : undefined;
    if (own && TRAVEL_ANIMS.has(own)) return own;
    return s.mode === 'walk' ? 'walk' : 'run';
  }
  if (s.mode === 'trick' && s.trick?.anim) return s.trick.anim;
  if (s.behaviour && (s.mode === 'idle' || s.mode === 'sit')) return s.behaviour.anim;
  switch (s.mode) {
    case 'trick': {
      const t = s.trick;
      if (!t) return 'idle';
      if (t.motion === 'hold') return t.anim ?? 'happy';
      if (t.motion === 'zoomies') return 'run';
      if (t.motion === 'fetch') return t.phase === 0 ? 'idle' : 'run';
      return 'idle';
    }
    default:
      return s.mode;
  }
}

/** True when the pet is moving and needs a fast tick; false when a slow tick is enough. */
export function isActive(s: PetState): boolean {
  return s.mode === 'walk' || s.mode === 'run' || s.mode === 'fall' || s.mode === 'drag' || s.mode === 'trick';
}

// ---------- actions ----------

/** Every mode change ends the committed behaviour; startPick() re-attaches it after. */
function setMode(s: PetState, mode: PetMode, durationMs = 0): PetState {
  return { ...s, mode, modeMs: 0, modeDurationMs: durationMs, walkTargetX: null, chasing: false, behaviour: null };
}

function travelAllowed(env: PetEnv): boolean {
  return env.travelAllowed !== false;
}

function makeZoomiesTrick(s: PetState, env: PetEnv, id: string): TrickState {
  const trick: TrickState = { id, motion: 'zoomies', holdMs: 0, phase: 0, targetX: null, homeX: s.x, elapsedMs: 0 };
  const d = findDisplay(env.displays, s.displayId) ?? env.displays[0];
  const { left, right } = homeWalls(d, env.width / 2);
  // Run to the farther wall first so the zoom is long.
  trick.targetX = right - s.x > s.x - left ? right : left;
  return trick;
}

/**
 * BehaviourPick → mode (BEHAVIOUR_SPEC §2 table). Sets `s.behaviour`.
 * With `travelAllowed === false`, wander/patrol/approachCursor/zoomies become `stay`.
 */
function startPick(s: PetState, pick: BehaviourPick, env: PetEnv, rng: Rng, events: PetEvent[]): PetState {
  const now = env.nowMs ?? 0;
  const def = pick.def;
  const durationMs = Math.max(0, pick.durationMs);
  const behaviour: ActiveBehaviour = { id: def.id, variant: pick.variant, anim: def.anim, startedAt: now, durationMs };
  const d = findDisplay(env.displays, s.displayId) ?? env.displays[0];
  const walls = homeWalls(d, env.width / 2);
  /** `idle` for durationMs. A travel body downgraded to stay shows `idle`, not its walk/run anim. */
  const stay = (anim = 'idle'): PetState => ({ ...setMode({ ...s, vx: 0, vy: 0, trick: null }, 'idle', durationMs), behaviour: { ...behaviour, anim } });
  const canTravel = travelAllowed(env);

  switch (def.body) {
    case 'stay':
      return stay(def.anim);
    case 'sit':
      return { ...setMode({ ...s, vx: 0, vy: 0, trick: null }, 'sit', durationMs), behaviour };
    case 'wander': {
      if (!canTravel) return stay();
      const dir: 1 | -1 = rng() < 0.5 ? -1 : 1;
      const dist = logUniform(80, 360, rng);
      const { left, right } = walls;
      let target = clamp(s.x + dir * dist, left, right);
      if (Math.abs(target - s.x) < 16) target = clamp(s.x - dir * dist, left, right);
      if (Math.abs(target - s.x) < 16) return stay();
      const facing: 1 | -1 = target >= s.x ? 1 : -1;
      return { ...setMode({ ...s, trick: null }, 'walk', durationMs), walkTargetX: target, facing, behaviour };
    }
    case 'patrol': {
      if (!canTravel) return stay();
      const { left, right } = walls;
      const centre = d.workArea.x + d.workArea.width / 2;
      const far = s.x < centre ? right : left;
      const target = clamp(far, s.x - PATROL_MAX_PX, s.x + PATROL_MAX_PX);
      if (Math.abs(target - s.x) < 16) return stay();
      const facing: 1 | -1 = target >= s.x ? 1 : -1;
      return { ...setMode({ ...s, trick: null }, 'walk', durationMs), walkTargetX: target, facing, behaviour };
    }
    case 'approachCursor': {
      const c = env.cursor;
      if (!canTravel || !c || !rectContains(d.bounds, c.x, c.y) || Math.abs(clamp(c.x, walls.left, walls.right) - s.x) <= CHASE_STOP_DISTANCE) return stay();
      events.push({ type: 'chase-start' });
      const facing: 1 | -1 = c.x > s.x ? 1 : -1;
      return { ...setMode({ ...s, trick: null }, 'run', Math.min(CHASE_MAX_MS, durationMs || CHASE_MAX_MS)), chasing: true, facing, behaviour };
    }
    case 'zoomies': {
      if (!canTravel) return stay();
      // the behaviour's own travel anim (the penguin's belly slide); a plain run otherwise
      const trick = { ...makeZoomiesTrick(s, env, def.id), ...(TRAVEL_ANIMS.has(def.anim) && def.anim !== 'walk' ? { anim: def.anim } : {}) };
      return { ...setMode({ ...s, vx: 0, vy: 0, trick }, 'trick'), behaviour };
    }
    case 'sleep': {
      // no sleeping on a window ledge (the window is not watched while the pet sleeps): hop down first
      if (s.perch) return unperch(s, 'sleep', events);
      events.push({ type: 'slept' });
      return { ...setMode({ ...s, vx: 0, vy: 0, trick: null }, 'sleep', durationMs), behaviour };
    }
    case 'flight': {
      const spec = env.species ? flightSpec(env.species, def.id) : null;
      // reduced motion, quiet, the cursor right there: the calm version, in place
      const calm = (): PetState => {
        const anim = spec?.calm.anim ?? 'flap';
        const holdMs = spec?.calm.holdMs ?? 2000;
        const trick: TrickState = { id: def.id, motion: 'hold', holdMs, phase: 0, targetX: null, homeX: s.x, elapsedMs: 0, anim };
        return { ...setMode({ ...s, vx: 0, vy: 0, trick }, 'trick'), behaviour: { ...behaviour, anim, durationMs: holdMs } };
      };
      if (!canTravel || !spec) return calm();
      const gd = findDisplay(env.groundDisplays ?? env.displays, s.displayId) ?? d;
      const b = flightBounds(gd, env.width, env.height);
      let ledge: { left: number; right: number; y: number } | null = null;
      if (spec.ledges && env.ledges && !s.perch && rng() < (spec.ledgeChance ?? 0.4)) {
        const l = env.ledges.find((x) => x.displayId === gd.id && perchable(x, env) && x.y > b.top && b.floor - x.y >= 60);
        if (l) ledge = { left: l.left + env.width / 2 + 4, right: l.right - env.width / 2 - 4, y: l.y };
      }
      const path = planFlight(spec.style, { x: s.x, y: s.y }, b, rng, { scale: env.flightScale ?? 1, petHeight: env.height, ledge });
      if (path.length === 0) return calm();
      const speed = Math.max(60, env.runSpeed * spec.speedMul);
      const flyMs = pathDurationMs({ x: s.x, y: s.y }, path, speed);
      const trick: TrickState = { id: def.id, motion: 'flight', holdMs: 0, phase: 0, targetX: null, homeX: s.x, elapsedMs: 0, anim: spec.anim, path, speed, waitMs: 0 };
      if (s.perch) events.push({ type: 'unperched', reason: 'hop' });
      return { ...setMode({ ...s, vx: 0, vy: 0, trick }, 'trick'), perch: null, fallIgnore: s.perch?.id ?? null, behaviour: { ...behaviour, anim: spec.anim, durationMs: flyMs } };
    }
    case 'hold': {
      const trick: TrickState = { id: def.id, motion: 'hold', holdMs: durationMs, phase: 0, targetX: null, homeX: s.x, elapsedMs: 0, anim: def.anim };
      return { ...setMode({ ...s, vx: 0, vy: 0, trick }, 'trick'), behaviour };
    }
    default:
      return stay();
  }
}

/** Ask the chooser (when present) for the next behaviour; null when it declines or is absent. */
function tryChoose(s: PetState, env: PetEnv, rng: Rng, events: PetEvent[]): PetState | null {
  if (!env.choose) return null;
  const pick = env.choose(s, env.nowMs ?? 0);
  if (!pick) return null;
  return startPick(s, pick, env, rng, events);
}

/**
 * §8.3 hard sleep. With `systemIdleMs` undefined the legacy rule applies;
 * when defined, the system must also have been idle for `idleToSleepMs`.
 */
function hardSleepDue(s: PetState, env: PetEnv): boolean {
  if (!env.sleepWhenIdle) return false;
  if (s.sinceInteractionMs < env.idleToSleepMs) return false;
  if (env.systemIdleMs !== undefined && env.systemIdleMs < env.idleToSleepMs) return false;
  return true;
}

export function apply(state: PetState, action: PetAction, env0: PetEnv, rng: Rng = Math.random): { state: PetState; events: PetEvent[] } {
  const events: PetEvent[] = [];
  let s: PetState = { ...state };
  // a perched pet's floor and walls are its ledge; a drag or a teleport takes it off the ledge first
  const leaves = action.type === 'dragStart' || action.type === 'dragMove' || action.type === 'dragEnd' || action.type === 'teleport';
  if (s.perch && leaves) {
    s.perch = null;
    if (action.type !== 'dragMove' || state.mode !== 'drag') events.push({ type: 'unperched', reason: 'hop' });
  }
  if (leaves) s.fallIgnore = null;
  const env = s.perch ? ledgeEnv(env0, s.perch) : env0;
  const wasAsleep = s.mode === 'sleep';
  const interaction = action.type !== 'fetchTarget' && action.type !== 'cancelTrick' && action.type !== 'teleport';
  if (interaction) s.sinceInteractionMs = 0;

  switch (action.type) {
    case 'dragStart':
      s = setMode({ ...s, vx: 0, vy: 0, trick: null }, 'drag');
      break;
    case 'dragMove': {
      if (s.mode !== 'drag') s = setMode({ ...s, trick: null }, 'drag');
      const on = displayAt(env.displays, action.x, action.y);
      const d = on ?? nearestDisplay(env.displays, action.x, action.y);
      if (d.id !== s.displayId) {
        events.push({ type: 'display-changed', from: s.displayId, to: d.id });
        s.displayId = d.id;
      }
      // dragged toward a screen the pet may not use (Den › On screen), or a gap between screens: it stops at the edge
      s.x = on ? action.x : clamp(action.x, d.bounds.x, d.bounds.x + d.bounds.width - 1);
      s.y = on ? action.y : clamp(action.y, d.bounds.y, d.bounds.y + d.bounds.height - 1);
      break;
    }
    case 'dragEnd': {
      const vx = clamp(action.vx, -MAX_THROW_SPEED, MAX_THROW_SPEED);
      const vy = clamp(action.vy, -MAX_THROW_SPEED, MAX_THROW_SPEED);
      s = setMode({ ...s, vx, vy, facing: vx === 0 ? s.facing : vx > 0 ? 1 : -1 }, 'fall');
      break;
    }
    case 'tap':
      if (wasAsleep) s = setMode(s, 'idle', 1500);
      break;
    case 'longPress':
      s = setMode({ ...s, trick: null, vx: 0 }, 'sit', LONG_PRESS_SIT_MS);
      break;
    case 'wake':
      if (wasAsleep) s = setMode(s, 'idle', 1500);
      break;
    case 'nap':
      // no sleeping on a window ledge (the window is not watched while the pet sleeps): hop down first
      if (s.perch) s = unperch(s, 'sleep', events);
      else if (s.mode !== 'drag' && s.mode !== 'fall') s = setMode({ ...s, trick: null }, 'sleep');
      break;
    case 'hop': {
      if (isFlying(s) || s.perch || (s.mode !== 'idle' && s.mode !== 'sit' && s.mode !== 'walk')) break;
      const plan = planHop(s, env, action.ledgeId);
      if (!plan) break;
      if (Math.abs(plan.x - s.x) < 2 || plan.reach) {
        const facing: 1 | -1 = plan.vx === 0 ? s.facing : plan.vx > 0 ? 1 : -1;
        s = { ...setMode({ ...s, vx: plan.vx, vy: plan.vy, facing, trick: null }, 'fall'), fallIgnore: null };
        break;
      }
      // too far to leap: walk below it first (the caller asks again once the pet is there)
      const behaviour: ActiveBehaviour = { id: SCRIPTED_WALK, variant: 0, anim: 'walk', startedAt: env.nowMs ?? 0, durationMs: 20000 };
      const target = clampToHome(findDisplay(env.displays, s.displayId) ?? env.displays[0], env.width / 2, plan.x);
      s = { ...setMode({ ...s, trick: null }, 'walk', 20000), walkTargetX: target, facing: target >= s.x ? 1 : -1, behaviour };
      break;
    }
    case 'hopDown':
      if (s.perch && s.mode !== 'drag' && s.mode !== 'fall') s = unperch(s, 'hop', events);
      break;
    case 'fly': {
      if (s.mode === 'drag' || s.mode === 'fall' || s.mode === 'sleep' || isFlying(s)) break;
      if ((!action.asked && !travelAllowed(env0)) || action.path.length === 0) {
        const trick: TrickState = { id: action.id, motion: 'hold', holdMs: 1500, phase: 0, targetX: null, homeX: s.x, elapsedMs: 0, anim: action.calm };
        s = setMode({ ...s, vx: 0, vy: 0, trick }, 'trick');
        break;
      }
      const gd = findDisplay(env0.displays, s.displayId) ?? env0.displays[0];
      const b = flightBounds(gd, env0.width, env0.height);
      const path = action.path.map((p) => clampToBounds(p, b));
      // a household path always ends on the floor; a planned one may end on a window top (it lands with the fall)
      if (!action.endOnPath) path[path.length - 1] = { ...path[path.length - 1], y: b.floor };
      const trick: TrickState = { id: action.id, motion: 'flight', holdMs: 0, phase: 0, targetX: null, homeX: s.x, elapsedMs: 0, anim: action.anim, path, speed: Math.max(60, env0.runSpeed * (action.speedMul ?? 1.3)), waitMs: 0 };
      if (s.perch) events.push({ type: 'unperched', reason: 'hop' });
      s = { ...setMode({ ...s, vx: 0, vy: 0, trick }, 'trick'), perch: null, fallIgnore: s.perch?.id ?? null };
      break;
    }
    case 'teleport': {
      const named = action.displayId !== undefined ? findDisplay(env.displays, action.displayId) : undefined;
      const d = named ?? displayForPoint(env.displays, action.x, action.y, s.displayId);
      if (d.id !== s.displayId) events.push({ type: 'display-changed', from: s.displayId, to: d.id });
      s = setMode({ ...s, x: action.x, y: Math.min(action.y, floorY(d)), vx: 0, vy: 0, displayId: d.id, trick: null }, 'fall');
      break;
    }
    case 'startTrick': {
      if (s.mode === 'drag') break;
      if (action.motion === 'none') {
        // visual only; nudge the pet out of sleep but do not change motion
        if (wasAsleep) s = setMode(s, 'idle', 1500);
        break;
      }
      const trick: TrickState = {
        id: action.id,
        motion: action.motion,
        holdMs: action.holdMs,
        phase: 0,
        targetX: null,
        homeX: s.x,
        elapsedMs: 0,
        anim: action.anim,
      };
      if (action.motion === 'fetch' && s.perch) {
        // the ball lands on the floor: jump down for it (the trick's gravity does the falling)
        events.push({ type: 'unperched', reason: 'hop' });
        s.perch = null;
        s.fallIgnore = null;
      }
      if (action.motion === 'zoomies') {
        const d = findDisplay(env.displays, s.displayId) ?? env.displays[0];
        const { left, right } = homeWalls(d, env.width / 2);
        // Run to the farther wall first so the zoom is long.
        trick.targetX = right - s.x > s.x - left ? right : left;
        trick.phase = 0;
      }
      s = setMode({ ...s, vx: 0, vy: 0, trick }, 'trick');
      break;
    }
    case 'fetchTarget': {
      if (s.mode === 'trick' && s.trick && s.trick.motion === 'fetch' && s.trick.phase === 0) {
        // the ball is fetched on the pet's own display
        const d = findDisplay(env0.displays, s.displayId) ?? env0.displays[0];
        s.trick = { ...s.trick, phase: 1, targetX: clampToHome(d, env.width / 2, action.x), elapsedMs: 0 };
      }
      break;
    }
    case 'cancelTrick':
      if (s.mode === 'trick') s = setMode({ ...s, trick: null }, 'idle', 1000);
      break;
    case 'squish': {
      if (s.mode === 'drag' || s.mode === 'fall') break;
      // Press-and-hold: the pet stands still in a squish pose until released.
      const trick: TrickState = { id: 'squish', motion: 'hold', holdMs: 60_000, phase: 0, targetX: null, homeX: s.x, elapsedMs: 0, anim: 'squish' };
      if (s.mode !== 'trick' || s.trick?.id !== 'squish') s = setMode({ ...s, vx: 0, vy: 0, trick }, 'trick');
      break;
    }
    case 'squishEnd':
      if (s.mode === 'trick' && s.trick?.id === 'squish') s = setMode({ ...s, trick: null }, 'idle', 1200);
      break;
    case 'behave': {
      if (s.mode === 'drag' || s.mode === 'fall' || isFlying(s)) break;
      s = startPick(s, action.pick, env, rng, events);
      break;
    }
    case 'goTo': {
      // a flying pet finishes its flight first (a walk snaps to the floor)
      if (s.mode === 'drag' || s.mode === 'fall' || s.mode === 'sleep' || isFlying(s)) break;
      const d = findDisplay(env.displays, s.displayId) ?? env.displays[0];
      const target = clampToHome(d, env.width / 2, action.x);
      if (Math.abs(target - s.x) < 2) {
        s = setMode({ ...s, vx: 0, vy: 0, trick: null }, 'idle', 1500);
        break;
      }
      const facing: 1 | -1 = target >= s.x ? 1 : -1;
      const behaviour: ActiveBehaviour = { id: action.run ? SCRIPTED_RUN : SCRIPTED_WALK, variant: 0, anim: 'walk', startedAt: env.nowMs ?? 0, durationMs: 20000 };
      s = { ...setMode({ ...s, trick: null }, 'walk', 20000), walkTargetX: target, facing, behaviour };
      break;
    }
    case 'face': {
      if (s.mode !== 'drag' && s.mode !== 'fall') s = { ...s, facing: action.dir };
      break;
    }
    case 'react': {
      if (s.mode === 'drag') break;
      const trick: TrickState = {
        id: action.id,
        motion: 'hold',
        holdMs: action.holdMs,
        phase: 0,
        targetX: null,
        homeX: s.x,
        elapsedMs: 0,
        anim: action.anim,
      };
      s = setMode({ ...s, vx: 0, vy: 0, trick }, 'trick');
      break;
    }
  }
  // Interrupts end the committed behaviour so the chooser runs again afterwards.
  if (action.type === 'tap' || action.type === 'dragStart' || action.type === 'startTrick' || action.type === 'longPress') s.behaviour = null;

  if (wasAsleep && s.mode !== 'sleep') events.push({ type: 'woke' });
  return { state: s, events };
}

// ---------- stepping ----------

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

/** A focus session's calm sit: 45-90 s per stretch, so the pet barely changes pose (a resting pet draws no frames). */
export const FOCUS_SIT_MS = 45_000;

function pickIdleDuration(rng: Rng): number {
  return 1500 + rng() * 4000;
}

/** Choose what to do next from idle. */
function decide(s: PetState, env: PetEnv, rng: Rng, events: PetEvent[]): PetState {
  const d = findDisplay(env.displays, s.displayId) ?? env.displays[0];
  const walls = homeWalls(d, env.width / 2);

  if (env.focus) return setMode(s, 'sit', FOCUS_SIT_MS + rng() * FOCUS_SIT_MS);

  if (!travelAllowed(env)) {
    // No locomotion at all: only sit or idle.
    if (rng() < 0.5) return setMode(s, 'sit', 2500 + rng() * 5000);
    return setMode(s, 'idle', pickIdleDuration(rng));
  }

  // Chase the cursor sometimes.
  if (env.chaseCursor && env.cursor && rng() < 0.18) {
    const c = env.cursor;
    const onDisplay = rectContains(d.bounds, c.x, c.y);
    if (onDisplay && Math.abs(clamp(c.x, walls.left, walls.right) - s.x) > 160) {
      events.push({ type: 'chase-start' });
      return { ...setMode(s, 'run', CHASE_MAX_MS), chasing: true, facing: c.x > s.x ? 1 : -1 };
    }
  }

  const r = rng();
  if (env.walkAround && r < 0.65) {
    const dir: 1 | -1 = rng() < 0.5 ? -1 : 1;
    const dist = 80 + rng() * 360;
    let target = s.x + dir * dist;
    const { left, right } = walls; // never into a neighbour on its own
    target = clamp(target, left, right);
    if (Math.abs(target - s.x) < 16) {
      target = clamp(s.x - dir * dist, left, right);
    }
    const facing: 1 | -1 = target >= s.x ? 1 : -1;
    return { ...setMode(s, 'walk', 0), walkTargetX: target, facing };
  }
  if (r < 0.85) {
    return setMode(s, 'sit', 2500 + rng() * 5000);
  }
  return { ...setMode(s, 'idle', pickIdleDuration(rng)), facing: rng() < 0.3 ? (s.facing === 1 ? -1 : 1) : s.facing };
}

/**
 * Keep the pet on a display. Its display went away: the nearest remaining one. A drag or a throw (fall) that crosses
 * an edge hands off to the neighbour; in every other mode the pet is held on its own display (clamped to homeWalls),
 * so it never changes display on its own. Returns the (possibly new) display.
 */
function resolveDisplay(s: PetState, env: PetEnv, events: PetEvent[]): DisplayInfo {
  let d = findDisplay(env.displays, s.displayId);
  if (!d) {
    d = nearestDisplay(env.displays, s.x, s.y);
    events.push({ type: 'display-changed', from: s.displayId, to: d.id });
    s.displayId = d.id;
  }
  const probeY = Math.min(s.y, floorY(d)) - 1;
  if (!rectContains(d.bounds, s.x, probeY) && s.mode !== 'fall' && s.mode !== 'drag') {
    s.x = clampToHome(d, env.width / 2, s.x);
    return d;
  }
  if (!rectContains(d.bounds, s.x, probeY)) {
    const other = displayAt(env.displays, s.x, probeY);
    if (other && other.id !== d.id) {
      events.push({ type: 'display-changed', from: d.id, to: other.id });
      s.displayId = other.id;
      d = other;
      // Landed on a different floor height: drop or step onto it.
      const f = floorY(d);
      if (s.y > f) s.y = f;
      if (s.y < f && s.mode !== 'fall' && s.mode !== 'drag') {
        if (s.mode === 'trick' && s.trick) {
          // keep the trick going but let gravity act within trick stepping
        } else {
          s.mode = 'fall';
          s.modeMs = 0;
        }
      }
    }
  }
  return d;
}

/** `home`: the pet's own walls (autonomous moves); otherwise neighbours are open (a throw may fly across). */
function clampToWalls(s: PetState, env: PetEnv, d: DisplayInfo, bounceFactor: number, home = false): boolean {
  const walls = home ? homeWalls(d, env.width / 2) : wallsFor(env.displays, d, env.width / 2);
  let hit = false;
  if (walls.left !== null && s.x < walls.left) {
    s.x = walls.left;
    s.vx = -s.vx * bounceFactor;
    hit = true;
  }
  if (walls.right !== null && s.x > walls.right) {
    s.x = walls.right;
    s.vx = -s.vx * bounceFactor;
    hit = true;
  }
  // Never above the top of the display.
  const top = d.bounds.y + env.height;
  if (s.y < top) {
    s.y = top;
    if (s.vy < 0) s.vy = -s.vy * 0.3;
  }
  return hit;
}

function moveTowards(s: PetState, targetX: number, speed: number, dt: number): boolean {
  const dx = targetX - s.x;
  const stepLen = speed * dt;
  if (Math.abs(dx) <= stepLen) {
    s.x = targetX;
    return true;
  }
  s.facing = dx > 0 ? 1 : -1;
  s.x += Math.sign(dx) * stepLen;
  return false;
}

/**
 * Advance the simulation by `dtMs`. Returns the new state and any events.
 */
export function step(state: PetState, dtMs: number, env0: PetEnv, rng: Rng = Math.random): { state: PetState; events: PetEvent[] } {
  const events: PetEvent[] = [];
  const s: PetState = { ...state, trick: state.trick ? { ...state.trick } : null };
  if (env0.displays.length === 0) return { state: s, events };
  const dt = Math.min(dtMs, 100) / 1000;
  s.sinceInteractionMs += dtMs;

  if (env0.paused && s.mode !== 'drag') {
    return { state: s, events };
  }

  // "Perch on windows": ride along with the window, or drop when it is gone; never sleep up there
  if (s.perch && (s.mode === 'drag' || s.mode === 'fall')) s.perch = null;
  if (s.perch) {
    const r = ride(s.perch, s.x, env0);
    if (r.kind === 'drop') Object.assign(s, unperch(s, r.reason, events));
    else if (r.kind === 'ride') {
      if (r.perch.displayId !== s.displayId) events.push({ type: 'display-changed', from: s.displayId, to: r.perch.displayId });
      s.perch = r.perch;
      s.displayId = r.perch.displayId;
      s.x = r.x;
      s.y = r.perch.y;
    }
    if (s.perch && (s.mode === 'sleep' || ((s.mode === 'idle' || s.mode === 'sit') && hardSleepDue(s, env0)))) Object.assign(s, unperch(s, 'sleep', events));
  }
  const env = s.perch ? ledgeEnv(env0, s.perch) : env0;

  s.modeMs += dtMs;
  let d = resolveDisplay(s, env, events);
  const floor = floorY(d);

  switch (s.mode) {
    case 'drag':
      // Position comes from dragMove actions; nothing to do here.
      break;

    case 'fall': {
      const prevY = s.y;
      s.vy += GRAVITY * dt;
      s.x += s.vx * dt;
      s.y += s.vy * dt;
      s.vx *= 1 - FALL_DRAG * dt;
      d = resolveDisplay(s, env, events);
      clampToWalls(s, env, d, 0.5);
      // coming down onto a window ledge ("Perch on windows")
      const ledge = s.vy > 0 ? landingLedge(env, s, prevY, s.y) : null;
      if (ledge) {
        s.y = ledge.y;
        if (s.vy > BOUNCE_MIN_SPEED) {
          const impact = s.vy;
          s.vy = -s.vy * BOUNCE_RESTITUTION;
          s.vx *= 0.6;
          events.push({ type: 'bounce', impact });
        } else {
          if (ledge.displayId !== s.displayId) events.push({ type: 'display-changed', from: s.displayId, to: ledge.displayId });
          events.push({ type: 'landed', impact: s.vy });
          events.push({ type: 'perched', id: ledge.id });
          const hw = env.width / 2;
          Object.assign(s, setMode({ ...s, vx: 0, vy: 0, displayId: ledge.displayId, x: clamp(s.x, ledge.left + hw, ledge.right - hw) }, 'idle', 800 + rng() * 1200), {
            perch: ledge,
            fallIgnore: null,
          });
        }
        break;
      }
      const f = floorY(d);
      if (s.y >= f) {
        s.y = f;
        if (s.vy > BOUNCE_MIN_SPEED) {
          const impact = s.vy;
          s.vy = -s.vy * BOUNCE_RESTITUTION;
          s.vx *= 0.6;
          events.push({ type: 'bounce', impact });
        } else {
          events.push({ type: 'landed', impact: s.vy });
          s.vx = 0;
          s.vy = 0;
          if (s.fallIgnore !== undefined) s.fallIgnore = null;
          Object.assign(s, setMode(s, 'idle', 800 + rng() * 1200));
        }
      }
      break;
    }

    case 'idle': {
      if (s.y < floor) {
        Object.assign(s, setMode(s, 'fall'));
        break;
      }
      if (hardSleepDue(s, env)) {
        Object.assign(s, setMode(s, 'sleep'));
        events.push({ type: 'slept' });
        break;
      }
      if (s.modeMs >= s.modeDurationMs) {
        if (env.choose) {
          const next = tryChoose(s, env, rng, events);
          Object.assign(s, next ?? setMode(s, 'idle', pickIdleDuration(rng)));
        } else {
          Object.assign(s, decide(s, env, rng, events));
        }
      }
      break;
    }

    case 'sit': {
      if (hardSleepDue(s, env)) {
        Object.assign(s, setMode(s, 'sleep'));
        events.push({ type: 'slept' });
        break;
      }
      if (s.modeMs >= s.modeDurationMs) {
        const next = tryChoose(s, env, rng, events);
        Object.assign(s, next ?? setMode(s, 'idle', pickIdleDuration(rng)));
      }
      break;
    }

    case 'sleep':
      // Hard sleep waits for an action. A nap (behaviour with a duration) wakes itself.
      if (s.behaviour && s.modeDurationMs > 0 && s.modeMs >= s.modeDurationMs) {
        Object.assign(s, setMode(s, 'idle', 1500));
        events.push({ type: 'woke' });
      }
      break;

    case 'walk': {
      // a household script (joint behaviour, game, attention step) already checked its own gates: cursor politeness does not stop it
      const scripted = s.behaviour?.id === SCRIPTED_WALK || s.behaviour?.id === SCRIPTED_RUN;
      if ((!travelAllowed(env) && !scripted) || (!env.walkAround && !s.chasing && !s.behaviour)) {
        Object.assign(s, setMode(s, 'idle', pickIdleDuration(rng)));
        break;
      }
      const target = s.walkTargetX ?? s.x;
      const arrived = moveTowards(s, target, s.behaviour?.id === SCRIPTED_RUN ? env.runSpeed : env.walkSpeed, dt);
      d = resolveDisplay(s, env, events);
      if ((s.mode as PetMode) === 'fall') break; // stepped off a ledge onto a lower display
      const hitWall = clampToWalls(s, env, d, 0, true);
      s.y = floorY(d);
      if (arrived || hitWall || s.modeMs > 20000) {
        const next = tryChoose(s, env, rng, events);
        Object.assign(s, next ?? setMode(s, 'idle', pickIdleDuration(rng)));
      }
      break;
    }

    case 'run': {
      // Only used for chasing the cursor (legacy chase or an approachCursor behaviour).
      const c = env.cursor;
      const giveUp =
        !s.chasing ||
        !travelAllowed(env) ||
        (!env.chaseCursor && !s.behaviour) ||
        !c ||
        s.modeMs >= s.modeDurationMs ||
        !rectContains(d.bounds, c.x, c.y);
      if (giveUp) {
        events.push({ type: 'chase-end' });
        Object.assign(s, setMode(s, 'idle', 800));
        break;
      }
      // the target is the cursor's x clamped to the pet's own display: never run off it after the cursor
      const target = clampToHome(d, env.width / 2, c.x);
      const dx = target - s.x;
      if (Math.abs(dx) <= CHASE_STOP_DISTANCE) {
        events.push({ type: 'chase-end' });
        Object.assign(s, setMode(s, 'sit', 2000 + rng() * 2000));
        break;
      }
      moveTowards(s, target, env.runSpeed, dt);
      d = resolveDisplay(s, env, events);
      if ((s.mode as PetMode) === 'fall') break;
      clampToWalls(s, env, d, 0, true);
      s.y = floorY(d);
      break;
    }

    case 'trick': {
      const t = s.trick;
      if (!t) {
        Object.assign(s, setMode(s, 'idle', 500));
        break;
      }
      t.elapsedMs += dtMs;
      if (t.motion === 'flight') {
        stepFlight(s, t, env, d, dt, dtMs, events);
        break;
      }
      // Gravity still applies if a trick started mid-air (e.g. after a display hand-off).
      if (s.y < floor) {
        s.vy += GRAVITY * dt;
        s.y = Math.min(floor, s.y + s.vy * dt);
        if (s.y >= floor) s.vy = 0;
      }
      if (t.motion === 'hold') {
        if (t.elapsedMs >= t.holdMs) {
          events.push({ type: 'trick-done', id: t.id });
          Object.assign(s, setMode({ ...s, trick: null }, 'idle', pickIdleDuration(rng)));
        }
        break;
      }
      if (t.motion === 'zoomies') {
        const speed = env.runSpeed * 1.5;
        const { left, right } = homeWalls(d, env.width / 2);
        const target = t.targetX ?? t.homeX;
        if (moveTowards(s, target, speed, dt)) {
          t.phase += 1;
          if (t.phase === 1) t.targetX = target === right ? left : right;
          else if (t.phase === 2) t.targetX = t.homeX;
          else {
            events.push({ type: 'trick-done', id: t.id });
            Object.assign(s, setMode({ ...s, trick: null }, 'idle', pickIdleDuration(rng)));
            break;
          }
        }
        s.y = floorY(d);
        break;
      }
      if (t.motion === 'fetch') {
        if (t.phase === 0) {
          if (t.elapsedMs >= t.holdMs) {
            // Ball never landed; give up politely.
            events.push({ type: 'trick-done', id: t.id });
            Object.assign(s, setMode({ ...s, trick: null }, 'idle', 1000));
          }
          break;
        }
        const walls = homeWalls(d, env.width / 2);
        const target = clamp(t.phase === 1 ? (t.targetX ?? t.homeX) : t.homeX, walls.left, walls.right);
        if (moveTowards(s, target, env.runSpeed, dt)) {
          t.phase += 1;
          t.elapsedMs = 0;
          if (t.phase >= 3) {
            events.push({ type: 'trick-done', id: t.id });
            Object.assign(s, setMode({ ...s, trick: null }, 'sit', 2000));
            break;
          }
        }
        s.y = floorY(d);
        break;
      }
      // 'none' never enters trick mode.
      Object.assign(s, setMode({ ...s, trick: null }, 'idle', 500));
      break;
    }
  }

  return { state: s, events };
}

/** Longest a flight may last before the pet just drops (a safety net; planned flights take 2-20 s). */
export const FLIGHT_MAX_MS = 45_000;

/**
 * Follow the flight path: no gravity, straight segments between waypoints at `speed`, a hover where a waypoint has
 * `pauseMs`. Every step is clamped to the display's work area (the display may shrink mid-flight). At the end the pet
 * drops into `fall` a hair above its landing spot, so the normal landing (floor or window ledge, sounds) follows.
 */
function stepFlight(s: PetState, t: TrickState, env: PetEnv, d: DisplayInfo, dt: number, dtMs: number, events: PetEvent[]): void {
  const path = t.path ?? [];
  const b = flightBounds(d, env.width, env.height);
  const land = () => {
    events.push({ type: 'trick-done', id: t.id });
    Object.assign(s, setMode({ ...s, trick: null, vx: 0, vy: 60 }, 'fall'));
  };
  if (t.elapsedMs > FLIGHT_MAX_MS || path.length === 0) return land();
  if ((t.waitMs ?? 0) > 0) {
    t.waitMs = Math.max(0, (t.waitMs ?? 0) - dtMs);
    return;
  }
  // a time budget: each stretch has its own speed (a point's speedMul: a laboured climb, a slow flare)
  let left = dt;
  while (left > 0 && t.phase < path.length) {
    const q = path[t.phase];
    const speed = Math.max(1, (t.speed ?? env.runSpeed) * (q.speedMul ?? 1));
    const budget = speed * left;
    const dx = q.x - s.x;
    const dy = q.y - s.y;
    const dist = Math.hypot(dx, dy);
    if (Math.abs(dx) > 0.5) s.facing = dx > 0 ? 1 : -1;
    if (dist <= budget) {
      s.x = q.x;
      s.y = q.y;
      left -= dist / speed;
      t.phase += 1;
      if (q.pauseMs) {
        t.waitMs = q.pauseMs;
        break;
      }
    } else {
      s.x += (dx / dist) * budget;
      s.y += (dy / dist) * budget;
      left = 0;
    }
  }
  s.x = clamp(s.x, b.left, b.right);
  s.y = clamp(s.y, b.top, b.floor);
  if (t.phase >= path.length && !(t.waitMs ?? 0)) land();
}

/** Pixel speeds for the Speed setting, scaled gently by pet size. */
export function speedsFor(speed: 'lazy' | 'normal' | 'zoomy', size: number): { walkSpeed: number; runSpeed: number } {
  const k = Math.sqrt(size);
  switch (speed) {
    case 'lazy':
      return { walkSpeed: 28 * k, runSpeed: 110 * k };
    case 'zoomy':
      return { walkSpeed: 85 * k, runSpeed: 300 * k };
    default:
      return { walkSpeed: 48 * k, runSpeed: 180 * k };
  }
}
