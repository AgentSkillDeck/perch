/**
 * Long-session tracker (pure). Continuous activity = powerMonitor idle time
 * never exceeded BREAK_IDLE_SEC. After LONG_SESSION_MS, one nudge; the clock
 * restarts after a real break or after the nudge.
 */

export const LONG_SESSION_MS = 90 * 60_000;
/** Idle longer than this counts as a break and restarts the session clock. */
export const BREAK_IDLE_SEC = 5 * 60;
/** Don't nudge again sooner than this, even without a break. */
export const RENUDGE_MS = 90 * 60_000;

export interface SessionState {
  startedAt: number;
  lastNudgeAt: number;
}

export function defaultSession(now: number): SessionState {
  return { startedAt: now, lastNudgeAt: 0 };
}

/** Feed idle seconds; returns the state and whether a nudge is due now. */
export function stepSession(prev: SessionState, idleSec: number, now: number): { state: SessionState; nudge: boolean; lengthMs: number } {
  // a break: the session restarts now (review N11: the old expression reduced to `now`)
  if (idleSec >= BREAK_IDLE_SEC) return { state: { startedAt: now, lastNudgeAt: prev.lastNudgeAt }, nudge: false, lengthMs: 0 };
  const elapsed = now - prev.startedAt;
  if (elapsed >= LONG_SESSION_MS && now - prev.lastNudgeAt >= RENUDGE_MS) {
    // the nudge reports the length that triggered it (review L24); the count restarts for the next one
    return { state: { startedAt: now, lastNudgeAt: now }, nudge: true, lengthMs: elapsed };
  }
  return { state: prev, nudge: false, lengthMs: elapsed };
}

export function formatDuration(ms: number): string {
  const totalMin = Math.max(0, Math.round(ms / 60_000));
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  if (h === 0) return `${m}m`;
  return `${h}h ${String(m).padStart(2, '0')}m`;
}
