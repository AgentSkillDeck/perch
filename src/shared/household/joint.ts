/**
 * JointRun: one joint behaviour in progress (design/multi-pet/SPEC.md §3.3, §3.4, §3.5). Pure: main calls
 * `stepJoint` on every household tick while a run is live and applies the returned per-pet actions to the
 * controllers (the state machine's additive goTo/face actions and the existing react/behave paths).
 *
 * Phase 1 scripts: greet (+ penguinBow, introduction), tag (+ catDogChase), followLeader (+ duckWaddleLine),
 * stareContest (+ catJudgeOff), copycat, napNear. Temperament pair play: scuffle (+ pillow-bonks for gentle pairs),
 * pounce, showOff (chemistry.ts). Every travel target is clamped to the pet's own display.
 */
import { getSpecies } from '../species/index.js';
import type { Rng } from '../state-machine.js';
import { jointDef, type JointCandidate, type JointEnd } from './director.js';
import { SOCIAL } from './social-generated.js';
import { clampToFloor, type World, type WorldPet } from './world.js';
import { SHOW_OFF_FLIERS, SHOW_OFF_MOVE, audienceReaction, gentlePair, scuffleOutcome } from './chemistry.js';

export interface SyncSpec {
  kind: 'breath' | 'dance' | 'binky';
  t0: number;
  periodMs: number;
}

export type JointAction =
  | { type: 'goTo'; x: number; speed: 'walk' | 'run' }
  | { type: 'face'; toward: string }
  | { type: 'anim'; anim: string; holdMs: number; tempo?: number }
  | { type: 'lookAt'; target: string | 'screen' | 'user' | null }
  | { type: 'sync'; sync: SyncSpec | null }
  | { type: 'suppress'; what: ('blink' | 'glance')[] }
  | { type: 'squash'; amount: number }
  | { type: 'gaitStyle'; style: 'waddle' | null }
  /** a hidden effect trick on this pet (dust cloud, stars, hearts): particles only */
  | { type: 'fx'; trick: string }
  /** fly a path (feet points, global DIP); `calm` is the in-place anim when flying is not allowed (reduced motion) */
  | { type: 'fly'; path: { x: number; y: number }[]; anim: string; calm: string }
  /** hand the pet back to its own chooser */
  | { type: 'release' };

export interface PetActionOut {
  petId: string;
  action: JointAction;
}

export interface JointRun {
  id: string;
  defId: string;
  special: string | null;
  /** petId → role */
  roles: Record<string, string>;
  pets: string[];
  introduction: boolean;
  reducedMotion: boolean;
  startedAt: number;
  endsAt: number;
  hardStopAt: number;
  phase: string;
  phaseAt: number;
  /** generic counters and picks for the script */
  data: {
    swaps?: number;
    it?: string;
    legs?: number;
    loser?: string | null;
    move?: string;
    holdMs?: number;
    banterDone?: boolean;
    target?: Record<string, number>;
    /** scuffle: both dizzy (true) or a winner (`winner`, loser in `loser`); gentle: pillow-bonks */
    tie?: boolean;
    winner?: string | null;
    gentle?: boolean;
    bonks?: number;
  };
  sync: SyncSpec | null;
}

export interface StepResult {
  run: JointRun | null;
  actions: PetActionOut[];
  /** the natural pause: play the banter exchange now (if a token is free) */
  banter: boolean;
  /** set when the run is over (run is null) */
  end: JointEnd | null;
}

const ARRIVE_PX = 8;
const PHASE_TIMEOUT_MS = 8000;
const CONTACT_GAP_PX = 6;
const MAX_TAG_SWAPS = 3;

function pet(w: World, id: string): WorldPet {
  const p = w.pets.find((x) => x.id === id);
  if (!p) throw new Error(`joint: pet ${id} missing`);
  return p;
}

function roleOf(run: JointRun, role: string): string[] {
  return run.pets.filter((id) => run.roles[id] === role);
}

function other(run: JointRun, id: string): string {
  return run.pets.find((p) => p !== id) ?? id;
}

function hasMove(species: string, move: string): boolean {
  const sp = getSpecies(species);
  if (!sp) return false;
  if ((sp.actions as readonly string[]).includes(move)) return true;
  return sp.behaviours.some((b) => b.anim === move);
}

function arrived(w: World, run: JointRun): boolean {
  const t = run.data.target ?? {};
  return Object.entries(t).every(([id, x]) => Math.abs(pet(w, id).x - x) <= ARRIVE_PX);
}

function boxGap(a: WorldPet, b: WorldPet): number {
  return Math.abs(a.x - b.x) - (a.width + b.width) / 2;
}

function to(run: JointRun, phase: string, now: number, data: Partial<JointRun['data']> = {}): JointRun {
  return { ...run, phase, phaseAt: now, data: { ...run.data, ...data } };
}

/** Start a run from the director's pick. Returns the run and its first actions. */
export function startJoint(c: JointCandidate, world: World, now: number, rng: Rng, opts: { reducedMotion: boolean }): StepResult {
  const def = jointDef(c.defId);
  if (!def) return { run: null, actions: [], banter: false, end: null };
  const max = def.durationMs[1] + (c.introduction ? 2500 : 0);
  const run: JointRun = {
    id: `${c.defId}-${now.toString(36)}`,
    defId: c.defId,
    special: c.special,
    roles: { ...c.roles },
    pets: [...c.pets],
    introduction: c.introduction === true,
    reducedMotion: opts.reducedMotion,
    startedAt: now,
    endsAt: now + c.durationMs,
    hardStopAt: now + SOCIAL.limits.runHardStopMul * max,
    phase: 'start',
    phaseAt: now,
    data: {},
    sync: null,
  };
  return stepJoint(run, world, now, rng);
}

