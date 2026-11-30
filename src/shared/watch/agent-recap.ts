/**
 * Agent recap (pure). Accumulates "working" time per agent per local day from
 * periodic session snapshots and decides when to say the recap: when every
 * agent has been done for QUIET_AFTER_MS, or at the end of the (local) day.
 * The daily totals are tiny and the host persists them as JSON in userData.
 */
import { localDay } from '../behaviour/clock.js';
import { formatDuration } from './session.js';
import type { AgentSession } from './types.js';

export const QUIET_AFTER_MS = 30 * 60_000;
/** Recaps under this are not worth a bubble. */
export const MIN_RECAP_MS = 10 * 60_000;
/** End-of-day recap fires at or after this local hour (if not already said). */
export const END_OF_DAY_HOUR = 18;

export interface DailyAgentStats {
  version: 1;
  day: string;
  /** working ms per agent name */
  workingMs: Record<string, number>;
  /** number of distinct sessions seen (by pid) */
  sessions: number;
  recapSaidAt: number;
}

export interface RecapState {
  stats: DailyAgentStats;
  /** last snapshot time, for integrating working time */
  lastSampleAt: number;
  /** when the last "working" session was seen, 0 if never today */
  lastWorkingAt: number;
  seenPids: number[];
}

export function emptyStats(day: string): DailyAgentStats {
  return { version: 1, day, workingMs: {}, sessions: 0, recapSaidAt: 0 };
}

export function defaultRecap(now: number, saved: DailyAgentStats | null = null): RecapState {
  const day = localDay(now);
  const stats = saved && saved.day === day ? saved : emptyStats(day);
  return { stats, lastSampleAt: now, lastWorkingAt: 0, seenPids: [] };
}

export function sanitizeDailyStats(raw: unknown): DailyAgentStats | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const r = raw as Record<string, unknown>;
  if (r.version !== 1 || typeof r.day !== 'string') return null;
  const workingMs: Record<string, number> = {};
  if (typeof r.workingMs === 'object' && r.workingMs !== null) {
    for (const [k, v] of Object.entries(r.workingMs as Record<string, unknown>)) if (typeof v === 'number' && Number.isFinite(v) && v >= 0) workingMs[k.slice(0, 40)] = v;
  }
  return { version: 1, day: r.day, workingMs, sessions: typeof r.sessions === 'number' ? r.sessions : 0, recapSaidAt: typeof r.recapSaidAt === 'number' ? r.recapSaidAt : 0 };
}

export function totalWorkingMs(stats: DailyAgentStats): number {
  return Object.values(stats.workingMs).reduce((a, b) => a + b, 0);
}

/** The agent with the most time today, for "you and Claude Code worked…". */
export function topAgent(stats: DailyAgentStats): string | null {
  let best: string | null = null;
  let bestMs = 0;
  for (const [k, v] of Object.entries(stats.workingMs)) if (v > bestMs) (best = k), (bestMs = v);
  return best;
}

export interface RecapStep {
  state: RecapState;
  recap: { text: string; totalMs: number } | null;
}

/** Feed a snapshot of agent sessions (poll every ~60 s). */
export function stepRecap(prev: RecapState, sessions: AgentSession[], now: number, localHour: number): RecapStep {
  let state: RecapState = { ...prev, stats: { ...prev.stats, workingMs: { ...prev.stats.workingMs } }, seenPids: [...prev.seenPids] };
  const day = localDay(now);
  // Day rollover: a pending recap for yesterday is said once, then stats reset.
  let recap: RecapStep['recap'] = null;
  if (state.stats.day !== day) {
    if (!state.stats.recapSaidAt && totalWorkingMs(state.stats) >= MIN_RECAP_MS) recap = buildRecap(state.stats, 'yesterday');
    state = { stats: emptyStats(day), lastSampleAt: now, lastWorkingAt: 0, seenPids: [] };
    return { state, recap };
  }

  const dt = Math.max(0, Math.min(now - prev.lastSampleAt, 5 * 60_000));
  const working = sessions.filter((s) => s.activity === 'working');
  const byAgent = new Set(working.map((s) => s.agent));
  for (const a of byAgent) state.stats.workingMs[a] = (state.stats.workingMs[a] ?? 0) + dt;
  for (const s of sessions) if (!state.seenPids.includes(s.pid)) (state.seenPids.push(s.pid), (state.stats.sessions += 1));
  if (working.length > 0) state.lastWorkingAt = now;
  state.lastSampleAt = now;

  const total = totalWorkingMs(state.stats);
  const eligible = total >= MIN_RECAP_MS && !state.stats.recapSaidAt;
  if (eligible) {
    const allQuiet = working.length === 0 && state.lastWorkingAt > 0 && now - state.lastWorkingAt >= QUIET_AFTER_MS;
    const endOfDay = localHour >= END_OF_DAY_HOUR && working.length === 0;
    if (allQuiet || endOfDay) {
      recap = buildRecap(state.stats, 'today');
      state.stats.recapSaidAt = now;
    }
  }
  return { state, recap };
}

export function buildRecap(stats: DailyAgentStats, when: 'today' | 'yesterday'): { text: string; totalMs: number } {
  const totalMs = totalWorkingMs(stats);
  const top = topAgent(stats) ?? 'your agents';
  const others = Object.keys(stats.workingMs).length - 1;
  const who = others > 0 ? `${top} (+${others} more)` : top;
  return { text: `you and ${who} worked for ${formatDuration(totalMs)} ${when} 🎉`, totalMs };
}
