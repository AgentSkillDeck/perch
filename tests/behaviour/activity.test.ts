import { describe, expect, it } from 'vitest';
import { classifyActivity, defaultActivity, returnGreeting, type ActivityState } from '../../src/shared/behaviour/activity.js';
import { localDay } from '../../src/shared/behaviour/clock.js';

const T0 = new Date(2026, 0, 5, 9, 0, 0).getTime(); // 09:00 local

describe('activity', () => {
  it('31. idleSec 1 → active; idleSec 5 at +5 s still active (hysteresis); +12 s → present; 200 → away', () => {
    let s: ActivityState = classifyActivity(defaultActivity(T0 - 60_000), 1, T0);
    expect(s.activity).toBe('active');
    expect(s.lastInputAt).toBe(T0 - 1000);
    s = classifyActivity(s, 5, T0 + 5000);
    expect(s.activity).toBe('active');
    s = classifyActivity(s, 12, T0 + 12_000);
    expect(s.activity).toBe('present');
    expect(s.awaySince).toBeNull();
    s = classifyActivity(s, 200, T0 + 200_000);
    expect(s.activity).toBe('away');
    expect(s.awaySince).toBe(T0 + 200_000 - 200_000);
    const back = classifyActivity(s, 0, T0 + 300_000);
    expect(back.activity).toBe('active');
    expect(back.awaySince).toBeNull();
    expect(classifyActivity(defaultActivity(T0 - 60_000), 120, T0 + 120_000).activity).toBe('present');
    expect(classifyActivity(defaultActivity(T0 - 60_000), 121, T0 + 121_000).activity).toBe('away');
  });

  it('returnGreeting: > 30 min away → morning once a day (after 04:00), else welcomeBack ≤ 1 per 2 h; asleep → wake', () => {
    const away = (since: number): ActivityState => ({ activity: 'away', lastInputAt: since, awaySince: since });
    const active = (now: number): ActivityState => ({ activity: 'active', lastInputAt: now, awaySince: null });
    const ctx = { asleep: false, lastMorningDay: null, lastWelcomeBackAt: 0 };
    const now = T0;
    expect(returnGreeting(away(now - 31 * 60_000), active(now), now, ctx)).toBe('morning');
    expect(returnGreeting(away(now - 31 * 60_000), active(now), now, { ...ctx, lastMorningDay: localDay(now) })).toBe('welcomeBack');
    expect(returnGreeting(away(now - 31 * 60_000), active(now), now, { ...ctx, lastMorningDay: localDay(now), lastWelcomeBackAt: now - 3_600_000 })).toBeNull();
    expect(returnGreeting(away(now - 31 * 60_000), active(now), now, { ...ctx, asleep: true, lastMorningDay: localDay(now), lastWelcomeBackAt: now - 3_600_000 })).toBe('wake');
    // 03:00: not morning yet
    const night = new Date(2026, 0, 5, 3, 0, 0).getTime();
    expect(returnGreeting(away(night - 31 * 60_000), active(night), night, ctx)).toBe('welcomeBack');
    // short absence: nothing, unless asleep
    expect(returnGreeting(away(now - 5 * 60_000), active(now), now, ctx)).toBeNull();
    expect(returnGreeting(away(now - 5 * 60_000), active(now), now, { ...ctx, asleep: true })).toBe('wake');
    // not a return
    expect(returnGreeting({ activity: 'present', lastInputAt: now, awaySince: null }, active(now), now, ctx)).toBeNull();
    expect(returnGreeting(away(now - 3_600_000), { activity: 'present', lastInputAt: now, awaySince: null }, now, ctx)).toBeNull();
  });
});
