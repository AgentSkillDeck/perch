import { describe, expect, it } from 'vitest';
import { fitsHour, isMorningHour, launchGreeting, mentionsMorning } from '../../src/shared/first-hello.js';
import { returnGreeting, type ActivityState } from '../../src/shared/behaviour/activity.js';
import { localDay } from '../../src/shared/behaviour/clock.js';
import { SEASON_LINES } from '../../src/shared/seasons/generated.js';

describe('first hello: the greeting fits the hour', () => {
  const at = (h: number) => new Date(2026, 11, 4, h, 30).getTime();
  const ctx = (h: number, over: Partial<Parameters<typeof launchGreeting>[1]> = {}) => ({
    today: localDay(at(h)),
    lastMorningDay: null,
    now: at(h),
    lastWelcomeBackAt: 0,
    welcomeGapMs: 2 * 3_600_000,
    introducing: false,
    ...over,
  });

  it('morning only from 04:00 up to noon', () => {
    expect([3, 4, 9, 11, 12, 15, 21, 23].map(isMorningHour)).toEqual([false, true, true, true, false, false, false, false]);
  });

  it('launch: morning before noon, welcomeBack after, never "Good morning!" at 9 pm', () => {
    expect(launchGreeting(3, ctx(3))).toBeNull();
    expect(launchGreeting(8, ctx(8))).toBe('morning');
    expect(launchGreeting(13, ctx(13))).toBe('welcomeBack');
    expect(launchGreeting(21, ctx(21))).toBe('welcomeBack');
    // once a day: today's launch greeting was used
    expect(launchGreeting(21, ctx(21, { lastMorningDay: localDay(at(21)) }))).toBeNull();
    // a welcomeBack less than 2 h ago: quiet
    expect(launchGreeting(21, ctx(21, { lastWelcomeBackAt: at(21) - 3_600_000 }))).toBeNull();
    // a brand-new pet: its hello is the greeting
    expect(launchGreeting(8, ctx(8, { introducing: true }))).toBe('skip');
    expect(launchGreeting(21, ctx(21, { introducing: true }))).toBe('skip');
  });

  it('season greetings: no "Morning!" line after noon, for any pet (they stay for the morning)', () => {
    expect(mentionsMorning('Morning! The world went white overnight.')).toBe(true);
    expect(mentionsMorning('Good morning. Winter has arrived, as scheduled.')).toBe(true);
    expect(mentionsMorning('Snow outside. My nose says cold.')).toBe(false);
    let dropped = 0;
    for (const [species, file] of Object.entries(SEASON_LINES)) {
      const greets = file.lines.filter((l) => l.trigger === 'greet');
      const evening = fitsHour(greets, 21);
      expect(evening.some((l) => mentionsMorning(l.say)), species).toBe(false);
      expect(fitsHour(greets, 9)).toEqual(greets);
      dropped += greets.length - evening.length;
      // every set that had greet lines still has one in the evening, so the pet still greets for the season
      for (const set of new Set(greets.map((l) => l.set))) expect(evening.some((l) => l.set === set), `${species} ${set}`).toBe(true);
    }
    expect(dropped).toBeGreaterThan(0);
  });

  it('coming back in the evening after a long break says welcome back, not good morning', () => {
    const away = (since: number): ActivityState => ({ activity: 'away', lastInputAt: since, awaySince: since });
    const active = (now: number): ActivityState => ({ activity: 'active', lastInputAt: now, awaySince: null });
    const rctx = { asleep: false, lastMorningDay: null, lastWelcomeBackAt: 0 };
    expect(returnGreeting(away(at(9) - 31 * 60_000), active(at(9)), at(9), rctx)).toBe('morning');
    expect(returnGreeting(away(at(19) - 31 * 60_000), active(at(19)), at(19), rctx)).toBe('welcomeBack');
  });
});
