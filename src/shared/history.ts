/**
 * The daily history ("diary"): one compact record per local day of what you and the pets did together, kept in
 * userData/history.json for the Scrapbook and the "Year with <pet>" card. Counts and species ids only: no names,
 * no window titles, no folders, no text. Days older than about two years are pruned; the milestones (first day,
 * first trick, first food coma, first game) are kept forever because they are tiny. Pure.
 */
import { localDayKey } from './day-stats.js';

export const HISTORY_VERSION = 1;
/** days kept: two years and a day, so last year's anniversary week is always complete */
export const HISTORY_KEEP_DAYS = 731;
/** distinct trick ids kept per day (the rest are folded into `tricks` only) */
const MAX_TRICK_IDS = 24;
/** species ids kept per day (MAX_PETS is far below this) */
const MAX_SPECIES = 12;

export type HistoryKind = 'tap' | 'pet' | 'treat' | 'trick' | 'game' | 'nap' | 'coma';

export interface HistoryEvent {
  kind: HistoryKind;
  /** the species id of the pet it happened to */
  species: string;
  /** trick id, for kind 'trick' */
  trick?: string;
}

export interface DayRecord {
  /** local day, YYYY-MM-DD */
  day: string;
  taps: number;
  /** petting sessions (a rub that started), not strokes */
  pets: number;
  treats: number;
  tricks: number;
  games: number;
  naps: number;
  comas: number;
  /** which species were around and played that day */
  species: string[];
  /** visible trick id → times, for the favourite trick */
  trickIds: Record<string, number>;
}

export interface Milestones {
  firstDay?: string;
  firstTrick?: { day: string; id: string };
  firstComa?: string;
  firstGame?: string;
}

export interface HistoryFile {
  v: typeof HISTORY_VERSION;
  /** the day the friendship started: the first diary day, or earlier when the app was installed before the diary */
  since: string;
  /** ascending by day, unique */
  days: DayRecord[];
  milestones: Milestones;
  /** the anniversary year whose quiet card was already shown in the panel (or dismissed) */
  yearCardShownFor: number | null;
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const ID = /^[a-z0-9][a-z0-9_:-]{0,63}$/;

export function emptyDay(day: string): DayRecord {
  return { day, taps: 0, pets: 0, treats: 0, tricks: 0, games: 0, naps: 0, comas: 0, species: [], trickIds: {} };
}

export function emptyHistory(now: number, since?: string): HistoryFile {
  const today = localDayKey(now);
  return { v: HISTORY_VERSION, since: since && DAY.test(since) && since < today ? since : today, days: [], milestones: {}, yearCardShownFor: null };
}

const COUNT_KEY = { tap: 'taps', pet: 'pets', treat: 'treats', trick: 'tricks', game: 'games', nap: 'naps', coma: 'comas' } as const satisfies Record<HistoryKind, keyof DayRecord>;

/** Add one event to today's record (creating it), and set any first-time milestone. Returns a new file. */
export function recordEvent(h: HistoryFile, ev: HistoryEvent, now: number): HistoryFile {
  if (!(ev.kind in COUNT_KEY)) return h;
  const today = localDayKey(now);
  const days = h.days.slice();
  let i = days.length - 1;
  if (i < 0 || days[i].day !== today) {
    // the clock can go backwards (travel, a manual change): find the day, or insert it in order
    i = days.findIndex((d) => d.day === today);
    if (i < 0) {
      days.push(emptyDay(today));
      days.sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : 0));
      i = days.findIndex((d) => d.day === today);
    }
  }
  const cur = days[i];
  const key = COUNT_KEY[ev.kind];
  const next: DayRecord = { ...cur, [key]: cur[key] + 1 };
  if (ID.test(ev.species) && !cur.species.includes(ev.species) && cur.species.length < MAX_SPECIES) next.species = [...cur.species, ev.species];
  if (ev.kind === 'trick' && ev.trick && ID.test(ev.trick) && (ev.trick in cur.trickIds || Object.keys(cur.trickIds).length < MAX_TRICK_IDS)) {
    next.trickIds = { ...cur.trickIds, [ev.trick]: (cur.trickIds[ev.trick] ?? 0) + 1 };
  }
  days[i] = next;
  const m: Milestones = { ...h.milestones };
  if (!m.firstDay) m.firstDay = today;
  if (ev.kind === 'trick' && !m.firstTrick && ev.trick && ID.test(ev.trick)) m.firstTrick = { day: today, id: ev.trick };
  if (ev.kind === 'coma' && !m.firstComa) m.firstComa = today;
  if (ev.kind === 'game' && !m.firstGame) m.firstGame = today;
  const since = h.since && h.since <= today ? h.since : today;
  return { ...h, since, days, milestones: m };
}

