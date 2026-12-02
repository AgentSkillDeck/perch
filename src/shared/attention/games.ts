/**
 * Play games (design/attention/SPEC.md §2): fetch, laser (cat), tug (dog), hide and seek. Pure state machines,
 * stepped from the household tick while a game is live (the renderer draws the toy and dot only then).
 *
 * Every game ends on its own (max 90 s), grants affection exactly once through its `end`, and costs no budget token:
 * the user started it. Every travel target stays on the pet's own display.
 */
import type { Needs } from '../behaviour/vocab.js';
import type { Rng } from '../state-machine.js';
import { ATTENTION } from './generated.js';
import type { PlayTrigger } from './lines.js';
import { makeToy, releaseToy, stepToy, toyKindFor, type Toy, type ToyFloor } from './toy.js';
import type { FetchStyleId } from './types.js';

const G = ATTENTION.games;

export type GameAction =
  | { type: 'goTo'; x: number; speed: 'walk' | 'run' }
  | { type: 'anim'; anim: string; holdMs: number }
  | { type: 'face'; x: number }
  | { type: 'lookAt'; x: number; y: number }
  /** a pet-local "wiggle" while stalking */
  | { type: 'wiggle'; on: boolean };

export interface GameEnd {
  reason: 'completed' | 'timeout' | 'interrupted';
  effects: Partial<Needs>;
  line: PlayTrigger | null;
}

export interface GamePet {
  id: string;
  species: string;
  x: number;
  width: number;
  displayId: number;
  facing: -1 | 1;
}

export interface GameCtx {
  now: number;
  dtMs: number;
  pet: GamePet;
  floor: ToyFloor;
  cursor: { x: number; y: number; displayId: number } | null;
  reducedMotion: boolean;
}

export interface GameStep<T> {
  game: T | null;
  actions: GameAction[];
  end: GameEnd | null;
}

function effects(reason: GameEnd['reason']): Partial<Needs> {
  const mul = reason === 'interrupted' ? G.interruptedEffectsMul : 1;
  return { affection: G.effects.affection * mul, boredom: G.effects.boredom * mul };
}

function ending<T>(reason: GameEnd['reason'], line: PlayTrigger | null, actions: GameAction[] = []): GameStep<T> {
  return { game: null, actions, end: { reason, effects: effects(reason), line } };
}

const clampX = (x: number, pet: GamePet, floor: ToyFloor) => Math.min(floor.right - pet.width / 2, Math.max(floor.left + pet.width / 2, x));
const ARRIVE = 10;

// ---------------------------------------------------------------------------
// Fetch
// ---------------------------------------------------------------------------

export type FetchPhase = 'waitThrow' | 'flying' | 'chase' | 'pickup' | 'return' | 'drop';

export interface FetchGame {
  kind: 'fetch';
  petId: string;
  style: FetchStyleId;
  toy: Toy;
  phase: FetchPhase;
  phaseAt: number;
  startedAt: number;
  /** last time the user touched the toy (the 20 s idle end) */
  touchedAt: number;
  throws: number;
  targetX: number | null;
}

const PICKUP_ANIM: Record<FetchStyleId, string> = { retrieve: 'chomp', bat: 'reach', tongue: 'tongue', absorb: 'absorb', slide: 'slide', hoard: 'think', peck: 'peck' };

export function fetchStyle(species: string): FetchStyleId {
  return G.fetch.styles[species] ?? 'retrieve';
}

/** Start fetch with a toy on the floor near the pet (or the one ladder step 5 dropped). */
export function startFetch(pet: GamePet, floor: ToyFloor, now: number, toy?: Toy): FetchGame {
  const t = toy ?? makeToy(toyKindFor(pet.species), pet.x + pet.facing * pet.width, floor, pet.displayId);
  return { kind: 'fetch', petId: pet.id, style: fetchStyle(pet.species), toy: t, phase: 'waitThrow', phaseAt: now, startedAt: now, touchedAt: now, throws: 0, targetX: null };
}

