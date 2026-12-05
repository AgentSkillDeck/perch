/**
 * A pet's real days: its birthday, the day it came home (gotcha or adoption day) and, for a pet that has died, a day
 * to remember them. Set in Den › Pets. Pure; no Electron or DOM.
 *
 * Dates are calendar days ('YYYY-MM-DD', or '--MM-DD' when the year isn't known), never instants, so a birthday is the
 * same day wherever the computer is. "Today" is read in the computer's own time zone (localDay), and tests pass a zone.
 *
 * Which day it is, most specific first:
 * - a memorial pet: its birthday, came-home day or remembrance day is a quiet remembrance day (no confetti, no sounds);
 *   the day it joined Perch is never marked.
 * - its birthday, then its came-home day (both on one day: one celebration, the birthday);
 * - neither set: the yearly return of the day it joined Perch (PetInstance.addedAt), as before, so nobody loses a day
 *   they already had. Setting either date replaces it.
 *
 * These dates stay on this computer: they are on PetInstance, never in a PetProfile, so pet cards, `.perchpet` files
 * and links never carry them (tests/pet-dates.test.ts).
 */

export const CAME_HOME_LABELS = ['came-home', 'gotcha', 'adoption'] as const;
export type CameHomeLabel = (typeof CAME_HOME_LABELS)[number];
/** How the Den names the day: "Came home day" by default; gotcha and adoption day are the owner's choice. */
export const CAME_HOME_LABEL_TEXT: Record<CameHomeLabel, string> = { 'came-home': 'Came home day', gotcha: 'Gotcha day', adoption: 'Adoption day' };

export interface PetDates {
  /** 'YYYY-MM-DD' or '--MM-DD' (year not known) */
  birthday?: string;
  /** the day they came home (gotcha or adoption day) */
  cameHome?: string;
  cameHomeLabel?: CameHomeLabel;
  /** memorial pets only: a day to remember them (the owner chooses any day; never asked for) */
  remembrance?: string;
}

export interface DayParts {
  y: number;
  /** 1..12 */
  m: number;
  d: number;
}

/** A parsed day; `y` null when the year isn't known. */
export interface PetDay {
  y: number | null;
  m: number;
  d: number;
}

/** The earliest year a pet's day may have (older is a typo). */
export const MIN_YEAR = 1970;

