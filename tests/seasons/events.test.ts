import { describe, expect, it } from 'vitest';
import {
  activeEvents,
  birthdayYears,
  edgeHasSnow,
  EVENTS,
  getEvent,
  isNewYearMidnight,
  primarySets,
  hemisphereFromTimeZone,
  inWindow,
  resolveHemisphere,
  seasonalTrickIds,
  seasonView,
} from '../../src/shared/seasons/events.js';
import { defaultSettings, sanitizeSettings } from '../../src/shared/settings.js';
import { getTrick } from '../../src/shared/tricks/index.js';
import { hemisphereHelp } from '../../src/renderer/settings/seasons.js';

// local-time dates only: ISO strings would shift the day with the test machine's time zone
const d = (y: number, m: number, day: number) => new Date(y, m - 1, day, 12, 0, 0);
const ids = (date: Date, hemisphere: 'north' | 'south', addedAt?: number) => activeEvents(date, { enabled: true, hemisphere, addedAt }).map((e) => e.id);

describe('hemisphere', () => {
  it('reads the time zone', () => {
    for (const tz of ['Australia/Sydney', 'Australia/Perth', 'Pacific/Auckland', 'America/Sao_Paulo', 'America/Argentina/Buenos_Aires', 'America/Santiago', 'Africa/Johannesburg', 'Asia/Jakarta']) {
      expect(hemisphereFromTimeZone(tz), tz).toBe('south');
    }
    for (const tz of ['Europe/London', 'America/New_York', 'Asia/Tokyo', 'Asia/Kathmandu', 'Africa/Cairo', 'America/Mexico_City', 'Pacific/Honolulu']) {
      expect(hemisphereFromTimeZone(tz), tz).toBe('north');
    }
  });

  it('unknown, empty and UTC-like zones are north', () => {
    for (const tz of ['UTC', 'Etc/GMT+3', '', 'Not/AZone', undefined, null]) expect(hemisphereFromTimeZone(tz)).toBe('north');
  });

  it('an explicit setting beats the time zone; auto and junk follow it', () => {
    expect(resolveHemisphere('north', 'Australia/Sydney')).toBe('north');
    expect(resolveHemisphere('south', 'Europe/London')).toBe('south');
    expect(resolveHemisphere('auto', 'Australia/Sydney')).toBe('south');
    expect(resolveHemisphere('sideways', 'Australia/Sydney')).toBe('south');
    expect(resolveHemisphere(undefined, undefined)).toBe('north');
  });
});

