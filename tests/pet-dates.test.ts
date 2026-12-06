import { describe, expect, it } from 'vitest';
import { daysUntil, isAnniversary, joinedYears, localDay, parseDay, sanitizeDay, sanitizePetDates, specialDay, type DayParts } from '../src/shared/pet-dates.js';
import { activeEvents, primarySets, seasonView } from '../src/shared/seasons/events.js';
import { remembrancePool, REMEMBRANCE_LINES } from '../src/shared/seasons/lines.js';
import { getTrick } from '../src/shared/tricks/index.js';
import { applyPetsAction, adoptPet, parsePetsAction } from '../src/shared/household/pets-actions.js';
import { defaultSettings, sanitizePetInstance, type PetInstance, type Settings } from '../src/shared/settings.js';
import { buildCard, serializeCard } from '../src/shared/friends/card.js';
import { cardLinkFor } from '../src/shared/friends/card-link.js';
import { memorialSafe } from '../src/shared/my-pet/memory-lines.js';

const day = (y: number, m: number, d: number): DayParts => ({ y, m, d });
const local = (y: number, m: number, d: number, h = 9) => new Date(y, m - 1, d, h, 0, 0);
const on = { enabled: true, hemisphere: 'south' as const };

describe('pet dates: parsing and cleaning', () => {
  it('accepts real calendar days, with or without a year', () => {
    expect(parseDay('2019-03-12')).toEqual({ y: 2019, m: 3, d: 12 });
    expect(parseDay('--03-12')).toEqual({ y: null, m: 3, d: 12 });
    expect(parseDay('2020-02-29')).toEqual({ y: 2020, m: 2, d: 29 });
    expect(parseDay('--02-29')).toEqual({ y: null, m: 2, d: 29 });
  });

  it('refuses days that do not exist, junk and the distant past', () => {
    for (const bad of ['2023-02-29', '2024-13-01', '2024-04-31', '2024-00-10', '1890-01-01', '12/03/2019', '', 5, null, {}, '2024-1-5']) {
      expect(parseDay(bad), String(bad)).toBeNull();
    }
  });

  it('drops a day in the future when today is known, and cleans the label', () => {
    expect(sanitizeDay('2027-01-01', day(2026, 12, 6))).toBeUndefined();
    expect(sanitizeDay('2026-12-06', day(2026, 12, 6))).toBe('2026-12-06');
    expect(sanitizeDay('--12-25', day(2026, 12, 6))).toBe('--12-25');
    expect(sanitizePetDates({ birthday: '2018-05-02', cameHome: '2018-08-01', cameHomeLabel: 'gotcha' })).toEqual({ birthday: '2018-05-02', cameHome: '2018-08-01', cameHomeLabel: 'gotcha' });
    // the default label is not stored; junk labels are dropped
    expect(sanitizePetDates({ cameHome: '2018-08-01', cameHomeLabel: 'came-home' })).toEqual({ cameHome: '2018-08-01' });
    expect(sanitizePetDates({ cameHome: '2018-08-01', cameHomeLabel: 'party' })).toEqual({ cameHome: '2018-08-01' });
    expect(sanitizePetDates({ birthday: 'soon' })).toBeNull();
    expect(sanitizePetDates(null)).toBeNull();
    expect(sanitizePetDates([])).toBeNull();
  });
});