/** Advance the run. Ends it (run null, `end` set) after the last beat or at the hard stop. */
export function stepJoint(run: JointRun, world: World, now: number, rng: Rng): StepResult {
  for (const id of run.pets) if (!world.pets.some((p) => p.id === id)) return finish(run, 'interrupted', []);
  if (now >= run.hardStopAt) return finish(run, 'completed', run.pets.map((id) => ({ petId: id, action: { type: 'anim', anim: 'sit', holdMs: 800 } })));
  switch (run.defId) {
    case 'greet':
      return stepGreet(run, world, now, rng);
    case 'tag':
      return stepTag(run, world, now, rng);
    case 'followLeader':
      return stepFollow(run, world, now, rng);
    case 'stareContest':
      return stepStare(run, world, now, rng);
    case 'copycat':
      return stepCopycat(run, world, now, rng);
    case 'napNear':
      return stepNap(run, world, now, rng);
    case 'scuffle':
      return stepScuffle(run, world, now, rng);
    case 'pounce':
      return stepPounce(run, world, now, rng);
    case 'showOff':
      return stepShowOff(run, world, now, rng);
    default:
      return finish(run, 'interrupted', []);
  }
}

/**
 * A hard interrupt on one participant (drag, tap reaction, sleep, shy, DND, chat): the run ends for everyone; the
 * others play a graceful exit beat (`sit`, or `shrug` if they were moving). Shy passes `graceful: false`.
 */
export function interruptJoint(run: JointRun, byPetId: string, world: World, graceful = true): StepResult {
  const actions: PetActionOut[] = [];
  for (const id of run.pets) {
    if (id === byPetId) continue;
    actions.push({ petId: id, action: { type: 'sync', sync: null } });
    actions.push({ petId: id, action: { type: 'suppress', what: [] } });
    actions.push({ petId: id, action: { type: 'gaitStyle', style: null } });
    if (graceful) {
      const moving = run.data.target !== undefined && run.data.target[id] !== undefined && world.pets.some((p) => p.id === id && Math.abs(p.x - run.data.target![id]) > ARRIVE_PX);
      actions.push({ petId: id, action: { type: 'anim', anim: moving ? 'shrug' : 'sit', holdMs: 900 } });
    }
    actions.push({ petId: id, action: { type: 'release' } });
  }
  return { run: null, actions, banter: false, end: { outcome: 'interrupted' } };
}

function finish(run: JointRun, outcome: 'completed' | 'interrupted', last: PetActionOut[], extra: Partial<JointEnd> = {}): StepResult {
  const actions = [...last];
  for (const id of run.pets) {
    actions.push({ petId: id, action: { type: 'sync', sync: null } });
    actions.push({ petId: id, action: { type: 'suppress', what: [] } });
    actions.push({ petId: id, action: { type: 'gaitStyle', style: null } });
    actions.push({ petId: id, action: { type: 'lookAt', target: null } });
    actions.push({ petId: id, action: { type: 'release' } });
  }
  return { run: null, actions, banter: false, end: { outcome, ...extra } };
}

const out = (petId: string, action: JointAction): PetActionOut => ({ petId, action });

// ---------------------------------------------------------------------------
// greet (+ penguinBow, introduction)
// ---------------------------------------------------------------------------

/** What a partner does in reply to the penguin's bow (social.json penguinBow). */
const BOW_REPLY: Record<string, string> = { duck: 'peck', slime: 'squish', dog: 'bow', cat: 'stare', frog: 'idle', dragon: 'flap', bunny: 'loaf', hamster: 'shiver', penguin: 'bow', guineapig: 'hop', kangaroo: 'reach', lyrebird: 'bow' };

function stepGreet(run: JointRun, w: World, now: number, rng: Rng): StepResult {
  const [aId] = roleOf(run, 'approacher');
  const bId = other(run, aId);
  const a = pet(w, aId);
  const b = pet(w, bId);
  const since = now - run.phaseAt;
  switch (run.phase) {
    case 'start': {
      if (run.reducedMotion) {
        return { run: to(run, 'sniff', now, { holdMs: sniffMs(run, rng) }), actions: [out(aId, { type: 'face', toward: bId }), out(bId, { type: 'face', toward: aId }), out(aId, { type: 'lookAt', target: bId }), out(bId, { type: 'lookAt', target: aId })], banter: false, end: null };
      }
      const side = a.x < b.x ? 1 : -1;
      const x = clampToFloor(b.x - side * (a.width / 2 + b.width / 2 + 10), a, w.floors);
      return { run: to(run, 'approach', now, { target: { [aId]: x } }), actions: [out(aId, { type: 'goTo', x, speed: 'walk' }), out(bId, { type: 'face', toward: aId }), out(bId, { type: 'anim', anim: 'stare', holdMs: 1500 })], banter: false, end: null };
    }
    case 'approach':
      if (!arrived(w, run) && since < PHASE_TIMEOUT_MS) return idle(run);
      return { run: to(run, 'sniff', now, { holdMs: sniffMs(run, rng), target: undefined }), actions: [out(aId, { type: 'face', toward: bId }), out(aId, { type: 'anim', anim: 'sniff', holdMs: 1200 }), out(bId, { type: 'anim', anim: 'sniff', holdMs: 1200 }), out(aId, { type: 'lookAt', target: bId }), out(bId, { type: 'lookAt', target: aId })], banter: false, end: null };
    case 'sniff': {
      if (since < (run.data.holdMs ?? 1000)) return idle(run);
      const actions: PetActionOut[] = [];
      if (run.special === 'penguinBow') {
        const pen = a.species === 'penguin' ? a : b;
        const partner = pen.id === aId ? b : a;
        actions.push(out(pen.id, { type: 'anim', anim: 'bow', holdMs: 600 }));
        actions.push(out(partner.id, { type: 'anim', anim: BOW_REPLY[partner.species] ?? 'bow', holdMs: 900 }));
      } else {
        for (const p of [a, b]) {
          const g = SOCIAL.greetStyles[p.species];
          if (g) actions.push(out(p.id, { type: 'anim', anim: g.anim, holdMs: 1100 }));
        }
      }
      return { run: to(run, 'style', now), actions, banter: false, end: null };
    }
    case 'style':
      if (since < 1200) return idle(run);
      return { run: to(run, 'happy', now), actions: [out(aId, { type: 'anim', anim: 'happy', holdMs: 500 }), out(bId, { type: 'anim', anim: 'happy', holdMs: 500 })], banter: true, end: null };
    case 'happy':
      if (since < 600) return idle(run);
      if (run.introduction) return { run: to(run, 'sitTogether', now), actions: [out(aId, { type: 'anim', anim: 'sit', holdMs: 1000 }), out(bId, { type: 'anim', anim: 'sit', holdMs: 1000 })], banter: false, end: null };
      return finish(run, 'completed', []);
    case 'sitTogether':
      if (since < 1000) return idle(run);
      return finish(run, 'completed', []);
  }
  return finish(run, 'completed', []);
}