describe('event windows', () => {
  it('inWindow is inclusive and wraps the new year', () => {
    const w = { from: [12, 1] as const, to: [2, 29] as const };
    expect(inWindow(d(2026, 11, 30), w)).toBe(false);
    expect(inWindow(d(2026, 12, 1), w)).toBe(true);
    expect(inWindow(d(2026, 12, 31), w)).toBe(true);
    expect(inWindow(d(2027, 1, 1), w)).toBe(true);
    expect(inWindow(d(2027, 2, 28), w)).toBe(true); // non-leap year: the window still covers the last day
    expect(inWindow(d(2028, 2, 29), w)).toBe(true);
    expect(inWindow(d(2027, 3, 1), w)).toBe(false);
    expect(inWindow(d(2026, 10, 25), { from: [10, 25], to: [10, 31] })).toBe(true);
    expect(inWindow(d(2026, 11, 1), { from: [10, 25], to: [10, 31] })).toBe(false);
  });

  it('north: winter December to February, festive in December too, snow wins the edge', () => {
    expect(ids(d(2026, 12, 3), 'north')).toEqual(['winter', 'festive']);
    expect(ids(d(2027, 1, 1), 'north')).toEqual(['newyear', 'winter', 'festive']);
    expect(ids(d(2027, 1, 2), 'north')).toEqual(['winter']);
    expect(ids(d(2027, 1, 15), 'north')).toEqual(['winter']);
    expect(ids(d(2027, 2, 28), 'north')).toEqual(['winter']);
    expect(ids(d(2027, 3, 1), 'north')).toEqual([]);
    expect(ids(d(2026, 7, 10), 'north')).toEqual([]);
    const v = seasonView(d(2026, 12, 20), { enabled: true, hemisphere: 'north' })!;
    expect(v.edge).toBe('snow');
    expect(v.trick).toBe('snowshake');
    expect(v.sets).toEqual(['winter', 'festive']);
  });

  it('south: no snow, a festive December with lights', () => {
    expect(ids(d(2026, 12, 3), 'south')).toEqual(['festive']);
    expect(ids(d(2026, 12, 30), 'south')).toEqual(['festive']);
    expect(ids(d(2027, 1, 1), 'south')).toEqual(['newyear', 'festive']);
    expect(ids(d(2027, 1, 2), 'south')).toEqual([]);
    expect(ids(d(2026, 7, 10), 'south')).toEqual([]); // no snow in the southern winter either: it's sensible to keep it quiet
    const v = seasonView(d(2026, 12, 20), { enabled: true, hemisphere: 'south' })!;
    expect(v.edge).toBe('lights');
    expect(v.trick).toBe('present');
    expect(v.sets).toEqual(['festive']);
  });

  it('Christmas: 24 to 26 December in both hemispheres, ahead of winter and the festive season', () => {
    expect(ids(d(2026, 12, 23), 'north')).toEqual(['winter', 'festive']);
    for (const day of [24, 25, 26]) {
      expect(ids(d(2026, 12, day), 'north')).toEqual(['christmas', 'winter', 'festive']);
      expect(ids(d(2026, 12, day), 'south')).toEqual(['christmas', 'festive']);
    }
    expect(ids(d(2026, 12, 27), 'north')).toEqual(['winter', 'festive']);
    expect(ids(d(2026, 12, 27), 'south')).toEqual(['festive']);
    const n = seasonView(d(2026, 12, 25), { enabled: true, hemisphere: 'north' })!;
    expect(n.trick).toBe('jingle');
    expect(n.edge).toBe('christmas-snow'); // the trees stand on the northern snow
    const s = seasonView(d(2026, 12, 25), { enabled: true, hemisphere: 'south' })!;
    expect(s.trick).toBe('jingle');
    expect(s.edge).toBe('christmas'); // lights and trees, no snow
    expect(edgeHasSnow(s.edge)).toBe(false);
    expect(edgeHasSnow(n.edge)).toBe(true);
  });

  it('New Year: 31 December and 1 January (wrapping the year) in both hemispheres, ahead of everything but a birthday', () => {
    const w = getEvent('newyear')!.window!;
    expect(inWindow(d(2026, 12, 30), w)).toBe(false);
    expect(inWindow(d(2026, 12, 31), w)).toBe(true);
    expect(inWindow(d(2027, 1, 1), w)).toBe(true);
    expect(inWindow(d(2027, 1, 2), w)).toBe(false);
    expect(ids(d(2026, 12, 31), 'north')).toEqual(['newyear', 'winter', 'festive']);
    expect(ids(d(2026, 12, 31), 'south')).toEqual(['newyear', 'festive']);
    for (const [y, m, day] of [[2026, 12, 31], [2027, 1, 1]] as const) {
      const n = seasonView(d(y, m, day), { enabled: true, hemisphere: 'north' })!;
      expect(n.trick).toBe('countdown');
      expect(n.edge).toBe('newyear-snow');
      const s = seasonView(d(y, m, day), { enabled: true, hemisphere: 'south' })!;
      expect(s.trick).toBe('countdown');
      expect(s.edge).toBe('newyear');
    }
    // Christmas and New Year never overlap
    expect(ids(d(2026, 12, 26), 'north')).not.toContain('newyear');
    expect(ids(d(2026, 12, 31), 'north')).not.toContain('christmas');
    // a birthday still wins the trick; the decoration stays the day's
    const b = seasonView(d(2027, 1, 1), { enabled: true, hemisphere: 'south', addedAt: d(2025, 1, 1).getTime() })!;
    expect(b.events).toEqual(['birthday', 'newyear', 'festive']);
    expect(b.trick).toBe('birthday');
    expect(b.edge).toBe('newyear');
    expect(primarySets(b)).toEqual(['birthday']);
  });

  it('the New Year countdown moment is the first minutes of 1 January only', () => {
    expect(isNewYearMidnight(new Date(2027, 0, 1, 0, 0, 30))).toBe(true);
    expect(isNewYearMidnight(new Date(2027, 0, 1, 0, 4, 59))).toBe(true);
    expect(isNewYearMidnight(new Date(2027, 0, 1, 0, 5, 0))).toBe(false);
    expect(isNewYearMidnight(new Date(2027, 0, 1, 8, 0, 0))).toBe(false); // a later wake is an ordinary hello
    expect(isNewYearMidnight(new Date(2026, 11, 31, 23, 59, 0))).toBe(false);
    expect(isNewYearMidnight(new Date(2027, 1, 1, 0, 1, 0))).toBe(false); // 1 February
  });

  it('a Christmas or New Year hello is about that day only', () => {
    expect(primarySets(seasonView(d(2026, 12, 25), { enabled: true, hemisphere: 'north' })!)).toEqual(['christmas']);
    expect(primarySets(seasonView(d(2026, 12, 31), { enabled: true, hemisphere: 'south' })!)).toEqual(['newyear']);
  });

  it('Halloween in both hemispheres, last week of October', () => {
    expect(ids(d(2026, 10, 24), 'north')).toEqual([]);
    expect(ids(d(2026, 10, 31), 'north')).toEqual(['halloween']);
    expect(ids(d(2026, 10, 25), 'south')).toEqual(['halloween']);
    expect(seasonView(d(2026, 10, 30), { enabled: true, hemisphere: 'north' })!.edge).toBe('pumpkins');
  });

  it('events off: nothing, ever', () => {
    expect(activeEvents(d(2026, 12, 25), { enabled: false, hemisphere: 'north' })).toEqual([]);
    expect(activeEvents(d(2026, 12, 25), { enabled: false, hemisphere: 'south' })).toEqual([]);
    expect(seasonView(d(2027, 1, 1), { enabled: false, hemisphere: 'south' })).toBeNull();
    expect(seasonView(d(2026, 12, 25), { enabled: false, hemisphere: 'north', addedAt: d(2020, 12, 25).getTime() })).toBeNull();
  });

  it('every year, the same: no event is tied to one year', () => {
    for (const y of [2026, 2030, 2041]) {
      expect(ids(d(y, 12, 10), 'north')).toContain('winter');
      expect(ids(d(y, 10, 28), 'south')).toContain('halloween');
      expect(ids(d(y, 12, 25), 'south')).toContain('christmas');
      expect(ids(d(y, 12, 31), 'north')).toContain('newyear');
      expect(ids(d(y + 1, 1, 1), 'south')).toContain('newyear');
    }
  });

  it('the view key changes with the day and the events', () => {
    const a = seasonView(d(2026, 12, 3), { enabled: true, hemisphere: 'north' })!.key;
    const b = seasonView(d(2026, 12, 4), { enabled: true, hemisphere: 'north' })!.key;
    expect(a).not.toBe(b);
  });
});

