/**
 * The social director (design/multi-pet/SPEC.md §3.3). Pure: called from the household tick at a pet's decision
 * point; no timers of its own. It scores joint behaviours for the pet and its available partners on the SAME display
 * (the pet never changes display on its own), mixes them with the pet's solo candidates in one tempered softmax, and
 * enforces every anti-loop rule. Main owns the JointRun once a joint is picked (./joint.ts).
 */
import type { Activity } from '../behaviour/activity.js';
import { can, type BudgetState, type Gates } from '../behaviour/budget.js';
import { curveFactor, logUniform, SOFTMAX_T, DROP_BELOW_MAX } from '../behaviour/chooser.js';
import { NEEDS, type Personality } from '../behaviour/vocab.js';
import type { SocialFrequency, SocialSettings } from '../settings.js';
import type { Rng } from '../state-machine.js';
import { pairKey } from './ids.js';
import { addFondness, applyJointOutcome, initialRelationship, sanitizeRelationship, type Relationship } from './relationship.js';
import { SOCIAL } from './social-generated.js';
import type { JointCategory, JointDef, SpecialDef } from './social-types.js';
import { distanceWidths, type World, type WorldPet } from './world.js';
import { chemistryMul, friendliness, isSoundMimic } from './chemistry.js';
import { hasScript } from './scripted.js';

const L = SOCIAL.limits;
const MIN = 60_000;
/** Beta.4 plays Phase 1 joint behaviours and specials only. */
export const ENABLED_PHASE = 1;

export interface PairMemory {
  rel: Relationship;
  /** last 6 joint ids, newest last */
  recent: string[];
  /** joint starts in the last 2 h */
  starts: { id: string; category: JointCategory; at: number }[];
  /** consecutive play-category joints */
  playStreak: number;
  /** the last joint was a decided contest: the next one must be positive */
  afterContest: boolean;
  /** per joint id, ms epoch it last started */
  lastPlayedAt: Record<string, number>;
}

export interface GainState {
  gain: number;
  picks: number;
  joint: number;
}

export interface DirectorMemory {
  pairs: Record<string, PairMemory>;
  /** ms epoch the last JointRun ended (the household gap) */
  lastJointEndAt: number;
  /** per pet: the adaptive socialGain (SPEC §3.3) */
  gain: Record<string, GainState>;
}

export function emptyDirectorMemory(): DirectorMemory {
  return { pairs: {}, lastJointEndAt: 0, gain: {} };
}

export interface DirectorCtx {
  now: number;
  social: SocialSettings;
  reducedMotion: boolean;
  /** walkAround on, not paused, nothing holding the pets in place */
  travelAllowed: boolean;
  activity: Activity;
  budget: BudgetState;
  gates: Gates;
  /** an attention ladder step ≥ 2, a game, a chat or a JointRun is live: no joint starts */
  blocked: boolean;
  /** max phase of behaviours and specials to consider (default ENABLED_PHASE) */
  phase?: number;
  /** a full-screen app is frontmost / a meeting (camera, mic, screen share) is on: nothing that moves starts */
  fullscreen?: boolean;
  meeting?: boolean;
}

export interface JointCandidate {
  defId: string;
  special: string | null;
  /** initiator first */
  pets: string[];
  roles: Record<string, string>;
  score: number;
  durationMs: number;
  /** the first-meeting greet: no token, longer sniff */
  introduction?: boolean;
}

export type Decision = { kind: 'joint'; joint: JointCandidate } | { kind: 'solo'; id: string } | { kind: 'none' };

export function jointDef(id: string): JointDef | undefined {
  return SOCIAL.behaviours.find((b) => b.id === id);
}

export function pairMemory(mem: DirectorMemory, a: WorldPet, b: WorldPet, now: number): PairMemory {
  return (
    mem.pairs[pairKey(a.id, b.id)] ?? {
      rel: initialRelationship(a.personality, b.personality, now),
      recent: [],
      starts: [],
      playStreak: 0,
      afterContest: false,
      lastPlayedAt: {},
    }
  );
}

