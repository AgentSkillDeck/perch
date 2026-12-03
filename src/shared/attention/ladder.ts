/**
 * The attention ladder (design/attention/SPEC.md §1). Pure state machine, stepped from the household tick.
 *
 * One seeker per household. It climbs glance → approach → call → invite → toy → stare, one step per `stepGapMs`,
 * each unprompted step paying its budget kind; a missing token HOLDS the step (it never skips to a louder one). Any
 * response delights; an ignored ladder sulks briefly, forgives, and cools down. Gates closing pause it without a
 * sulk. Chill stops at step 2 and ends quietly.
 */
import type { Activity } from '../behaviour/activity.js';
import { can, spend, type BudgetState, type Gates } from '../behaviour/budget.js';
import type { BodyMood, Needs } from '../behaviour/vocab.js';
import type { AttentionLevel } from '../settings.js';
import type { Rng } from '../state-machine.js';
import { ATTENTION } from './generated.js';
import type { PlayTrigger } from './lines.js';
import type { LadderStepDef, LevelDef } from './types.js';

export type LadderPhase = 'idle' | 'climbing' | 'waiting' | 'sulk' | 'forgive' | 'cooldown';

export interface LadderState {
  phase: LadderPhase;
  seeker: string | null;
  /** last step played, 0 before the first */
  step: number;
  stepAt: number;
  /** when the next step (or the final wait) is due */
  nextAt: number;
  cooldownUntil: number;
  /** set while a gate is closed mid-ladder */
  pausedSince: number | null;
}

export function idleLadder(): LadderState {
  return { phase: 'idle', seeker: null, step: 0, stepAt: 0, nextAt: 0, cooldownUntil: 0, pausedSince: null };
}

export interface SeekerPet {
  id: string;
  species: string;
  needs: Needs;
  mood: BodyMood;
  asleep: boolean;
  /** free to act (not held, eating, chatting, in a joint behaviour or game) */
  available: boolean;
  x: number;
  width: number;
  displayId: number;
  /** species temperament: the dog seeks attention sooner (>1), the cat later (<1); default 1 */
  bias?: number;
}

export interface LadderInput {
  now: number;
  level: AttentionLevel;
  pets: readonly SeekerPet[];
  /** ms since the user last touched ANY pet */
  sinceInteractionMs: number;
  /** hardGatesOpen(): DND, quiet hours, silence, shy, meeting, fullscreen, paused. Closed = pause. */
  gatesOpen: boolean;
  /** the user's activity: a step only fires while `present` (never while typing, never to an empty room); otherwise it waits */
  activity: Activity;
  budget: BudgetState;
  budgetGates: Gates;
  sounds: boolean;
  reducedMotion: boolean;
  /** the cursor, or null when unknown */
  cursor: { x: number; displayId: number } | null;
  /** walls of each display */
  floors: Record<number, { left: number; right: number }>;
}

export type LadderEffect =
  | {
      type: 'step';
      petId: string;
      n: number;
      id: LadderStepDef['id'];
      anim: string;
      /** a rig without `anim` plays this (newAnims fallback) */
      fallback: string | null;
      then: string | null;
      holdMs: number;
      sound: string | null;
      /** walk here first (steps 2 and 5), clamped to the pet's own display; null = stay */
      targetX: number | null;
      /** face this way when the cursor is on another display (step 2) */
      faceDir: -1 | 1 | null;
      /** step 5: bring the toy and drop it at the target */
      toy: boolean;
      line: PlayTrigger | null;
    }
  | { type: 'delighted'; petId: string; anim: string; holdMs: number; hearts: number; effects: Partial<Needs>; line: PlayTrigger; startFetch: boolean }
  | { type: 'sulk'; petId: string; anim: string; holdMs: number; line: PlayTrigger | null }
  | { type: 'forgive'; petId: string; anim: string; holdMs: number; line: PlayTrigger }
  | { type: 'end'; petId: string; quiet: boolean };

export interface LadderResult {
  state: LadderState;
  budget: BudgetState;
  effects: LadderEffect[];
}

const A = ATTENTION.ladder;
const HOLD_RETRY_MS = 30_000;
const OPTIONAL_LINE_CHANCE = 0.4;

export function levelDef(level: AttentionLevel): LevelDef {
  return ATTENTION.levels[level] ?? ATTENTION.levels.normal;
}

