/**
 * Seasons: free, recurring, local-only events (design/research/next-level-love-and-donate.md #6). Pure: no Electron,
 * no DOM, no timers, no network. Every event comes back every year and nothing is ever paid or locked.
 *
 * An event is data: a yearly date window (local time, may wrap the new year) limited to some hemispheres, the line
 * sets it opens (design/seasons/lines/<species>.json), the trick it offers and the small static decoration drawn
 * along the bottom of the overlay. A pet's own days come from src/shared/pet-dates.ts: its real birthday and came-home
 * (gotcha) day when the owner has set them, else the yearly return of the day it joined (PetInstance.addedAt). A pet
 * that has died has a quiet remembrance day instead: a soft glow and one gentle line, no confetti and no sounds.
 *
 * - North: Winter runs 1 December to the end of February (snow, winter and festive lines in December).
 * - South: December is summer, so there is no snow; the Festive season (1 December to 1 January) has fairy lights,
 *   a present and festive lines that never mention cold.
 * - Christmas (24 to 26 December) and New Year (31 December and 1 January) are both hemispheres and outrank winter
 *   and the festive season on their days: their own decoration (a few small trees on the lights, or on the snow in
 *   the north; confetti and streamers), trick and lines. Their lines never mention snow or cold (the south shares them).
 * - Halloween (25 to 31 October, both hemispheres) and the birthday (that one day) are small: lines and a visual.
 */

import { specialDay, type PetDayInput, type SpecialDay } from '../pet-dates.js';

export const HEMISPHERE_SETTINGS = ['auto', 'north', 'south'] as const;
export type HemisphereSetting = (typeof HEMISPHERE_SETTINGS)[number];
export type Hemisphere = 'north' | 'south';

export const HEMISPHERE_LABELS: Record<HemisphereSetting, string> = { auto: 'Auto', north: 'North', south: 'South' };

/** Line sets in design/seasons/lines: one per event. */
export const SEASON_SETS = ['winter', 'festive', 'christmas', 'newyear', 'halloween', 'birthday', 'gotcha', 'remembrance'] as const;
export type SeasonSet = (typeof SEASON_SETS)[number];

export type EventId = SeasonSet;

/** The static decoration along the bottom of the overlay (src/renderer/overlay/season-edge.ts). */
export type EdgeKind = 'snow' | 'lights' | 'pumpkins' | 'christmas' | 'christmas-snow' | 'newyear' | 'newyear-snow';

/** The decorations drawn on a snow drift (the overlay's one-off snowfall settles onto any of them). */
export function edgeHasSnow(kind: EdgeKind | null | undefined): boolean {
  return kind === 'snow' || kind === 'christmas-snow' || kind === 'newyear-snow';
}

/** Month 1..12, day 1..31. */
export type MonthDay = readonly [month: number, day: number];

export interface SeasonWindow {
  from: MonthDay;
  /** inclusive; earlier than `from` = the window wraps the new year */
  to: MonthDay;
}

export interface EventDef {
  id: EventId;
  label: string;
  /** shown in the Den next to the toggle */
  blurb: string;
  /** null = a per-pet day (the birthday) */
  window: SeasonWindow | null;
  hemispheres: readonly Hemisphere[];
  /** a higher priority wins the decoration and the trick when two events overlap */
  priority: number;
  edge: EdgeKind | null;
  /** the decoration to use instead while `with` is also on (Christmas trees on the northern snow) */
  edgeWith?: { with: EventId; edge: EdgeKind };
  /** the event's trick (src/shared/tricks/seasonal.ts) */
  trick: string;
}