function sniffMs(run: JointRun, rng: Rng): number {
  return run.introduction ? 2500 : Math.round(800 + 700 * rng());
}

function idle(run: JointRun): StepResult {
  return { run, actions: [], banter: false, end: null };
}

// ---------------------------------------------------------------------------
// tag (+ catDogChase)
// ---------------------------------------------------------------------------

function runAwayX(runner: WorldPet, chaser: WorldPet, w: World, rng: Rng): number {
  const dir = runner.x >= chaser.x ? 1 : -1;
  const dist = 150 + 150 * rng();
  let x = clampToFloor(runner.x + dir * dist, runner, w.floors);
  // pinned against a wall: double back past the chaser
  if (Math.abs(x - runner.x) < 40) x = clampToFloor(runner.x - dir * dist, runner, w.floors);
  return x;
}

function stepTag(run: JointRun, w: World, now: number, rng: Rng): StepResult {
  const cdc = run.special === 'catDogChase';
  const it = run.data.it ?? roleOf(run, 'it')[0];
  const runnerId = other(run, it);
  const since = now - run.phaseAt;
  if (run.reducedMotion) {
    // no travel: both alternate `happy` in place, 3 rounds
    const round = run.data.swaps ?? 0;
    if (run.phase === 'start' || (run.phase === 'rmRound' && since >= 900)) {
      if (round >= 3) return endTag(run, w, it);
      const who = round % 2 === 0 ? it : runnerId;
      return { run: to(run, 'rmRound', now, { swaps: round + 1, it }), actions: [out(who, { type: 'anim', anim: 'happy', holdMs: 800 })], banter: false, end: null };
    }
    return idle(run);
  }
  switch (run.phase) {
    case 'start':
      return { run: to(run, 'invite', now, { it, swaps: 0 }), actions: [out(it, { type: 'face', toward: runnerId }), out(it, { type: 'anim', anim: 'bow', holdMs: 600 }), out(runnerId, { type: 'lookAt', target: it }), out(runnerId, { type: 'anim', anim: cdc ? 'stare' : 'happy', holdMs: 500 })], banter: false, end: null };
    case 'invite': {
      if (since < 700) return idle(run);
      const runner = pet(w, runnerId);
      const x = runAwayX(runner, pet(w, it), w, rng);
      return { run: to(run, 'chase', now, { target: { [runnerId]: x } }), actions: [out(runnerId, { type: 'goTo', x, speed: 'run' }), out(it, { type: 'goTo', x: runner.x, speed: 'run' })], banter: false, end: null };
    }
    case 'chase': {
      const chaser = pet(w, it);
      const runner = pet(w, runnerId);
      const swaps = run.data.swaps ?? 0;
      const maxSwaps = cdc ? 1 : MAX_TAG_SWAPS;
      if (boxGap(chaser, runner) < CONTACT_GAP_PX || (cdc && swaps === 0 && since > 2500)) {
        // out of swaps (or time): the catch ends the round in the mutual flop
        if (swaps >= maxSwaps || now >= run.endsAt) return endTag(run, w, it);
        // boop (or, for catDogChase, the cat stops dead and turns): roles swap
        const actions = [out(it, { type: 'anim', anim: cdc ? 'shrug' : 'reach', holdMs: 300 }), out(runnerId, { type: 'squash', amount: 0.3 }), out(runnerId, { type: 'face', toward: it })];
        return { run: to(run, 'boop', now, { it: runnerId, swaps: swaps + 1, target: undefined }), actions, banter: false, end: null };
      }
      if (now >= run.endsAt || (arrived(w, run) && since > 4000)) return endTag(run, w, it);
      // the runner reached its spot: pick the next one; the chaser keeps homing in
      const actions = [out(it, { type: 'goTo', x: runner.x, speed: 'run' })];
      if (arrived(w, run)) {
        const x = runAwayX(runner, chaser, w, rng);
        return { run: to(run, 'chase', now, { target: { [runnerId]: x } }), actions: [...actions, out(runnerId, { type: 'goTo', x, speed: 'run' })], banter: false, end: null };
      }
      return { run, actions, banter: false, end: null };
    }
    case 'boop': {
      if (since < 400) return idle(run);
      const runner = pet(w, runnerId);
      const x = runAwayX(runner, pet(w, it), w, rng);
      return { run: to(run, 'chase', now, { target: { [runnerId]: x } }), actions: [out(runnerId, { type: 'goTo', x, speed: 'run' }), out(it, { type: 'goTo', x: runner.x, speed: 'run' })], banter: false, end: null };
    }
    case 'flop':
      if (since < 1500) return idle(run);
      return finish(run, 'completed', [], { lastIt: run.data.it ?? null });
  }
  return idle(run);
}

