/**
 * The birds' Fly tricks (pure, unit-tested): the paths and sound cues for a flight the user asked for from the menu,
 * the tray, the Den's "Tap does" or a tap. The flights themselves are the temperament flights' own machinery:
 * planFlight's styles (behaviour/temperament.ts), the state machine's `fly` action and stepFlight, which keeps every
 * step inside the pet's display work area (never under the menu bar or the Dock). Nothing here moves a pet.
 *
 * - Echo (lyrebird): a weak flier. The flutter-hop climb up the side of the screen, then the long glide down across
 *   it with the tail streaming, a flare and a soft landing (planFlight 'roost', no window).
 * - Sunny (cockatoo): a strong, noisy flier. A contact call, a climbing take-off, one lap of a loop over part of the
 *   screen with a screech at the top, a swoop low over the floor and a landing with a crest pop (planFlight 'loop').
 * - The duck: its rig has a proper `fly` (the temperament shortFlight), so a quack and one flight to another spot.
 * - "Fly to me": the bird flies to just beside the mouse pointer (never under it, so the pointer is never covered),
 *   hangs there a moment, then comes down to the floor below it, or onto a window top under it when "Perch on
 *   windows" is on. A pointer on another display: it flies to the edge of its own display nearest the pointer.
 * - Reduced motion: a short hop in place instead (a small flight path, about half a body high).
 */
import type { Rng } from '../state-machine.js';
import { clampToBounds, flightSpec, pathDurationMs, planFlight, topIndex, type FlightBounds, type FlightPoint } from './temperament.js';

/** The species that fly as a trick, and each one's own flight. */
export const FLYING_SPECIES = ['lyrebird', 'cockatoo', 'duck'] as const;
export type FlyingSpecies = (typeof FLYING_SPECIES)[number];

export function canFly(species: string): species is FlyingSpecies {
  return (FLYING_SPECIES as readonly string[]).includes(species);
}

/** The trick ids (src/shared/tricks/fly.ts). */
export const FLY_TRICK: Record<FlyingSpecies, string> = { lyrebird: 'lyrefly', cockatoo: 'cockyfly', duck: 'duckfly' };
export const FLY_TO_ME = 'flytome';

/** Each bird's own sounds (sound-map ids; main plays them, so Quiet, quiet hours and Sounds off all mute them). */
export const FLY_SOUNDS: Record<FlyingSpecies, { takeoff?: string; top?: string; land?: string }> = {
  // the glide's own landing plik comes from the controller's lyreLanding; a whistle as it tips over into the glide
  lyrebird: { top: 'lyre-whistle' },
  // the contact call before a big flight, a screech at the top of the loop, the landing wing flap
  cockatoo: { takeoff: 'cocky-contact', top: 'cocky-screech', land: 'cocky-flap' },
  // a double quack as it takes off, the flap landing
  duck: { takeoff: 'quackquack', land: 'land' },
};

/** The take-off call comes this long after the tap (or menu click), never on top of the tap's own sound. */
export const FLY_TAKEOFF_CUE_MS = 250;

/** The trick the overlay runs on landing (Sunny's crest snaps up). */
export const FLY_LANDING_TRICK: Partial<Record<FlyingSpecies, string>> = { cockatoo: 'crestpop' };

/** × the pet's run speed: each species' own flight speed (temperament FLIGHTS). */
export function flySpeedMul(species: FlyingSpecies): number {
  const id = species === 'lyrebird' ? 'perchFlight' : species === 'cockatoo' ? 'flyAbout' : 'shortFlight';
  return flightSpec(species, id)?.speedMul ?? 1.4;
}

export interface FlyPlan {
  path: FlightPoint[];
  /** the rig anim while airborne (a point's own `anim` wins: the lyrebird's glide) */
  anim: string;
  speedMul: number;
  /** the path may end above the floor (a window top): the pet lands there with the normal fall */
  endOnPath: boolean;
  /** sounds along the way: `index` = played on reaching that point (-1: at take-off) */
  cues: { index: number; sound: string }[];
  /** the reduced-motion hop */
  small: boolean;
}

