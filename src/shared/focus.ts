/**
 * Focus with your pet (work-along sessions). Pure: no Electron, no timers, an injected clock and idle reading, so
 * every rule here is unit-tested (tests/focus.test.ts). Main's FocusKeeper (src/main/focus.ts) owns the one copy,
 * saves it to `focus.json` in userData and calls `tickFocus` about every 15 s, only while a session runs.
 *
 * A session is a focus phase (25, 50 or a custom 5–120 minutes), then a short break. Focus time is counted from
 * timestamps (`workedMs` only ever grows by the time between two ticks), never by counting ticks down, and:
 * - time away does not count: once the system has been idle for AWAY_IDLE_SEC, the session pauses and the idle time
 *   it already counted is taken back (the user left at `now - idle`, not when it was noticed)
 * - sleep, a locked screen or a quit does not count: a gap between two ticks longer than FOCUS_GAP_MS is not
 *   credited, and the keeper ticks with `locked` while the screen is locked
 * - a clock that jumps backwards credits nothing
 * The break runs on the wall clock (walking away is the point of a break).
 *
 * The finished-session API for later features (a collection album, the care loop) is `FocusData`:
 * - `treats`: unspent focus treats. One per finished focus phase; `spendTreat` uses one (the popover's
 *   "Give a focus treat" feeds the pet its favourite through the normal care path).
 * - `treatsEarned`: every focus treat ever earned (never goes down), for an album or milestones.
 * - `sessions`: finished focus phases; `focusDays` + `lastFocusDay`: the gentle streak (below).
 * - `today`: sessions and focus minutes for the local day.
 *
 * The streak is Finch-style: `focusDays` counts the local days with at least one finished session. A day without
 * focus pauses it; nothing is ever lost, reset or "broken", and no copy may say so.
 */
import { localDayKey } from './day-stats.js';
import { AWAY_IDLE_SEC } from './behaviour/activity.js';

export const FOCUS_PRESETS = [25, 50] as const;
export const FOCUS_MIN_MINUTES = 5;
export const FOCUS_MAX_MINUTES = 120;
/** The system idle time (s) at which a focus session pauses: the same "away" as the pet's own activity classes. */
export const FOCUS_AWAY_SEC = AWAY_IDLE_SEC;
/** How often the keeper ticks while a session runs. */
export const FOCUS_TICK_MS = 15_000;
/** A gap between two ticks longer than this (sleep, a quit, a stalled process) is not counted as focus. */
export const FOCUS_GAP_MS = 90_000;
export const TODO_MAX = 3;
export const TODO_TEXT_MAX = 80;
/** How long a finished session's cheer may wait for the user to stop typing before it is dropped. */
export const CHEER_WAIT_MS = 10 * 60_000;

export type FocusPhase = 'focus' | 'break';

export interface FocusSession {
  phase: FocusPhase;
  /** the focus length the user picked (minutes); the break length follows from it */
  minutes: number;
  /** this phase's length, ms */
  plannedMs: number;
  /** focus phase: time counted so far, ms (break: unused, 0) */
  workedMs: number;
  /** ms epoch this phase started */
  startedAt: number;
  /** ms epoch of the last tick */
  lastAt: number;
  /** the user is away (idle, locked or asleep): the focus clock is paused */
  away: boolean;
}

export interface FocusTodo {
  text: string;
  done: boolean;
}

export interface FocusData {
  session: FocusSession | null;
  /** up to TODO_MAX lines; empty text = an empty line */
  todos: FocusTodo[];
  treats: number;
  treatsEarned: number;
  sessions: number;
  focusDays: number;
  lastFocusDay: string | null;
  today: { day: string; sessions: number; minutes: number };
}

export type FocusEvent = 'focusDone' | 'breakDone' | null;

export function emptyFocus(now: number): FocusData {
  return { session: null, todos: [], treats: 0, treatsEarned: 0, sessions: 0, focusDays: 0, lastFocusDay: null, today: { day: localDayKey(now), sessions: 0, minutes: 0 } };
}

