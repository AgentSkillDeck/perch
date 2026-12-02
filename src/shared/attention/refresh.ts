/**
 * Refresh moments: break reminders (design/attention/SPEC.md §3). Pure, fed by the existing idle poll.
 *
 * A session is continuous activity: idle ≥ 5 min is a real break and restarts it. After the interval (default
 * 50 min, `stretchIntervalMinutes`) a break is due; it is offered at the next pause (`present`, never while typing)
 * when the interrupt gates are open and a `bubble` token is free. One suggestion, two buttons. Declines double the next
 * interval (cap 4 h); an accept resets it. An offer nobody answers in 60 s is not a decline: it retries once after
 * 15 min.
 */
import type { Activity } from '../behaviour/activity.js';
import { can, spend, type BudgetState, type Gates } from '../behaviour/budget.js';
import { ATTENTION } from './generated.js';
import type { PlayTrigger } from './lines.js';
import type { RefreshKindId } from './types.js';

const R = ATTENTION.refresh;
export const REFRESH_KINDS: readonly RefreshKindId[] = R.kinds.map((k) => k.id);

export interface RefreshOffer {
  kind: RefreshKindId;
  shownAt: number;
  expiresAt: number;
  /** this offer is the one retry of an ignored one */
  retry: boolean;
}

export interface RefreshState {
  sessionStart: number;
  declines: number;
  offer: RefreshOffer | null;
  /** an ignored offer comes back once at this time */
  retryAt: number | null;
  retryKind: RefreshKindId | null;
  lastOffered: Partial<Record<RefreshKindId, number>>;
}

export function initialRefresh(now: number): RefreshState {
  return { sessionStart: now, declines: 0, offer: null, retryAt: null, retryKind: null, lastOffered: {} };
}

export interface RefreshInput {
  now: number;
  idleSec: number;
  /** effectiveBreakReminders(settings) */
  enabled: boolean;
  /** stretchIntervalMinutes */
  intervalMin: number;
  /** mayInterrupt(): DND, quiet hours, shy, meeting, fullscreen, paused all closed */
  gatesOpen: boolean;
  activity: Activity;
  budget: BudgetState;
  budgetGates: Gates;
  petAsleep: boolean;
}

export type RefreshEvent =
  | { type: 'offer'; offer: RefreshOffer; line: PlayTrigger; button: string; declineButton: string }
  | { type: 'expired'; kind: RefreshKindId };

export interface RefreshResult {
  state: RefreshState;
  budget: BudgetState;
  events: RefreshEvent[];
}

const LINE: Record<RefreshKindId, PlayTrigger> = { stretch: 'refreshStretch', breathe: 'refreshBreathe', play: 'refreshPlay', water: 'refreshWater' };

/** The interval in force: base × 2^declines, capped at 4 h. */
export function intervalMs(intervalMin: number, declines: number): number {
  const base = Math.max(5, intervalMin || R.defaultIntervalMin) * 60_000;
  return Math.min(R.maxIntervalMs, base * Math.pow(R.declineMul, Math.max(0, declines)));
}

/** Least-recently-offered kind; no play while the pet sleeps; no water within 2 h of the last water. */
export function pickKind(s: RefreshState, now: number, petAsleep: boolean): RefreshKindId {
  const options = REFRESH_KINDS.filter((k) => !(k === 'play' && petAsleep) && !(k === 'water' && now - (s.lastOffered.water ?? -Infinity) < R.waterRepeatMs));
  const pool = options.length ? options : (['breathe'] as RefreshKindId[]);
  return [...pool].sort((a, b) => (s.lastOffered[a] ?? 0) - (s.lastOffered[b] ?? 0))[0];
}

export function stepRefresh(s: RefreshState, inp: RefreshInput): RefreshResult {
  const now = inp.now;
  let budget = inp.budget;
  const events: RefreshEvent[] = [];
  const out = (state: RefreshState): RefreshResult => ({ state, budget, events });

  if (!inp.enabled) return out({ ...s, sessionStart: now, offer: null, retryAt: null, retryKind: null });

  // an open offer: expire it after 60 s (ignored is not a decline; retry once)
  if (s.offer) {
    if (now < s.offer.expiresAt) return out(s);
    events.push({ type: 'expired', kind: s.offer.kind });
    if (s.offer.retry) return out({ ...s, offer: null, retryAt: null, retryKind: null, sessionStart: now });
    return out({ ...s, offer: null, retryAt: now + R.ignoredRetryMs, retryKind: s.offer.kind });
  }

  // a real break restarts the session (and drops a pending retry)
  if (inp.idleSec >= R.breakIdleSec) return out({ ...s, sessionStart: now, retryAt: null, retryKind: null });

  const retryDue = s.retryAt !== null && now >= s.retryAt;
  const due = retryDue || (s.retryAt === null && now - s.sessionStart >= intervalMs(inp.intervalMin, s.declines));
  if (!due) return out(s);
  // offered only at a pause, with the gates open and a bubble token free
  if (!inp.gatesOpen || inp.activity !== 'present' || !can(budget, 'bubble', inp.budgetGates, now)) return out(s);
  budget = spend(budget, 'bubble', now);
  const kind = retryDue && s.retryKind ? s.retryKind : pickKind(s, now, inp.petAsleep);
  const offer: RefreshOffer = { kind, shownAt: now, expiresAt: now + R.offerTtlMs, retry: retryDue };
  const def = R.kinds.find((k) => k.id === kind)!;
  events.push({ type: 'offer', offer, line: LINE[kind], button: def.button, declineButton: R.declineButton });
  return out({ ...s, offer, retryAt: null, lastOffered: { ...s.lastOffered, [kind]: now } });
}

/** One tap: accept plays the break and resets everything; "Not now" backs off. */
export function respondRefresh(s: RefreshState, answer: 'accept' | 'decline', now: number): { state: RefreshState; line: PlayTrigger | null; kind: RefreshKindId | null } {
  if (!s.offer) return { state: s, line: null, kind: null };
  const kind = s.offer.kind;
  if (answer === 'accept') return { state: { ...s, offer: null, declines: 0, sessionStart: now, retryAt: null, retryKind: null }, line: 'refreshAccept', kind };
  return { state: { ...s, offer: null, declines: s.declines + 1, sessionStart: now, retryAt: null, retryKind: null }, line: 'refreshDecline', kind };
}

/** What an accepted break does (the household maps it to a trick, an anim or a short game). */
export function refreshPlan(kind: RefreshKindId, reducedMotion: boolean): { anim?: string; trick?: string; game?: 'fetch'; durationMs: number } {
  const def = R.kinds.find((k) => k.id === kind)!;
  switch (kind) {
    case 'stretch':
      return { anim: reducedMotion ? def.reducedMotion ?? 'breathe' : def.anim ?? 'stretch', durationMs: R.stretchMs };
    case 'breathe':
      return { trick: def.trick ?? 'breathe', durationMs: 60_000 };
    case 'play':
      return { game: 'fetch', durationMs: R.playBurstMs };
    case 'water':
      return { anim: def.anim ?? 'happy', durationMs: 2500 };
  }
}
