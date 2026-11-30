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

export type PetMode = 'idle' | 'walk' | 'run' | 'sit' | 'sleep' | 'drag' | 'fall' | 'trick';

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface DisplayInfo {
  id: number;
  bounds: Rect;
  workArea: Rect;
}

export type TrickMotion = 'none' | 'hold' | 'zoomies' | 'fetch';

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
}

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
}

export type PetEvent =
  | { type: 'landed'; impact: number }
  | { type: 'bounce'; impact: number }
  | { type: 'display-changed'; from: number; to: number }
  | { type: 'trick-done'; id: string }
  | { type: 'slept' }
  | { type: 'woke' }
  | { type: 'chase-start' }
  | { type: 'chase-end' };

export type PetAction =
  | { type: 'dragStart' }
  | { type: 'dragMove'; x: number; y: number }
  | { type: 'dragEnd'; vx: number; vy: number }
  | { type: 'tap' }
  | { type: 'longPress' }
  | { type: 'wake' }
  | { type: 'nap' }
  | { type: 'teleport'; x: number; y: number }
  | { type: 'startTrick'; id: string; motion: TrickMotion; holdMs: number; anim?: string }
  | { type: 'squish'; amount: number }
  | { type: 'squishEnd' }
  | { type: 'fetchTarget'; x: number }
  | { type: 'cancelTrick' };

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
 * Horizontal limits for the feet point on a display. If another display is
 * adjacent at floor height, that side has no wall (the pet can walk across).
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

// ---------- construction ----------

export function createPet(displays: DisplayInfo[], opts?: { x?: number; y?: number; displayId?: number }): PetState {
  const d = (opts?.displayId !== undefined && findDisplay(displays, opts.displayId)) || displays[0];
  const x = opts?.x ?? d.workArea.x + d.workArea.width * 0.5;
  const y = opts?.y ?? floorY(d);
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
  };
}