/** A focus length from untrusted input, or null. Whole minutes, FOCUS_MIN_MINUTES..FOCUS_MAX_MINUTES. */
export function clampMinutes(v: unknown): number | null {
  if (typeof v !== 'number' || !Number.isFinite(v)) return null;
  return Math.min(FOCUS_MAX_MINUTES, Math.max(FOCUS_MIN_MINUTES, Math.round(v)));
}

/** The break after a focus phase: 5 min after 25, 10 after 50, else a fifth of it, 3..15 min. */
export function breakMinutes(focusMinutes: number): number {
  if (focusMinutes === 25) return 5;
  if (focusMinutes === 50) return 10;
  return Math.min(15, Math.max(3, Math.round(focusMinutes / 5)));
}

function rollToday(d: FocusData, now: number): FocusData {
  const day = localDayKey(now);
  return d.today.day === day ? d : { ...d, today: { day, sessions: 0, minutes: 0 } };
}

/** Start a focus phase (replaces any running session or break). */
export function startFocus(d: FocusData, minutes: number, now: number): FocusData {
  const m = clampMinutes(minutes) ?? FOCUS_PRESETS[0];
  return { ...d, session: { phase: 'focus', minutes: m, plannedMs: m * 60_000, workedMs: 0, startedAt: now, lastAt: now, away: false } };
}

/** Stop whatever runs. A stopped focus phase earns nothing, and that is fine. */
export function stopFocus(d: FocusData): FocusData {
  return d.session ? { ...d, session: null } : d;
}

export interface TickInput {
  now: number;
  /** powerMonitor.getSystemIdleTime(), seconds */
  idleSec: number;
  /** the screen is locked or the system is going to sleep */
  locked?: boolean;
}

/**
 * Advance the running session. Returns the new data and what just finished: 'focusDone' (a treat was given and the
 * break started) or 'breakDone' (the session is over).
 */
export function tickFocus(d0: FocusData, t: TickInput): { data: FocusData; event: FocusEvent } {
  const d = rollToday(d0, t.now);
  const s = d.session;
  if (!s) return { data: d, event: null };
  if (s.phase === 'break') {
    const startedAt = Math.min(s.startedAt, t.now); // a clock set back never makes the break longer than planned
    if (t.now - startedAt >= s.plannedMs) return { data: { ...d, session: null }, event: 'breakDone' };
    return { data: { ...d, session: { ...s, startedAt, lastAt: t.now } }, event: null };
  }
  const idleMs = Number.isFinite(t.idleSec) && t.idleSec > 0 ? t.idleSec * 1000 : 0;
  const raw = t.now - s.lastAt;
  // a backwards clock or a long gap (sleep, quit) is not focus
  const dt = raw > 0 && raw <= FOCUS_GAP_MS ? raw : 0;
  let worked = s.workedMs;
  let away = s.away;
  if (t.locked) {
    away = true;
  } else if (idleMs >= FOCUS_AWAY_SEC * 1000) {
    if (!away) {
      // just noticed: the user left `idleMs` ago, and everything since then but this tick was counted
      worked = Math.max(0, worked - Math.max(0, idleMs - dt));
      away = true;
    }
  } else if (away) {
    // back: only the part of this tick since the last input counts
    worked += Math.min(dt, idleMs);
    away = false;
  } else {
    worked += dt;
  }
  if (worked >= s.plannedMs) {
    const day = localDayKey(t.now);
    const firstToday = d.lastFocusDay !== day;
    const brk = breakMinutes(s.minutes) * 60_000;
    return {
      data: {
        ...d,
        session: { phase: 'break', minutes: s.minutes, plannedMs: brk, workedMs: 0, startedAt: t.now, lastAt: t.now, away: false },
        treats: d.treats + 1,
        treatsEarned: d.treatsEarned + 1,
        sessions: d.sessions + 1,
        focusDays: d.focusDays + (firstToday ? 1 : 0),
        lastFocusDay: day,
        today: { day, sessions: d.today.sessions + 1, minutes: d.today.minutes + s.minutes },
      },
      event: 'focusDone',
    };
  }
  return { data: { ...d, session: { ...s, workedMs: worked, lastAt: t.now, away } }, event: null };
}