// ---------------------------------------------------------------------------
// Rules
// ---------------------------------------------------------------------------

function gatesOpen(def: JointDef, ctx: DirectorCtx): boolean {
  if (!ctx.social.enabled) return false;
  for (const g of def.gates) {
    switch (g) {
      case 'social':
        break;
      case 'roughPlay':
        if (!ctx.social.roughPlay) return false;
        break;
      case 'travel':
        if (!ctx.travelAllowed || ctx.activity === 'active') return false;
        break;
      case 'setPiece':
        if (ctx.activity === 'active') return false;
        if (!can(ctx.budget, 'setPiece', ctx.gates, ctx.now)) return false;
        break;
      case 'notReducedMotion':
        if (ctx.reducedMotion) return false;
        break;
    }
  }
  // visual-noise rule (SPEC §2.8): while the user is active, nothing with travel starts
  if (ctx.activity === 'active' && def.tier === 'motion') return false;
  // nor over a full-screen app or in a meeting (a scuffle cloud over a video, a loop-the-loop over a call)
  if ((ctx.fullscreen || ctx.meeting) && def.tier === 'motion') return false;
  return true;
}

function recencyFactor(id: string, recent: string[]): number {
  const n = recent.length;
  if (n === 0) return 1;
  if (recent[n - 1] === id) return 0;
  if (recent.slice(-3).includes(id)) return 0.1;
  if (recent.slice(-6).includes(id)) return 0.5;
  return 1;
}

/**
 * The Den's "How often": the household gap between joint behaviours is stretched or shortened, and joint candidates
 * weigh more or less against solo picks. Cooldowns, the per-pair caps and the token budget stay as they are.
 */
export const FREQUENCY: Record<SocialFrequency, { gapMul: number; scoreMul: number }> = {
  less: { gapMul: 2.5, scoreMul: 0.6 },
  normal: { gapMul: 1, scoreMul: 1 },
  more: { gapMul: 0.5, scoreMul: 1.5 },
};

export function frequencyOf(social: Pick<SocialSettings, 'frequency'> | undefined): { gapMul: number; scoreMul: number } {
  return FREQUENCY[social?.frequency ?? 'normal'] ?? FREQUENCY.normal;
}

/** Friends pick each other first: ×0.75 for a new pair up to ×1.35 for best pals (a view of the relationship). */
export function friendMul(rel: Relationship): number {
  return 0.75 + 0.6 * friendliness(rel);
}

/** Every anti-loop rule that can veto a joint for this pair right now (SPEC §3.3 table). */
export function antiLoopAllows(def: JointDef, pm: PairMemory, mem: DirectorMemory, now: number, opts: { ignoreHouseholdGap?: boolean; gapMul?: number } = {}): boolean {
  if (!opts.ignoreHouseholdGap && mem.lastJointEndAt > 0 && now - mem.lastJointEndAt < L.householdJointGapMs * (opts.gapMul ?? 1)) return false;
  const last = pm.lastPlayedAt[def.id];
  if (last !== undefined && now - last < def.cooldownMs) return false;
  if (def.category === 'play') {
    const lastPlay = Math.max(0, ...pm.starts.filter((s) => s.category === 'play').map((s) => s.at));
    if (lastPlay > 0 && now - lastPlay < L.samePairPlayCooldownMs) return false;
  }
  if (pm.starts.filter((s) => now - s.at < 30 * MIN).length >= L.maxJointsPerPairPer30Min) return false;
  if (pm.playStreak >= L.afterPlayStreak.count && !L.afterPlayStreak.nextMustBe.includes(def.category)) return false;
  if (pm.afterContest && def.category === 'contest') return false;
  if (def.category === 'contest' && pm.starts.filter((s) => s.category === 'contest' && now - s.at < 60 * MIN).length >= L.maxContestsPerPairPerHour) return false;
  if (recencyFactor(def.id, pm.recent) === 0) return false;
  return true;
}