describe('birthday', () => {
  const joined = d(2025, 6, 14).getTime();

  it('the yearly return of the day the pet joined', () => {
    expect(birthdayYears(joined, d(2026, 6, 14))).toBe(1);
    expect(birthdayYears(joined, d(2029, 6, 14))).toBe(4);
    expect(birthdayYears(joined, d(2026, 6, 15))).toBe(0);
    expect(ids(d(2026, 6, 14), 'north', joined)).toEqual(['birthday']);
    const v = seasonView(d(2026, 6, 14), { enabled: true, hemisphere: 'south', addedAt: joined })!;
    expect(v.trick).toBe('birthday');
    expect(v.years).toBe(1);
    expect(v.edge).toBeNull();
  });

  it('not in the first year', () => {
    expect(birthdayYears(joined, d(2025, 6, 14))).toBe(0);
    expect(birthdayYears(d(2026, 6, 14).getTime(), d(2026, 6, 14))).toBe(0);
  });

  it('no known day (addedAt 0, the legacy lead pet), or junk: no birthday', () => {
    expect(birthdayYears(0, d(1971, 1, 1))).toBe(0);
    expect(birthdayYears(Number.NaN, d(2026, 1, 1))).toBe(0);
    expect(birthdayYears(-5, d(2026, 1, 1))).toBe(0);
    expect(ids(d(2027, 1, 1), 'south', 0)).toEqual(['newyear', 'festive']);
  });

  it('29 February celebrates on the 28th in other years', () => {
    const leap = d(2024, 2, 29).getTime();
    expect(birthdayYears(leap, d(2025, 2, 28))).toBe(1);
    expect(birthdayYears(leap, d(2025, 3, 1))).toBe(0);
    expect(birthdayYears(leap, d(2028, 2, 29))).toBe(4);
    expect(birthdayYears(leap, d(2028, 2, 28))).toBe(0);
  });

  it('wins the trick over winter on the same day', () => {
    const v = seasonView(d(2026, 12, 20), { enabled: true, hemisphere: 'north', addedAt: d(2024, 12, 20).getTime() })!;
    expect(v.events).toEqual(['birthday', 'winter', 'festive']);
    expect(v.trick).toBe('birthday');
    expect(v.edge).toBe('snow'); // the decoration comes from the season
    expect(v.years).toBe(2);
  });
});

