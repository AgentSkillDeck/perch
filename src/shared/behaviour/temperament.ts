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
export type FlightStyle = 'hop' | 'glide' | 'hover' | 'leaps' | 'roost' | 'glideDown' | 'burst' | 'flutter' | 'loop';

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
  /** how often a flight with `ledges` takes a window top that is in reach (default 0.4) */
  ledgeChance?: number;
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
  // a lyrebird is a weak flier (research lyrebird-behaviour.md §2): it flutter-hops up, branch by branch, to a perch
  // (a window top when one is in reach), glides down steeply with the wings spread, and now and then just flutters
  lyrebird: {
    perchFlight: { style: 'roost', anim: 'fly', speedMul: 1.3, big: true, calm: { anim: 'flap', holdMs: 2000 }, ledges: true, ledgeChance: 0.85 },
    flutterHop: { style: 'flutter', anim: 'fly', speedMul: 1.1, big: false, calm: { anim: 'flap', holdMs: 1400 } },
  },
  // a cockatoo flies properly: flap-flap-glide across the screen and lands on a window top when one is in reach, and
  // now and then a long wheeling lap of the whole screen (the upside-down hang is src/shared/cockatoo/hang.ts)
  cockatoo: {
    flyAbout: { style: 'hop', anim: 'fly', speedMul: 1.7, big: true, calm: { anim: 'flap', holdMs: 2000 }, ledges: true },
    flockFlight: { style: 'glide', anim: 'fly', speedMul: 1.5, big: true, calm: { anim: 'flap', holdMs: 2400 } },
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
  // a retriever brings you things and leans on you; a doodle prances and follows you about (research: breed behaviour)
  retriever: ['bringGift', 'leanIn', 'seekAttention', 'zoomies'],
  doodle: ['happyPrance', 'velcroFollow', 'seekAttention', 'zoomies'],
  cat: ['zoomies', 'knockOff', 'pointerSit'],
  penguin: ['bellySlide', 'flipperFlap'],
  frog: ['bigLeap', 'tongueSnap'],
  bunny: ['binky', 'binkyHops', 'zoomies'],
  hamster: ['wheel', 'cheekStuff'],
  guineapig: ['popcorn', 'wheek'],
  kangaroo: ['bigBoing', 'standTall', 'shadowBox', 'zoomies'],
  lyrebird: ['tailDisplay', 'recital', 'perchFlight', 'flutterHop'],
  cockatoo: ['flyAbout', 'flockFlight', 'topHang', 'danceBreak', 'crestShow', 'screech'],
  slime: ['megaBounce', 'split'],
};

/** Signatures that move the pet a lot (set pieces that travel or fly): vetoed in full screen, meetings, while typing. */
export const BIG_MOVES: Record<string, readonly string[]> = {
  duck: ['shortFlight', 'panicRun'],
  dragon: ['skyGlide'],
  dog: ['zoomies'],
  retriever: ['zoomies'],
  doodle: ['zoomies'],
  cat: ['zoomies'],
  penguin: ['bellySlide'],
  bunny: ['zoomies'],
  frog: [],
  slime: [],
  hamster: [],
  guineapig: [],
  kangaroo: ['zoomies'],
  lyrebird: ['perchFlight'],
  cockatoo: ['flyAbout', 'flockFlight', 'topHang', 'danceBreak'],
};

