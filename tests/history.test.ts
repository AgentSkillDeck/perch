import { describe, expect, it } from 'vitest';
import {
  aggregate, anniversaryNear, dayBefore, daysBetween, emptyHistory, favouriteTrick, HISTORY_KEEP_DAYS, parseHistory, pruneHistory, recordEvent, yearCardDue, type HistoryFile,
} from '../src/shared/history';

const at = (day: string, h = 12) => new Date(`${day}T${String(h).padStart(2, '0')}:00:00`).getTime();

function play(h: HistoryFile, day: string, ...events: Parameters<typeof recordEvent>[1][]): HistoryFile {
  for (const e of events) h = recordEvent(h, e, at(day));
  return h;
}

describe('recordEvent', () => {
  it('counts per local day and keeps species and trick ids', () => {
    let h = emptyHistory(at('2026-12-01'));
    h = play(h, '2026-12-01', { kind: 'tap', species: 'cat' }, { kind: 'tap', species: 'cat' }, { kind: 'trick', species: 'dog', trick: 'spin' }, { kind: 'treat', species: 'cat' });
    h = play(h, '2026-12-02', { kind: 'nap', species: 'cat' }, { kind: 'pet', species: 'cat' }, { kind: 'game', species: 'dog' });
    expect(h.days).toHaveLength(2);
    expect(h.days[0]).toMatchObject({ day: '2026-12-01', taps: 2, tricks: 1, treats: 1, species: ['cat', 'dog'], trickIds: { spin: 1 } });
    expect(h.days[1]).toMatchObject({ day: '2026-12-02', naps: 1, pets: 1, games: 1, species: ['cat', 'dog'] });
  });

  it('sets first-time milestones once', () => {
    let h = emptyHistory(at('2026-12-01'));
    h = play(h, '2026-12-01', { kind: 'tap', species: 'cat' });
    h = play(h, '2026-12-03', { kind: 'trick', species: 'cat', trick: 'wave' }, { kind: 'coma', species: 'cat' });
    h = play(h, '2026-12-05', { kind: 'trick', species: 'cat', trick: 'spin' }, { kind: 'coma', species: 'cat' }, { kind: 'game', species: 'cat' });
    expect(h.milestones).toEqual({ firstDay: '2026-12-01', firstTrick: { day: '2026-12-03', id: 'wave' }, firstComa: '2026-12-03', firstGame: '2026-12-05' });
  });

  it('never stores junk species or trick ids', () => {
    const h = play(emptyHistory(at('2026-12-01')), '2026-12-01', { kind: 'trick', species: '/Users/me/secret', trick: '<b>x</b>' });
    expect(h.days[0].species).toEqual([]);
    expect(h.days[0].trickIds).toEqual({});
    expect(h.days[0].tricks).toBe(1);
    expect(JSON.stringify(h)).not.toContain('Users');
  });

  it('keeps days in order when the clock goes backwards', () => {
    let h = play(emptyHistory(at('2026-12-01')), '2026-12-05', { kind: 'tap', species: 'cat' });
    h = play(h, '2026-12-03', { kind: 'tap', species: 'cat' });
    h = play(h, '2026-12-05', { kind: 'tap', species: 'cat' });
    expect(h.days.map((d) => [d.day, d.taps])).toEqual([['2026-12-03', 1], ['2026-12-05', 2]]);
  });
});

describe('pruneHistory', () => {
  it('drops days older than two years by date, not count', () => {
    const now = at('2026-12-03');
    const h: HistoryFile = { ...emptyHistory(now, '2023-01-01'), days: ['2023-06-01', dayBefore(now, HISTORY_KEEP_DAYS), dayBefore(now, HISTORY_KEEP_DAYS - 1), '2026-01-01', '2026-12-03'].map((day) => ({ ...emptyDayOf(day) })) };
    const p = pruneHistory(h, now);
    expect(p.days.map((d) => d.day)).toEqual([dayBefore(now, HISTORY_KEEP_DAYS - 1), '2026-01-01', '2026-12-03']);
    // the milestones and the start day survive pruning
    expect(p.since).toBe('2023-01-01');
  });

  it('drops future-dated junk', () => {
    const now = at('2026-12-03');
    const h: HistoryFile = { ...emptyHistory(now), days: [emptyDayOf('2026-12-03'), emptyDayOf('2030-01-01')] };
    expect(pruneHistory(h, now).days.map((d) => d.day)).toEqual(['2026-12-03']);
  });
});

function emptyDayOf(day: string) {
  return { day, taps: 1, pets: 0, treats: 0, tricks: 0, games: 0, naps: 0, comas: 0, species: ['cat'], trickIds: {} };
}