function endTag(run: JointRun, w: World, endIt: string): StepResult {
  const actions: PetActionOut[] = [];
  if (run.special === 'catDogChase') {
    // the cat ALWAYS ends as the winner: sits, grooms at once, looks away; the dog flops, delighted
    const cat = run.pets.find((id) => pet(w, id).species === 'cat') ?? run.pets[0];
    const dog = other(run, cat);
    actions.push(out(cat, { type: 'anim', anim: 'groom', holdMs: 1400 }), out(cat, { type: 'lookAt', target: 'screen' }));
    actions.push(out(dog, { type: 'anim', anim: 'tumble', holdMs: 700 }), out(dog, { type: 'anim', anim: 'happy', holdMs: 800 }));
    return { run: to(run, 'flop', w.now, { it: dog, target: undefined }), actions, banter: true, end: null };
  }
  for (const id of run.pets) actions.push(out(id, { type: 'anim', anim: 'tumble', holdMs: 700 }), out(id, { type: 'anim', anim: 'sit', holdMs: 800 }));
  return { run: to(run, 'flop', w.now, { it: endIt, target: undefined }), actions, banter: true, end: null };
}

// ---------------------------------------------------------------------------
// followLeader (+ duckWaddleLine)
// ---------------------------------------------------------------------------

function stepFollow(run: JointRun, w: World, now: number, rng: Rng): StepResult {
  const [leaderId] = roleOf(run, 'leader');
  const followers = run.pets.filter((id) => id !== leaderId);
  const leader = pet(w, leaderId);
  const since = now - run.phaseAt;
  const waddle = run.special === 'duckWaddleLine';
  if (run.reducedMotion) {
    // followers turn to face the leader's direction one after another
    if (run.phase === 'start') return { run: to(run, 'rmTurn', now), actions: followers.map((id, i) => out(id, { type: 'anim', anim: 'idle', holdMs: 300 * (i + 1) })), banter: false, end: null };
    if (since < 1200) return idle(run);
    if (run.phase === 'rmTurn') return { run: to(run, 'sit', now), actions: [...followers.map((id) => out(id, { type: 'face', toward: leaderId })), ...run.pets.map((id) => out(id, { type: 'anim', anim: 'sit', holdMs: 900 }))], banter: true, end: null };
    return finish(run, 'completed', []);
  }
  const followTargets = () =>
    followers.map((id, rank) => {
      const f = pet(w, id);
      const tx = clampToFloor(leader.x - leader.facing * 0.9 * Math.max(leader.width, f.width) * (rank + 1), f, w.floors);
      return out(id, { type: 'goTo', x: tx, speed: 'walk' });
    });
  switch (run.phase) {
    case 'start':
    case 'nextLeg': {
      if (run.phase === 'nextLeg' && since < 900) return idle(run);
      const legs = run.data.legs ?? 0;
      if (legs >= 2 + (rng() < 0.5 ? 1 : 0) || now >= run.endsAt) {
        return { run: to(run, 'sit', now, { target: undefined }), actions: run.pets.map((id) => out(id, { type: 'anim', anim: 'sit', holdMs: 1200 })), banter: true, end: null };
      }
      const dir = rng() < 0.5 ? -1 : 1;
      let x = clampToFloor(leader.x + dir * (200 + 300 * rng()), leader, w.floors);
      if (Math.abs(x - leader.x) < 60) x = clampToFloor(leader.x - dir * (200 + 300 * rng()), leader, w.floors);
      const actions = [out(leaderId, { type: 'goTo', x, speed: 'walk' }), ...followers.map((id) => out(id, { type: 'lookAt', target: leaderId }))];
      if (waddle) actions.push(...followers.map((id) => out(id, { type: 'gaitStyle', style: 'waddle' })));
      return { run: to(run, 'leg', now, { legs: legs + 1, target: { [leaderId]: x } }), actions: [...actions, ...followTargets()], banter: false, end: null };
    }
    case 'leg':
      if (!arrived(w, run) && since < PHASE_TIMEOUT_MS * 1.5) return { run, actions: followTargets(), banter: false, end: null };
      // the leader stops dead; followers stop 250 ms late: a bump down the chain
      return { run: to(run, 'bump', now, { target: undefined }), actions: [out(leaderId, { type: 'anim', anim: 'stare', holdMs: 600 }), out(leaderId, { type: 'lookAt', target: waddle ? followers[0] : 'user' })], banter: false, end: null };
    case 'bump':
      if (since < 250) return idle(run);
      return { run: to(run, 'nextLeg', now), actions: followers.map((id, i) => out(id, { type: 'squash', amount: 0.2 / (i + 1) })), banter: false, end: null };
    case 'sit':
      if (since < 1300) return idle(run);
      return finish(run, 'completed', []);
  }
  return idle(run);
}

// ---------------------------------------------------------------------------
// stareContest (+ catJudgeOff)
// ---------------------------------------------------------------------------

/** Pick the loser: P(loser = x) ∝ (1.2 − bold_x). */
export function pickLoser(a: WorldPet, b: WorldPet, rng: Rng): string {
  const wa = Math.max(0.05, 1.2 - a.personality.bold);
  const wb = Math.max(0.05, 1.2 - b.personality.bold);
  return rng() * (wa + wb) < wa ? a.id : b.id;
}