export interface FlyOpts {
  /** pet size in DIP */
  petWidth: number;
  petHeight: number;
  reducedMotion: boolean;
}

/** The show-off flight of the species' Fly trick; null for a species that does not fly. */
export function planShowFlight(species: string, from: { x: number; y: number }, b: FlightBounds, rng: Rng, o: FlyOpts): FlyPlan | null {
  if (!canFly(species)) return null;
  if (o.reducedMotion) return planSmallHop(species, from, b, rng, o);
  const style = species === 'lyrebird' ? 'roost' : species === 'cockatoo' ? 'loop' : 'hop';
  const path = planFlight(style, from, b, rng, { scale: 1, petHeight: o.petHeight, ledge: null, long: true });
  if (path.length === 0) return null;
  const snd = FLY_SOUNDS[species];
  const cues: FlyPlan['cues'] = [];
  if (snd.takeoff) cues.push({ index: -1, sound: snd.takeoff });
  if (snd.top) cues.push({ index: topIndex(path), sound: snd.top });
  // the lyrebird's climb starts on a beat ('fly'); the glide carries its own anim per point
  return { path, anim: 'fly', speedMul: flySpeedMul(species), endOnPath: false, cues, small: false };
}

/** A window top the bird may land on (feet y, the stretch its feet centre may use). */
export interface FlyLedge {
  left: number;
  right: number;
  y: number;
}

/** How far beside the pointer the bird's centre lands: never on it, so the pointer is never covered. */
export function besideGap(petWidth: number): number {
  return petWidth / 2 + 28;
}

/**
 * "Fly to me": to just beside `target` (the pointer, global DIP) on the side the bird comes from, a short hang there,
 * then down to the floor under it (or onto `ledge`, a window top under the pointer). `target` off the pet's display
 * is pulled to the nearest point inside it first.
 */
export function planFlyTo(species: string, from: { x: number; y: number }, target: { x: number; y: number }, b: FlightBounds, rng: Rng, o: FlyOpts, ledge: FlyLedge | null = null): FlyPlan | null {
  if (!canFly(species)) return null;
  if (o.reducedMotion) return planSmallHop(species, from, b, rng, o, target.x >= from.x ? 1 : -1);
  const h = Math.max(20, o.petHeight);
  const t = { x: Math.min(b.right + o.petWidth / 2, Math.max(b.left - o.petWidth / 2, target.x)), y: target.y };
  const gap = besideGap(o.petWidth);
  // land on the side it comes from; pinned by a screen edge, the other side
  let side: 1 | -1 = from.x <= t.x ? -1 : 1;
  let x = t.x + side * gap;
  if (x < b.left || x > b.right) {
    side = -side as 1 | -1;
    x = t.x + side * gap;
  }
  x = Math.min(b.right, Math.max(b.left, x));
  const lyre = species === 'lyrebird';
  const fly = (q: FlightPoint, speedMul = 1): FlightPoint => ({ ...q, anim: 'fly', speedMul });
  const glide = (q: FlightPoint, speedMul = 1): FlightPoint => (lyre ? { ...q, anim: 'glide', speedMul } : { ...q, speedMul });
  const start = clampToBounds({ x: from.x, y: from.y }, b);
  const pts: FlightPoint[] = [];
  // the feet a little below the pointer, so the bird's body is level with it
  const hangY = Math.min(b.floor, Math.max(b.top, t.y + h * 0.45));
  const low = b.floor - hangY < 2.2 * h;
  const l = ledge && ledge.right >= ledge.left && ledge.y >= b.top && ledge.y < b.floor - 20 && ledge.y >= hangY - h * 0.5 ? ledge : null;
  const endX = l ? Math.min(l.right, Math.max(l.left, x)) : x;
  const endY = l ? l.y : b.floor;
  if (low && !l) {
    // the pointer is near the floor: one arc to beside it
    const rise = Math.min((b.floor - b.top) * 0.35, 1.2 * h + 30);
    pts.push(...humpTo(start, { x: endX, y: endY }, rise, 14).map((q, i, a) => (i < a.length / 2 ? fly(q, 0.9) : glide(q, 0.85))));
  } else {
    // up to beside the pointer (a beating climb), a moment there facing it, then down
    const hang: FlightPoint = { x, y: hangY };
    pts.push(...humpTo(start, hang, Math.min(40, Math.max(0, hangY - b.top)), 12).map((q) => fly(q, 0.9)));
    pts[pts.length - 1] = { ...pts[pts.length - 1]!, pauseMs: Math.round(500 + rng() * 300) };
    // a nudge towards the pointer while it hangs there (it faces the way it last moved)
    pts.push(fly({ x: x - side * 4, y: hangY - 2 }, 0.3));
    const drop = endY - hangY;
    if (drop > 4) {
      // a soft descent: wings out, a little forward, slower at the end
      pts.push(glide({ x: endX - side * Math.min(30, drop * 0.15), y: hangY + drop * 0.7 }, 0.8), glide({ x: endX, y: endY }, 0.55));
    } else pts.push(glide({ x: endX, y: endY }, 0.6));
  }
  const path = pts.map((q) => clampToBounds(q, b));
  const snd = FLY_SOUNDS[species];
  const cues: FlyPlan['cues'] = [];
  if (snd.takeoff) cues.push({ index: -1, sound: snd.takeoff });
  // a hello as it gets there: Echo's whistle, Sunny's contact call is already the take-off, the duck's quacks too
  if (lyre && snd.top) cues.push({ index: Math.max(0, path.findIndex((q) => q.pauseMs !== undefined)), sound: snd.top });
  return { path, anim: 'fly', speedMul: flySpeedMul(species), endOnPath: !!l, cues, small: false };
}

