/**
 * Species temperament: each species' signature behaviours ("pet psychology") on top of the utility chooser. Pure.
 *
 * The behaviours themselves are species JSON entries (design/species/*.json), so the chooser's cooldowns, need curves,
 * mood bias, traits and the setPiece budget already decide WHEN they play (a few per hour, more when rested and
 * bored). This module adds what the JSON cannot say:
 * - which behaviours are a species' signatures (the Den's "Personality: lively / calm / off" scales or mutes them);
 * - code-side vetoes the chooser cannot see (a full-screen app, a meeting, another pet already flying, the user typing
 *   during a big move, food state for the hamster and guinea pig), as `ChooserCtx.scoreMul` multipliers;
 * - the `flight` body: a pet that flies, glides, hovers or leaps along a planned on-screen path
 *   (state-machine.ts follows the path), with its calm in-place version for reduced motion.
 */
import type { DisplayInfo, Rng } from '../state-machine.js';
import type { Activity } from './activity.js';

export type TemperLevel = 'lively' | 'calm' | 'off';
export const TEMPER_LEVELS: readonly TemperLevel[] = ['lively', 'calm', 'off'];

/** How a flight behaviour moves. */
export type FlightStyle = 'hop' | 'glide' | 'hover' | 'leaps';

export interface FlightSpec {
  style: FlightStyle;
  /** rig anim while airborne */
  anim: string;
  /** × the pet's run speed */
  speedMul: number;
  /** a "big" flight (off the floor across the screen): one at a time per household, never while the user types */
  big: boolean;
  /** the in-place version for reduced motion or when travel is not allowed */
  calm: { anim: string; holdMs: number };
  /** may end on top of a window ("Perch on windows" ledges) when one is in reach */
  ledges?: boolean;
}

/** Flight behaviours by species and behaviour id (their JSON body is `flight`). */
export const FLIGHTS: Record<string, Record<string, FlightSpec>> = {
  duck: {
    shortFlight: { style: 'hop', anim: 'fly', speedMul: 1.6, big: true, calm: { anim: 'flap', holdMs: 2200 }, ledges: true },
  },
  dragon: {
    skyGlide: { style: 'glide', anim: 'fly', speedMul: 1.25, big: true, calm: { anim: 'flap', holdMs: 2600 } },
    hover: { style: 'hover', anim: 'fly', speedMul: 0.5, big: false, calm: { anim: 'flap', holdMs: 2000 } },
  },
  frog: {
    bigLeap: { style: 'leaps', anim: 'hop', speedMul: 1.5, big: false, calm: { anim: 'hop', holdMs: 1400 } },
  },
  slime: {
    megaBounce: { style: 'leaps', anim: 'hop', speedMul: 1.3, big: false, calm: { anim: 'hop', holdMs: 1400 } },
  },
  bunny: {
    binkyHops: { style: 'leaps', anim: 'hop', speedMul: 1.4, big: false, calm: { anim: 'hop', holdMs: 1600 } },
  },
  // a lyrebird seldom flies: it flutters up to a perch (a window top when one is in reach) and glides down
  lyrebird: {
    perchFlight: { style: 'hop', anim: 'fly', speedMul: 1.3, big: true, calm: { anim: 'flap', holdMs: 2000 }, ledges: true },
  },
};

export function flightSpec(species: string, behaviourId: string): FlightSpec | null {
  return FLIGHTS[species]?.[behaviourId] ?? null;
}

/**
 * Each species' signature behaviours (ids in its JSON). "Personality" scales exactly these: lively ×1 (the new
 * flights a bit more), calm ×0.4, off ×0 (the pet keeps its ordinary repertoire: loaf, groom, wander, naps).
 */
export const SIGNATURES: Record<string, readonly string[]> = {
  duck: ['shortFlight', 'flapHop', 'panicRun'],
  dragon: ['skyGlide', 'hover', 'sneezeFire', 'flightAttempt'],
  dog: ['restlessPatrol', 'seekAttention', 'zoomies', 'tailChase'],
  cat: ['zoomies', 'knockOff', 'pointerSit'],
  penguin: ['bellySlide', 'flipperFlap'],
  frog: ['bigLeap', 'tongueSnap'],
  bunny: ['binky', 'binkyHops', 'zoomies'],
  hamster: ['wheel', 'cheekStuff'],
  guineapig: ['popcorn', 'wheek'],
  kangaroo: ['bigBoing', 'standTall', 'shadowBox', 'zoomies'],
  lyrebird: ['tailDisplay', 'recital', 'perchFlight'],
  slime: ['megaBounce', 'split'],
};

