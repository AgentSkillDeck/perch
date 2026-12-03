/**
 * Relationship state per pair of pet instances (design/multi-pet/SPEC.md §3.1). Pure.
 *
 * No negativity spiral by construction: familiarity and fondness never go down, rivalry is capped at 0.5 and decays
 * with a 45 min half-life, playfulness drifts back to the pair's baseline. Nothing decays while the app is closed
 * beyond `offlineDriftCapMs` of drift.
 */
import { localDay } from '../behaviour/clock.js';
import type { Personality } from '../behaviour/vocab.js';
import { SOCIAL } from './social-generated.js';
import type { JointCategory } from './social-types.js';

export interface Relationship {
  familiarity: number;
  fondness: number;
  playfulness: number;
  rivalry: number;
  /** ms epoch the last joint behaviour of this pair ended, 0 if never */
  lastJointAt: number;
  /** completed joint behaviours by id (the Den's "favourite game") */
  jointCounts: Record<string, number>;
  /** the first-meeting greet has played */
  introduced: boolean;
  /** ms epoch the pair first shared the household */
  since: number;
  /** local day and amount of today's presence-based familiarity (capped per day) */
  presenceDay: string;
  presenceToday: number;
  /** pet id that ended the last tag as "it" (it starts as runner next time) */
  lastIt: string | null;
}

export type Stage = 'new friends' | 'pals' | 'good pals' | 'best pals';

const R = SOCIAL.relationship;
const HOUR = 3_600_000;

const clamp01 = (x: number) => Math.min(1, Math.max(0, x));

function mean(xs: number[]): number {
  return xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0;
}

/** Pair baseline playfulness: 0.6 × mean(energetic, silly) over both pets. */
export function playBaseline(a: Personality, b: Personality): number {
  return Math.max(R.playfulness.floor, 0.6 * mean([a.energetic, a.silly, b.energetic, b.silly]));
}

export function initialRelationship(a: Personality, b: Personality, now: number): Relationship {
  return {
    familiarity: R.familiarity.init,
    fondness: clamp01(0.2 + 0.2 * mean([a.sociable, b.sociable])),
    playfulness: playBaseline(a, b),
    rivalry: R.rivalry.init,
    lastJointAt: 0,
    jointCounts: {},
    introduced: false,
    since: now,
    presenceDay: localDay(now),
    presenceToday: 0,
    lastIt: null,
  };
}

/** Exponential approach of `x` toward `target` with a half-life. */
function towards(x: number, target: number, dtMs: number, halfLifeMs: number): number {
  const k = Math.pow(0.5, dtMs / halfLifeMs);
  return target + (x - target) * k;
}

export interface DriftCtx {
  /** both awake and visible on one display */
  coPresent: boolean;
  /** both pets' body mood is playful */
  bothPlayful: boolean;
  baseline: number;
  now: number;
}

/** Time passing. `dtMs` is clamped to `offlineDriftCapMs` (30 min), so a long gap never swings anything. */
export function driftRelationship(r: Relationship, dtMs: number, ctx: DriftCtx): Relationship {
  const dt = Math.min(Math.max(0, dtMs), R.offlineDriftCapMs);
  const day = localDay(ctx.now);
  let presenceToday = r.presenceDay === day ? r.presenceToday : 0;
  let familiarity = r.familiarity;
  if (ctx.coPresent) {
    const gain = Math.min((dt / HOUR) * R.familiarity.perCoPresentHour, R.familiarity.maxPerDayFromPresence - presenceToday);
    if (gain > 0) {
      familiarity = Math.min(R.familiarity.cap, familiarity + gain);
      presenceToday += gain;
    }
  }
  let playfulness = towards(r.playfulness, ctx.baseline, dt, R.playfulness.halfLifeToBaselineMs);
  if (ctx.bothPlayful) playfulness += (dt / 60_000) * R.playfulness.whileBothPlayfulPerMin;
  playfulness = Math.min(R.playfulness.cap, Math.max(R.playfulness.floor, playfulness));
  const rivalry = Math.min(R.rivalry.cap, Math.max(0, towards(r.rivalry, 0, dt, R.rivalry.halfLifeMs)));
  return { ...r, familiarity: Math.max(r.familiarity, familiarity), playfulness, rivalry, presenceDay: day, presenceToday };
}