/** Signatures that try to get the user's attention (the dog's visit, the cat's pointer sit, the wheek for food). */
export const ATTENTION_SEEKING: Record<string, readonly string[]> = {
  dog: ['seekAttention'],
  retriever: ['seekAttention', 'bringGift', 'leanIn'],
  doodle: ['seekAttention', 'velcroFollow'],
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
  /** the rig anim on the way to this point (the lyrebird: 'fly' while it beats up, 'glide' on the way down) */
  anim?: string;
  /** × the flight's speed on the way to this point (a laboured climb, a slow flare before landing) */
  speedMul?: number;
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
  /** burst: the side to flee to (away from the hand that tapped it) */
  away?: 1 | -1;
  /** roost: the show-off version (the lyrebird's Fly trick): a higher climb and a flatter, longer glide across */
  long?: boolean;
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
    case 'roost':
      // the lyrebird's climb: from up on a window it glides down instead; otherwise flutter-hops up branch by branch
      // onto a window top in reach, or up the side of the screen and then the long glide down across it
      if (b.floor - start.y > Math.max(60, 1.2 * h)) {
        pts.push(...lyreGlideDown(start, b, rng, h, k, opts.long));
        break;
      }
      pts.push(...lyreRoost(start, b, rng, h, k, opts.ledge ?? null, opts.long));
      break;
    case 'glideDown':
      pts.push(...lyreGlideDown(start, b, rng, h, k));
      break;
    case 'burst': {
      // startled: two or three frantic beats up and away (opts.away: the side to flee to), then a steep glide down
      let dir = opts.away ?? (rng() < 0.5 ? -1 : 1);
      // pinned against a wall: away is the other way
      if ((dir > 0 ? b.right - start.x : start.x - b.left) < 120) dir = -dir as 1 | -1;
      const rise = Math.min(span * 0.4, between(rng, 0.9, 1.5) * h * k + 20);
      let p: FlightPoint = start;
      const beats = 2;
      for (let i = 1; i <= beats; i++) {
        const q: FlightPoint = { x: start.x + dir * between(rng, 45, 75) * i * k, y: start.y - (rise * i) / beats };
        pts.push(...flagged(hump(p, q, 6, 4), 'fly', 1.15));
        p = clampToBounds(q, b);
      }
      const end: FlightPoint = clampToBounds({ x: p.x + dir * (between(rng, 0.9, 1.6) * (b.floor - p.y) + 30), y: b.floor }, b);
      pts.push(...lyreGlide(p, end, h));
      break;
    }
    case 'flutter': {
      // a small flutter along the floor: a couple of beats up, wings out on the way down
      const dist = between(rng, 70, 150) * k + 20;
      const end: FlightPoint = { x: landingX(start.x, dist, b, rng), y: b.floor };
      const rise = Math.min(span * 0.2, between(rng, 0.5, 0.9) * h * k + 10);
      const arcPts = hump({ x: start.x, y: b.floor }, end, rise, 10);
      if (start.y < b.floor - 1) pts.push({ x: start.x, y: b.floor, anim: 'glide' });
      pts.push(...arcPts.map((q, i) => ({ ...q, anim: i < 5 ? 'fly' : 'glide', speedMul: i < 5 ? 0.8 : 0.9 })));
      break;
    }
    case 'loop':
      pts.push(...loopFlight(start, b, rng, h, k));
      break;
  }
  return pts.map((q) => clampToBounds(q, b)).map(tidy);
}

/** Drop the optional fields a point does not use (plain {x, y} for the older flights). */
function tidy(q: FlightPoint): FlightPoint {
  const o: FlightPoint = { x: q.x, y: q.y };
  if (q.pauseMs !== undefined) o.pauseMs = q.pauseMs;
  if (q.anim !== undefined) o.anim = q.anim;
  if (q.speedMul !== undefined) o.speedMul = q.speedMul;
  return o;
}

function flagged(pts: FlightPoint[], anim: string, speedMul: number): FlightPoint[] {
  return pts.map((q) => ({ ...q, anim, speedMul }));
}

/**
 * A lyrebird glide from `a` down to `end` on the floor: a steep straight-ish plane with the wings spread (it may sag a
 * little, never climb), then a flare about a body height above the ground, slower, before the soft landing.
 */
function lyreGlide(a: FlightPoint, end: FlightPoint, h: number): FlightPoint[] {
  const drop = Math.max(0, end.y - a.y);
  // the flare: the last fifth of the way across takes only the last ~12 % of the height (at most a body height)
  const flareH = Math.min(0.9 * h, 0.12 * drop);
  const flare: FlightPoint = { x: a.x + (end.x - a.x) * 0.8, y: end.y - flareH };
  // a gentle sag: the control point sits a little below the straight line, so the glide steepens slightly as it goes
  const c = { x: (a.x + flare.x) / 2, y: (a.y + flare.y) / 2 + Math.min(30, (flare.y - a.y) * 0.08) };
  const n = Math.max(4, Math.min(14, Math.round(Math.hypot(flare.x - a.x, flare.y - a.y) / 60)));
  const plane = arc(a, c, flare, n);
  const mid: FlightPoint = { x: flare.x + (end.x - flare.x) * 0.55, y: flare.y + flareH * 0.7 };
  return [...flagged(plane, 'glide', 1), ...flagged([mid], 'glide', 0.7), ...flagged([end], 'glide', 0.5)];
}