/** Which sprite animation to show for a state. */
export function animationFor(s: PetState): string {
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

function setMode(s: PetState, mode: PetMode, durationMs = 0): PetState {
  return { ...s, mode, modeMs: 0, modeDurationMs: durationMs, walkTargetX: null, chasing: false };
}

export function apply(state: PetState, action: PetAction, env: PetEnv, rng: Rng = Math.random): { state: PetState; events: PetEvent[] } {
  const events: PetEvent[] = [];
  let s: PetState = { ...state };
  const wasAsleep = s.mode === 'sleep';
  const interaction = action.type !== 'fetchTarget' && action.type !== 'cancelTrick' && action.type !== 'teleport';
  if (interaction) s.sinceInteractionMs = 0;

  switch (action.type) {
    case 'dragStart':
      s = setMode({ ...s, vx: 0, vy: 0, trick: null }, 'drag');
      break;
    case 'dragMove': {
      if (s.mode !== 'drag') s = setMode({ ...s, trick: null }, 'drag');
      const d = displayAt(env.displays, action.x, action.y) ?? nearestDisplay(env.displays, action.x, action.y);
      if (d.id !== s.displayId) {
        events.push({ type: 'display-changed', from: s.displayId, to: d.id });
        s.displayId = d.id;
      }
      s.x = action.x;
      s.y = action.y;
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
      if (s.mode !== 'drag' && s.mode !== 'fall') s = setMode({ ...s, trick: null }, 'sleep');
      break;
    case 'teleport': {
      const d = displayAt(env.displays, action.x, action.y) ?? nearestDisplay(env.displays, action.x, action.y);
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
      if (action.motion === 'zoomies') {
        const d = findDisplay(env.displays, s.displayId) ?? env.displays[0];
        const walls = wallsFor(env.displays, d, env.width / 2);
        const left = walls.left ?? d.workArea.x + env.width / 2;
        const right = walls.right ?? d.workArea.x + d.workArea.width - env.width / 2;
        // Run to the farther wall first so the zoom is long.
        trick.targetX = right - s.x > s.x - left ? right : left;
        trick.phase = 0;
      }
      s = setMode({ ...s, vx: 0, vy: 0, trick }, 'trick');
      break;
    }
    case 'fetchTarget': {
      if (s.mode === 'trick' && s.trick && s.trick.motion === 'fetch' && s.trick.phase === 0) {
        s.trick = { ...s.trick, phase: 1, targetX: action.x, elapsedMs: 0 };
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
  }

  if (wasAsleep && s.mode !== 'sleep') events.push({ type: 'woke' });
  void rng;
  return { state: s, events };
}

// ---------- stepping ----------

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

function pickIdleDuration(rng: Rng): number {
  return 1500 + rng() * 4000;
}

/** Choose what to do next from idle. */
function decide(s: PetState, env: PetEnv, rng: Rng, events: PetEvent[]): PetState {
  const d = findDisplay(env.displays, s.displayId) ?? env.displays[0];
  const walls = wallsFor(env.displays, d, env.width / 2);

  // Chase the cursor sometimes.
  if (env.chaseCursor && env.cursor && rng() < 0.18) {
    const c = env.cursor;
    const onDisplay = rectContains(d.bounds, c.x, c.y);
    if (onDisplay && Math.abs(c.x - s.x) > 160) {
      events.push({ type: 'chase-start' });
      return { ...setMode(s, 'run', CHASE_MAX_MS), chasing: true, facing: c.x > s.x ? 1 : -1 };
    }
  }

  const r = rng();
  if (env.walkAround && r < 0.65) {
    const dir: 1 | -1 = rng() < 0.5 ? -1 : 1;
    const dist = 80 + rng() * 360;
    let target = s.x + dir * dist;
    const left = walls.left ?? d.bounds.x - env.width; // allow crossing into neighbour
    const right = walls.right ?? d.bounds.x + d.bounds.width + env.width;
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
 * Keep the pet on a display: hand off to a neighbour when it crosses an edge,
 * otherwise clamp to the walls. Returns the (possibly new) display.
 */
function resolveDisplay(s: PetState, env: PetEnv, events: PetEvent[]): DisplayInfo {
  let d = findDisplay(env.displays, s.displayId);
  if (!d) {
    d = nearestDisplay(env.displays, s.x, s.y);
    events.push({ type: 'display-changed', from: s.displayId, to: d.id });
    s.displayId = d.id;
  }
  const probeY = Math.min(s.y, floorY(d)) - 1;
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

function clampToWalls(s: PetState, env: PetEnv, d: DisplayInfo, bounceFactor: number): boolean {
  const walls = wallsFor(env.displays, d, env.width / 2);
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
export function step(state: PetState, dtMs: number, env: PetEnv, rng: Rng = Math.random): { state: PetState; events: PetEvent[] } {
  const events: PetEvent[] = [];
  const s: PetState = { ...state, trick: state.trick ? { ...state.trick } : null };
  if (env.displays.length === 0) return { state: s, events };
  const dt = Math.min(dtMs, 100) / 1000;
  s.sinceInteractionMs += dtMs;

  if (env.paused && s.mode !== 'drag') {
    return { state: s, events };
  }

  s.modeMs += dtMs;
  let d = resolveDisplay(s, env, events);
  const floor = floorY(d);

  switch (s.mode) {
    case 'drag':
      // Position comes from dragMove actions; nothing to do here.
      break;

    case 'fall': {
      s.vy += GRAVITY * dt;
      s.x += s.vx * dt;
      s.y += s.vy * dt;
      s.vx *= 1 - 0.4 * dt;
      d = resolveDisplay(s, env, events);
      clampToWalls(s, env, d, 0.5);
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
      if (env.sleepWhenIdle && s.sinceInteractionMs >= env.idleToSleepMs) {
        Object.assign(s, setMode(s, 'sleep'));
        events.push({ type: 'slept' });
        break;
      }
      if (s.modeMs >= s.modeDurationMs) {
        Object.assign(s, decide(s, env, rng, events));
      }
      break;
    }

    case 'sit': {
      if (env.sleepWhenIdle && s.sinceInteractionMs >= env.idleToSleepMs) {
        Object.assign(s, setMode(s, 'sleep'));
        events.push({ type: 'slept' });
        break;
      }
      if (s.modeMs >= s.modeDurationMs) {
        Object.assign(s, setMode(s, 'idle', pickIdleDuration(rng)));
      }
      break;
    }

    case 'sleep':
      // Wait for an action. (The renderer slows its own frame loop.)
      break;

    case 'walk': {
      if (!env.walkAround && !s.chasing) {
        Object.assign(s, setMode(s, 'idle', pickIdleDuration(rng)));
        break;
      }
      const target = s.walkTargetX ?? s.x;
      const arrived = moveTowards(s, target, env.walkSpeed, dt);
      d = resolveDisplay(s, env, events);
      if ((s.mode as PetMode) === 'fall') break; // stepped off a ledge onto a lower display
      const hitWall = clampToWalls(s, env, d, 0);
      s.y = floorY(d);
      if (arrived || hitWall || s.modeMs > 20000) {
        Object.assign(s, setMode(s, 'idle', pickIdleDuration(rng)));
      }
      break;
    }

    case 'run': {
      // Only used for chasing the cursor.
      const c = env.cursor;
      const giveUp = !s.chasing || !env.chaseCursor || !c || s.modeMs >= s.modeDurationMs || !rectContains(d.bounds, c.x, c.y);
      if (giveUp) {
        events.push({ type: 'chase-end' });
        Object.assign(s, setMode(s, 'idle', 800));
        break;
      }
      const dx = c.x - s.x;
      if (Math.abs(dx) <= CHASE_STOP_DISTANCE) {
        events.push({ type: 'chase-end' });
        Object.assign(s, setMode(s, 'sit', 2000 + rng() * 2000));
        break;
      }
      moveTowards(s, c.x, env.runSpeed, dt);
      d = resolveDisplay(s, env, events);
      if ((s.mode as PetMode) === 'fall') break;
      clampToWalls(s, env, d, 0);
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
        const walls = wallsFor(env.displays, d, env.width / 2);
        const left = walls.left ?? d.workArea.x + env.width / 2;
        const right = walls.right ?? d.workArea.x + d.workArea.width - env.width / 2;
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
        const walls = wallsFor(env.displays, d, env.width / 2);
        const target = clamp(
          t.phase === 1 ? (t.targetX ?? t.homeX) : t.homeX,
          walls.left ?? -Infinity,
          walls.right ?? Infinity,
        );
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
