import { describe, expect, it } from 'vitest';
import { emptyHistory, recordEvent, type HistoryFile } from '../src/shared/history';
import { buildYearCard, plainDay, plainNumber, YEAR_CARD_SUPPORT_LINE } from '../src/shared/year-card';
import { captureFileName, isCaptureFile, milestoneMoments, uniqueName } from '../src/shared/scrapbook';

const at = (day: string, h = 12) => new Date(`${day}T${String(h).padStart(2, '0')}:00:00`).getTime();
const names: Record<string, string> = { spin: 'Spin', wave: 'Wave' };
const trickName = (id: string) => names[id] ?? id;

function aYear(): HistoryFile {
  let h = emptyHistory(at('2025-12-01'));
  // 40 days of play across the year, plus one day outside the 365-day window
  h = recordEvent(h, { kind: 'treat', species: 'cat' }, at('2025-11-01'));
  for (let i = 0; i < 40; i++) {
    const d = new Date(at('2025-12-10'));
    d.setDate(d.getDate() + i * 8);
    const t = d.getTime();
    h = recordEvent(h, { kind: 'treat', species: 'cat' }, t);
    h = recordEvent(h, { kind: 'trick', species: 'cat', trick: i % 3 ? 'spin' : 'wave' }, t);
    if (i % 4 === 0) h = recordEvent(h, { kind: 'nap', species: 'cat' }, t);
    if (i % 10 === 0) h = recordEvent(h, { kind: 'coma', species: 'cat' }, t);
    h = recordEvent(h, { kind: 'pet', species: 'cat' }, t);
  }
  return h;
}

describe('buildYearCard', () => {
  const base = { now: at('2026-12-03'), petName: 'Mochi', species: 'cat', trickName, kidMode: false, supportApproved: false };

  it('a brand-new pet with an empty diary reads "1 day together", not "1 days together"', () => {
    const c = buildYearCard({ ...base, history: emptyHistory(base.now) });
    expect(c.tiles[0]).toMatchObject({ value: '1', label: 'day together' });
  });

  it('assembles the year from the last 365 days', () => {
    const c = buildYearCard({ ...base, history: aYear() });
    expect(c.title).toBe('A year with Mochi');
    expect(c.subtitle).toBe('Since 4 December 2025'); // the 365-day window's first day: the older day is outside it
    expect(c.tiles.map((t) => [t.value, t.label])).toEqual([
      ['40', 'days together'],
      ['40', 'treats shared'],
      ['14', 'naps taken'], // 10 naps + 4 food comas
      ['Spin', 'favourite trick (26 times)'],
    ]);
    expect(c.extra).toBe('Plus 40 cuddles and 4 food comas.');
    expect(c.closing).toContain('Mochi');
    expect(c.support).toBe(YEAR_CARD_SUPPORT_LINE);
    expect(c.supportGated).toBe(false);
    expect(c.fileName).toBe('perch-year-cat-2026-12-03.png');
  });

  it('keeps the Ko-fi line behind the grown-up gate in Kid-safe mode', () => {
    const kid = buildYearCard({ ...base, history: aYear(), kidMode: true });
    expect(kid.support).toBeNull();
    expect(kid.supportGated).toBe(true);
    const ok = buildYearCard({ ...base, history: aYear(), kidMode: true, supportApproved: true });
    expect(ok.support).toBe(YEAR_CARD_SUPPORT_LINE);
    expect(ok.supportGated).toBe(false);
  });

  it('is friendly on day one', () => {
    const h = recordEvent(emptyHistory(at('2026-12-03')), { kind: 'tap', species: 'dog' }, at('2026-12-03'));
    const c = buildYearCard({ ...base, history: h, petName: '' });
    expect(c.title).toBe('Our time with your pet');
    expect(c.subtitle).toBe('Since 3 December 2026');
    expect(c.tiles[0]).toMatchObject({ value: '1', label: 'day together' });
    expect(c.tiles[3].value).toBe('Still learning');
    expect(c.extra).toBe('Plus 1 tap.');
    // empty history still makes a card
    expect(buildYearCard({ ...base, history: emptyHistory(at('2026-12-03')) }).tiles[0].value).toBe('1');
  });

  it('formats without the locale', () => {
    expect(plainDay('2026-01-09')).toBe('9 January 2026');
    expect(plainNumber(1234567)).toBe('1,234,567');
  });
});

describe('scrapbook', () => {
  it('names captures by species and local time only', () => {
    const n = captureFileName('gif', 'cat', at('2026-12-03', 15));
    expect(n).toMatch(/^perch-cat-2026-12-03-15\d{4}\.gif$/);
    expect(isCaptureFile(n)).toBe(true);
    expect(captureFileName('png', '../../x', at('2026-12-03'))).toMatch(/^perch-x-2026-12-03-\d{6}\.png$/);
    expect(isCaptureFile('perch-year-cat-2026-12-03.png')).toBe(true);
    expect(isCaptureFile('perch-cat-2026-12-03-153012-2.png')).toBe(true);
    expect(isCaptureFile('holiday.png')).toBe(false);
    expect(isCaptureFile('perch-cat-2026-12-03.png.exe')).toBe(false);
  });

  it('finds a free name', () => {
    const taken = new Set(['a.png', 'a-2.png']);
    expect(uniqueName('a.png', (n) => taken.has(n))).toBe('a-3.png');
    expect(uniqueName('b.png', (n) => taken.has(n))).toBe('b.png');
  });

  it('lists milestone moments oldest first', () => {
    let h = emptyHistory(at('2026-12-01'));
    h = recordEvent(h, { kind: 'tap', species: 'cat' }, at('2026-12-01'));
    h = recordEvent(h, { kind: 'coma', species: 'cat' }, at('2026-12-02'));
    h = recordEvent(h, { kind: 'trick', species: 'cat', trick: 'wave' }, at('2026-12-03'));
    expect(milestoneMoments(h, trickName).map((m) => [m.id, m.title, m.when])).toEqual([
      ['firstDay', 'Moved in', '1 December 2026'],
      ['firstComa', 'First food coma', '2 December 2026'],
      ['firstTrick', 'First trick: Wave', '3 December 2026'],
    ]);
  });
});

describe('scrapbook IPC', () => {
  it('the Den preload uses the SCRAPBOOK_CH names (sandboxed preloads cannot import them)', async () => {
    const { readFileSync } = await import('node:fs');
    const { SCRAPBOOK_CH } = await import('../src/shared/scrapbook.js');
    const src = readFileSync('src/preload/settings.ts', 'utf8');
    for (const ch of Object.values(SCRAPBOOK_CH)) expect(src).toContain(`'${ch}'`);
  });

  it('accepts only PNG bytes for the card', async () => {
    const { isPng } = await import('../src/shared/scrapbook.js');
    expect(isPng(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0]))).toBe(true);
    expect(isPng(new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 0, 0, 0]))).toBe(false);
    expect(isPng(new Uint8Array(0))).toBe(false);
  });
});