describe('event data', () => {
  it('every event has a hidden trick and copy', () => {
    for (const e of EVENTS) {
      const t = getTrick(e.trick);
      expect(t, e.trick).toBeDefined();
      expect(t!.hidden).toBe(true);
      expect(e.label.length).toBeGreaterThan(0);
      expect(e.blurb.length).toBeGreaterThan(0);
    }
    expect(new Set(seasonalTrickIds()).size).toBe(EVENTS.length);
    expect(seasonalTrickIds()).toEqual(expect.arrayContaining(['jingle', 'countdown']));
    expect(getEvent('christmas')!.priority).toBeGreaterThan(getEvent('halloween')!.priority);
    expect(getEvent('christmas')!.priority).toBeLessThan(getEvent('birthday')!.priority);
    expect(getEvent('newyear')!.priority).toBeGreaterThan(getEvent('christmas')!.priority);
    expect(getEvent('newyear')!.priority).toBeLessThan(getEvent('birthday')!.priority);
  });
});

describe('settings', () => {
  it('events on and hemisphere auto by default; missing fields fall back', () => {
    expect(defaultSettings().seasonalEvents).toBe(true);
    expect(defaultSettings().hemisphere).toBe('auto');
    const old = { ...defaultSettings() } as Record<string, unknown>;
    delete old.seasonalEvents;
    delete old.hemisphere;
    const s = sanitizeSettings(old);
    expect(s.seasonalEvents).toBe(true);
    expect(s.hemisphere).toBe('auto');
  });

  it('sanitises', () => {
    expect(sanitizeSettings({ seasonalEvents: false, hemisphere: 'south' })).toMatchObject({ seasonalEvents: false, hemisphere: 'south' });
    expect(sanitizeSettings({ seasonalEvents: 'yes', hemisphere: 'east' })).toMatchObject({ seasonalEvents: true, hemisphere: 'auto' });
  });
});

describe('Den help line', () => {
  it('says what Auto picked and what is on', () => {
    expect(hemisphereHelp({ seasonalEvents: true, hemisphere: 'auto' }, 'Australia/Sydney', d(2026, 12, 3))).toBe('Auto follows your time zone (South). December is summer: lights, not snow. On now: Festive season.');
    expect(hemisphereHelp({ seasonalEvents: true, hemisphere: 'north' }, 'Australia/Sydney', d(2026, 12, 3))).toBe('Winter brings snow from December to February. On now: Winter.');
    expect(hemisphereHelp({ seasonalEvents: false, hemisphere: 'auto' }, 'Europe/London', d(2026, 12, 3))).toBe('Auto follows your time zone (North). Winter brings snow from December to February.');
    expect(hemisphereHelp({ seasonalEvents: true, hemisphere: 'south' }, 'Europe/London', d(2026, 12, 25))).toBe('December is summer: lights, not snow. On now: Christmas.');
    expect(hemisphereHelp({ seasonalEvents: true, hemisphere: 'north' }, 'Europe/London', d(2027, 1, 1))).toBe('Winter brings snow from December to February. On now: New Year.');
  });
});