/** The user grabbed the toy (from the floor or the pet's mouth). */
export function grabToy(g: FetchGame, now: number): FetchGame {
  return { ...g, toy: { ...g.toy, held: true, carriedBy: null, resting: false }, phase: 'waitThrow', phaseAt: now, touchedAt: now };
}

/** The held toy moves with the pointer (clamped to the pet's display). */
export function moveToy(g: FetchGame, x: number, y: number, floor: ToyFloor): FetchGame {
  const r = g.toy.radius;
  return { ...g, toy: { ...g.toy, x: Math.min(floor.right - r, Math.max(floor.left + r, x)), y: Math.min(floor.y - r, y) } };
}

/** The user let go with a throw velocity. */
export function throwToy(g: FetchGame, v: { vx: number; vy: number }, now: number): FetchGame {
  return { ...g, toy: releaseToy(g.toy, v), phase: 'flying', phaseAt: now, touchedAt: now };
}

export function stepFetch(g: FetchGame, c: GameCtx): GameStep<FetchGame> {
  const now = c.now;
  if (now - g.startedAt >= G.maxMs) return ending('timeout', 'fetchDone', [{ type: 'anim', anim: 'happy', holdMs: 900 }]);
  const toy = stepToy(g.toy, c.dtMs, c.floor);
  let s: FetchGame = { ...g, toy };
  const speed = c.reducedMotion ? 'walk' : 'run';
  switch (s.phase) {
    case 'waitThrow':
      if (toy.held) return { game: s, actions: [], end: null };
      if (now - s.touchedAt >= G.fetch.idleEndMs) return ending('completed', s.throws > 0 ? 'fetchDone' : null, [{ type: 'anim', anim: 'sit', holdMs: 900 }]);
      return { game: s, actions: [], end: null };
    case 'flying':
      if (!toy.resting) return { game: s, actions: [{ type: 'lookAt', x: toy.x, y: toy.y }], end: null };
      // landed: chase at once
      return stepFetch({ ...s, phase: 'chase', phaseAt: now }, { ...c, dtMs: 0 });
    case 'chase': {
      const reach = s.style === 'tongue' ? G.fetch.tongueReachPx : ARRIVE + c.pet.width / 2;
      if (Math.abs(c.pet.x - toy.x) <= reach) {
        return { game: { ...s, phase: 'pickup', phaseAt: now, targetX: null }, actions: [{ type: 'face', x: toy.x }, { type: 'anim', anim: PICKUP_ANIM[s.style], holdMs: G.fetch.pickupMs }], end: null };
      }
      const x = clampX(toy.x - Math.sign(toy.x - c.pet.x) * (s.style === 'tongue' ? G.fetch.tongueReachPx * 0.8 : c.pet.width * 0.3), c.pet, c.floor);
      if (s.targetX !== null && Math.abs(s.targetX - x) < 4) return { game: s, actions: [], end: null };
      return { game: { ...s, targetX: x }, actions: [{ type: 'goTo', x, speed }], end: null };
    }
    case 'pickup': {
      if (now - s.phaseAt < G.fetch.pickupMs) return { game: s, actions: [], end: null };
      const carried: Toy = { ...toy, carriedBy: s.petId, resting: false, vx: 0, vy: 0 };
      // return to beside the cursor on this display; the hoarder detours home first (its spot is where it stands)
      const home = s.style === 'hoard' ? c.pet.x : null;
      const tx = c.cursor && c.cursor.displayId === c.pet.displayId ? clampX(c.cursor.x - Math.sign(c.cursor.x - c.pet.x || 1) * ATTENTION.ladder.toyDropWidths * c.pet.width, c.pet, c.floor) : (home ?? c.pet.x);
      return { game: { ...s, toy: carried, phase: 'return', phaseAt: now, targetX: tx }, actions: [{ type: 'goTo', x: tx, speed: 'walk' }], end: null };
    }
    case 'return': {
      const carried: Toy = { ...toy, x: c.pet.x + c.pet.facing * c.pet.width * 0.4, y: c.floor.y - c.pet.width * 0.35 };
      s = { ...s, toy: carried };
      if (s.targetX !== null && Math.abs(c.pet.x - s.targetX) > ARRIVE && now - s.phaseAt < 8000) return { game: s, actions: [], end: null };
      const dropped = makeToy(toy.kind, c.pet.x + c.pet.facing * c.pet.width * 0.6, c.floor, c.pet.displayId, toy.radius / (ATTENTION.toys.kinds[toy.kind]?.radiusPx ?? toy.radius));
      const throws = s.throws + 1;
      if (throws >= G.fetch.maxThrows) return ending('completed', 'fetchDone', [{ type: 'anim', anim: 'happy', holdMs: 900 }]);
      return { game: { ...s, toy: dropped, throws, phase: 'drop', phaseAt: now, targetX: null }, actions: [{ type: 'anim', anim: 'happy', holdMs: G.fetch.dropMs }], end: null };
    }
    case 'drop':
      if (now - s.phaseAt < G.fetch.dropMs) return { game: s, actions: [], end: null };
      return { game: { ...s, phase: 'waitThrow', phaseAt: now, touchedAt: now }, actions: [{ type: 'anim', anim: 'sit', holdMs: 600 }], end: null };
  }
  return { game: s, actions: [], end: null };
}

