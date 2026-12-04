/**
 * "A year with <pet>": the data on the shareable card (1080x1350 PNG), assembled from the diary. The Den draws it;
 * this module decides every word and number, so it can be tested. Counts only, never names of folders or agents.
 * Pure.
 */
import { localDayKey } from './day-stats.js';
import { aggregate, daysBetween, dayBefore, favouriteTrick, type HistoryFile } from './history.js';

export const YEAR_CARD_WIDTH = 1080;
export const YEAR_CARD_HEIGHT = 1350;

/** The card's last line. In Kid-safe mode it only appears after the grown-up check. */
export const YEAR_CARD_SUPPORT_LINE = 'Perch is free. If it made your year nicer, you can support it on Ko-fi.';

export interface YearCardInput {
  history: HistoryFile;
  now: number;
  /** the pet's display name (already sanitised) */
  petName: string;
  /** the pet's species id, for the portrait */
  species: string;
  /** trick id → its friendly name */
  trickName(id: string): string;
  kidMode: boolean;
  /** a grown-up said yes to the support line this session (only matters in Kid-safe mode) */
  supportApproved: boolean;
  /** formats a YYYY-MM-DD day for people (injected so tests do not depend on the locale) */
  formatDay?: (day: string) => string;
}

export interface YearCardStat {
  emoji: string;
  value: string;
  label: string;
}

export interface YearCardData {
  title: string;
  subtitle: string;
  /** the four big tiles: days together, treats, naps, favourite trick */
  tiles: YearCardStat[];
  /** one small line under the tiles, '' when there is nothing to add */
  extra: string;
  /** a warm sign-off from the pet */
  closing: string;
  /** the Ko-fi line, or null (Kid-safe without a grown-up's yes) */
  support: string | null;
  /** the support line is waiting for a grown-up (shows the "Add the support line" button) */
  supportGated: boolean;
  /** suggested file name, no folders */
  fileName: string;
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/** "3 December 2025" */
export function plainDay(day: string): string {
  const [y, m, d] = day.split('-').map(Number);
  return `${d} ${MONTHS[m - 1] ?? ''} ${y}`;
}

/** 1234 → "1,234" without depending on the locale */
export function plainNumber(n: number): string {
  return String(Math.max(0, Math.round(n))).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

const plural = (n: number, one: string, many: string) => `${plainNumber(n)} ${n === 1 ? one : many}`;

export function buildYearCard(i: YearCardInput): YearCardData {
  const today = localDayKey(i.now);
  const from = dayBefore(i.now, 364);
  const t = aggregate(i.history, from, today);
  const name = i.petName.trim() || 'your pet';
  const known = daysBetween(i.history.since, today);
  const start = i.history.since > from ? i.history.since : from;
  const fmt = i.formatDay ?? plainDay;
  const title = known >= 300 ? `A year with ${name}` : `Our time with ${name}`;
  const fav = favouriteTrick(t.trickIds);
  // the first day counts as one even before anything is in the diary (and says "1 day", not "1 days")
  const days = Math.max(1, t.activeDays);
  const tiles: YearCardStat[] = [
    { emoji: '📅', value: plainNumber(days), label: days === 1 ? 'day together' : 'days together' },
    { emoji: '🍪', value: plainNumber(t.treats), label: t.treats === 1 ? 'treat shared' : 'treats shared' },
    { emoji: '💤', value: plainNumber(t.naps + t.comas), label: t.naps + t.comas === 1 ? 'nap taken' : 'naps taken' },
    fav ? { emoji: '✨', value: i.trickName(fav.id), label: `favourite trick (${plural(fav.times, 'time', 'times')})` } : { emoji: '✨', value: 'Still learning', label: 'favourite trick' },
  ];
  const bits: string[] = [];
  if (t.pets) bits.push(plural(t.pets, 'cuddle', 'cuddles'));
  if (t.taps) bits.push(plural(t.taps, 'tap', 'taps'));
  if (t.games) bits.push(plural(t.games, 'game', 'games'));
  if (t.comas) bits.push(plural(t.comas, 'food coma', 'food comas'));
  const extra = bits.length ? `Plus ${bits.length > 1 ? `${bits.slice(0, -1).join(', ')} and ${bits[bits.length - 1]}` : bits[0]}.` : '';
  const closing = t.activeDays >= 30 ? `Thanks for every tap, treat and nap. Here's to the next one. – ${name}` : `Thanks for hanging out with me. – ${name}`;
  const gated = i.kidMode && !i.supportApproved;
  return {
    title,
    subtitle: `Since ${fmt(start)}`,
    tiles,
    extra,
    closing,
    support: gated ? null : YEAR_CARD_SUPPORT_LINE,
    supportGated: gated,
    fileName: `perch-year-${i.species.replace(/[^a-z0-9-]/g, '') || 'pet'}-${today}.png`,
  };
}