/** Reduced motion: a short hop, about half a body high and a little to one side, back down on the floor. */
export function planSmallHop(species: string, from: { x: number; y: number }, b: FlightBounds, rng: Rng, o: FlyOpts, dir: 1 | -1 = rng() < 0.5 ? -1 : 1): FlyPlan | null {
  if (!canFly(species)) return null;
  const h = Math.max(20, o.petHeight);
  const start = clampToBounds({ x: from.x, y: from.y }, b);
  let x = start.x + dir * Math.min(40, 0.4 * h + 8);
  if (x < b.left || x > b.right) x = start.x - dir * Math.min(40, 0.4 * h + 8);
  const end: FlightPoint = { x: Math.min(b.right, Math.max(b.left, x)), y: b.floor };
  const rise = Math.min(40, 0.5 * h, Math.max(0, Math.min(start.y, end.y) - b.top));
  const path = humpTo(start, end, rise, 6).map((q, i) => clampToBounds({ ...q, anim: 'fly', speedMul: i < 3 ? 0.5 : 0.45 }, b));
  return { path, anim: 'fly', speedMul: flySpeedMul(species), endOnPath: false, cues: [], small: true };
}

/** An arc from a to b peaking `rise` above the higher end (temperament's hump, `n` points after a). */
function humpTo(a: FlightPoint, b: FlightPoint, rise: number, n: number): FlightPoint[] {
  const apex = Math.min(a.y, b.y) - rise;
  const c = { x: (a.x + b.x) / 2, y: 2 * apex - (a.y + b.y) / 2 };
  const out: FlightPoint[] = [];
  for (let i = 1; i <= n; i++) {
    const s = i / n;
    const u = 1 - s;
    out.push({ x: u * u * a.x + 2 * u * s * c.x + s * s * b.x, y: u * u * a.y + 2 * u * s * c.y + s * s * b.y });
  }
  out[out.length - 1] = { x: b.x, y: b.y };
  return out;
}

/** When each cue plays, ms after take-off, at `speed` px/s (the state machine's own speed for the flight). */
export function cueTimes(from: { x: number; y: number }, plan: FlyPlan, speed: number): { atMs: number; sound: string }[] {
  return plan.cues.map((c) => ({ atMs: c.index < 0 ? 0 : pathDurationMs(from, plan.path.slice(0, c.index + 1), speed), sound: c.sound }));
}

/** The whole flight's length in ms (pauses included). */
export function flyDurationMs(from: { x: number; y: number }, plan: FlyPlan, speed: number): number {
  return pathDurationMs(from, plan.path, speed);
}