describe('parseHistory', () => {
  it('survives junk and keeps the good parts', () => {
    const now = at('2026-12-03');
    expect(parseHistory(null, now).days).toEqual([]);
    expect(parseHistory('nope', now).since).toBe('2026-12-03');
    const h = parseHistory(
      {
        since: '2026-11-01',
        days: [
          { day: '2026-12-01', taps: 3, treats: -4, naps: 'x', species: ['cat', 7, '../x'], trickIds: { spin: 2, 'bad id': 4, wave: -1 } },
          { day: 'yesterday', taps: 9 },
          { day: '2026-11-30', taps: 1.7 },
        ],
        milestones: { firstDay: '2026-11-30', firstTrick: { day: '2026-12-01', id: 'spin' }, firstComa: 12 },
        yearCardShownFor: 1,
        extra: 'ignored',
      },
      now,
    );
    expect(h.days.map((d) => d.day)).toEqual(['2026-11-30', '2026-12-01']);
    expect(h.days[0].taps).toBe(1);
    expect(h.days[1]).toMatchObject({ taps: 3, treats: 0, naps: 0, species: ['cat'], trickIds: { spin: 2 } });
    expect(h.milestones).toEqual({ firstDay: '2026-11-30', firstTrick: { day: '2026-12-01', id: 'spin' } });
    expect(h.since).toBe('2026-11-01');
    expect(h.yearCardShownFor).toBe(1);
  });

  it('takes an earlier install day as the start', () => {
    expect(parseHistory({}, at('2026-12-03'), '2025-06-01').since).toBe('2025-06-01');
    expect(parseHistory({ since: '2026-01-01' }, at('2026-12-03'), '2025-06-01').since).toBe('2025-06-01');
    // a start day in the future is ignored
    expect(emptyHistory(at('2026-12-03'), '2027-01-01').since).toBe('2026-12-03');
  });
});

describe('aggregate', () => {
  it('sums a date range and ranks species by active days', () => {
    let h = emptyHistory(at('2026-01-01'));
    h = play(h, '2026-01-01', { kind: 'treat', species: 'dog' });
    h = play(h, '2026-06-01', { kind: 'treat', species: 'cat' }, { kind: 'trick', species: 'cat', trick: 'spin' });
    h = play(h, '2026-06-02', { kind: 'trick', species: 'cat', trick: 'spin' }, { kind: 'trick', species: 'cat', trick: 'wave' }, { kind: 'nap', species: 'cat' });
    h = play(h, '2026-12-01', { kind: 'tap', species: 'dog' });
    const t = aggregate(h, '2026-06-01', '2026-12-31');
    expect(t).toMatchObject({ activeDays: 3, treats: 1, tricks: 3, naps: 1, taps: 1, trickIds: { spin: 2, wave: 1 }, first: '2026-06-01', last: '2026-12-01' });
    expect(t.species).toEqual(['cat', 'dog']);
    expect(aggregate(h, '2027-01-01', '2027-12-31')).toMatchObject({ activeDays: 0, first: null, last: null });
  });

  it('picks a stable favourite trick', () => {
    expect(favouriteTrick({})).toBeNull();
    expect(favouriteTrick({ wave: 3, spin: 3, dance: 1 })).toEqual({ id: 'spin', times: 3 });
    expect(favouriteTrick({ wave: 4, spin: 3 })).toEqual({ id: 'wave', times: 4 });
  });
});

describe('anniversaries', () => {
  it('counts calendar days', () => {
    expect(daysBetween('2025-12-03', '2026-12-03')).toBe(365);
    expect(daysBetween('2026-03-28', '2026-03-30')).toBe(2);
  });

  it('opens 3 days before and closes 14 days after', () => {
    expect(anniversaryNear('2025-12-10', at('2026-12-06'))).toBeNull();
    expect(anniversaryNear('2025-12-10', at('2026-12-07'))).toBe(1);
    expect(anniversaryNear('2025-12-10', at('2026-12-24'))).toBe(1);
    expect(anniversaryNear('2025-12-10', at('2026-12-25'))).toBeNull();
    expect(anniversaryNear('2026-12-03', at('2026-12-03'))).toBeNull(); // day one is not an anniversary
    expect(anniversaryNear('2024-12-30', at('2027-01-05'))).toBe(2); // across new year
    expect(anniversaryNear('2024-02-29', at('2025-02-28'))).toBe(1);
  });

  it('is due once per anniversary', () => {
    const h = { ...emptyHistory(at('2025-12-03')), since: '2025-12-03' };
    expect(yearCardDue(h, at('2026-12-04'))).toBe(1);
    expect(yearCardDue({ ...h, yearCardShownFor: 1 }, at('2026-12-04'))).toBeNull();
    expect(yearCardDue({ ...h, yearCardShownFor: 1 }, at('2027-12-04'))).toBe(2);
    expect(yearCardDue(h, at('2026-06-01'))).toBeNull();
  });
});

describe('keepDiary setting', () => {
  it('defaults on, survives junk and missing fields', async () => {
    const { defaultSettings, sanitizeSettings } = await import('../src/shared/settings.js');
    expect(defaultSettings().keepDiary).toBe(true);
    expect(sanitizeSettings({ keepDiary: 'nope' }).keepDiary).toBe(true);
    expect(sanitizeSettings({}).keepDiary).toBe(true);
    expect(sanitizeSettings({ keepDiary: false }).keepDiary).toBe(false);
  });
});