function requiresMet(def: JointDef, a: WorldPet, b: WorldPet, rel: Relationship): boolean {
  const r = def.requires;
  if (r.sameDisplay && a.displayId !== b.displayId) return false;
  if (distanceWidths(a, b) > r.maxStartDistance) return false;
  if (r.familiarity !== undefined && rel.familiarity < r.familiarity) return false;
  if (r.fondness !== undefined && rel.fondness < r.fondness) return false;
  // the initiator is at a decision point, so it is awake and available
  if (!a.available || a.asleep) return false;
  if (b.asleep) return r.partnerMayBeAsleep === true; // a sleeping partner is joined, never woken
  if (!b.available) return false;
  return true;
}

function proximity(d: number): number {
  const p = L.proximity;
  if (!Number.isFinite(d)) return 0;
  if (d <= p.fullBelow) return 1;
  if (d >= p.fadeAt) return p.fadeTo;
  return 1 - ((d - p.fullBelow) / (p.fadeAt - p.fullBelow)) * (1 - p.fadeTo);
}

function petFactor(def: JointDef, p: WorldPet): number {
  let f = 1;
  for (const n of NEEDS) {
    const c = def.needs[n];
    if (c) f *= curveFactor(p.needs[n], c);
  }
  for (const [t, exp] of Object.entries(def.traits)) {
    if (exp === undefined) continue;
    f *= Math.pow(0.5 + (p.personality[t as keyof Personality] ?? 0.5), exp);
  }
  return f;
}

function moodBias(def: JointDef, pets: WorldPet[]): number {
  let m = 1;
  for (const p of pets) {
    if (p.mood === 'playful' && def.category === 'play') m = Math.max(m, 1.4);
    if (p.mood === 'sleepy' && def.category === 'rest') m = Math.max(m, 2);
    if (p.mood === 'sleepy' && def.tier === 'motion') m = Math.min(m, 0.3);
  }
  return m;
}

/** A matching special for the pair (phase-gated), chosen with its `chance`. */
export function pickSpecial(def: JointDef, a: WorldPet, b: WorldPet, phase: number, rng: Rng): SpecialDef | null {
  const fits = SOCIAL.specials.filter((s) => s.phase <= phase && s.base === def.id && speciesFit(s.species, a.species, b.species));
  for (const s of fits) if (rng() < s.chance) return s;
  return null;
}

export function speciesFit(pattern: [string, string], a: string, b: string): boolean {
  const ok = (p: string, s: string) => p === '*' || p.split('|').includes(s);
  return (ok(pattern[0], a) && ok(pattern[1], b)) || (ok(pattern[0], b) && ok(pattern[1], a));
}

function assignRoles(def: JointDef, special: SpecialDef | null, a: WorldPet, b: WorldPet, rel: Relationship): Record<string, string> {
  const first = def.roles[0].id;
  const second = (def.roles[1] ?? def.roles[0]).id;
  if (special?.roles) {
    const ra = special.roles[a.species];
    const rb = special.roles[b.species];
    if (ra && rb && ra !== rb) return { [a.id]: ra, [b.id]: rb };
    if (ra) return { [a.id]: ra, [b.id]: ra === first ? second : first };
    if (rb) return { [b.id]: rb, [a.id]: rb === first ? second : first };
  }
  // copycat with a sound mimic (the lyrebird): the mimic copies
  if (def.id === 'copycat' && isSoundMimic(a.species) !== isSoundMimic(b.species)) return isSoundMimic(a.species) ? { [a.id]: second, [b.id]: first } : { [a.id]: first, [b.id]: second };
  // tag: the pet that ended the last round as "it" starts as runner (stored per pair)
  if (def.id === 'tag' && rel.lastIt === a.id) return { [a.id]: second, [b.id]: first };
  return { [a.id]: first, [b.id]: second };
}

// ---------------------------------------------------------------------------
// Scoring and picking
// ---------------------------------------------------------------------------

