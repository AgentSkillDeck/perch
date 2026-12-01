/**
 * "btw" scheduler (pure). Occasional, useful, never naggy:
 * - at most one btw per BTW_GAP_MS[frequency] (45 min normal, 2 h rare, never when off);
 * - never during DND, quiet hours, shy mode, or `active` (fast typing) activity;
 * - each kind has its own toggle;
 * - a candidate waits in the queue up to QUEUE_TTL_MS for a quiet moment, then is dropped
 *   (urgent ones, e.g. battery 10%, bypass the 45-min gap but still respect the gates);
 * - the host's interruption budget (`bubble` bucket) is the last gate (`gate()` in Watch).
 */
import type { Activity } from '../behaviour/activity.js';
import { BTW_GAP_MS, type WatchSettings } from './settings.js';
import type { BtwKind, PetMessage, WatchTrigger } from './types.js';

export interface BtwCandidate {
  kind: BtwKind;
  trigger: WatchTrigger;
  message: PetMessage;
  url?: string;
  /** bypasses the frequency gap (not the gates). Battery 10% and thermal critical. */
  urgent?: boolean;
  /** de-dupe key: a second candidate with the same key replaces the first */
  key: string;
  queuedAt: number;
  /** how long it may wait for a quiet moment; default QUEUE_TTL_MS (facts use FACT_TTL_MS) */
  ttlMs?: number;
}

export interface SchedulerState {
  lastBtwAt: number;
  queue: BtwCandidate[];
}

export interface SchedulerGates {
  dnd: boolean;
  quietHours: boolean;
  shy: boolean;
  activity: Activity;
  speechBubbles: boolean;
}

/** Useful btws (battery, session, recap, security) wait up to an hour for a quiet moment. */
export const QUEUE_TTL_MS = 60 * 60_000;
/** Fillers (facts, tips, time of day) are dropped sooner. */
export const FACT_TTL_MS = 15 * 60_000;
export const QUEUE_MAX = 6;

function ttlOf(c: BtwCandidate): number {
  return c.ttlMs ?? QUEUE_TTL_MS;
}

export function defaultScheduler(): SchedulerState {
  return { lastBtwAt: 0, queue: [] };
}

/** Add (or replace by key) a candidate. Disabled kinds are dropped on entry. */
export function enqueue(s: SchedulerState, c: BtwCandidate, settings: WatchSettings): SchedulerState {
  if (settings.btwFrequency === 'off' || !settings.btw[c.kind]) return s;
  const queue = s.queue.filter((q) => q.key !== c.key);
  queue.push(c);
  // Urgent first, then oldest first; bounded.
  queue.sort((a, b) => Number(Boolean(b.urgent)) - Number(Boolean(a.urgent)) || a.queuedAt - b.queuedAt);
  return { ...s, queue: queue.slice(0, QUEUE_MAX) };
}

export function gatesAllow(g: SchedulerGates): boolean {
  if (g.dnd || g.quietHours || g.shy) return false;
  if (!g.speechBubbles) return false;
  // 'active' = typing right now; 'away' = nobody watching.
  return g.activity === 'present';
}

/**
 * Pop the next btw that may be shown now, or null. Expired and disabled
 * entries are pruned either way. The caller then asks the host budget and,
 * on success, calls `markShown`.
 */
export function next(s: SchedulerState, settings: WatchSettings, gates: SchedulerGates, now: number): { state: SchedulerState; candidate: BtwCandidate | null } {
  const queue = s.queue.filter((q) => now - q.queuedAt <= ttlOf(q) && settings.btw[q.kind]);
  const pruned: SchedulerState = { ...s, queue };
  if (settings.btwFrequency === 'off' || queue.length === 0 || !gatesAllow(gates)) return { state: pruned, candidate: null };
  const gap = BTW_GAP_MS[settings.btwFrequency];
  const gapOk = now - s.lastBtwAt >= gap;
  const idx = queue.findIndex((q) => gapOk || q.urgent);
  if (idx < 0) return { state: pruned, candidate: null };
  const candidate = queue[idx];
  return { state: { ...pruned, queue: queue.filter((_, i) => i !== idx) }, candidate };
}

export function markShown(s: SchedulerState, now: number): SchedulerState {
  return { ...s, lastBtwAt: now };
}

/** The host budget refused: put it back at the front so it is retried next tick. */
export function requeue(s: SchedulerState, c: BtwCandidate): SchedulerState {
  return { ...s, queue: [c, ...s.queue.filter((q) => q.key !== c.key)] };
}
