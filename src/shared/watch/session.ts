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
export function stepSession(prev: SessionState, idleSec: number, now: number): { state: SessionState; nudge: boolean } {
  if (idleSec >= BREAK_IDLE_SEC) return { state: { startedAt: now - idleSec * 1000 + idleSec * 1000, lastNudgeAt: prev.lastNudgeAt }, nudge: false };
  const elapsed = now - prev.startedAt;
  if (elapsed >= LONG_SESSION_MS && now - prev.lastNudgeAt >= RENUDGE_MS) {
    return { state: { startedAt: now, lastNudgeAt: now }, nudge: true };
  }
  return { state: prev, nudge: false };
}

export function formatDuration(ms: number): string {
  const totalMin = Math.max(0, Math.round(ms / 60_000));
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  if (h === 0) return `${m}m`;
  return `${h}h ${String(m).padStart(2, '0')}m`;
}