// ---------------------------------------------------------------------------
// Laser (cat)
// ---------------------------------------------------------------------------

export interface LaserGame {
  kind: 'laser';
  petId: string;
  source: 'modifier' | 'toggle';
  startedAt: number;
  dot: { x: number; y: number } | null;
  /** when the dot last moved more than `stillPx` */
  movedAt: number;
  /** how long the dot must rest before the pounce (250–600 ms, rolled per stalk) */
  stillMs: number;
  /** dot off since (modifier released) */
  offSince: number | null;
  pounces: number;
  phase: 'stalk' | 'pounce';
  phaseAt: number;
}

export function laserAllowed(species: string): boolean {
  return G.laser.species.includes(species);
}

export function startLaser(petId: string, source: LaserGame['source'], now: number, rng: Rng): LaserGame {
  return { kind: 'laser', petId, source, startedAt: now, dot: null, movedAt: now, stillMs: rollStill(rng), offSince: null, pounces: 0, phase: 'stalk', phaseAt: now };
}

function rollStill(rng: Rng): number {
  return Math.round(G.laser.stillMinMs + (G.laser.stillMaxMs - G.laser.stillMinMs) * rng());
}

/** The dot follows the cursor; null = off (modifier released, or the cursor left the cat's display). */
export function laserInput(g: LaserGame, dot: { x: number; y: number } | null, now: number): LaserGame {
  if (!dot) return { ...g, dot: null, offSince: g.offSince ?? now };
  const moved = !g.dot || Math.hypot(dot.x - g.dot.x, dot.y - g.dot.y) > G.laser.stillPx;
  return { ...g, dot, offSince: null, movedAt: moved ? now : g.movedAt };
}

export function stepLaser(g: LaserGame, c: GameCtx, rng: Rng): GameStep<LaserGame> {
  const now = c.now;
  const maxMs = g.source === 'toggle' ? Math.min(G.laser.maxMs, G.laser.toggleMaxMs) : G.laser.maxMs;
  const tired = g.pounces >= G.laser.maxPounces || now - g.startedAt >= maxMs;
  if (tired) return ending('completed', 'laserDone', [{ type: 'wiggle', on: false }, { type: 'anim', anim: 'groom', holdMs: 1500 }]);
  if (g.offSince !== null && now - g.offSince > 1500) {
    return ending(g.pounces > 0 ? 'completed' : 'interrupted', g.pounces > 0 ? 'laserDone' : null, [{ type: 'wiggle', on: false }, { type: 'anim', anim: 'sit', holdMs: 800 }]);
  }
  if (!g.dot) return { game: g, actions: [], end: null };
  const look: GameAction = { type: 'lookAt', x: g.dot.x, y: g.dot.y };
  if (g.phase === 'pounce') {
    if (now - g.phaseAt < 700) return { game: g, actions: [look], end: null };
    return { game: { ...g, phase: 'stalk', phaseAt: now, stillMs: rollStill(rng) }, actions: [look, { type: 'wiggle', on: true }], end: null };
  }
  const range = G.laser.pounceRangeWidths * c.pet.width;
  const still = now - g.movedAt >= g.stillMs;
  if (still && Math.abs(g.dot.x - c.pet.x) <= range && now - g.phaseAt >= 400) {
    const x = clampX(g.dot.x, c.pet, c.floor);
    const actions: GameAction[] = [{ type: 'wiggle', on: false }, look];
    if (c.reducedMotion) actions.push({ type: 'anim', anim: 'reach', holdMs: 500 });
    else actions.push({ type: 'goTo', x, speed: 'run' }, { type: 'anim', anim: 'hop', holdMs: 500 });
    return { game: { ...g, phase: 'pounce', phaseAt: now, pounces: g.pounces + 1, movedAt: now }, actions, end: null };
  }
  return { game: g, actions: now - g.phaseAt < 50 ? [look, { type: 'wiggle', on: true }, { type: 'anim', anim: 'stare', holdMs: 1000 }] : [look], end: null };
}

