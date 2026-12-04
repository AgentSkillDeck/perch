/**
 * Activity classes from powerMonitor idle time (BEHAVIOUR_SPEC §8.1) and the
 * return-greeting decision (§8.4). Pure.
 */
import { localDay, localHour } from './clock.js';
import { isMorningHour } from '../first-hello.js';

export type Activity = 'active' | 'present' | 'away';

export interface ActivityState {
  activity: Activity;
  /** ms epoch of the last known user input */
  lastInputAt: number;
  /** ms epoch when the user became `away`; null while not away */
  awaySince: number | null;
}

/** idleSec below this is `active`. */
export const ACTIVE_IDLE_SEC = 3;
/** `active` holds this long after the last input (hysteresis). */
export const ACTIVE_HOLD_MS = 10_000;
/** idleSec above this is `away`. */
export const AWAY_IDLE_SEC = 120;
/** An absence longer than this earns a greeting on return. */
export const GREETING_AWAY_MS = 30 * 60_000;
/** At most one welcomeBack per this. */
export const WELCOME_BACK_GAP_MS = 2 * 3_600_000;
/** The morning greeting only counts from 04:00 up to noon (src/shared/first-hello.ts). */
export { MORNING_FROM_HOUR } from '../first-hello.js';

export function defaultActivity(now: number): ActivityState {
  return { activity: 'active', lastInputAt: now, awaySince: null };
}

/**
 * Classify from powerMonitor's idle seconds. `active` holds 10 s after the
 * last input, so a pause between keystrokes does not flip the class.
 */
export function classifyActivity(prev: ActivityState, idleSec: number, now: number): ActivityState {
  const idle = Number.isFinite(idleSec) && idleSec > 0 ? idleSec : 0;
  const lastInputAt = Math.max(prev.lastInputAt, now - idle * 1000);
  let activity: Activity;
  if (idle < ACTIVE_IDLE_SEC || now - lastInputAt < ACTIVE_HOLD_MS) activity = 'active';
  else if (idle <= AWAY_IDLE_SEC) activity = 'present';
  else activity = 'away';
  let awaySince = prev.awaySince;
  if (activity === 'away') awaySince = awaySince ?? now - idle * 1000;
  else awaySince = null;
  return { activity, lastInputAt, awaySince };
}

export type ReturnGreeting = 'morning' | 'welcomeBack' | 'wake' | null;

export interface ReturnCtx {
  /** the pet was asleep (hard sleep or nap) when the user came back */
  asleep: boolean;
  /** local day (YYYY-MM-DD) the last `morning` greeting played, or null */
  lastMorningDay: string | null;
  /** ms epoch of the last `welcomeBack`, 0 if never */
  lastWelcomeBackAt: number;
}

/**
 * §8.4: when `away` (or asleep) changes to `active`, greet after > 30 min away
 * (`morning` on the first return of the local day between 04:00 and noon, else
 * `welcomeBack`, at most one per 2 h); otherwise, if asleep, a silent `wake`.
 */
export function returnGreeting(prev: ActivityState, next: ActivityState, now: number, ctx: ReturnCtx): ReturnGreeting {
  if (next.activity !== 'active') return null;
  const returned = prev.activity === 'away' || ctx.asleep;
  if (!returned) return null;
  const awayFor = prev.awaySince !== null ? now - prev.awaySince : 0;
  if (awayFor > GREETING_AWAY_MS) {
    const today = localDay(now);
    if (isMorningHour(localHour(now)) && ctx.lastMorningDay !== today) return 'morning';
    if (now - ctx.lastWelcomeBackAt >= WELCOME_BACK_GAP_MS) return 'welcomeBack';
  }
  return ctx.asleep ? 'wake' : null;
}