/**
 * The long glide down from up high (a window top, the top of a climb): one step off with a beat of the wings, then a
 * steep glide (about 0.5-0.85 down per 1 across) towards the side with more room, a flare and the landing.
 */
function lyreGlideDown(from: FlightPoint, b: FlightBounds, rng: Rng, h: number, k: number, long = false): FlightPoint[] {
  const drop = b.floor - from.y;
  const mid = (b.left + b.right) / 2;
  const dir = from.x < mid ? 1 : -1;
  // the show-off glide is flatter, so it carries further across the screen
  const slope = long ? between(rng, 0.32, 0.45) : between(rng, 0.5, 0.85);
  const room = dir > 0 ? b.right - from.x : from.x - b.left;
  const across = Math.max(40, Math.min(room, (drop / slope) * (0.6 + 0.4 * k)));
  const off: FlightPoint = { x: from.x + dir * Math.min(across * 0.12, 0.6 * h + 10), y: from.y - Math.min(16, 0.15 * h) };
  const end: FlightPoint = { x: from.x + dir * across, y: b.floor };
  return [...flagged([off], 'fly', 0.7), ...lyreGlide(off, end, h)];
}

/**
 * The climb, after research: "leaping from branch to branch, assisted by awkward flapping". Two to four bursts, each a
 * short beating rise and a small sag with the wings held out as it gathers itself. With a ledge the last burst comes
 * down onto it (the normal landing then perches); without one the bird turns at the top and glides down across.
 */
function lyreRoost(start: FlightPoint, b: FlightBounds, rng: Rng, h: number, k: number, ledge: { left: number; right: number; y: number } | null, long = false): FlightPoint[] {
  const pts: FlightPoint[] = [];
  const onLedge = !!ledge && ledge.y >= b.top && ledge.y < b.floor - 20 && ledge.right >= ledge.left;
  let topX: number;
  let topY: number;
  if (onLedge) {
    topX = Math.min(Math.min(b.right, ledge!.right), Math.max(Math.max(b.left, ledge!.left), start.x + between(rng, -120, 120)));
    topY = ledge!.y;
  } else {
    // up the side of the screen nearer the bird: a third to a half of the way up (a calm personality: lower)
    const span = b.floor - b.top;
    topY = Math.max(b.top, start.y - Math.max(2.2 * h, span * (long ? between(rng, 0.5, 0.62) : between(rng, 0.3, 0.5)) * k));
    const mid = (b.left + b.right) / 2;
    const toward = start.x < mid ? -1 : 1;
    topX = start.x + toward * between(rng, 40, 120);
  }
  const rise = start.y - topY;
  const n = Math.max(2, Math.min(4, Math.round(rise / Math.max(60, 1.8 * h))));
  let p: FlightPoint = { x: start.x, y: start.y };
  for (let i = 1; i <= n; i++) {
    const f = i / n;
    const q: FlightPoint = { x: start.x + (topX - start.x) * f, y: start.y - rise * f };
    const last = i === n;
    if (last && onLedge) {
      // the last burst clears the edge and drops onto it
      pts.push(...flagged(hump(p, q, Math.min(between(rng, 18, 36), Math.max(0, q.y - b.top)), 6), 'fly', 0.75));
    } else {
      // a beating rise to a bit above the branch, then a small sag with the wings out: the next "branch"
      const sag = Math.min(14, 0.12 * h + 4);
      const up: FlightPoint = { x: p.x + (q.x - p.x) * 0.8, y: q.y - sag };
      pts.push(...flagged([{ x: p.x + (up.x - p.x) * 0.5, y: p.y + (up.y - p.y) * 0.55 }, up], 'fly', 0.7));
      pts.push(...flagged([q], 'glide', 0.45));
    }
    p = clampToBounds(q, b);
  }
  if (!onLedge) pts.push(...lyreGlideDown(p, b, rng, h, k, long));
  return pts;
}

/** The loop's lap: this many points around the ellipse. */
export const LOOP_POINTS = 24;