// ---------------------------------------------------------------------------
// Tug (dog)
// ---------------------------------------------------------------------------

export interface TugGame {
  kind: 'tug';
  petId: string;
  startedAt: number;
  holding: boolean;
}

export function tugAllowed(species: string): boolean {
  return G.tug.species.includes(species);
}

/** Press-and-hold on the toy within 1.5 widths of the dog starts tug. */
export function canStartTug(pet: GamePet, toyX: number): boolean {
  return tugAllowed(pet.species) && Math.abs(toyX - pet.x) <= G.tug.grabRangeWidths * pet.width;
}

export function startTug(petId: string, now: number): TugGame {
  return { kind: 'tug', petId, startedAt: now, holding: true };
}

/** Toy offset (px) while both pull: ±12 px at 1.6 Hz, every 3rd beat stronger. */
export function tugPull(elapsedMs: number): number {
  const beat = Math.floor((elapsedMs / 1000) * G.tug.hz);
  const strong = beat % G.tug.strongEvery === G.tug.strongEvery - 1 ? 1.6 : 1;
  return G.tug.amplitudePx * strong * Math.sin(2 * Math.PI * G.tug.hz * (elapsedMs / 1000));
}

export function releaseTug(g: TugGame): TugGame {
  return { ...g, holding: false };
}

export function stepTug(g: TugGame, c: GameCtx): GameStep<TugGame> {
  const t = c.now - g.startedAt;
  if (!g.holding) {
    // the dog wins: a short proud lap with the toy, then a shake
    const lap = clampX(c.pet.x + c.pet.facing * (c.reducedMotion ? 0 : 150), c.pet, c.floor);
    const actions: GameAction[] = c.reducedMotion ? [{ type: 'anim', anim: 'shake', holdMs: 900 }] : [{ type: 'goTo', x: lap, speed: 'run' }, { type: 'anim', anim: 'shake', holdMs: 900 }];
    return ending('completed', 'tugWin', actions);
  }
  if (t >= G.tug.dogLetsGoMs) return ending('completed', 'tugLose', [{ type: 'anim', anim: 'bow', holdMs: 900 }]);
  if (t >= G.tug.maxMs) return ending('timeout', 'tugLose', []);
  return { game: g, actions: [], end: null };
}

// ---------------------------------------------------------------------------
// Hide and seek
// ---------------------------------------------------------------------------

export interface HideGame {
  kind: 'hide';
  petId: string;
  startedAt: number;
  phase: 'walk' | 'peek' | 'peekMore' | 'found' | 'out';
  phaseAt: number;
  edge: 'left' | 'right';
  /** the hiding x: 40 % of the box still on the display */
  hideX: number;
}

/**
 * The hiding spot at the nearer OUTER edge of the pet's own display: an edge another display touches is skipped, so
 * the hidden part is never drawn on the neighbour. Null when both walls are shared (hide in place instead).
 */