export function isLeap(y: number): boolean {
  return (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
}

function daysIn(m: number, y: number | null): number {
  if (m === 2) return y === null || isLeap(y) ? 29 : 28;
  return [4, 6, 9, 11].includes(m) ? 30 : 31;
}

const DAY_RE = /^(?:(\d{4})-|--)(\d{2})-(\d{2})$/;

/** A real calendar day, or null ('2023-02-29', '2024-13-01', '1890-01-01' and junk are null). */
export function parseDay(v: unknown): PetDay | null {
  if (typeof v !== 'string') return null;
  const m = DAY_RE.exec(v.trim());
  if (!m) return null;
  const y = m[1] === undefined ? null : Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  if (y !== null && y < MIN_YEAR) return null;
  if (mo < 1 || mo > 12 || d < 1 || d > daysIn(mo, y)) return null;
  return { y, m: mo, d };
}

export function formatDay(day: PetDay): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${day.y === null ? '--' : `${day.y}-`}${p(day.m)}-${p(day.d)}`;
}

function cmp(a: DayParts, b: DayParts): number {
  return a.y - b.y || a.m - b.m || a.d - b.d;
}

/** A clean day string: a real day that isn't after `today` (a pet can't be born tomorrow), or undefined. */
export function sanitizeDay(v: unknown, today?: DayParts): string | undefined {
  const day = parseDay(v);
  if (!day) return undefined;
  if (today && day.y !== null && cmp({ y: day.y, m: day.m, d: day.d }, today) > 0) return undefined;
  return formatDay(day);
}

/** Clean dates, or null when none are set. `today` (optional) drops days in the future. */
export function sanitizePetDates(v: unknown, today?: DayParts): PetDates | null {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
  const r = v as Record<string, unknown>;
  const out: PetDates = {};
  const birthday = sanitizeDay(r.birthday, today);
  const cameHome = sanitizeDay(r.cameHome, today);
  const remembrance = sanitizeDay(r.remembrance, today);
  if (birthday) out.birthday = birthday;
  if (cameHome) out.cameHome = cameHome;
  if (remembrance) out.remembrance = remembrance;
  if (typeof r.cameHomeLabel === 'string' && (CAME_HOME_LABELS as readonly string[]).includes(r.cameHomeLabel) && r.cameHomeLabel !== 'came-home') {
    out.cameHomeLabel = r.cameHomeLabel as CameHomeLabel;
  }
  return out.birthday || out.cameHome || out.remembrance ? out : null;
}

/**
 * Today's calendar day in a time zone (default: the computer's own). Uses Intl, so a test can ask for Sydney and Los
 * Angeles at the same instant without touching process.env.TZ. A bad zone falls back to the local clock.
 */
export function localDay(now: number, timeZone?: string): DayParts {
  if (timeZone) {
    try {
      const parts = new Intl.DateTimeFormat('en-US', { timeZone, year: 'numeric', month: 'numeric', day: 'numeric' }).formatToParts(new Date(now));
      const get = (t: string) => Number(parts.find((p) => p.type === t)?.value);
      const y = get('year');
      const m = get('month');
      const d = get('day');
      if (Number.isFinite(y) && Number.isFinite(m) && Number.isFinite(d)) return { y, m, d };
    } catch {
      /* unknown zone: the local clock */
    }
  }
  const dt = new Date(now);
  return { y: dt.getFullYear(), m: dt.getMonth() + 1, d: dt.getDate() };
}

/**
 * Is `today` this day's yearly return? A day on 29 February is kept on 28 February in other years. With a known year,
 * the day itself (0 years) and any day before it are not anniversaries.
 */
export function isAnniversary(day: PetDay, today: DayParts): boolean {
  if (day.y !== null && today.y <= day.y) return false;
  let d = day.d;
  if (day.m === 2 && day.d === 29 && !isLeap(today.y)) d = 28;
  return today.m === day.m && today.d === d;
}

/** Whole years on an anniversary (null when the year isn't known). */
export function yearsOn(day: PetDay, today: DayParts): number | null {
  return day.y === null ? null : today.y - day.y;
}

export type SpecialDayKind = 'birthday' | 'cameHome' | 'joined' | 'remembrance';

export interface SpecialDay {
  kind: SpecialDayKind;
  /** whole years, or null when the year isn't known */
  years: number | null;
  /** remembrance: which of the pet's days it is */
  of?: 'birthday' | 'cameHome' | 'remembrance';
  /** cameHome: the owner's word for it */
  label?: CameHomeLabel;
  /** a birthday that is also the came-home day (celebrated once) */
  alsoCameHome?: boolean;
}

export interface PetDayInput {
  /** PetInstance.addedAt: ms epoch, 0 = unknown */
  addedAt: number;
  dates?: PetDates | null;
  memorial?: boolean;
}

/**
 * The join-day birthday (the yearly return of PetInstance.addedAt), read on the local clock. 0 = not today. A pet with
 * no known day (addedAt 0, the legacy lead pet) or one that joined less than a year ago has none.
 */
export function joinedYears(addedAt: number, today: DayParts, timeZone?: string): number {
  if (!Number.isFinite(addedAt) || addedAt <= 0) return 0;
  const joined = localDay(addedAt, timeZone);
  const years = today.y - joined.y;
  if (years < 1) return 0;
  return isAnniversary({ y: joined.y, m: joined.m, d: joined.d }, today) ? years : 0;
}

/** What kind of day today is for this pet, or null for an ordinary day. */
export function specialDay(pet: PetDayInput, today: DayParts, timeZone?: string): SpecialDay | null {
  const dates = pet.dates ?? null;
  const birthday = parseDay(dates?.birthday);
  const cameHome = parseDay(dates?.cameHome);
  if (pet.memorial) {
    const remembrance = parseDay(dates?.remembrance);
    const hit: Array<['birthday' | 'cameHome' | 'remembrance', PetDay | null]> = [['remembrance', remembrance], ['birthday', birthday], ['cameHome', cameHome]];
    for (const [of, day] of hit) {
      // a remembrance day is the day itself every year, the first one included (no years are counted)
      if (day && (isAnniversary(day, today) || (of === 'remembrance' && day.m === today.m && day.d === today.d && day.y === today.y))) {
        return { kind: 'remembrance', years: null, of };
      }
    }
    return null; // never the join day: no surprise party for a pet that has died
  }
  const b = birthday && isAnniversary(birthday, today);
  const c = cameHome && isAnniversary(cameHome, today);
  if (b) return { kind: 'birthday', years: yearsOn(birthday!, today), ...(c ? { alsoCameHome: true } : {}) };
  if (c) return { kind: 'cameHome', years: yearsOn(cameHome!, today), label: dates?.cameHomeLabel ?? 'came-home' };
  if (birthday || cameHome) return null; // real days set: the join day no longer counts
  const years = joinedYears(pet.addedAt, today, timeZone);
  return years > 0 ? { kind: 'joined', years } : null;
}

/** The next time this day comes round on or after `today` (for the Den's "in 12 days"), in days; null if no day. */
export function daysUntil(day: PetDay, today: DayParts): number {
  const t = Date.UTC(today.y, today.m - 1, today.d);
  for (let y = today.y; y <= today.y + 4; y++) {
    const probe = { y, m: day.m, d: day.m === 2 && day.d === 29 && !isLeap(y) ? 28 : day.d };
    const at = Date.UTC(probe.y, probe.m - 1, probe.d);
    if (at >= t) return Math.round((at - t) / 86_400_000);
  }
  return 0;
}