/** Joint candidates for pet `aId` at its decision point. Empty when blocked or alone on its display. */
export function jointCandidates(aId: string, world: World, mem: DirectorMemory, ctx: DirectorCtx, rng: Rng): JointCandidate[] {
  if (ctx.blocked || !ctx.social.enabled) return [];
  const a = world.pets.find((p) => p.id === aId);
  if (!a) return [];
  const phase = ctx.phase ?? ENABLED_PHASE;
  const out: JointCandidate[] = [];
  const gain = mem.gain[aId]?.gain ?? 1;
  const freq = frequencyOf(ctx.social);
  for (const b of world.pets) {
    if (b.id === a.id || b.displayId !== a.displayId) continue;
    const pm = pairMemory(mem, a, b, ctx.now);
    for (const def of SOCIAL.behaviours) {
      if (def.phase > phase || def.pets[0] > 2 || !hasScript(def.id)) continue;
      if (!gatesOpen(def, ctx)) continue;
      if (!requiresMet(def, a, b, pm.rel)) continue;
      if (!antiLoopAllows(def, pm, mem, ctx.now, { gapMul: freq.gapMul })) continue;
      let score = def.base;
      score *= Math.sqrt(petFactor(def, a) * petFactor(def, b)); // geometric mean over the two participants
      for (const [dim, c] of Object.entries(def.rel)) if (c) score *= curveFactor(pm.rel[dim as keyof Relationship] as number, c);
      score *= proximity(distanceWidths(a, b));
      score *= recencyFactor(def.id, pm.recent);
      score *= moodBias(def, [a, b]);
      // pair chemistry (species temperament, friendliness, energy): cat and dog scuffle, the duck gets chased
      score *= chemistryMul(def.id, a, b, pm.rel);
      // friends pick each other first; the Den's "How often"
      score *= friendMul(pm.rel) * freq.scoreMul;
      score *= 0.85 + 0.3 * rng();
      score *= gain;
      const extras = recruit(def, a, b, world, mem, ctx.now);
      if (extras.length) score *= L.inclusionBoost;
      if (!(score > 0) || !Number.isFinite(score)) continue;
      const special = pickSpecial(def, a, b, phase, rng);
      const roles = assignRoles(def, special, a, b, pm.rel);
      const extraRole = groupRole(def);
      for (const e of extras) roles[e.id] = special?.roles?.[e.species] && special.roles[e.species] !== roles[a.id] ? special.roles[e.species] : extraRole;
      out.push({
        defId: def.id,
        special: special?.id ?? null,
        pets: [a.id, b.id, ...extras.map((e) => e.id)],
        roles,
        score,
        durationMs: Math.round(logUniform(def.durationMs[0], def.durationMs[1], rng)),
      });
    }
  }
  return out.sort((x, y) => y.score - x.score).slice(0, L.maxCandidates);
}

/** The role extra pets take in a group behaviour (the repeatable one: follower, napper, catcher, flock). */
export function groupRole(def: JointDef): string {
  return (def.roles.find((r) => r.repeat) ?? def.roles[def.roles.length - 1]).id;
}

/**
 * Extra pets for a group behaviour (napNear, followLeader, ballGame, herd: up to `def.pets[1]`): on the same display,
 * free (or asleep, for a nap), near the initiator, friends first, then the nearest. Never across displays.
 */
export function recruit(def: JointDef, a: WorldPet, b: WorldPet, world: World, mem: DirectorMemory, now: number): WorldPet[] {
  const room = def.pets[1] - 2;
  if (room <= 0) return [];
  const free = world.pets.filter(
    (p) => p.id !== a.id && p.id !== b.id && p.displayId === a.displayId && distanceWidths(a, p) <= def.requires.maxStartDistance && (p.asleep ? def.requires.partnerMayBeAsleep === true : p.available),
  );
  const score = (p: WorldPet) => friendliness(pairMemory(mem, a, p, now).rel);
  free.sort((x, y) => score(y) - score(x) || distanceWidths(a, x) - distanceWidths(a, y));
  return free.slice(0, room);
}