export const EVENTS: readonly EventDef[] = [
  {
    id: 'remembrance',
    label: 'Remembrance days',
    blurb: 'For a pet that has died: a soft glow and a gentle line on their days. No party, no sounds.',
    window: null,
    hemispheres: ['north', 'south'],
    priority: 45,
    edge: null,
    trick: 'remembrance',
  },
  {
    id: 'birthday',
    label: 'Pet birthday',
    blurb: 'A party hat, cake and confetti on their birthday (set it in Pets), or the day they joined Perch.',
    window: null,
    hemispheres: ['north', 'south'],
    priority: 40,
    edge: null,
    trick: 'birthday',
  },
  {
    id: 'gotcha',
    label: 'Came home day',
    blurb: 'Their gotcha or adoption day: a hat, a slice of cake and a little party.',
    window: null,
    hemispheres: ['north', 'south'],
    priority: 39,
    edge: null,
    trick: 'gotcha',
  },
  {
    id: 'newyear',
    label: 'New Year',
    blurb: 'Confetti and a countdown, 31 December to 1 January.',
    window: { from: [12, 31], to: [1, 1] },
    hemispheres: ['north', 'south'],
    priority: 36,
    edge: 'newyear',
    edgeWith: { with: 'winter', edge: 'newyear-snow' },
    trick: 'countdown',
  },
  {
    id: 'christmas',
    label: 'Christmas',
    blurb: 'Little trees and jingling bells, 24 to 26 December.',
    window: { from: [12, 24], to: [12, 26] },
    hemispheres: ['north', 'south'],
    priority: 35,
    edge: 'christmas',
    edgeWith: { with: 'winter', edge: 'christmas-snow' },
    trick: 'jingle',
  },
  {
    id: 'halloween',
    label: 'Halloween',
    blurb: 'Pumpkins and spooky-ish lines in late October.',
    window: { from: [10, 25], to: [10, 31] },
    hemispheres: ['north', 'south'],
    priority: 30,
    edge: 'pumpkins',
    trick: 'spooky',
  },
  {
    id: 'winter',
    label: 'Winter',
    blurb: 'Snow along the screen from December to February.',
    window: { from: [12, 1], to: [2, 29] },
    hemispheres: ['north'],
    priority: 20,
    edge: 'snow',
    trick: 'snowshake',
  },
  {
    id: 'festive',
    label: 'Festive season',
    blurb: 'Festive lines and fairy lights all December.',
    window: { from: [12, 1], to: [1, 1] },
    hemispheres: ['north', 'south'],
    priority: 10,
    edge: 'lights',
    trick: 'present',
  },
];

export function getEvent(id: string): EventDef | undefined {
  return EVENTS.find((e) => e.id === id);
}

/**
 * IANA time zones south of the equator (or mostly so). Anything else, and anything unknown, is north: most users
 * are, and a wrong guess only means snow, which the Den can switch.
 */
const SOUTH_ZONES: readonly RegExp[] = [
  /^Australia\//,
  /^Antarctica\//,
  /^Pacific\/(Auckland|Chatham|Fiji|Tongatapu|Apia|Noumea|Port_Moresby|Efate|Guadalcanal|Norfolk|Tahiti|Rarotonga|Niue|Pago_Pago|Wallis|Funafuti|Gambier|Marquesas|Easter|Galapagos|Bougainville)$/,
  /^NZ(-CHAT)?$/,
  /^America\/(Argentina\/.+|Buenos_Aires|Cordoba|Mendoza|Santiago|Punta_Arenas|Montevideo|Asuncion|Sao_Paulo|Rio_Branco|Porto_Velho|Cuiaba|Campo_Grande|Bahia|Maceio|Recife|Fortaleza|Belem|Araguaina|Noronha|Manaus|Eirunepe|La_Paz|Lima|Guayaquil)$/,
  /^Brazil\//,
  /^Chile\//,
  /^Africa\/(Johannesburg|Maseru|Mbabane|Gaborone|Windhoek|Harare|Lusaka|Maputo|Blantyre|Lubumbashi|Luanda|Dar_es_Salaam|Kinshasa|Brazzaville|Kigali|Bujumbura|Nairobi|Mogadishu)$/,
  /^Indian\/(Mauritius|Reunion|Antananarivo|Mayotte|Comoro|Kerguelen|Chagos|Cocos|Christmas)$/,
  /^Asia\/(Jakarta|Makassar|Jayapura|Dili)$/,
  /^Atlantic\/(St_Helena|South_Georgia|Stanley)$/,
];

/** The hemisphere a time zone suggests; unknown, empty and UTC-like zones are north. */
export function hemisphereFromTimeZone(tz: string | undefined | null): Hemisphere {
  if (!tz || typeof tz !== 'string') return 'north';
  return SOUTH_ZONES.some((re) => re.test(tz)) ? 'south' : 'north';
}

/** The setting wins; 'auto' (or anything unknown) follows the time zone. */
export function resolveHemisphere(setting: unknown, tz: string | undefined | null): Hemisphere {
  if (setting === 'north' || setting === 'south') return setting;
  return hemisphereFromTimeZone(tz);
}

const key = (m: number, d: number) => m * 100 + d;

/** Is the local date inside a yearly window (inclusive both ends, wrapping the new year when `to` < `from`)? */
export function inWindow(date: Date, w: SeasonWindow): boolean {
  const k = key(date.getMonth() + 1, date.getDate());
  const a = key(w.from[0], w.from[1]);
  const b = key(w.to[0], w.to[1]);
  return a <= b ? k >= a && k <= b : k >= a || k <= b;
}