/** Signatures that move the pet a lot (set pieces that travel or fly): vetoed in full screen, meetings, while typing. */
export const BIG_MOVES: Record<string, readonly string[]> = {
  duck: ['shortFlight', 'panicRun'],
  dragon: ['skyGlide'],
  dog: ['zoomies'],
  cat: ['zoomies'],
  penguin: ['bellySlide'],
  bunny: ['zoomies'],
  frog: [],
  slime: [],
  hamster: [],
  guineapig: [],
  kangaroo: ['zoomies'],
  lyrebird: ['perchFlight'],
};

/** Signatures that try to get the user's attention (the dog's visit, the cat's pointer sit, the wheek for food). */
export const ATTENTION_SEEKING: Record<string, readonly string[]> = {
  dog: ['seekAttention'],
  cat: ['pointerSit'],
  guineapig: ['wheek'],
};

export function isSignature(species: string, id: string): boolean {
  return SIGNATURES[species]?.includes(id) ?? false;
}

export function isBigMove(species: string, id: string): boolean {
  if (BIG_MOVES[species]?.includes(id)) return true;
  return flightSpec(species, id)?.big ?? false;
}

export function levelMul(level: TemperLevel, species: string, id: string): number {
  if (level === 'off') return 0;
  if (level === 'calm') return 0.4;
  // lively: the flights are the point of the species, nudge them up a little
  return flightSpec(species, id) ? 1.3 : 1;
}

/** How far a flight may go at each level (calm: shorter and lower). */
export function flightScale(level: TemperLevel): number {
  return level === 'calm' ? 0.5 : 1;
}

/** What the controller knows that the chooser does not. */
export interface TemperCtx {
  species: string;
  level: TemperLevel;
  activity: Activity;
  fullscreen: boolean;
  meeting: boolean;
  /** another pet of the household is doing a big move (a flight, zoomies) or a moving joint behaviour */
  otherBigMove: boolean;
  /** kid-safe mode: no mischief (the cat's knock-off) */
  kidMode: boolean;
  /** ms since the pet was last fed (Infinity = never) */
  sinceFedMs: number;
}

/** "Just ate" for the hamster's cheek stuffing; "hungry" for the guinea pig's wheek. */
export const JUST_FED_MS = 10 * 60_000;
export const HUNGRY_AFTER_MS = 2 * 3_600_000;

/**
 * Per-behaviour score multipliers for the chooser (0 vetoes). Only ids that need a change are listed. Merged with
 * any other scoreMul by multiplying (mergeScoreMul).
 */
export function temperScoreMul(ctx: TemperCtx): Record<string, number> {
  const out: Record<string, number> = {};
  const mul = (id: string, m: number) => (out[id] = (out[id] ?? 1) * m);
  const ids = new Set<string>([...(SIGNATURES[ctx.species] ?? []), ...Object.keys(FLIGHTS[ctx.species] ?? {})]);
  for (const id of ids) {
    const lm = levelMul(ctx.level, ctx.species, id);
    if (lm !== 1) mul(id, lm);
    if (isBigMove(ctx.species, id)) {
      // a big move never starts over a full-screen app, in a meeting, while you type, or while another pet flies
      if (ctx.fullscreen || ctx.meeting || ctx.activity !== 'present' || ctx.otherBigMove) mul(id, 0);
    }
    if (ATTENTION_SEEKING[ctx.species]?.includes(id)) {
      // asking for attention only to someone who is there and not busy
      if (ctx.fullscreen || ctx.meeting || ctx.activity !== 'present') mul(id, 0);
    }
  }
  // flights that are not "big" (a hover, leaps) still stay grounded in full screen and meetings
  for (const [id, f] of Object.entries(FLIGHTS[ctx.species] ?? {})) if (!f.big && (ctx.fullscreen || ctx.meeting)) mul(id, 0);
  if (ctx.species === 'cat' && ctx.kidMode) mul('knockOff', 0);
  if (ctx.species === 'hamster' && ctx.sinceFedMs < JUST_FED_MS) mul('cheekStuff', 3);
  if (ctx.species === 'guineapig' && ctx.level !== 'off') {
    if (ctx.sinceFedMs >= HUNGRY_AFTER_MS) mul('wheek', 1.8);
    else if (ctx.sinceFedMs < JUST_FED_MS) mul('wheek', 0.3);
  }
  return out;
}

export function mergeScoreMul(...parts: (Readonly<Record<string, number>> | undefined)[]): Record<string, number> | undefined {
  let out: Record<string, number> | undefined;
  for (const p of parts) {
    if (!p) continue;
    for (const [k, v] of Object.entries(p)) {
      out ??= {};
      out[k] = (out[k] ?? 1) * v;
    }
  }
  return out;
}