/** One tempered softmax over joint and solo candidates (T = 0.6), dropping anything under 5 % of the max. */
export function decide(aId: string, solo: readonly { id: string; score: number }[], world: World, mem: DirectorMemory, ctx: DirectorCtx, rng: Rng): Decision {
  const joints = jointCandidates(aId, world, mem, ctx, rng);
  const all: ({ kind: 'joint'; c: JointCandidate } | { kind: 'solo'; id: string })[] = [];
  const scores: number[] = [];
  for (const c of joints) {
    all.push({ kind: 'joint', c });
    scores.push(c.score);
  }
  for (const s of solo) {
    if (s.score > 0) {
      all.push({ kind: 'solo', id: s.id });
      scores.push(s.score);
    }
  }
  if (all.length === 0) return { kind: 'none' };
  const max = Math.max(...scores);
  const keep = scores.map((s) => s >= DROP_BELOW_MAX * max);
  const weights = scores.map((s, i) => (keep[i] ? Math.pow(s, 1 / SOFTMAX_T) : 0));
  const total = weights.reduce((x, y) => x + y, 0);
  let r = rng() * total;
  let pick = all.length - 1;
  for (let i = 0; i < all.length; i++) {
    r -= weights[i];
    if (weights[i] > 0 && r <= 0) {
      pick = i;
      break;
    }
  }
  const chosen = all[pick];
  return chosen.kind === 'joint' ? { kind: 'joint', joint: chosen.c } : { kind: 'solo', id: chosen.id };
}

/** Bookkeeping after every awake pick of a pet: the adaptive socialGain (every 10 picks, ×1.1 / ×0.9, [0.5, 2]). */
export function recordPick(mem: DirectorMemory, petId: string, joint: boolean): DirectorMemory {
  const g = mem.gain[petId] ?? { gain: 1, picks: 0, joint: 0 };
  let next: GainState = { gain: g.gain, picks: g.picks + 1, joint: g.joint + (joint ? 1 : 0) };
  if (next.picks >= L.socialGainStep.everyPicks) {
    const share = next.joint / next.picks;
    const mul = share < L.socialShareTarget ? L.socialGainStep.up : L.socialGainStep.down;
    next = { gain: Math.min(L.socialGainRange[1], Math.max(L.socialGainRange[0], g.gain * mul)), picks: 0, joint: 0 };
  }
  return { ...mem, gain: { ...mem.gain, [petId]: next } };
}

function updatePair(mem: DirectorMemory, a: WorldPet, b: WorldPet, now: number, f: (pm: PairMemory) => PairMemory): DirectorMemory {
  const key = pairKey(a.id, b.id);
  return { ...mem, pairs: { ...mem.pairs, [key]: f(pairMemory(mem, a, b, now)) } };
}

/** Every pair among a run's pets (a group nap or ball game counts for each pair in it). */
function runPairs(c: JointCandidate, world: World): [WorldPet, WorldPet][] {
  const pets = c.pets.map((id) => world.pets.find((p) => p.id === id)).filter((p): p is WorldPet => !!p);
  const out: [WorldPet, WorldPet][] = [];
  for (let i = 0; i < pets.length; i++) for (let j = i + 1; j < pets.length; j++) out.push([pets[i], pets[j]]);
  return out;
}

/** A JointRun started: cooldowns, recency, per-pair counters (for every pair in the run). */
export function recordJointStart(mem: DirectorMemory, c: JointCandidate, world: World, now: number): DirectorMemory {
  const def = jointDef(c.defId);
  const [a, b] = c.pets.map((id) => world.pets.find((p) => p.id === id));
  if (!def || !a || !b) return mem;
  let m = mem;
  for (const [x, y] of runPairs(c, world)) m = startPair(m, def, x, y, now);
  return m;
}

