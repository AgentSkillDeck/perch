/**
 * Interruption budget (BEHAVIOUR_SPEC §7). Token buckets with an injectable
 * clock. The pet may always react; anything unprompted must `spend` first.
 */
import type { Activity } from './activity.js';
import { parseHHMM } from './clock.js';

export type BudgetKind = 'setPiece' | 'sound' | 'bubble' | 'invite' | 'approach';
export const BUDGET_KINDS: readonly BudgetKind[] = ['setPiece', 'sound', 'bubble', 'invite', 'approach'];

export interface BudgetState {
  tokens: Record<BudgetKind, number>;
  updatedAt: number;
  /** distress path: everything unprompted is off until this ms epoch */
  silentUntil: number;
  /** consecutive invite declines */
  declines: number;
  invitePausedUntil: number;
}

export interface Gates {
  dnd: boolean;
  quietHours: boolean;
  activity: Activity;
  sounds: boolean;
  speechBubbles: boolean;
  invitesEnabled: boolean;
}

export interface QuietHours {
  enabled: boolean;
  start: string; // 'HH:MM'
  end: string; // 'HH:MM'
}

const MIN = 60_000;
const HOUR = 3_600_000;
const DAY = 24 * HOUR;

export const CAPACITY: Record<BudgetKind, number> = { setPiece: 1, sound: 2, bubble: 1, invite: 2, approach: 2 };
/** Tokens added per `periodMs`. */
export const REFILL: Record<BudgetKind, { tokens: number; periodMs: number }> = {
  setPiece: { tokens: 1, periodMs: 15 * MIN },
  sound: { tokens: 2, periodMs: HOUR },
  bubble: { tokens: 1, periodMs: 30 * MIN },
  invite: { tokens: 2, periodMs: DAY },
  approach: { tokens: 2, periodMs: HOUR },
};
export const INVITE_DECLINES_TO_PAUSE = 3;
export const INVITE_PAUSE_MS = 7 * DAY;
export const SILENCE_MS = 10 * MIN;

const EPS = 1e-9;

export function defaultBudget(now: number): BudgetState {
  return { tokens: { ...CAPACITY }, updatedAt: now, silentUntil: 0, declines: 0, invitePausedUntil: 0 };
}

/** Continuous refill up to capacity. Pure; returns a copy. */
export function refill(b: BudgetState, now: number): BudgetState {
  const dt = Math.max(0, now - b.updatedAt);
  const tokens = { ...b.tokens };
  for (const k of BUDGET_KINDS) {
    const r = REFILL[k];
    tokens[k] = Math.min(CAPACITY[k], (tokens[k] ?? 0) + (dt / r.periodMs) * r.tokens);
  }
  return { ...b, tokens, updatedAt: Math.max(b.updatedAt, now) };
}

/** Policy gates only (no token check). */
export function gateAllows(b: BudgetState, kind: BudgetKind, gates: Gates, now: number): boolean {
  if (now < b.silentUntil) return false;
  if (gates.dnd || gates.quietHours) return false;
  // Nobody is watching: spend nothing.
  if (gates.activity === 'away') return false;
  switch (kind) {
    case 'setPiece':
    case 'bubble':
    case 'approach':
      if (gates.activity === 'active') return false;
      if (kind === 'bubble' && !gates.speechBubbles) return false;
      return true;
    case 'sound':
      return gates.sounds;
    case 'invite':
      if (!gates.invitesEnabled) return false;
      if (now < b.invitePausedUntil) return false;
      return true;
  }
}

export function can(b: BudgetState, kind: BudgetKind, gates: Gates, now: number): boolean {
  if (!gateAllows(b, kind, gates, now)) return false;
  return refill(b, now).tokens[kind] >= 1 - EPS;
}

/** Take one token. Throws on underflow so tests catch misuse. */
export function spend(b: BudgetState, kind: BudgetKind, now: number): BudgetState {
  const r = refill(b, now);
  if (r.tokens[kind] < 1 - EPS) throw new Error(`budget underflow: ${kind}`);
  return { ...r, tokens: { ...r.tokens, [kind]: Math.max(0, r.tokens[kind] - 1) } };
}

/** A declined breathe-with-me invite. Three in a row pause invites for 7 days. */
export function recordInviteDecline(b: BudgetState, now: number): BudgetState {
  const declines = b.declines + 1;
  const invitePausedUntil = declines >= INVITE_DECLINES_TO_PAUSE ? Math.max(b.invitePausedUntil, now + INVITE_PAUSE_MS) : b.invitePausedUntil;
  return { ...b, declines, invitePausedUntil };
}

/** An accepted invite resets the decline streak. */
export function recordInviteAccept(b: BudgetState): BudgetState {
  return { ...b, declines: 0 };
}

/** Distress path: everything unprompted is off until `untilMs`. */
export function silence(b: BudgetState, untilMs: number): BudgetState {
  return { ...b, silentUntil: Math.max(b.silentUntil, untilMs) };
}

/** True when `localMinutes` (since local midnight) falls inside the window; handles wrap past midnight. */
export function inQuietHours(qh: QuietHours, localMinutes: number): boolean {
  if (!qh.enabled) return false;
  const start = parseHHMM(qh.start);
  const end = parseHHMM(qh.end);
  if (start === null || end === null || start === end) return false;
  const m = ((localMinutes % 1440) + 1440) % 1440;
  if (start < end) return m >= start && m < end;
  return m >= start || m < end;
}
