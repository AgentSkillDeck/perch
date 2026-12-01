/**
 * Utility chooser (BEHAVIOUR_SPEC §5). Scores every species behaviour and
 * samples one with a tempered softmax. Pure: takes `now`, the needs, the
 * mood, gates and a seeded `Rng`. Never throws.
 *
 * Budget gate: `ChooserCtx.gates` (a budget `Gates`) is optional. When it is
 * absent the chooser builds one from `ctx.activity` with every switch on
 * (no DND, no quiet hours). The `setPiece` gate is `can(budget, 'setPiece',
 * gates, now)`; spending the token when a set piece actually starts is the
 * caller's job.
 */
import type { BehaviourDef, Curve, SpeciesDef } from '../species/types.js';
import type { Rng } from '../state-machine.js';
import type { Activity } from './activity.js';
import { can, type BudgetState, type Gates } from './budget.js';
import { hashString, localDay, seededRng } from './clock.js';
import type { BodyMood, Needs, Personality } from './vocab.js';
import { NEEDS } from './vocab.js';

export interface ChooserCtx {
  now: number;
  needs: Needs;
  mood: BodyMood;
  personality: Personality;
  travelAllowed: boolean;
  reducedMotion: boolean;
  mischief: boolean;
  cursorOnDisplay: boolean;
  awakeMs: number;
  activity: Activity;
  budget: BudgetState;
  /** budget gates; default: derived from `activity`, everything else permissive */
  gates?: Gates;
  /** override for tests; default dayFlavour(species, today) */
  flavour?: Record<string, number>;
  /**
   * Per-behaviour score multipliers from code-side state the JSON cannot see (0 vetoes). The hamster uses it:
   * `hoard` scores 0 while cheekFill < 2 and is boosted at 3 (design/species-additions §4.1).
   */
  scoreMul?: Readonly<Record<string, number>>;
}

export interface ChooserMemory {
  /** last 6 ids, newest last */
  history: string[];
  lastPlayed: Record<string, number>;
  playsToday: Record<string, number>;
  /** YYYY-MM-DD the counters belong to */
  day: string;
}

export interface BehaviourPick {
  def: BehaviourDef;
  variant: number;
  durationMs: number;
  score: number;
}

export const SOFTMAX_T = 0.6;
export const DROP_BELOW_MAX = 0.05;
export const HISTORY_LEN = 6;
export const AWAKE_LONG_MS = 10 * 60_000;
export const JITTER = [0.85, 1.15] as const;

/** The last-resort pick when even the fallback behaviour is in cooldown. */
export const IDLE_BEHAVIOUR: BehaviourDef = {
  id: 'idle',
  kind: 'ambient',
  base: 1,
  needs: {},
  traits: {},
  effects: {},
  cooldownMs: 0,
  durationMs: [4000, 8000],
  body: 'stay',
  anim: 'idle',
  gates: [],
  variants: [],
  sound: null,
  line: null,
  recipe: 'stand still',
};

export function emptyMemory(day = ''): ChooserMemory {
  return { history: [], lastPlayed: {}, playsToday: {}, day };
}

export function logUniform(min: number, max: number, rng: Rng): number {
  const lo = Math.max(1e-6, Math.min(min, max));
  const hi = Math.max(lo, Math.max(min, max));
  return Math.exp(Math.log(lo) + (Math.log(hi) - Math.log(lo)) * rng());
}