/** The dog seeks attention first, the cat last: a multiplier on the attention ladder's seeker score. */
export const SEEKER_BIAS: Record<string, number> = { dog: 1.5, guineapig: 1.2, duck: 1.1, penguin: 1.1, cat: 0.6, frog: 0.8 };
export function seekerBias(species: string, level: TemperLevel): number {
  if (level === 'off') return 1;
  const b = SEEKER_BIAS[species] ?? 1;
  return level === 'calm' ? 1 + (b - 1) / 2 : b;
}

// ---------------------------------------------------------------------------------------------- flight paths

export interface FlightPoint {
  /** feet point, global DIP */
  x: number;
  y: number;
  /** hover here this long before going on */
  pauseMs?: number;
}

/** The box the feet point stays in while airborne: the work area (never the menu bar or the Dock), the whole pet inside. */
export interface FlightBounds {
  left: number;
  right: number;
  /** highest feet y (the head stays TOP_MARGIN below the top of the work area) */
  top: number;
  /** the floor */
  floor: number;
}

export const SIDE_MARGIN = 8;
export const TOP_MARGIN = 24;

export function flightBounds(d: DisplayInfo, width: number, height: number): FlightBounds {
  const wa = d.workArea;
  let left = wa.x + width / 2 + SIDE_MARGIN;
  let right = wa.x + wa.width - width / 2 - SIDE_MARGIN;
  if (left > right) left = right = wa.x + wa.width / 2;
  const floor = wa.y + wa.height;
  const top = Math.min(floor, wa.y + height + TOP_MARGIN);
  return { left, right, top, floor };
}

export function clampToBounds(p: FlightPoint, b: FlightBounds): FlightPoint {
  return { ...p, x: Math.min(b.right, Math.max(b.left, p.x)), y: Math.min(b.floor, Math.max(b.top, p.y)) };
}

function between(rng: Rng, lo: number, hi: number): number {
  return lo + (hi - lo) * rng();
}

/** Quadratic Bezier from a to b through control c, `n` samples after a (b included). */
function arc(a: FlightPoint, c: { x: number; y: number }, b: FlightPoint, n: number): FlightPoint[] {
  const out: FlightPoint[] = [];
  for (let i = 1; i <= n; i++) {
    const t = i / n;
    const u = 1 - t;
    out.push({ x: u * u * a.x + 2 * u * t * c.x + t * t * b.x, y: u * u * a.y + 2 * u * t * c.y + t * t * b.y });
  }
  out[out.length - 1] = { ...b };
  return out;
}

/** An arc from a to b peaking `rise` above the higher end. */
function hump(a: FlightPoint, b: FlightPoint, rise: number, n: number): FlightPoint[] {
  const apex = Math.min(a.y, b.y) - rise;
  // control point for a quadratic whose peak is ~apex: 2·apex − mid
  const c = { x: (a.x + b.x) / 2, y: 2 * apex - (a.y + b.y) / 2 };
  return arc(a, c, b, n);
}

/** A floor x `dist` away in a random direction, doubling back off a wall. */
function landingX(from: number, dist: number, b: FlightBounds, rng: Rng): number {
  const dir = rng() < 0.5 ? -1 : 1;
  let x = Math.min(b.right, Math.max(b.left, from + dir * dist));
  if (Math.abs(x - from) < dist * 0.5) x = Math.min(b.right, Math.max(b.left, from - dir * dist));
  return x;
}

export interface PlanOpts {
  /** 1 lively, 0.5 calm */
  scale?: number;
  /** pet height in DIP (rises scale with it) */
  petHeight: number;
  /** a window top to land on: its stretch [left, right] at y (feet), reachable from here */
  ledge?: { left: number; right: number; y: number } | null;
}

/**
 * Plan a flight from `from` (the feet point) inside `b`. Every point is inside the bounds; the last one is on the
 * floor (or on the ledge) so the pet lands with the normal fall physics.
 */