function stepStare(run: JointRun, w: World, now: number, rng: Rng): StepResult {
  const [aId, bId] = run.pets;
  const a = pet(w, aId);
  const b = pet(w, bId);
  const since = now - run.phaseAt;
  const judge = run.special === 'catJudgeOff';
  switch (run.phase) {
    case 'start': {
      const gap = 2 * Math.max(a.width, b.width);
      const side = b.x >= a.x ? 1 : -1;
      const x = clampToFloor(a.x + side * gap, b, w.floors);
      const moveB = !run.reducedMotion && Math.abs(b.x - x) > ARRIVE_PX;
      const actions = moveB ? [out(bId, { type: 'goTo', x, speed: 'walk' })] : [];
      return { run: to(run, 'position', now, { target: moveB ? { [bId]: x } : undefined, loser: judge ? null : pickLoser(a, b, rng), holdMs: Math.round(4000 + 6000 * rng()) }), actions, banter: false, end: null };
    }
    case 'position': {
      if (run.data.target && !arrived(w, run) && since < PHASE_TIMEOUT_MS) return idle(run);
      if (judge) {
        // both judge the same screen point first
        return { run: to(run, 'judge', now, { target: undefined }), actions: [out(aId, { type: 'lookAt', target: 'screen' }), out(bId, { type: 'lookAt', target: 'screen' }), out(aId, { type: 'anim', anim: 'stare', holdMs: 2000 }), out(bId, { type: 'anim', anim: 'stare', holdMs: 2000 })], banter: false, end: null };
      }
      return { run: to(run, 'stare', now, { target: undefined }), actions: stareActions(aId, bId, run.data.holdMs ?? 5000), banter: false, end: null };
    }
    case 'judge':
      if (since < 2000) return idle(run);
      return { run: to(run, 'stare', now, { holdMs: 3000 }), actions: stareActions(aId, bId, 3000), banter: false, end: null };
    case 'stare': {
      if (since < (run.data.holdMs ?? 5000)) return idle(run);
      if (judge) {
        // mutual slow blink at the same moment: a tie; both groom, facing away
        return { run: to(run, 'makeup', now), actions: [out(aId, { type: 'suppress', what: [] }), out(bId, { type: 'suppress', what: [] }), out(aId, { type: 'anim', anim: 'groom', holdMs: 1500 }), out(bId, { type: 'anim', anim: 'groom', holdMs: 1500 })], banter: false, end: null };
      }
      const loser = run.data.loser ?? aId;
      const winner = other(run, loser);
      return { run: to(run, 'blink', now), actions: [out(loser, { type: 'suppress', what: [] }), out(loser, { type: 'anim', anim: 'shrug', holdMs: 800 }), out(winner, { type: 'anim', anim: 'happy', holdMs: 400 })], banter: false, end: null };
    }
    case 'blink':
      if (since < 900) return idle(run);
      // make-up beat: a sniff
      return { run: to(run, 'makeup', now), actions: [out(aId, { type: 'suppress', what: [] }), out(bId, { type: 'suppress', what: [] }), out(aId, { type: 'anim', anim: 'sniff', holdMs: 1000 }), out(bId, { type: 'anim', anim: 'sniff', holdMs: 1000 })], banter: true, end: null };
    case 'makeup':
      if (since < 1500) return judge && !run.data.banterDone ? { run: { ...run, data: { ...run.data, banterDone: true } }, actions: [], banter: true, end: null } : idle(run);
      return finish(run, 'completed', [], { contestDecided: !judge });
  }
  return idle(run);
}

function stareActions(aId: string, bId: string, holdMs: number): PetActionOut[] {
  return [
    out(aId, { type: 'face', toward: bId }),
    out(bId, { type: 'face', toward: aId }),
    out(aId, { type: 'lookAt', target: bId }),
    out(bId, { type: 'lookAt', target: aId }),
    out(aId, { type: 'suppress', what: ['blink', 'glance'] }),
    out(bId, { type: 'suppress', what: ['blink', 'glance'] }),
    out(aId, { type: 'anim', anim: 'stare', holdMs }),
    out(bId, { type: 'anim', anim: 'stare', holdMs }),
  ];
}

// ---------------------------------------------------------------------------
// copycat
// ---------------------------------------------------------------------------

const POSE_MOVES = ['loaf', 'stretch'];

function stepCopycat(run: JointRun, w: World, now: number, rng: Rng): StepResult {
  const [performer] = roleOf(run, 'performer');
  const mimic = other(run, performer);
  const since = now - run.phaseAt;
  switch (run.phase) {
    case 'start': {
      const def = jointDef('copycat')!;
      const pool = (run.reducedMotion ? POSE_MOVES : def.moves ?? POSE_MOVES).filter((m) => hasMove(pet(w, performer).species, m));
      let move = pool.length ? pool[Math.min(pool.length - 1, Math.floor(rng() * pool.length))] : 'stretch';
      // popcornBinkyParty (guinea pig + bunny): the guinea pig popcorns, the bunny answers with a binky (its hop)
      if (run.special === 'popcornBinkyParty' && !run.reducedMotion && hasMove(pet(w, performer).species, 'hop')) move = 'hop';
      return { run: to(run, 'perform', now, { move }), actions: [out(mimic, { type: 'lookAt', target: performer }), out(performer, { type: 'anim', anim: move, holdMs: 1500 })], banter: false, end: null };
    }
    case 'perform': {
      if (since < 1800) return idle(run);
      const move = run.data.move ?? 'stretch';
      const m = pet(w, mimic);
      if (hasMove(m.species, move)) return { run: to(run, 'copy', now), actions: [out(mimic, { type: 'anim', anim: move, holdMs: 1500, tempo: 0.85 })], banter: false, end: null };
      // the mimic can't do it: shrug, then wave (the slime has no wave: spin), which is the joke
      return { run: to(run, 'copy', now), actions: [out(mimic, { type: 'anim', anim: 'shrug', holdMs: 700 }), out(mimic, { type: 'anim', anim: m.species === 'slime' ? 'spin' : 'wave', holdMs: 800 })], banter: false, end: null };
    }
    case 'copy':
      if (since < 1700) return idle(run);
      return { run: to(run, 'glance', now), actions: [out(performer, { type: 'lookAt', target: 'user' }), out(performer, { type: 'anim', anim: 'stare', holdMs: 400 })], banter: true, end: null };
    case 'glance':
      if (since < 700) return idle(run);
      return finish(run, 'completed', []);
  }
  return idle(run);
}