function smoothstep(e0: number, e1: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export function curveFactor(need: number, c: Curve): number {
  const s = Math.min(1, Math.max(0, c.strength));
  const lo = 1 - 0.75 * s;
  const hi = 1 + 1.5 * s;
  const n = Math.min(1, Math.max(0, need));
  switch (c.kind) {
    case 'up':
      return lerp(lo, hi, smoothstep(0.15, 0.85, n));
    case 'down':
      return lerp(lo, hi, smoothstep(0.15, 0.85, 1 - n));
    case 'peak':
      return lerp(lo, hi, 1 - Math.abs(2 * n - 1));
  }
}

function defaultGates(activity: Activity): Gates {
  return { dnd: false, quietHours: false, activity, sounds: true, speechBubbles: true, invitesEnabled: true };
}

/** 0 or 1. The `sound` gate never vetoes. */
export function gateFactor(b: BehaviourDef, ctx: ChooserCtx): number {
  for (const g of b.gates) {
    switch (g) {
      case 'travel':
        if (!ctx.travelAllowed) return 0;
        break;
      case 'setPiece':
        if (ctx.activity === 'active') return 0;
        if (!can(ctx.budget, 'setPiece', ctx.gates ?? defaultGates(ctx.activity), ctx.now)) return 0;
        break;
      case 'mischief':
        if (!ctx.mischief) return 0;
        break;
      case 'cursorOnDisplay':
        if (!ctx.cursorOnDisplay) return 0;
        break;
      case 'awakeLong':
        if (ctx.awakeMs < AWAKE_LONG_MS) return 0;
        break;
      case 'notReducedMotion':
        if (ctx.reducedMotion) return 0;
        break;
      case 'sound':
        break;
    }
  }
  return 1;
}

export function inCooldown(b: BehaviourDef, mem: ChooserMemory, now: number): boolean {
  const last = mem.lastPlayed[b.id];
  return last !== undefined && now - last < b.cooldownMs;
}

function recencyFactor(id: string, history: string[]): number {
  const n = history.length;
  if (n === 0) return 1;
  if (history[n - 1] === id) return 0;
  if (history.slice(-3).includes(id)) return 0.1;
  if (history.slice(-6).includes(id)) return 0.5;
  return 1;
}

function moodBias(b: BehaviourDef, mood: BodyMood): number {
  switch (mood) {
    case 'sleepy':
      if (b.kind === 'nap') return 2;
      if (b.kind === 'setPiece') return 0.3;
      return 1;
    case 'playful':
      return b.kind === 'setPiece' || b.kind === 'locomotion' ? 1.4 : 1;
    case 'affectionate':
      return b.kind === 'social' ? 1.6 : 1;
    case 'curious':
      return b.needs.curiosity ? 1.4 : 1;
    case 'ruffled':
      if (b.kind === 'setPiece') return 0.2;
      if (b.kind === 'ambient') return 1.3;
      return 1;
    default:
      return 1;
  }
}

/** Seeded by hash(day + speciesId): 2 ids at ×1.2 and 1 at ×0.8. */
export function dayFlavour(speciesId: string, day: string, ids: string[]): Record<string, number> {
  const out: Record<string, number> = {};
  if (ids.length === 0) return out;
  const rng = seededRng(hashString(`${day}|${speciesId}`));
  const pool = [...ids];
  const take = (): string | undefined => {
    if (pool.length === 0) return undefined;
    const i = Math.min(pool.length - 1, Math.floor(rng() * pool.length));
    return pool.splice(i, 1)[0];
  };
  for (let i = 0; i < 2; i++) {
    const id = take();
    if (id !== undefined) out[id] = 1.2;
  }
  const low = take();
  if (low !== undefined) out[low] = 0.8;
  return out;
}

function flavourFor(sp: SpeciesDef, ctx: ChooserCtx): Record<string, number> {
  if (ctx.flavour) return ctx.flavour;
  return dayFlavour(
    sp.id,
    localDay(ctx.now),
    sp.behaviours.map((b) => b.id),
  );
}

function scoreWith(b: BehaviourDef, ctx: ChooserCtx, mem: ChooserMemory, flavour: Record<string, number>, rng: Rng): number {
  let score = b.base;
  for (const k of NEEDS) {
    const c = b.needs[k];
    if (c) score *= curveFactor(ctx.needs[k], c);
  }
  for (const [trait, exp] of Object.entries(b.traits)) {
    if (exp === undefined) continue;
    const p = ctx.personality[trait as keyof Personality] ?? 0.5;
    score *= Math.pow(0.5 + p, exp);
  }
  score *= gateFactor(b, ctx);
  const mul = ctx.scoreMul?.[b.id];
  if (mul !== undefined) score *= Math.max(0, mul);
  if (inCooldown(b, mem, ctx.now)) score = 0;
  score *= recencyFactor(b.id, mem.history);
  const last = mem.lastPlayed[b.id];
  if (last === undefined || ctx.now - last > 3 * b.cooldownMs) score *= 1.25;
  if (b.kind === 'setPiece' || b.kind === 'rare') {
    const plays = mem.day === localDay(ctx.now) ? (mem.playsToday[b.id] ?? 0) : 0;
    score *= Math.pow(0.7, plays);
  }
  score *= flavour[b.id] ?? 1;
  score *= moodBias(b, ctx.mood);
  score *= JITTER[0] + (JITTER[1] - JITTER[0]) * rng();
  return Number.isFinite(score) && score > 0 ? score : 0;
}

export function scoreBehaviour(b: BehaviourDef, sp: SpeciesDef, ctx: ChooserCtx, mem: ChooserMemory, rng: Rng): number {
  return scoreWith(b, ctx, mem, flavourFor(sp, ctx), rng);
}

/** `logUniform(min, max) × (1 + 0.4·lazy − 0.2·energetic)`, clamped to [min, 1.5·max]. */
export function pickDuration(b: BehaviourDef, p: Personality, rng: Rng): number {
  const [min, max] = b.durationMs;
  const base = logUniform(min, max, rng);
  const mul = 1 + 0.4 * (p.lazy ?? 0.5) - 0.2 * (p.energetic ?? 0.5);
  return Math.round(Math.min(1.5 * max, Math.max(min, base * mul)));
}

function makePick(def: BehaviourDef, p: Personality, score: number, rng: Rng): BehaviourPick {
  const variant = def.variants.length > 0 ? Math.min(def.variants.length - 1, Math.floor(rng() * def.variants.length)) : 0;
  return { def, variant, durationMs: pickDuration(def, p, rng), score };
}

/**
 * Tempered softmax over positive scores (T = 0.6), after dropping anything
 * below 5% of the max. Falls back to `species.fallbackBehaviour`, then to a
 * 4–8 s `stay`/`idle`. Never throws.
 */
export function chooseBehaviour(sp: SpeciesDef, ctx: ChooserCtx, mem: ChooserMemory, rng: Rng): BehaviourPick {
  const p = ctx.personality ?? sp.personality;
  try {
    const flavour = flavourFor(sp, ctx);
    const scored: { def: BehaviourDef; score: number }[] = [];
    let max = 0;
    for (const def of sp.behaviours) {
      const score = scoreWith(def, ctx, mem, flavour, rng);
      if (score > 0) {
        scored.push({ def, score });
        if (score > max) max = score;
      }
    }
    const kept = scored.filter((x) => x.score >= DROP_BELOW_MAX * max);
    if (kept.length > 0) {
      const weights = kept.map((x) => Math.pow(x.score, 1 / SOFTMAX_T));
      const total = weights.reduce((a, b) => a + b, 0);
      let r = rng() * total;
      for (let i = 0; i < kept.length; i++) {
        r -= weights[i];
        if (r <= 0) return makePick(kept[i].def, p, kept[i].score, rng);
      }
      const last = kept[kept.length - 1];
      return makePick(last.def, p, last.score, rng);
    }
    const fallback = sp.behaviours.find((b) => b.id === sp.fallbackBehaviour);
    if (fallback && !inCooldown(fallback, mem, ctx.now)) {
      return makePick(fallback, p, 0, rng);
    }
  } catch {
    // fall through to the idle pick
  }
  const idle: BehaviourPick = {
    def: IDLE_BEHAVIOUR,
    variant: 0,
    durationMs: Math.round(4000 + 4000 * rng()),
    score: 0,
  };
  return idle;
}

/** Pure bookkeeping after a pick: history (last 6), lastPlayed, playsToday (reset at local midnight). */
export function recordPick(mem: ChooserMemory, id: string, now: number): ChooserMemory {
  const day = localDay(now);
  const playsToday = mem.day === day ? { ...mem.playsToday } : {};
  playsToday[id] = (playsToday[id] ?? 0) + 1;
  const history = [...mem.history, id].slice(-HISTORY_LEN);
  return { history, lastPlayed: { ...mem.lastPlayed, [id]: now }, playsToday, day };
}