export function planFlight(style: FlightStyle, from: { x: number; y: number }, b: FlightBounds, rng: Rng, opts: PlanOpts): FlightPoint[] {
  const k = Math.max(0.2, Math.min(1, opts.scale ?? 1));
  const h = Math.max(20, opts.petHeight);
  const start: FlightPoint = clampToBounds({ x: from.x, y: from.y }, b);
  const span = b.floor - b.top;
  const pts: FlightPoint[] = [];
  switch (style) {
    case 'hop': {
      // the duck: one flight to another spot, or up onto a window
      const l = opts.ledge;
      if (l && l.y >= b.top && l.y < b.floor) {
        const x = Math.min(Math.min(b.right, l.right), Math.max(Math.max(b.left, l.left), start.x + between(rng, -200, 200)));
        const end = { x, y: l.y };
        pts.push(...hump(start, end, Math.min(between(rng, 40, 90), Math.max(0, end.y - b.top)), 16));
        break;
      }
      const dist = between(rng, 260, 700) * k;
      const end = { x: landingX(start.x, dist, b, rng), y: b.floor };
      const rise = Math.min(span * 0.45, between(rng, 1.6, 3.2) * h * k + 40);
      pts.push(...hump(start, end, rise, 18));
      break;
    }
    case 'glide': {
      // the dragon: up, a few long arcs across the whole screen with a hover now and then, down somewhere else
      const legs = Math.max(1, Math.round(between(rng, 3, 5) * k));
      const hi = b.top + span * 0.12;
      const lo = b.top + span * (k < 1 ? 0.75 : 0.6);
      let p = start;
      for (let i = 0; i < legs; i++) {
        // alternate sides of the screen so the glide covers it
        const side = (i % 2 === 0) === start.x < (b.left + b.right) / 2;
        const xr = side ? [b.left + (b.right - b.left) * 0.55, b.right] : [b.left, b.left + (b.right - b.left) * 0.45];
        const q: FlightPoint = { x: between(rng, xr[0], xr[1]), y: between(rng, hi, lo) };
        const seg = hump(p, q, between(rng, 20, 120) * k, 14);
        if (rng() < 0.5) seg[seg.length - 1] = { ...seg[seg.length - 1], pauseMs: Math.round(between(rng, 600, 1500)) };
        pts.push(...seg);
        p = q;
      }
      const end: FlightPoint = { x: Math.min(b.right, Math.max(b.left, p.x + between(rng, -300, 300))), y: b.floor };
      pts.push(...arc(p, { x: (p.x + end.x) / 2, y: p.y }, end, 14));
      break;
    }
    case 'hover': {
      const rise = Math.min(span * 0.3, between(rng, 0.5, 1.1) * h * k + 20);
      const top: FlightPoint = { x: start.x, y: start.y - rise, pauseMs: Math.round(between(rng, 1500, 3000)) };
      const drift: FlightPoint = { x: start.x + between(rng, -40, 40) * k, y: top.y + between(rng, -10, 10), pauseMs: Math.round(between(rng, 500, 1200)) };
      const end: FlightPoint = { x: drift.x, y: b.floor };
      pts.push(top, drift, end);
      break;
    }
    case 'leaps': {
      // the frog, the slime, the bunny: 2-4 arcs along the floor in one direction (turning at a wall)
      const n = Math.max(1, Math.round(between(rng, 2, 4) * (k < 1 ? 0.6 : 1)));
      let dir = rng() < 0.5 ? -1 : 1;
      let p: FlightPoint = { x: start.x, y: b.floor };
      if (start.y < b.floor - 1) pts.push(p);
      for (let i = 0; i < n; i++) {
        const dist = between(rng, 1.2, 2.6) * h * k + 30;
        let x = p.x + dir * dist;
        if (x < b.left || x > b.right) {
          dir = -dir as 1 | -1;
          x = p.x + dir * dist;
        }
        const q: FlightPoint = { x: Math.min(b.right, Math.max(b.left, x)), y: b.floor, pauseMs: i < n - 1 ? Math.round(between(rng, 120, 320)) : undefined };
        pts.push(...hump(p, q, Math.min(span * 0.25, between(rng, 0.6, 1.3) * h * k), 10));
        p = q;
      }
      break;
    }
  }
  return pts.map((q) => clampToBounds(q, b)).map((q) => (q.pauseMs === undefined ? { x: q.x, y: q.y } : q));
}

/** Total path length (px), for a duration estimate. */
export function pathLength(from: { x: number; y: number }, pts: readonly FlightPoint[]): number {
  let len = 0;
  let p = from;
  for (const q of pts) {
    len += Math.hypot(q.x - p.x, q.y - p.y);
    p = q;
  }
  return len;
}

/**
 * A signature's own visual effect: a hidden reaction trick (src/shared/tricks/reactions.ts) sent to the overlay at
 * `at` (0..1) of the behaviour. Particles only: no motion of its own, and nothing when the overlay draws nothing.
 */
export const BEHAVIOUR_FX: Record<string, Record<string, { trick: string; at: number }>> = {
  dragon: { sneezeFire: { trick: 'firepuff', at: 0.6 } },
  frog: { tongueSnap: { trick: 'catchfly', at: 0 } },
  cat: { knockOff: { trick: 'knock', at: 0.55 } },
  kangaroo: { shadowBox: { trick: 'shadowbox', at: 0 } },
  lyrebird: { tailDisplay: { trick: 'lyredance', at: 0 } },
};