function startPair(mem: DirectorMemory, def: JointDef, a: WorldPet, b: WorldPet, now: number): DirectorMemory {
  return updatePair(mem, a, b, now, (pm) => ({
    ...pm,
    recent: [...pm.recent, def.id].slice(-6),
    starts: [...pm.starts.filter((s) => now - s.at < 2 * 60 * MIN), { id: def.id, category: def.category, at: now }],
    lastPlayedAt: { ...pm.lastPlayedAt, [def.id]: now },
    playStreak: def.category === 'play' ? pm.playStreak + 1 : 0,
    afterContest: false,
  }));
}

export interface JointEnd {
  outcome: 'completed' | 'interrupted';
  /** a contest with a winner (a tie such as catJudgeOff passes false) */
  contestDecided?: boolean;
  /** tag: the pet that ended as "it" */
  lastIt?: string | null;
}

/** A JointRun ended: relationship outcome, the household gap, the after-contest rule. */
export function recordJointEnd(mem: DirectorMemory, c: JointCandidate, world: World, now: number, end: JointEnd): DirectorMemory {
  const def = jointDef(c.defId);
  const [a, b] = c.pets.map((id) => world.pets.find((p) => p.id === id));
  if (!def || !a || !b) return mem;
  const decided = end.contestDecided ?? true;
  let next = mem;
  for (const [x, y] of runPairs(c, world)) {
    next = updatePair(next, x, y, now, (pm) => ({
      ...pm,
      rel: { ...applyJointOutcome(pm.rel, def, end.outcome, now, decided), lastIt: end.lastIt !== undefined ? end.lastIt : pm.rel.lastIt },
      afterContest: def.category === 'contest' && end.outcome === 'completed' && decided,
    }));
  }
  return { ...next, lastJointEndAt: c.introduction ? mem.lastJointEndAt : now };
}

/** Pairs on one display, both available, never introduced: the first-meeting greet (no token, once per pair). */
export function introductionDue(world: World, mem: DirectorMemory, ctx: Pick<DirectorCtx, 'blocked' | 'social' | 'now'>): JointCandidate | null {
  if (ctx.blocked || !ctx.social.enabled) return null;
  for (let i = 0; i < world.pets.length; i++) {
    for (let j = i + 1; j < world.pets.length; j++) {
      const a = world.pets[i];
      const b = world.pets[j];
      if (a.displayId !== b.displayId || !a.available || !b.available || a.asleep || b.asleep) continue;
      const pm = pairMemory(mem, a, b, ctx.now);
      if (pm.rel.introduced) continue;
      const special = SOCIAL.specials.find((s) => s.id === 'penguinBow' && speciesFit(s.species, a.species, b.species)) ?? null;
      const greet = jointDef('greet')!;
      return { defId: 'greet', special: special?.id ?? null, pets: [a.id, b.id], roles: { [a.id]: greet.roles[0].id, [b.id]: greet.roles[1].id }, score: 1, durationMs: greet.durationMs[1] + 2500, introduction: true };
    }
  }
  return null;
}

export type PlayTogether = { kind: 'joint'; joint: JointCandidate; wake: string[] } | { kind: 'apart'; focus: string } | { kind: 'quiet' } | { kind: 'none' };

/**
 * The user asked for "Play together" (SPEC §3.6, A.2). Ignores socialGain and the household gap but keeps cooldowns
 * and anti-loop. Pets on different displays are never moved: the result is `apart` (solo happy + a playApart line).
 * A sleeping partner is booped awake (the user asked). Quiet hours: one gentle line instead.
 */