describe('pet dates: which day it is', () => {
  it('a birthday comes round every year, never on the day itself or before it', () => {
    const b = parseDay('2019-03-12')!;
    expect(isAnniversary(b, day(2026, 3, 12))).toBe(true);
    expect(isAnniversary(b, day(2026, 3, 13))).toBe(false);
    expect(isAnniversary(b, day(2019, 3, 12))).toBe(false);
    expect(isAnniversary(b, day(2018, 3, 12))).toBe(false);
    expect(specialDay({ addedAt: 0, dates: { birthday: '2019-03-12' } }, day(2026, 3, 12))).toEqual({ kind: 'birthday', years: 7 });
  });

  it('a year we do not know: every year, no age', () => {
    expect(specialDay({ addedAt: 0, dates: { birthday: '--03-12' } }, day(2026, 3, 12))).toEqual({ kind: 'birthday', years: null });
  });

  it('29 February: on the day in leap years, on 28 February in the others', () => {
    const leapling = { addedAt: 0, dates: { birthday: '2020-02-29' } };
    expect(specialDay(leapling, day(2024, 2, 29))?.years).toBe(4);
    expect(specialDay(leapling, day(2024, 2, 28))).toBeNull();
    expect(specialDay(leapling, day(2025, 2, 28))?.years).toBe(5);
    expect(specialDay(leapling, day(2025, 3, 1))).toBeNull();
    expect(specialDay({ addedAt: 0, dates: { cameHome: '--02-29' } }, day(2027, 2, 28))?.kind).toBe('cameHome');
    expect(daysUntil(parseDay('--02-29')!, day(2027, 2, 1))).toBe(27);
    expect(daysUntil(parseDay('--02-29')!, day(2028, 2, 1))).toBe(28);
  });

  it('came home day carries its label; one day for both is one birthday party', () => {
    expect(specialDay({ addedAt: 0, dates: { cameHome: '2021-08-01', cameHomeLabel: 'gotcha' } }, day(2026, 8, 1))).toEqual({ kind: 'cameHome', years: 5, label: 'gotcha' });
    expect(specialDay({ addedAt: 0, dates: { cameHome: '2021-08-01' } }, day(2026, 8, 1))?.label).toBe('came-home');
    const both = specialDay({ addedAt: 0, dates: { birthday: '2020-08-01', cameHome: '2021-08-01' } }, day(2026, 8, 1));
    expect(both).toEqual({ kind: 'birthday', years: 6, alsoCameHome: true });
    expect(activeEvents(local(2026, 8, 1), { ...on, pet: { addedAt: 0, dates: { birthday: '2020-08-01', cameHome: '2021-08-01' } } }).map((e) => e.id)).toEqual(['birthday']);
  });

  it('existing pets keep the day they joined Perch until a real day is set', () => {
    const joined = local(2024, 6, 14, 15).getTime();
    expect(specialDay({ addedAt: joined }, localDay(local(2026, 6, 14).getTime()))).toEqual({ kind: 'joined', years: 2 });
    expect(joinedYears(joined, day(2024, 6, 14))).toBe(0); // not in the first year
    // a real birthday on another day replaces the join day
    expect(specialDay({ addedAt: joined, dates: { birthday: '2023-01-02' } }, localDay(local(2026, 6, 14).getTime()))).toBeNull();
    expect(specialDay({ addedAt: joined, dates: { cameHome: '2023-01-02' } }, localDay(local(2026, 6, 14).getTime()))).toBeNull();
    // and the old seasonView input (addedAt only) still works
    expect(seasonView(local(2026, 6, 14), { ...on, addedAt: joined })?.events).toEqual(['birthday']);
  });

  it('a memorial pet: a quiet remembrance on its days, never the join day, never a party', () => {
    const joined = local(2022, 6, 14).getTime();
    const pet = { addedAt: joined, memorial: true, dates: { birthday: '2012-04-03', cameHome: '2012-06-20', remembrance: '2025-09-10' } };
    expect(specialDay(pet, day(2026, 4, 3))).toEqual({ kind: 'remembrance', years: null, of: 'birthday' });
    expect(specialDay(pet, day(2026, 6, 20))).toEqual({ kind: 'remembrance', years: null, of: 'cameHome' });
    expect(specialDay(pet, day(2026, 9, 10))).toEqual({ kind: 'remembrance', years: null, of: 'remembrance' });
    expect(specialDay(pet, day(2025, 9, 10))?.of).toBe('remembrance'); // the day itself, the first year
    expect(specialDay(pet, day(2026, 6, 14))).toBeNull(); // the day it joined Perch: nothing
    expect(specialDay({ addedAt: joined, memorial: true }, day(2026, 6, 14))).toBeNull();
    const view = seasonView(local(2026, 4, 3), { ...on, pet })!;
    expect(view.events).toEqual(['remembrance']);
    expect(view.trick).toBe('remembrance');
    expect(view.years).toBe(0);
    expect(primarySets(view)).toEqual(['remembrance']);
    // on Christmas the remembrance leads, so no Christmas trick plays for it that day
    const xmas = seasonView(local(2026, 12, 25), { ...on, pet: { ...pet, dates: { remembrance: '2025-12-25' } } })!;
    expect(xmas.events[0]).toBe('remembrance');
    expect(xmas.trick).toBe('remembrance');
  });

  it('the remembrance trick and lines are quiet: no confetti, no stickers, gentle words only', () => {
    const t = getTrick('remembrance')!;
    expect(t.hidden).toBe(true);
    const calls: string[] = [];
    const ctx = {
      pet: { x: 0, y: 0, width: 100, height: 100, cx: 50, cy: 50, feetY: 100, facing: 1 as const },
      view: { width: 800, height: 600 },
      scale: 1,
      quips: [],
      rng: () => 0.5,
      spawn: (p: { kind: string }) => calls.push(`spawn:${p.kind}`),
      sticker: () => calls.push('sticker'),
      after: (_ms: number, f: () => void) => f(),
      runTrick: (id: string) => calls.push(`trick:${id}`),
    };
    t.run(ctx as never);
    expect(calls.every((c) => c === 'spawn:spark')).toBe(true);
    expect(calls.length).toBeGreaterThan(0);
    for (const l of REMEMBRANCE_LINES) {
      expect(l.say, l.id).not.toMatch(/!|rainbow|bridge|heaven|cheer|years? (ago|since)|party|cake|confetti/i);
      expect(l.emoji).toEqual([]);
      expect(l.action).toBe('none');
      expect(memorialSafe(l.say), l.id).toBe(true);
    }
    for (const of of ['birthday', 'cameHome', 'remembrance'] as const) expect(remembrancePool(of).length).toBeGreaterThanOrEqual(2);
  });

  it('events off: no birthday, came home or remembrance day either', () => {
    expect(activeEvents(local(2026, 3, 12), { enabled: false, hemisphere: 'north', pet: { addedAt: 0, dates: { birthday: '2019-03-12' } } })).toEqual([]);
  });
});