function isLeap(y: number): boolean {
  return (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
}

/**
 * Whole years since `addedAt` when `date` is its yearly return (local time), else 0. A pet added on 29 February
 * celebrates on 28 February in other years. A pet with no known day (`addedAt` 0, the legacy lead pet) or one that
 * joined less than a year ago has no birthday.
 */
export function birthdayYears(addedAt: number, date: Date): number {
  if (!Number.isFinite(addedAt) || addedAt <= 0) return 0;
  const born = new Date(addedAt);
  if (Number.isNaN(born.getTime())) return 0;
  const years = date.getFullYear() - born.getFullYear();
  if (years < 1) return 0;
  let m = born.getMonth();
  let d = born.getDate();
  if (m === 1 && d === 29 && !isLeap(date.getFullYear())) d = 28;
  return date.getMonth() === m && date.getDate() === d ? years : 0;
}

export interface SeasonInput {
  /** the Events toggle */
  enabled: boolean;
  hemisphere: Hemisphere;
  /** the pet's PetInstance.addedAt (ms epoch, 0 = unknown); omit for "no pet in particular" */
  addedAt?: number;
  /** the pet's own days (src/shared/pet-dates.ts); `addedAt` above is used when this is absent */
  pet?: PetDayInput;
}

/** The pet's day today (birthday, came home, joined, remembrance), or null; none without a pet. */
export function petDayOf(date: Date, input: SeasonInput): SpecialDay | null {
  const pet = input.pet ?? (input.addedAt ? { addedAt: input.addedAt } : null);
  if (!pet) return null;
  return specialDay(pet, { y: date.getFullYear(), m: date.getMonth() + 1, d: date.getDate() });
}

/** The event a pet's own day opens. */
function eventForDay(day: SpecialDay | null): EventId | null {
  if (!day) return null;
  if (day.kind === 'remembrance') return 'remembrance';
  return day.kind === 'cameHome' ? 'gotcha' : 'birthday';
}

/** Active events on a local date, highest priority first. Empty when events are off. */
export function activeEvents(date: Date, input: SeasonInput): EventDef[] {
  if (!input.enabled) return [];
  const own = eventForDay(petDayOf(date, input));
  const out = EVENTS.filter((e) => {
    if (!e.hemispheres.includes(input.hemisphere)) return false;
    if (e.window) return inWindow(date, e.window);
    return e.id === own;
  });
  return out.sort((a, b) => b.priority - a.priority);
}

/** What the overlay and the controller need about today. */
export interface SeasonView {
  /** active events, highest priority first */
  events: EventId[];
  /** the decoration: the highest-priority active event that has one */
  edge: EdgeKind | null;
  /** the trick of the highest-priority active event */
  trick: string;
  /** line sets to draw from, in event order */
  sets: SeasonSet[];
  /** birthday or came-home day: whole years (0 when the year isn't known, or no such day) */
  years: number;
  /** the pet's own day, when it is one */
  day: SpecialDay | null;
  /** a stable key for "did today's season change" (local day + events) */
  key: string;
}

/** Today's season for a pet, or null when nothing is on (or events are off). */
export function seasonView(date: Date, input: SeasonInput): SeasonView | null {
  const ev = activeEvents(date, input);
  if (ev.length === 0) return null;
  const own = petDayOf(date, input);
  const top = ev.find((e) => e.edge);
  const edge = top ? (top.edgeWith && ev.some((e) => e.id === top.edgeWith!.with) ? top.edgeWith.edge : top.edge) : null;
  const day = `${date.getFullYear()}-${date.getMonth() + 1}-${date.getDate()}`;
  return {
    events: ev.map((e) => e.id),
    edge,
    trick: ev[0].trick,
    sets: ev.map((e) => e.id),
    years: own && own.kind !== 'remembrance' ? (own.years ?? 0) : 0,
    day: own,
    key: `${day}|${ev.map((e) => e.id).join(',')}`,
  };
}

/** The sets of a pet's own days. */
export const PET_DAY_SETS: ReadonlySet<SeasonSet> = new Set(['birthday', 'gotcha', 'remembrance']);

/** Sets whose day is about them alone: when one leads, the hello comes from it only. */
const SINGLE_TOPIC: ReadonlySet<SeasonSet> = new Set(['remembrance', 'birthday', 'gotcha', 'christmas', 'newyear']);

/**
 * The greeting's sets: a birthday, Christmas or New Year hello is about that day only; otherwise every active season
 * (a December hello in the north may be wintry or festive).
 */
export function primarySets(view: Pick<SeasonView, 'sets'>): SeasonSet[] {
  return SINGLE_TOPIC.has(view.sets[0]) ? [view.sets[0]] : view.sets.filter((x) => !PET_DAY_SETS.has(x));
}

/**
 * Is this local time the first minutes of New Year's Day (00:00 to 00:05, 1 January)? The controller's once-a-minute
 * season check sees the day change then and counts the new year in; a later wake (8 am) is an ordinary hello.
 */
export function isNewYearMidnight(date: Date): boolean {
  return date.getMonth() === 0 && date.getDate() === 1 && date.getHours() === 0 && date.getMinutes() < 5;
}

/** The tricks events offer (hidden from the Tricks list; offered by the pet while their event is on). */
export function seasonalTrickIds(): string[] {
  return [...new Set(EVENTS.map((e) => e.trick))];
}