export function playTogether(focusId: string, world: World, mem: DirectorMemory, ctx: DirectorCtx & { quietHours: boolean }, rng: Rng): PlayTogether {
  if (ctx.quietHours) return { kind: 'quiet' };
  const focus = world.pets.find((p) => p.id === focusId);
  if (!focus) return { kind: 'none' };
  const partners = world.pets.filter((p) => p.id !== focusId);
  if (partners.length === 0) return { kind: 'none' };
  const same = partners.filter((p) => p.displayId === focus.displayId);
  if (same.length === 0) return { kind: 'apart', focus: focusId };
  const phase = ctx.phase ?? ENABLED_PHASE;
  let best: JointCandidate | null = null;
  let wake: string[] = [];
  for (const b of same) {
    const a2: WorldPet = { ...focus, asleep: false, available: true };
    const b2: WorldPet = { ...b, asleep: false, available: true };
    const pm = pairMemory(mem, a2, b2, ctx.now);
    for (const def of SOCIAL.behaviours) {
      if (def.phase > phase || def.category !== 'play' || !hasScript(def.id)) continue;
      if (!gatesOpen(def, { ...ctx, budget: { ...ctx.budget, tokens: { ...ctx.budget.tokens, setPiece: 1 } }, activity: ctx.activity === 'active' ? 'present' : ctx.activity })) continue;
      if (!antiLoopAllows(def, pm, mem, ctx.now, { ignoreHouseholdGap: true })) continue;
      if (def.requires.familiarity !== undefined && pm.rel.familiarity < def.requires.familiarity) continue;
      const extras = recruit(def, a2, b2, world, mem, ctx.now).filter((p) => !p.asleep);
      const score = def.base * pm.rel.playfulness * chemistryMul(def.id, a2, b2, pm.rel) * friendMul(pm.rel) * (extras.length ? L.inclusionBoost : 1) * (0.9 + 0.2 * rng());
      if (!best || score > best.score) {
        const special = pickSpecial(def, a2, b2, phase, rng);
        const roles = assignRoles(def, special, a2, b2, pm.rel);
        for (const e of extras) roles[e.id] = groupRole(def);
        best = { defId: def.id, special: special?.id ?? null, pets: [a2.id, b2.id, ...extras.map((e) => e.id)], roles, score, durationMs: Math.round(logUniform(def.durationMs[0], def.durationMs[1], rng)) };
        wake = [focus, b].filter((p) => p.asleep).map((p) => p.id);
      }
    }
  }
  return best ? { kind: 'joint', joint: best, wake } : { kind: 'none' };
}

/**
 * You threw one pet at (or right next to) another: the best play game for exactly that pair, now. Ignores the
 * household gap and the pets' own decision points (you started it) but keeps cooldowns, anti-loop and every gate.
 */
export function pairGame(aId: string, bId: string, world: World, mem: DirectorMemory, ctx: DirectorCtx, rng: Rng): JointCandidate | null {
  const a0 = world.pets.find((p) => p.id === aId);
  const b0 = world.pets.find((p) => p.id === bId);
  if (!a0 || !b0 || a0.displayId !== b0.displayId || a0.asleep || b0.asleep || !ctx.social.enabled) return null;
  const a: WorldPet = { ...a0, available: true };
  const b: WorldPet = { ...b0, available: true };
  const pm = pairMemory(mem, a, b, ctx.now);
  const phase = ctx.phase ?? ENABLED_PHASE;
  let best: JointCandidate | null = null;
  for (const def of SOCIAL.behaviours) {
    if (def.phase > phase || def.category !== 'play' || !hasScript(def.id) || def.id === 'herd') continue;
    if (!gatesOpen(def, ctx)) continue;
    if (!antiLoopAllows(def, pm, mem, ctx.now, { ignoreHouseholdGap: true })) continue;
    if (def.requires.familiarity !== undefined && pm.rel.familiarity < def.requires.familiarity) continue;
    const score = def.base * chemistryMul(def.id, a, b, pm.rel) * friendMul(pm.rel) * (0.8 + 0.4 * rng());
    if (!(score > 0)) continue;
    if (!best || score > best.score) {
      const special = pickSpecial(def, a, b, phase, rng);
      best = { defId: def.id, special: special?.id ?? null, pets: [a.id, b.id], roles: assignRoles(def, special, a, b, pm.rel), score, durationMs: Math.round(logUniform(def.durationMs[0], def.durationMs[1], rng)) };
    }
  }
  return best;
}