describe('pet dates: time zones', () => {
  // 2026-03-12 08:00 in Sydney is still 2026-03-11 in Los Angeles
  const instant = Date.UTC(2026, 2, 11, 21, 0, 0);
  it('today is the local calendar day of the zone', () => {
    expect(localDay(instant, 'Australia/Sydney')).toEqual(day(2026, 3, 12));
    expect(localDay(instant, 'America/Los_Angeles')).toEqual(day(2026, 3, 11));
    expect(localDay(instant, 'UTC')).toEqual(day(2026, 3, 11));
  });

  it('a birthday is a calendar day: it is the 12th in Sydney and not yet in Los Angeles', () => {
    const pet = { addedAt: 0, dates: { birthday: '2019-03-12' } };
    expect(specialDay(pet, localDay(instant, 'Australia/Sydney'))?.kind).toBe('birthday');
    expect(specialDay(pet, localDay(instant, 'America/Los_Angeles'))).toBeNull();
    // and it ends at local midnight: late on the 12th in LA is still the birthday there
    expect(specialDay(pet, localDay(Date.UTC(2026, 2, 13, 6, 30), 'America/Los_Angeles'))?.kind).toBe('birthday');
  });

  it('the join day is read in the zone too, so it does not drift a day', () => {
    const joined = Date.UTC(2024, 5, 13, 23, 0); // 14 June 09:00 in Brisbane
    expect(joinedYears(joined, day(2026, 6, 14), 'Australia/Brisbane')).toBe(2);
    expect(joinedYears(joined, day(2026, 6, 13), 'Australia/Brisbane')).toBe(0);
  });

  it('an unknown zone falls back to the local clock', () => {
    const d = new Date(instant);
    expect(localDay(instant, 'Not/AZone')).toEqual(day(d.getFullYear(), d.getMonth() + 1, d.getDate()));
  });
});