// ---------------------------------------------------------------------------
// napNear
// ---------------------------------------------------------------------------

function stepNap(run: JointRun, w: World, now: number, _rng: Rng): StepResult {
  const [settler] = roleOf(run, 'settler');
  const napper = other(run, settler);
  const s = pet(w, settler);
  const n = pet(w, napper);
  const since = now - run.phaseAt;
  switch (run.phase) {
    case 'start': {
      const side = s.x < n.x ? -1 : 1;
      const x = clampToFloor(n.x + side * (s.width / 2 + n.width / 2 + 0.5 * Math.min(s.width, n.width)), s, w.floors);
      return { run: to(run, 'approach', now, { target: { [settler]: x } }), actions: [out(settler, { type: 'goTo', x, speed: 'walk' })], banter: false, end: null };
    }
    case 'approach': {
      if (!arrived(w, run) && since < PHASE_TIMEOUT_MS) return idle(run);
      const actions = [out(settler, { type: 'face', toward: napper })];
      if (!n.asleep) actions.push(out(settler, { type: 'anim', anim: 'sniff', holdMs: 900 }));
      return { run: to(run, 'settle', now, { target: undefined }), actions, banter: false, end: null };
    }
    case 'settle': {
      if (since < 1000) return idle(run);
      const sync: SyncSpec = { kind: 'breath', t0: now, periodMs: 5000 };
      const actions: PetActionOut[] = [];
      for (const p of [s, n]) {
        if (p.asleep) {
          actions.push(out(p.id, { type: 'sync', sync })); // joined, never woken
          continue;
        }
        if (p.species === 'cat' || p.species === 'bunny') actions.push(out(p.id, { type: 'anim', anim: 'loaf', holdMs: 1200 }));
        actions.push(out(p.id, { type: 'anim', anim: 'sleep', holdMs: run.endsAt - now }));
        actions.push(out(p.id, { type: 'sync', sync }));
      }
      // banter only at settle, and never once both are asleep
      return { run: { ...to(run, 'asleep', now), sync }, actions, banter: !n.asleep, end: null };
    }
    case 'asleep':
      if (now < run.endsAt) return idle(run);
      // each pet then wakes on its own schedule: release without waking anyone
      return finish(run, 'completed', []);
  }
  return idle(run);
}

// ---------------------------------------------------------------------------
// scuffle (+ pillow-bonks): a cartoon play-fight that always ends in a make-up
// ---------------------------------------------------------------------------

const BONKS = 4;

function contactX(mover: WorldPet, other: WorldPet, w: World): number {
  const side = mover.x <= other.x ? -1 : 1;
  return clampToFloor(other.x + side * (other.width / 2 + mover.width / 2 - 4), mover, w.floors);
}

function makeUp(run: JointRun, aId: string, bId: string, now: number): StepResult {
  return {
    run: to(run, 'makeup', now),
    actions: [
      out(aId, { type: 'face', toward: bId }),
      out(bId, { type: 'face', toward: aId }),
      out(aId, { type: 'anim', anim: 'sniff', holdMs: 1000 }),
      out(bId, { type: 'anim', anim: 'sniff', holdMs: 1000 }),
      out(aId, { type: 'fx', trick: 'hearts' }),
      out(bId, { type: 'fx', trick: 'hearts' }),
    ],
    banter: true,
    end: null,
  };
}