/** The local day `n` days before `now`'s day (DST-safe: steps calendar days, not 24 h blocks). */
export function dayBefore(now: number, n: number): string {
  const d = new Date(now);
  d.setHours(12, 0, 0, 0);
  d.setDate(d.getDate() - n);
  return localDayKey(d.getTime());
}

/** Drop days older than `keepDays` (by date, not count) and any future-dated junk beyond tomorrow. */
export function pruneHistory(h: HistoryFile, now: number, keepDays = HISTORY_KEEP_DAYS): HistoryFile {
  const cutoff = dayBefore(now, keepDays - 1);
  const tomorrow = dayBefore(now, -1);
  const days = h.days.filter((d) => d.day >= cutoff && d.day <= tomorrow);
  return days.length === h.days.length ? h : { ...h, days };
}

const count = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.min(1e7, Math.floor(v)) : 0);

function parseDay(raw: unknown): DayRecord | null {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.day !== 'string' || !DAY.test(r.day)) return null;
  const species = Array.isArray(r.species) ? [...new Set(r.species.filter((s): s is string => typeof s === 'string' && ID.test(s)))].slice(0, MAX_SPECIES) : [];
  const trickIds: Record<string, number> = {};
  if (typeof r.trickIds === 'object' && r.trickIds !== null && !Array.isArray(r.trickIds)) {
    for (const [k, v] of Object.entries(r.trickIds as Record<string, unknown>).slice(0, MAX_TRICK_IDS)) if (ID.test(k) && count(v) > 0) trickIds[k] = count(v);
  }
  return {
    day: r.day,
    taps: count(r.taps),
    pets: count(r.pets),
    treats: count(r.treats),
    tricks: count(r.tricks),
    games: count(r.games),
    naps: count(r.naps),
    comas: count(r.comas),
    species,
    trickIds,
  };
}

/** Untrusted file contents to a valid, sorted, pruned history. Junk gives an empty one. */
export function parseHistory(raw: unknown, now: number, since?: string): HistoryFile {
  const fresh = emptyHistory(now, since);
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return fresh;
  const r = raw as Record<string, unknown>;
  const byDay = new Map<string, DayRecord>();
  if (Array.isArray(r.days)) {
    for (const d of r.days.slice(-5000)) {
      const p = parseDay(d);
      if (p) byDay.set(p.day, p); // a duplicated day keeps the later copy
    }
  }
  const days = [...byDay.values()].sort((a, b) => (a.day < b.day ? -1 : 1));
  const m: Milestones = {};
  const rm = (typeof r.milestones === 'object' && r.milestones !== null ? r.milestones : {}) as Record<string, unknown>;
  const day = (v: unknown) => (typeof v === 'string' && DAY.test(v) ? v : undefined);
  if (day(rm.firstDay)) m.firstDay = day(rm.firstDay);
  if (day(rm.firstComa)) m.firstComa = day(rm.firstComa);
  if (day(rm.firstGame)) m.firstGame = day(rm.firstGame);
  const ft = rm.firstTrick as Record<string, unknown> | undefined;
  if (ft && typeof ft === 'object' && day(ft.day) && typeof ft.id === 'string' && ID.test(ft.id)) m.firstTrick = { day: ft.day as string, id: ft.id };
  const candidates = [day(r.since), fresh.since, m.firstDay, days[0]?.day].filter((x): x is string => !!x);
  const yr = r.yearCardShownFor;
  return pruneHistory(
    {
      v: HISTORY_VERSION,
      since: candidates.sort()[0],
      days,
      milestones: m,
      yearCardShownFor: typeof yr === 'number' && Number.isInteger(yr) && yr > 0 && yr < 1000 ? yr : null,
    },
    now,
  );
}