describe('pet dates: saved per pet, kept private', () => {
  const base = (): Settings => {
    const s = defaultSettings();
    return { ...s, pets: [{ ...s.pets[0], id: 'p_aaaaaa', addedAt: 1 }] };
  };

  it('the Pets pane sets and clears them; bad days are refused', () => {
    const now = Date.UTC(2026, 11, 6);
    const a = parsePetsAction('pets:update', { id: 'p_aaaaaa', dates: { birthday: '2019-03-12', cameHome: '2019-06-01', cameHomeLabel: 'adoption' } })!;
    const r = applyPetsAction(base(), a, now, Math.random);
    expect(r.ok && r.settings.pets[0].dates).toEqual({ birthday: '2019-03-12', cameHome: '2019-06-01', cameHomeLabel: 'adoption' });
    const s1 = r.ok ? r.settings : base();
    const cleared = applyPetsAction(s1, { type: 'update', id: 'p_aaaaaa', dates: { birthday: '' } }, now, Math.random);
    expect(cleared.ok && cleared.settings.pets[0].dates).toBeUndefined();
    const nulled = applyPetsAction(s1, { type: 'update', id: 'p_aaaaaa', dates: null }, now, Math.random);
    expect(nulled.ok && nulled.settings.pets[0].dates).toBeUndefined();
    expect(applyPetsAction(s1, { type: 'update', id: 'p_aaaaaa', dates: { birthday: '2023-02-29' } }, now, Math.random).ok).toBe(false);
    expect(applyPetsAction(s1, { type: 'update', id: 'p_aaaaaa', dates: { birthday: '2027-01-01' } }, now, Math.random).ok).toBe(false);
    expect(parsePetsAction('pets:update', { id: 'p_aaaaaa', dates: 'tomorrow' })).toBeNull();
  });

  it('survive a settings round trip, and junk is dropped', () => {
    const inst = sanitizePetInstance({ id: 'p_bbbbbb', species: 'cat', color: null, name: '', size: null, position: null, addedAt: 5, dates: { birthday: '2015-07-04', remembrance: 'x' } }) as PetInstance;
    expect(inst.dates).toEqual({ birthday: '2015-07-04' });
    expect(sanitizePetInstance({ id: 'p_bbbbbb', species: 'cat', addedAt: 5, dates: { birthday: 'nope' } })?.dates).toBeUndefined();
  });

  it('go with the pet when "Make one like my pet" turns it into another kind', () => {
    const s = base();
    s.pets[0] = { ...s.pets[0], species: 'cat', dates: { birthday: '2019-03-12' } };
    const r = adoptPet(s, { target: 'p_aaaaaa', species: 'dog', name: 'Rex', color: null, profile: null, halo: false }, Date.UTC(2026, 11, 6), Math.random);
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.settings.pets.find((p) => p.id === r.id)?.dates).toEqual({ birthday: '2019-03-12' });
  });

  it('are never in a pet card, its file or its link', () => {
    const inst = { species: 'cat', color: null, name: 'Mochi', profile: { memorial: true, dials: null, memories: { toy: 'mouse', food: '', spot: '', things: [] } }, dates: { birthday: '2015-07-04', remembrance: '2025-01-02' } };
    const card = buildCard(inst as never);
    const text = serializeCard(card);
    expect(text).not.toMatch(/2015|2025|birthday|remembrance|dates/);
    expect(JSON.stringify(cardLinkFor(inst as never).card)).not.toMatch(/2015|2025|dates/);
  });
});