/** Who seeks: awake, available, bored or wanting affection, the neediest first. */
export function pickSeeker(pets: readonly SeekerPet[]): SeekerPet | null {
  let best: SeekerPet | null = null;
  let score = -1;
  for (const p of pets) {
    if (p.asleep || !p.available) continue;
    const k = p.bias ?? 1;
    if (p.needs.boredom * k < A.needThreshold && p.needs.affection * k < A.needThreshold) continue;
    const s = (p.needs.boredom + p.needs.affection) * k;
    if (s > score) [best, score] = [p, s];
  }
  return best;
}

function stepDef(n: number): LadderStepDef {
  return A.steps.find((s) => s.n === n)!;
}

function newAnimFallback(anim: string): string | null {
  return ATTENTION.newAnims.find((a) => a.id === anim)?.fallback ?? null;
}

/** Step 2/5 target: beside the cursor on the pet's own display; null + a facing when the cursor is elsewhere. */
function approachTarget(pet: SeekerPet, inp: LadderInput, widths: number): { x: number | null; faceDir: -1 | 1 | null } {
  const floor = inp.floors[pet.displayId];
  if (!inp.cursor) return { x: null, faceDir: null };
  if (inp.cursor.displayId !== pet.displayId || !floor) {
    // never crosses: turn toward the side the cursor's display is on, and stop
    const side = floor && inp.cursor.x < floor.left ? -1 : 1;
    return { x: null, faceDir: side };
  }
  const side = pet.x <= inp.cursor.x ? -1 : 1;
  const raw = inp.cursor.x + side * widths * pet.width;
  const x = Math.min(floor.right - pet.width / 2, Math.max(floor.left + pet.width / 2, raw));
  return { x, faceDir: null };
}

function cool(_state: LadderState, until: number): LadderState {
  return { ...idleLadder(), phase: 'cooldown', cooldownUntil: until };
}

/** Advance the ladder by one household tick. */
export function stepLadder(s: LadderState, inp: LadderInput, rng: Rng): LadderResult {
  const L = levelDef(inp.level);
  const now = inp.now;
  let budget = inp.budget;
  const effects: LadderEffect[] = [];
  const done = (state: LadderState): LadderResult => ({ state, budget, effects });

  if (s.phase === 'cooldown') {
    if (now < s.cooldownUntil) return done(s);
    s = idleLadder();
  }

  if (s.phase === 'sulk') {
    if (now < s.nextAt) return done(s);
    effects.push({ type: 'forgive', petId: s.seeker!, anim: 'happy', holdMs: A.forgiveMs, line: 'forgive' });
    return done({ ...s, phase: 'forgive', nextAt: now + A.forgiveMs });
  }
  if (s.phase === 'forgive') {
    if (now < s.nextAt) return done(s);
    effects.push({ type: 'end', petId: s.seeker!, quiet: false });
    return done(cool(s, now + L.sulkCooldownMs));
  }

  if (s.phase === 'idle') {
    if (!inp.gatesOpen || inp.activity !== 'present' || inp.sinceInteractionMs < L.ignoreMs) return done(s);
    const seeker = pickSeeker(inp.pets);
    if (!seeker) return done(s);
    s = { ...s, phase: 'climbing', seeker: seeker.id, step: 0, stepAt: now, nextAt: now, pausedSince: null };
  }

  // climbing or waiting
  const pet = inp.pets.find((p) => p.id === s.seeker);
  if (!pet || pet.asleep) {
    // the seeker fell asleep or left the household: end quietly, no sulk
    if (s.seeker) effects.push({ type: 'end', petId: s.seeker, quiet: true });
    return done(cool(s, now + L.respondCooldownMs));
  }
  if (!inp.gatesOpen) {
    // a hard gate (meeting, DND, shy…): pause
    return done(s.pausedSince === null ? { ...s, pausedSince: now } : s);
  }
  if (s.pausedSince !== null) {
    // resume the same step a full gap after the gate reopened
    return done({ ...s, pausedSince: null, nextAt: Math.max(s.nextAt, now + L.stepGapMs) });
  }
  if (now < s.nextAt) return done(s);
  // due: wait (without resetting the gap) for a quiet moment and for the seeker to be free
  if (inp.activity !== 'present' || !pet.available) return done(s);

  if (s.phase === 'waiting') {
    // ignored to the end
    if (L.maxStep < 6) {
      effects.push({ type: 'end', petId: pet.id, quiet: true });
      return done(cool(s, now + L.sulkCooldownMs));
    }
    const anim = A.sulkAnim[pet.species] ?? A.sulkAnim['*'];
    let line: PlayTrigger | null = null;
    if (can(budget, 'bubble', inp.budgetGates, now)) {
      budget = spend(budget, 'bubble', now);
      line = 'sulk';
    }
    effects.push({ type: 'sulk', petId: pet.id, anim, holdMs: A.sulkMs, line });
    return done({ ...s, phase: 'sulk', nextAt: now + A.sulkMs });
  }

  const n = s.step + 1;
  const def = stepDef(n);
  // the step's own budget kind; step 6's bubble only buys the line (a silent stare otherwise)
  let kind = def.n === 6 ? null : def.budget;
  if (kind === 'sound' && !inp.sounds) kind = null; // a visual-only call
  if (kind && !can(budget, kind, inp.budgetGates, now)) return done({ ...s, nextAt: now + HOLD_RETRY_MS }); // hold
  if (kind) budget = spend(budget, kind, now);

  let line: PlayTrigger | null = null;
  const wantLine = def.line === 'required' || rng() < OPTIONAL_LINE_CHANCE;
  if (wantLine && can(budget, 'bubble', inp.budgetGates, now)) {
    budget = spend(budget, 'bubble', now);
    line = `ladder${n}` as PlayTrigger;
  }

  let anim = def.anim;
  let then: string | null = null;
  let holdMs = def.holdMs;
  let sound = def.sound ?? null;
  if (def.id === 'invite') {
    const inv = ATTENTION.invites[pet.species];
    anim = inv?.anim ?? 'happy';
    then = inv?.then ?? null;
    sound = inv?.sound ?? null;
  }
  if (sound && !inp.sounds) sound = null;
  let targetX: number | null = null;
  let faceDir: -1 | 1 | null = null;
  if (def.id === 'approach' || def.id === 'toy' || def.id === 'stare') {
    const t = approachTarget(pet, inp, def.id === 'toy' ? A.toyDropWidths : A.approachWidths);
    targetX = t.x;
    faceDir = t.faceDir;
  }
  if (inp.reducedMotion && def.reducedMotion) {
    anim = def.reducedMotion.anim;
    holdMs = def.reducedMotion.holdMs;
    if (def.id === 'approach') targetX = null;
  }
  effects.push({ type: 'step', petId: pet.id, n, id: def.id, anim, fallback: newAnimFallback(anim), then, holdMs, sound, targetX, faceDir, toy: def.id === 'toy', line });
  const last = n >= L.maxStep;
  return done({ ...s, phase: last ? 'waiting' : 'climbing', step: n, stepAt: now, nextAt: now + (last ? Math.max(A.finalWaitMs, holdMs) : L.stepGapMs) });
}

