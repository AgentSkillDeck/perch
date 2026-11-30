/**
 * "Shy in meetings" state machine (pure). While the camera is on or a screen
 * share is likely, the pet hides (walks off-screen; no sounds, no bubbles) and
 * comes back `RETURN_DELAY_MS` after the trigger clears, so a brief camera
 * toggle does not make it bounce in and out.
 */

export type ShyPhase = 'visible' | 'hiding' | 'returning';

export interface ShyState {
  phase: ShyPhase;
  reason: 'camera' | 'screenShare' | null;
  /** when the trigger cleared; return is due at + RETURN_DELAY_MS */
  clearedAt: number | null;
}

export interface ShyInputs {
  enabled: boolean;
  cameraOn: boolean;
  screenShareLikely: boolean;
}

export const RETURN_DELAY_MS = 20_000;

export function defaultShy(): ShyState {
  return { phase: 'visible', reason: null, clearedAt: null };
}

export type ShyTransition = { hide: true; reason: 'camera' | 'screenShare' } | { show: true } | null;

export function stepShy(prev: ShyState, input: ShyInputs, now: number): { state: ShyState; transition: ShyTransition } {
  const trigger: 'camera' | 'screenShare' | null = !input.enabled ? null : input.screenShareLikely ? 'screenShare' : input.cameraOn ? 'camera' : null;

  if (trigger) {
    if (prev.phase === 'hiding') return { state: { ...prev, reason: prev.reason ?? trigger, clearedAt: null }, transition: null };
    // visible or returning → hide (returning cancels the pending comeback)
    const transition: ShyTransition = prev.phase === 'visible' ? { hide: true, reason: trigger } : null;
    return { state: { phase: 'hiding', reason: trigger, clearedAt: null }, transition };
  }

  if (prev.phase === 'visible') return { state: prev, transition: null };
  if (prev.phase === 'hiding') {
    // Setting switched off while hidden: come back right away.
    if (!input.enabled) return { state: defaultShy(), transition: { show: true } };
    return { state: { ...prev, phase: 'returning', clearedAt: now }, transition: null };
  }
  // returning
  const since = prev.clearedAt ?? now;
  if (!input.enabled || now - since >= RETURN_DELAY_MS) return { state: defaultShy(), transition: { show: true } };
  return { state: prev, transition: null };
}

/** True while the pet must be hidden and silent. */
export function isShy(s: ShyState): boolean {
  return s.phase !== 'visible';
}
