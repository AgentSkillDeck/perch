/**
 * Today's numbers for the Den's Home pane: taps, treats, tricks, breaths and the time spent watching a coding agent
 * work. Reset at local midnight. Pure.
 */
import type { DayStats } from './popover.js';

export type StatKind = 'tap' | 'treat' | 'trick' | 'breath';

export function localDayKey(ms: number): string {
  const d = new Date(ms);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

export function emptyStats(day: string): DayStats {
  return { day, taps: 0, treats: 0, tricks: 0, breaths: 0, agentMs: 0 };
}

/** The stats for `now`'s day: the same object's numbers if it is still that day, else a fresh day. */
export function rollStats(s: DayStats, now: number): DayStats {
  const day = localDayKey(now);
  return s.day === day ? s : emptyStats(day);
}

export function bumpStat(s: DayStats, kind: StatKind, now: number): DayStats {
  const cur = rollStats(s, now);
  const key = ({ tap: 'taps', treat: 'treats', trick: 'tricks', breath: 'breaths' } as const)[kind];
  return { ...cur, [key]: cur[key] + 1 };
}

export function addAgentTime(s: DayStats, ms: number, now: number): DayStats {
  const cur = rollStats(s, now);
  if (!Number.isFinite(ms) || ms <= 0) return cur;
  // a span that started yesterday only counts its part after midnight
  const midnight = new Date(now);
  midnight.setHours(0, 0, 0, 0);
  const counted = Math.min(ms, now - midnight.getTime());
  return { ...cur, agentMs: cur.agentMs + Math.max(0, counted) };
}

/** Untrusted file contents to stats; junk gives a fresh day. */
export function parseStats(raw: unknown, now: number): DayStats {
  const day = localDayKey(now);
  if (typeof raw !== 'object' || raw === null) return emptyStats(day);
  const r = raw as Record<string, unknown>;
  if (r.day !== day) return emptyStats(day);
  const n = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.floor(v) : 0);
  return { day, taps: n(r.taps), treats: n(r.treats), tricks: n(r.tricks), breaths: n(r.breaths), agentMs: n(r.agentMs) };
}

/**
 * The same, short enough for a Home stat tile's big number (about 7 characters fit): "<1m", "12m", "1h 5m",
 * "12h 59m", "0m". The tile keeps formatWatched's wording as its tooltip.
 */
export function formatWatchedShort(ms: number): string {
  const min = Math.floor(ms / 60_000);
  if (min < 1) return ms > 0 ? '<1m' : '0m';
  const h = Math.floor(min / 60);
  if (!h) return `${min}m`;
  return min % 60 ? `${h}h ${min % 60}m` : `${h}h`;
}

/** "1 h 5 min", "12 min", "under a minute" */
export function formatWatched(ms: number): string {
  const min = Math.floor(ms / 60_000);
  if (min < 1) return ms > 0 ? 'under a minute' : '0 min';
  const h = Math.floor(min / 60);
  return h ? `${h} h ${min % 60} min` : `${min} min`;
}