/** A small shared moment outside a JointRun (sharing food, wiggling in for a pat): fondness and familiarity grow. */
export function recordMoment(mem: DirectorMemory, a: WorldPet, b: WorldPet, now: number, fondness: number): DirectorMemory {
  return updatePair(mem, a, b, now, (pm) => {
    const rel = addFondness(pm.rel, fondness);
    return { ...pm, rel: { ...rel, familiarity: Math.min(SOCIAL.relationship.familiarity.cap, rel.familiarity + fondness / 2) } };
  });
}

const NEUTRAL: Personality = { energetic: 0.5, sociable: 0.5, curious: 0.5, lazy: 0.5, silly: 0.5, bold: 0.5 };

/**
 * Repair the director memory from behaviour-state.json (untrusted, and older files lack newer fields): every pair row
 * gets a complete relationship and well-formed counters, so an old save never feeds undefined into the director.
 */
export function sanitizeDirectorMemory(v: unknown, now: number): DirectorMemory {
  const out = emptyDirectorMemory();
  if (!v || typeof v !== 'object') return out;
  const o = v as Record<string, unknown>;
  const num = (x: unknown, d = 0) => (typeof x === 'number' && Number.isFinite(x) && x >= 0 ? x : d);
  out.lastJointEndAt = Math.min(num(o.lastJointEndAt), now);
  if (o.pairs && typeof o.pairs === 'object') {
    for (const [k, raw] of Object.entries(o.pairs as Record<string, unknown>)) {
      if (!/^[a-zA-Z0-9_|-]{3,80}$/.test(k) || !raw || typeof raw !== 'object') continue;
      const r = raw as Record<string, unknown>;
      const strs = (x: unknown) => (Array.isArray(x) ? x.filter((y): y is string => typeof y === 'string').slice(-6) : []);
      const starts = Array.isArray(r.starts)
        ? r.starts
            .filter((x): x is { id: string; category: JointCategory; at: number } => !!x && typeof x === 'object' && typeof (x as { id?: unknown }).id === 'string' && typeof (x as { at?: unknown }).at === 'number')
            .map((x) => ({ id: x.id, category: x.category, at: x.at }))
            .slice(-20)
        : [];
      const last: Record<string, number> = {};
      if (r.lastPlayedAt && typeof r.lastPlayedAt === 'object') for (const [id, t] of Object.entries(r.lastPlayedAt as Record<string, unknown>)) if (typeof t === 'number' && Number.isFinite(t)) last[id] = t;
      out.pairs[k] = {
        rel: sanitizeRelationship(r.rel, initialRelationship(NEUTRAL, NEUTRAL, now)),
        recent: strs(r.recent),
        starts,
        playStreak: Math.floor(num(r.playStreak)),
        afterContest: r.afterContest === true,
        lastPlayedAt: last,
      };
    }
  }
  if (o.gain && typeof o.gain === 'object') {
    for (const [id, g] of Object.entries(o.gain as Record<string, unknown>)) {
      if (!g || typeof g !== 'object') continue;
      const x = g as Record<string, unknown>;
      out.gain[id] = { gain: Math.min(L.socialGainRange[1], Math.max(L.socialGainRange[0], num(x.gain, 1))), picks: Math.floor(num(x.picks)), joint: Math.floor(num(x.joint)) };
    }
  }
  return out;
}

/** How close two pets like to sit (keep-apart gap in box widths): best pals snuggle up, new friends keep a polite gap. */
export function sitGap(mem: DirectorMemory, aId: string, bId: string): number {
  const pm = mem.pairs[pairKey(aId, bId)];
  if (!pm) return L.keepApartGap;
  const f = friendliness(pm.rel);
  return f >= 0.6 ? 0.15 : f >= 0.4 ? 0.35 : L.keepApartGap;
}