/** ms left in the current phase (0 with no session). */
export function remainingMs(s: FocusSession | null, now: number): number {
  if (!s) return 0;
  if (s.phase === 'break') return Math.max(0, s.plannedMs - (now - Math.min(s.startedAt, now)));
  return Math.max(0, s.plannedMs - s.workedMs);
}

/** When the next tick is worth having: the phase's end if it is sooner than a regular tick. */
export function nextTickMs(s: FocusSession | null, now: number): number | null {
  if (!s) return null;
  if (s.away && s.phase === 'focus') return FOCUS_TICK_MS;
  return Math.max(1000, Math.min(FOCUS_TICK_MS, remainingMs(s, now) + 250));
}

/** Spend one focus treat. ok is false when there is none. */
export function spendTreat(d: FocusData): { data: FocusData; ok: boolean } {
  if (d.treats <= 0) return { data: d, ok: false };
  return { data: { ...d, treats: d.treats - 1 }, ok: true };
}

/** Control characters out, whitespace folded, capped at TODO_TEXT_MAX. */
export function cleanTodoText(v: unknown): string | null {
  if (typeof v !== 'string') return null;
  // eslint-disable-next-line no-control-regex
  return v.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, TODO_TEXT_MAX);
}

function padTodos(todos: FocusTodo[]): FocusTodo[] {
  const out = todos.slice(0, TODO_MAX).map((t) => ({ ...t }));
  while (out.length < TODO_MAX) out.push({ text: '', done: false });
  return out;
}

/** Trailing empty lines dropped, so an untouched list saves as []. */
function trimTodos(todos: FocusTodo[]): FocusTodo[] {
  const out = [...todos];
  while (out.length && !out[out.length - 1].text) out.pop();
  return out;
}

/** Write line `index` (0..TODO_MAX-1). New text un-ticks the line; empty text clears it. */
export function setTodo(d: FocusData, index: number, text: string): FocusData {
  if (!Number.isInteger(index) || index < 0 || index >= TODO_MAX) return d;
  const clean = cleanTodoText(text) ?? '';
  const todos = padTodos(d.todos);
  if (todos[index].text === clean) return d;
  todos[index] = { text: clean, done: false };
  return { ...d, todos: trimTodos(todos) };
}

/** Tick or un-tick line `index`. `ticked` is true only when an unticked line with text was just ticked off. */
export function toggleTodo(d: FocusData, index: number): { data: FocusData; ticked: boolean } {
  if (!Number.isInteger(index) || index < 0 || index >= TODO_MAX) return { data: d, ticked: false };
  const todos = padTodos(d.todos);
  const t = todos[index];
  if (!t.text) return { data: d, ticked: false };
  todos[index] = { ...t, done: !t.done };
  return { data: { ...d, todos: trimTodos(todos) }, ticked: !t.done };
}

/** Clear the ticked lines (the "Clear done" link). */
export function clearDone(d: FocusData): FocusData {
  return { ...d, todos: trimTodos(padTodos(d.todos).map((t) => (t.done ? { text: '', done: false } : t))) };
}

const nat = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.floor(v) : 0);
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