/**
 * The cockatoo's show-off loop (the Fly trick): a climbing take-off, one full lap of an ellipse over part of the
 * screen (flapping hard, as cockatoos do), a swoop down past the floor line's height and a short flare onto the
 * floor. The ellipse sits on the side with more room and always fits inside the bounds; a screen too small for one
 * gets a plain hop instead. The lap's highest point is where the bird screeches (loopTopIndex).
 */
function loopFlight(start: FlightPoint, b: FlightBounds, rng: Rng, h: number, k: number): FlightPoint[] {
  const span = b.floor - b.top;
  const width = b.right - b.left;
  const rx = Math.min(width * 0.22, 380) * (0.75 + 0.25 * k);
  // room for the ellipse with a little over half a body clear of the floor below it (a big pet: a flatter loop)
  const ry = Math.min(span * 0.28, 240, (span - 0.6 * h) / 2) * (0.75 + 0.25 * k);
  if (rx < 50 || ry < 40) {
    const dist = between(rng, 220, 420) * k;
    const end = { x: landingX(start.x, dist, b, rng), y: b.floor };
    return hump(start, end, Math.min(span * 0.4, 2 * h + 30), 16);
  }
  const mid = (b.left + b.right) / 2;
  const dir = start.x < mid ? 1 : -1;
  const cx = Math.min(b.right - rx, Math.max(b.left + rx, start.x + dir * (rx + between(rng, 40, 120))));
  const cy = Math.min(b.floor - ry - 0.6 * h, Math.max(b.top + ry, b.top + span * between(rng, 0.32, 0.42)));
  const a0 = dir > 0 ? Math.PI : 0;
  // the lap's direction: from the near side up and over the top first (screen y grows downwards)
  const turn = dir > 0 ? 1 : -1;
  const at = (a: number): FlightPoint => ({ x: cx + rx * Math.cos(a), y: cy - ry * Math.sin(a) });
  const entry = at(a0);
  const pts: FlightPoint[] = [];
  pts.push(...hump(start, entry, Math.min(30, Math.max(0, entry.y - b.top)), 10).map((q) => ({ ...q, speedMul: 0.85 })));
  // one full lap and a quarter more, so it leaves the loop from the top, heading on the way it came
  const n = Math.round(LOOP_POINTS * 1.25);
  for (let i = 1; i <= n; i++) pts.push(at(a0 - turn * (i / LOOP_POINTS) * 2 * Math.PI));
  const top = pts[pts.length - 1]!;
  // the swoop: a steep dive from the top that flattens out low over the floor, a flare up a touch and onto the floor
  const lowX = Math.min(b.right, Math.max(b.left, top.x + dir * (rx * 0.9 + between(rng, 30, 90))));
  const low: FlightPoint = { x: lowX, y: b.floor - Math.max(0.5 * h, 18) };
  pts.push(...arc(top, { x: top.x + dir * rx * 0.3, y: low.y }, low, 8).map((q) => ({ ...q, speedMul: 1.3 })));
  const endX = Math.min(b.right, Math.max(b.left, lowX + dir * (between(rng, 0.8, 1.4) * h + 20)));
  pts.push({ x: (lowX + endX) / 2, y: low.y - Math.min(14, 0.15 * h), speedMul: 0.7 }, { x: endX, y: b.floor, speedMul: 0.55 });
  return pts;
}

/** Index of the highest point of a path (smallest y): where a loop's screech goes. */
export function topIndex(pts: readonly FlightPoint[]): number {
  let best = 0;
  for (let i = 1; i < pts.length; i++) if (pts[i]!.y < pts[best]!.y) best = i;
  return best;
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

/** How long a flight takes at `speed` px/s, with each point's speedMul and pauses. */
export function pathDurationMs(from: { x: number; y: number }, pts: readonly FlightPoint[], speed: number): number {
  let ms = 0;
  let p = from;
  for (const q of pts) {
    ms += (Math.hypot(q.x - p.x, q.y - p.y) / Math.max(1, speed * (q.speedMul ?? 1))) * 1000 + (q.pauseMs ?? 0);
    p = q;
  }
  return Math.round(ms);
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
  cockatoo: { danceBreak: { trick: 'cockydance', at: 0 }, crestShow: { trick: 'crestpop', at: 0.05 } },
};