function stepScuffle(run: JointRun, w: World, now: number, rng: Rng): StepResult {
  const [aId] = roleOf(run, 'instigator');
  const bId = other(run, aId);
  const a = pet(w, aId);
  const b = pet(w, bId);
  const since = now - run.phaseAt;
  switch (run.phase) {
    case 'start': {
      const gentle = gentlePair(a.species, b.species);
      if (run.reducedMotion) {
        // a short bump-and-giggle in place: no tumble, no travel
        return { run: to(run, 'rmBump', now, { gentle, tie: true }), actions: [out(aId, { type: 'face', toward: bId }), out(bId, { type: 'face', toward: aId }), out(aId, { type: 'anim', anim: 'reach', holdMs: 500 }), out(bId, { type: 'squash', amount: 0.2 })], banter: false, end: null };
      }
      return { run: to(run, 'invite', now, { gentle }), actions: [out(aId, { type: 'face', toward: bId }), out(aId, { type: 'anim', anim: 'bow', holdMs: 700 }), out(bId, { type: 'face', toward: aId }), out(bId, { type: 'anim', anim: 'stare', holdMs: 700 })], banter: false, end: null };
    }
    case 'rmBump':
      if (since < 600) return idle(run);
      return { run: to(run, 'rmGiggle', now), actions: [out(aId, { type: 'anim', anim: 'happy', holdMs: 900 }), out(bId, { type: 'anim', anim: 'happy', holdMs: 900 })], banter: false, end: null };
    case 'rmGiggle':
      if (since < 1000) return idle(run);
      return makeUp(run, aId, bId, now);
    case 'invite': {
      if (since < 800) return idle(run);
      const x = contactX(a, b, w);
      return { run: to(run, 'approach', now, { target: { [aId]: x } }), actions: [out(aId, { type: 'goTo', x, speed: run.data.gentle ? 'walk' : 'run' })], banter: false, end: null };
    }
    case 'approach': {
      const touching = boxGap(a, b) < CONTACT_GAP_PX + 8;
      if (!arrived(w, run) && !touching && since < PHASE_TIMEOUT_MS) return idle(run);
      if (run.data.gentle) {
        // pillow-bonks: alternating soft boops, then a giggle
        return { run: to(run, 'bonk', now, { target: undefined, bonks: 0, tie: true }), actions: [out(aId, { type: 'face', toward: bId }), out(bId, { type: 'face', toward: aId })], banter: false, end: null };
      }
      // the cartoon dust cloud: both whirl inside it, stars fly out; nobody is hit
      return {
        run: to(run, 'cloud', now, { target: undefined }),
        actions: [out(aId, { type: 'face', toward: bId }), out(aId, { type: 'fx', trick: 'scuffle' }), out(aId, { type: 'anim', anim: 'spin', holdMs: 2200 }), out(bId, { type: 'anim', anim: 'spin', holdMs: 2200 })],
        banter: false,
        end: null,
      };
    }
    case 'bonk': {
      if (since < 550) return idle(run);
      const n = run.data.bonks ?? 0;
      if (n >= BONKS) return { run: to(run, 'giggle', now), actions: [out(aId, { type: 'anim', anim: 'happy', holdMs: 1000 }), out(bId, { type: 'anim', anim: 'happy', holdMs: 1000 })], banter: false, end: null };
      const [who, hit] = n % 2 === 0 ? [aId, bId] : [bId, aId];
      return { run: to(run, 'bonk', now, { bonks: n + 1 }), actions: [out(who, { type: 'anim', anim: 'reach', holdMs: 400 }), out(hit, { type: 'squash', amount: 0.25 }), out(hit, { type: 'fx', trick: 'boing' })], banter: false, end: null };
    }
    case 'giggle':
      if (since < 1100) return idle(run);
      return makeUp(run, aId, bId, now);
    case 'cloud': {
      if (since < 2300) return idle(run);
      const o = scuffleOutcome(a, b, rng);
      if (o.kind === 'tie') {
        return {
          run: to(run, 'result', now, { tie: true, winner: null, loser: null }),
          actions: [out(aId, { type: 'anim', anim: 'dizzy', holdMs: 1800 }), out(bId, { type: 'anim', anim: 'dizzy', holdMs: 1800 }), out(aId, { type: 'fx', trick: 'dizzy' }), out(bId, { type: 'fx', trick: 'dizzy' })],
          banter: false,
          end: null,
        };
      }
      // the winner struts, the loser sulks (briefly: the make-up comes next)
      return {
        run: to(run, 'result', now, { tie: false, winner: o.winner, loser: o.loser }),
        actions: [out(o.winner, { type: 'anim', anim: 'dance', holdMs: 1500 }), out(o.loser, { type: 'anim', anim: 'offended', holdMs: 1700 })],
        banter: false,
        end: null,
      };
    }
    case 'result':
      if (since < 1900) return idle(run);
      return makeUp(run, aId, bId, now);
    case 'makeup':
      if (since < 1300) return idle(run);
      return finish(run, 'completed', [], { contestDecided: run.data.tie === false });
  }
  return idle(run);
}

// ---------------------------------------------------------------------------
// pounce: stalk, wiggle, pounce, a startled hop and a short chase
// ---------------------------------------------------------------------------

function stepPounce(run: JointRun, w: World, now: number, rng: Rng): StepResult {
  const [pId] = roleOf(run, 'pouncer');
  const tId = other(run, pId);
  const p = pet(w, pId);
  const t = pet(w, tId);
  const since = now - run.phaseAt;
  switch (run.phase) {
    case 'start':
      return { run: to(run, 'crouch', now), actions: [out(pId, { type: 'face', toward: tId }), out(pId, { type: 'lookAt', target: tId }), out(pId, { type: 'anim', anim: 'stare', holdMs: 1200 })], banter: false, end: null };
    case 'crouch': {
      if (since < 1300) return idle(run);
      const side = p.x <= t.x ? -1 : 1;
      const x = clampToFloor(t.x + side * 2 * Math.max(p.width, t.width), p, w.floors);
      if (Math.abs(x - p.x) < ARRIVE_PX * 2) return { run: to(run, 'wiggle', now), actions: [out(pId, { type: 'anim', anim: 'stare', holdMs: 500 })], banter: false, end: null };
      return { run: to(run, 'stalk', now, { target: { [pId]: x } }), actions: [out(pId, { type: 'goTo', x, speed: 'walk' })], banter: false, end: null };
    }
    case 'stalk':
      if (!arrived(w, run) && since < PHASE_TIMEOUT_MS) return idle(run);
      return { run: to(run, 'wiggle', now, { target: undefined }), actions: [out(pId, { type: 'face', toward: tId }), out(pId, { type: 'anim', anim: 'stare', holdMs: 500 })], banter: false, end: null };
    case 'wiggle': {
      if (since < 600) return idle(run);
      const x = contactX(p, t, w);
      return { run: to(run, 'leap', now, { target: { [pId]: x } }), actions: [out(pId, { type: 'goTo', x, speed: 'run' })], banter: false, end: null };
    }
    case 'leap':
      if (!arrived(w, run) && boxGap(p, t) >= CONTACT_GAP_PX + 8 && since < 4000) return idle(run);
      return { run: to(run, 'startle', now, { target: undefined }), actions: [out(pId, { type: 'anim', anim: 'hop', holdMs: 500 }), out(tId, { type: 'face', toward: pId }), out(tId, { type: 'anim', anim: 'happy', holdMs: 600 })], banter: false, end: null };
    case 'startle': {
      if (since < 700) return idle(run);
      const x = runAwayX(t, p, w, rng);
      return { run: to(run, 'chase', now, { target: { [tId]: x } }), actions: [out(tId, { type: 'goTo', x, speed: 'run' }), out(pId, { type: 'goTo', x: clampToFloor(x - Math.sign(x - t.x || 1) * (p.width / 2 + t.width / 2 + 10), p, w.floors), speed: 'run' })], banter: false, end: null };
    }
    case 'chase':
      if (!arrived(w, run) && since < 3500) return idle(run);
      return { run: to(run, 'end', now, { target: undefined }), actions: [out(pId, { type: 'anim', anim: 'happy', holdMs: 800 }), out(tId, { type: 'anim', anim: 'happy', holdMs: 800 })], banter: true, end: null };
    case 'end':
      if (since < 1000) return idle(run);
      return finish(run, 'completed', []);
  }
  return idle(run);
}