export function hideSpot(pet: GamePet, floor: ToyFloor): { edge: 'left' | 'right'; x: number } | null {
  const options: ('left' | 'right')[] = [];
  if (!floor.sharedLeft) options.push('left');
  if (!floor.sharedRight) options.push('right');
  if (options.length === 0) return null;
  const nearer = pet.x - floor.left <= floor.right - pet.x ? 'left' : 'right';
  const edge = options.includes(nearer) ? nearer : options[0];
  const visible = G.hideSeek.visibleFraction * pet.width;
  const x = edge === 'left' ? floor.left + visible - pet.width / 2 : floor.right - visible + pet.width / 2;
  return { edge, x };
}

export function startHide(pet: GamePet, floor: ToyFloor, now: number, reducedMotionPref: boolean): GameStep<HideGame> {
  const found = hideSpot(pet, floor);
  // reduced motion, or a display with neighbours on both sides: hide in place (paws over the eyes)
  const reducedMotion = reducedMotionPref || found === null;
  const spot = found ?? { edge: 'left' as const, x: pet.x };
  const g: HideGame = { kind: 'hide', petId: pet.id, startedAt: now, phase: reducedMotion ? 'peek' : 'walk', phaseAt: now, edge: spot.edge, hideX: reducedMotion ? pet.x : spot.x };
  const actions: GameAction[] = reducedMotion ? [{ type: 'anim', anim: 'coverEyes', holdMs: G.hideSeek.findWithinMs }] : [{ type: 'goTo', x: spot.x, speed: 'walk' }];
  return { game: g, actions, end: null };
}

/** The user tapped the hiding pet. */
export function findHidden(g: HideGame, now: number): HideGame {
  if (g.phase === 'found' || g.phase === 'out') return g;
  return { ...g, phase: 'found', phaseAt: now };
}

export function stepHide(g: HideGame, c: GameCtx): GameStep<HideGame> {
  const now = c.now;
  const inside = clampX(g.edge === 'left' ? c.floor.left + c.pet.width : c.floor.right - c.pet.width, c.pet, c.floor);
  switch (g.phase) {
    case 'walk':
      if (Math.abs(c.pet.x - g.hideX) > ARRIVE && now - g.phaseAt < 10_000) return { game: g, actions: [], end: null };
      return { game: { ...g, phase: 'peek', phaseAt: now }, actions: [{ type: 'face', x: (c.floor.left + c.floor.right) / 2 }, { type: 'anim', anim: 'stare', holdMs: G.hideSeek.findWithinMs }], end: null };
    case 'peek':
      if (now - g.phaseAt < G.hideSeek.findWithinMs) return { game: g, actions: [], end: null };
      if (c.reducedMotion) return ending('completed', 'hideTimeout', [{ type: 'anim', anim: 'happy', holdMs: 800 }]);
      return { game: { ...g, phase: 'peekMore', phaseAt: now }, actions: [{ type: 'goTo', x: (g.hideX + inside) / 2, speed: 'walk' }], end: null };
    case 'peekMore':
      if (now - g.phaseAt < G.hideSeek.peekMoreMs) return { game: g, actions: [], end: null };
      // nobody found it: it walks out on its own (never "you didn't find me")
      return ending('completed', 'hideTimeout', c.reducedMotion ? [] : [{ type: 'goTo', x: inside, speed: 'walk' }, { type: 'anim', anim: 'happy', holdMs: 800 }]);
    case 'found':
      return ending('completed', 'hideFound', [{ type: 'anim', anim: c.reducedMotion ? 'happy' : 'hop', holdMs: 600 }, { type: 'anim', anim: 'happy', holdMs: 800 }, ...(c.reducedMotion ? [] : [{ type: 'goTo' as const, x: inside, speed: 'walk' as const }])]);
    case 'out':
      return ending('completed', null);
  }
}

export type Game = FetchGame | LaserGame | TugGame | HideGame;

/** A hard interrupt (drag of the pet, shy, DND, sleep): half the affection, no line. */
export function interruptGame(): GameEnd {
  return { reason: 'interrupted', effects: effects('interrupted'), line: null };
}