export interface OutcomeDef {
  id: string;
  category: JointCategory;
}

/**
 * A joint behaviour ended. Interrupted: familiarity only. Completed: familiarity, plus fondness (contact behaviours
 * more), playfulness for play, rivalry for a decided contest (`contestDecided`; a tie like catJudgeOff passes false).
 */
export function applyJointOutcome(r: Relationship, def: OutcomeDef, outcome: 'completed' | 'interrupted', now: number, contestDecided = true): Relationship {
  const out: Relationship = { ...r, familiarity: Math.min(R.familiarity.cap, r.familiarity + R.familiarity.perJoint), lastJointAt: now };
  if (outcome === 'interrupted') return out;
  // the scuffle always ends nose to nose (the make-up beat): it counts as contact, so play-fights grow fondness
  const contact = def.category === 'contact' || def.id === 'napNear' || def.id === 'napPile' || def.id === 'scuffle';
  out.fondness = Math.min(R.fondness.cap, r.fondness + (contact ? R.fondness.perContactJoint : R.fondness.perOtherJoint));
  if (def.category === 'play') out.playfulness = Math.min(R.playfulness.cap, r.playfulness + R.playfulness.perPlayJoint);
  if (def.category === 'contest' && contestDecided) out.rivalry = Math.min(R.rivalry.cap, r.rivalry + R.rivalry.perContestOutcome);
  out.jointCounts = { ...r.jointCounts, [def.id]: (r.jointCounts[def.id] ?? 0) + 1 };
  if (def.id === 'greet') out.introduced = true;
  return out;
}

/** A user-triggered group hug (Phase 2) or other fondness-only moment. */
export function addFondness(r: Relationship, amount: number): Relationship {
  return { ...r, fondness: Math.min(R.fondness.cap, r.fondness + Math.max(0, amount)) };
}

export function stage(r: Pick<Relationship, 'familiarity' | 'fondness'>): Stage {
  if (r.familiarity >= 0.7 && r.fondness >= 0.6) return 'best pals';
  if (r.familiarity >= 0.4 && r.fondness >= 0.4) return 'good pals';
  if (r.familiarity >= 0.15) return 'pals';
  return 'new friends';
}

/** The most-played joint behaviour, for the Den's Friendships row. */
export function favouriteGame(r: Relationship): string | null {
  let best: string | null = null;
  let n = 0;
  for (const [id, c] of Object.entries(r.jointCounts)) if (c > n) [best, n] = [id, c];
  return best;
}

/** Repair a stored row (behaviour-state.json is untrusted). */
export function sanitizeRelationship(v: unknown, fallback: Relationship): Relationship {
  if (!v || typeof v !== 'object') return fallback;
  const o = v as Record<string, unknown>;
  const num = (x: unknown, d: number, max = 1) => (typeof x === 'number' && Number.isFinite(x) ? Math.min(max, Math.max(0, x)) : d);
  const counts: Record<string, number> = {};
  if (o.jointCounts && typeof o.jointCounts === 'object') {
    for (const [k, c] of Object.entries(o.jointCounts as Record<string, unknown>)) if (/^[a-zA-Z]{1,32}$/.test(k) && typeof c === 'number' && c >= 0) counts[k] = Math.floor(c);
  }
  return {
    familiarity: num(o.familiarity, fallback.familiarity),
    fondness: num(o.fondness, fallback.fondness),
    playfulness: num(o.playfulness, fallback.playfulness),
    rivalry: num(o.rivalry, fallback.rivalry, R.rivalry.cap),
    lastJointAt: num(o.lastJointAt, 0, Number.MAX_SAFE_INTEGER),
    jointCounts: counts,
    introduced: o.introduced === true,
    since: num(o.since, fallback.since, Number.MAX_SAFE_INTEGER),
    presenceDay: typeof o.presenceDay === 'string' ? o.presenceDay : fallback.presenceDay,
    presenceToday: num(o.presenceToday, 0),
    lastIt: typeof o.lastIt === 'string' ? o.lastIt : null,
  };
}