// ---------------------------------------------------------------------------
// showOff: the dragon or the duck flies a loop over its audience; others do their move
// ---------------------------------------------------------------------------

/** A loop up and over `aud` (a full loop-the-loop for the dragon, an arc for the duck), landing on its far side. */
export function showOffPath(perf: WorldPet, aud: WorldPet, w: World): { path: { x: number; y: number }[]; landX: number } {
  const floor = w.floors[perf.displayId]?.y ?? perf.y;
  const dir = aud.x >= perf.x ? 1 : -1;
  const landX = clampToFloor(aud.x + dir * (aud.width / 2 + perf.width / 2 + 24), perf, w.floors);
  const r = Math.max(50, perf.height * 0.8);
  const cx = aud.x;
  const cy = floor - aud.height - perf.height * 0.5 - r;
  const path: { x: number; y: number }[] = [];
  // climb to the near side of the loop
  const startX = clampToFloor(cx - dir * r, perf, w.floors);
  for (let i = 1; i <= 6; i++) {
    const k = i / 6;
    path.push({ x: perf.x + (startX - perf.x) * k, y: perf.y + (cy - perf.y) * Math.sin((k * Math.PI) / 2) });
  }
  if (perf.species === 'dragon') {
    // loop-the-loop: from the near side, over the top, down the far side, under, and up the near side again
    for (let i = 1; i <= 16; i++) {
      const th = Math.PI + (i / 16) * 2 * Math.PI; // screen y grows down: the first quarter goes up and over
      path.push({ x: cx + dir * r * Math.cos(th), y: cy + r * Math.sin(th) });
    }
  }
  // over the top and down to the far side
  for (let i = 1; i <= 8; i++) {
    const k = i / 8;
    const x = startX + (landX - startX) * k;
    const y = cy - Math.sin(k * Math.PI) * r * 0.6 + (floor - cy) * k * k;
    path.push({ x, y: Math.min(floor, y) });
  }
  path.push({ x: landX, y: floor });
  return { path, landX };
}

function stepShowOff(run: JointRun, w: World, now: number, _rng: Rng): StepResult {
  const [pId] = roleOf(run, 'performer');
  const aId = other(run, pId);
  const p = pet(w, pId);
  const a = pet(w, aId);
  const since = now - run.phaseAt;
  switch (run.phase) {
    case 'start':
      return { run: to(run, 'glance', now), actions: [out(pId, { type: 'face', toward: aId }), out(pId, { type: 'anim', anim: 'stare', holdMs: 600 }), out(aId, { type: 'lookAt', target: pId })], banter: false, end: null };
    case 'glance': {
      if (since < 700) return idle(run);
      if (SHOW_OFF_FLIERS.has(p.species) && !run.reducedMotion) {
        const { path, landX } = showOffPath(p, a, w);
        return { run: to(run, 'flying', now, { target: { [pId]: landX } }), actions: [out(pId, { type: 'fly', path, anim: 'fly', calm: 'flap' }), out(aId, { type: 'anim', anim: 'stare', holdMs: 1500 })], banter: false, end: null };
      }
      const move = SHOW_OFF_MOVE[p.species] ?? 'spin';
      return { run: to(run, 'move', now), actions: [out(pId, { type: 'anim', anim: move, holdMs: 1800 })], banter: false, end: null };
    }
    case 'flying': {
      const floor = w.floors[p.displayId]?.y ?? p.y;
      const landed = p.y >= floor - 1 && since > 800;
      if (!(landed && arrived(w, run)) && !(landed && since > 2500) && since < 20_000) return idle(run);
      return react(run, pId, aId, a, now);
    }
    case 'move':
      if (since < 1900) return idle(run);
      return react(run, pId, aId, a, now);
    case 'bow':
      if (since < 1500) return idle(run);
      return finish(run, 'completed', []);
  }
  return idle(run);
}

function react(run: JointRun, pId: string, aId: string, a: WorldPet, now: number): StepResult {
  const verdict = audienceReaction(a.species);
  const actions: PetActionOut[] = [out(pId, { type: 'face', toward: aId }), out(pId, { type: 'anim', anim: 'bow', holdMs: 800 }), out(aId, { type: 'anim', anim: verdict, holdMs: verdict === 'groom' ? 1400 : 900 })];
  if (verdict === 'happy') actions.push(out(aId, { type: 'fx', trick: 'hearts' }));
  return { run: to(run, 'bow', now, { target: undefined }), actions, banter: true, end: null };
}