export type ResponseKind = 'tap' | 'pet' | 'drag' | 'toyThrow' | 'toyHold' | 'game';

/**
 * The user responded. To the seeker (step ≥ 1, or mid-sulk): delighted, with an affection boost and a line (a direct
 * reply: no token). To the other pet: the ladder ends quietly. Before the first step it is just an interaction.
 */
export function respondLadder(s: LadderState, petId: string, kind: ResponseKind, level: AttentionLevel, now: number): { state: LadderState; effects: LadderEffect[] } {
  const L = levelDef(level);
  const active = (s.phase === 'climbing' && s.step >= 1) || s.phase === 'waiting' || s.phase === 'sulk' || s.phase === 'forgive';
  if (!active || !s.seeker) return { state: s, effects: [] };
  if (petId !== s.seeker) {
    return { state: cool(s, now + L.respondCooldownMs), effects: [{ type: 'end', petId: s.seeker, quiet: true }] };
  }
  const d = A.delighted;
  return {
    state: cool(s, now + L.respondCooldownMs),
    effects: [{ type: 'delighted', petId, anim: d.anim, holdMs: d.holdMs, hearts: d.hearts, effects: { ...d.effects }, line: 'delighted', startFetch: kind === 'toyThrow' }],
  };
}

/** Hearts for a delighted burst, respecting reduced motion. */
export function delightedHearts(reducedMotion: boolean): number {
  return reducedMotion ? A.delighted.heartsReducedMotion : A.delighted.hearts;
}

/** The ladder holds a step ≥ 2 or is in its final beats: the director starts no joint behaviour. */
export function ladderBlocksJoints(s: LadderState): boolean {
  return (s.phase === 'climbing' && s.step >= 2) || s.phase === 'waiting' || s.phase === 'sulk' || s.phase === 'forgive';
}