/** Untrusted focus.json to FocusData. Junk fields become defaults; a bad session is dropped. */
export function parseFocus(raw: unknown, now: number): FocusData {
  const base = emptyFocus(now);
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return base;
  const r = raw as Record<string, unknown>;
  const todos: FocusTodo[] = Array.isArray(r.todos)
    ? r.todos.slice(0, TODO_MAX).map((t) => {
        const o = (typeof t === 'object' && t !== null ? t : {}) as Record<string, unknown>;
        const text = cleanTodoText(o.text) ?? '';
        return { text, done: !!text && o.done === true };
      })
    : [];
  const lastFocusDay = typeof r.lastFocusDay === 'string' && DAY_RE.test(r.lastFocusDay) ? r.lastFocusDay : null;
  const t = (typeof r.today === 'object' && r.today !== null ? r.today : {}) as Record<string, unknown>;
  const today = t.day === base.today.day ? { day: base.today.day, sessions: nat(t.sessions), minutes: nat(t.minutes) } : base.today;
  return {
    session: parseSession(r.session, now),
    todos: trimTodos(todos),
    treats: nat(r.treats),
    treatsEarned: Math.max(nat(r.treatsEarned), nat(r.treats)),
    sessions: nat(r.sessions),
    focusDays: nat(r.focusDays),
    lastFocusDay,
    today,
  };
}

function parseSession(raw: unknown, now: number): FocusSession | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const r = raw as Record<string, unknown>;
  if (r.phase !== 'focus' && r.phase !== 'break') return null;
  const minutes = clampMinutes(r.minutes);
  if (minutes === null) return null;
  const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
  const startedAt = num(r.startedAt);
  const lastAt = num(r.lastAt);
  if (startedAt === null || lastAt === null || startedAt > now + FOCUS_GAP_MS) return null;
  const plannedMs = r.phase === 'focus' ? minutes * 60_000 : breakMinutes(minutes) * 60_000;
  const workedMs = r.phase === 'focus' ? Math.min(plannedMs, Math.max(0, num(r.workedMs) ?? 0)) : 0;
  return { phase: r.phase, minutes, plannedMs, workedMs, startedAt, lastAt, away: r.away === true };
}

// ---------------------------------------------------------------------------------------------------------------
// What the popover shows, and the pet's few words
// ---------------------------------------------------------------------------------------------------------------

export interface FocusView {
  /** null = no session */
  session: { phase: FocusPhase; minutes: number; leftMin: number; endsAt: number; away: boolean } | null;
  todos: FocusTodo[];
  treats: number;
  focusDays: number;
  today: { sessions: number; minutes: number };
  /** one quiet line under the buttons ('' = none) */
  note: string;
}

export function focusView(d0: FocusData, now: number): FocusView {
  const d = rollToday(d0, now);
  const s = d.session;
  const left = remainingMs(s, now);
  return {
    session: s ? { phase: s.phase, minutes: s.minutes, leftMin: Math.ceil(left / 60_000), endsAt: now + left, away: s.away } : null,
    todos: padTodos(d.todos),
    treats: d.treats,
    focusDays: d.focusDays,
    today: { sessions: d.today.sessions, minutes: d.today.minutes },
    note: streakNote(d.focusDays, d.today.sessions),
  };
}

/** The gentle streak line: counts what happened, never what did not. */
export function streakNote(focusDays: number, todaySessions: number): string {
  if (focusDays <= 0) return '';
  const days = focusDays === 1 ? '1 focus day together' : `${focusDays} focus days together`;
  if (todaySessions <= 0) return `${days} 🌱`;
  return `${days} · ${todaySessions} today 🌱`;
}

/** The status header while a session runs: title and caption. */
export function focusStatus(name: string, s: FocusView['session'], fmt: (ms: number) => string): { title: string; caption: string } | null {
  if (!s) return null;
  if (s.phase === 'break') return { title: `Break time with ${name} ☕`, caption: `Stretch, sip, look away. Back at ${fmt(s.endsAt)}.` };
  if (s.away) return { title: `${name} is keeping your place 📖`, caption: 'Paused while you are away.' };
  return { title: `${name} is working alongside you 📖`, caption: `Focus until about ${fmt(s.endsAt)}. Quiet till then.` };
}

const CHEERS = ['Nice work! That was a good one.', 'Done! Have a stretch.', 'We did it! Break time.', 'Lovely focus. Treat earned!', 'All done. Proud of you.'];

/** The one end-of-session line. */
export function cheerLine(rng: () => number = Math.random): string {
  return CHEERS[Math.floor(rng() * CHEERS.length) % CHEERS.length];
}