export interface HistoryTotals {
  /** days with at least one recorded moment */
  activeDays: number;
  taps: number;
  pets: number;
  treats: number;
  tricks: number;
  games: number;
  naps: number;
  comas: number;
  /** merged trick counts */
  trickIds: Record<string, number>;
  /** species seen, most active days first */
  species: string[];
  /** the first and last recorded day in the range, or null for an empty range */
  first: string | null;
  last: string | null;
}

/** Sum the days in [fromDay, toDay] (inclusive, YYYY-MM-DD). */
export function aggregate(h: HistoryFile, fromDay: string, toDay: string): HistoryTotals {
  const t: HistoryTotals = { activeDays: 0, taps: 0, pets: 0, treats: 0, tricks: 0, games: 0, naps: 0, comas: 0, trickIds: {}, species: [], first: null, last: null };
  const speciesDays = new Map<string, number>();
  for (const d of h.days) {
    if (d.day < fromDay || d.day > toDay) continue;
    const any = d.taps + d.pets + d.treats + d.tricks + d.games + d.naps + d.comas > 0;
    if (any) t.activeDays++;
    t.taps += d.taps;
    t.pets += d.pets;
    t.treats += d.treats;
    t.tricks += d.tricks;
    t.games += d.games;
    t.naps += d.naps;
    t.comas += d.comas;
    for (const [k, v] of Object.entries(d.trickIds)) t.trickIds[k] = (t.trickIds[k] ?? 0) + v;
    for (const s of d.species) speciesDays.set(s, (speciesDays.get(s) ?? 0) + 1);
    if (!t.first) t.first = d.day;
    t.last = d.day;
  }
  t.species = [...speciesDays.entries()].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).map(([s]) => s);
  return t;
}

/** The most performed trick: highest count, ties broken by id so the card is stable. null when none. */
export function favouriteTrick(trickIds: Record<string, number>): { id: string; times: number } | null {
  let best: { id: string; times: number } | null = null;
  for (const [id, times] of Object.entries(trickIds)) {
    if (times <= 0) continue;
    if (!best || times > best.times || (times === best.times && id < best.id)) best = { id, times };
  }
  return best;
}

/** Whole calendar days from `fromDay` to `toDay` (0 for the same day). */
export function daysBetween(fromDay: string, toDay: string): number {
  const ms = (d: string) => {
    const [y, m, dd] = d.split('-').map(Number);
    return Date.UTC(y, m - 1, dd);
  };
  return Math.round((ms(toDay) - ms(fromDay)) / 86_400_000);
}

/**
 * Which anniversary (1, 2, …) of `since` is close to `now`, or null. The window opens 3 days before the date and
 * closes 14 days after it, so a holiday week away does not miss it. Feb 29 counts as Feb 28 in other years.
 */
export function anniversaryNear(since: string, now: number): number | null {
  if (!DAY.test(since)) return null;
  const today = localDayKey(now);
  const [sy, sm, sd] = since.split('-').map(Number);
  const ty = Number(today.slice(0, 4));
  for (const y of [ty - 1, ty, ty + 1]) {
    const n = y - sy;
    if (n < 1) continue;
    const leap = (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
    const d = sm === 2 && sd === 29 && !leap ? 28 : sd;
    const date = `${y}-${String(sm).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    const off = daysBetween(date, today);
    if (off >= -3 && off <= 14) return n;
  }
  return null;
}

/** The quiet panel card is due: near an anniversary that has not had its card yet. */
export function yearCardDue(h: HistoryFile, now: number): number | null {
  const n = anniversaryNear(h.since, now);
  if (n === null || (h.yearCardShownFor !== null && h.yearCardShownFor >= n)) return null;
  return n;
}
