import { describe, expect, it } from 'vitest';
import {
  BUDGET_KINDS,
  can,
  defaultBudget,
  inQuietHours,
  recordInviteAccept,
  recordInviteDecline,
  refill,
  silence,
  spend,
  type Gates,
} from '../../src/shared/behaviour/budget.js';

const T0 = 1_700_000_000_000;
const MIN = 60_000;

function gates(over: Partial<Gates> = {}): Gates {
  return { dnd: false, quietHours: false, activity: 'present', sounds: true, speechBubbles: true, invitesEnabled: true, ...over };
}

describe('budget', () => {
  it('27. setPiece: one spend, then can is false until 15 min later', () => {
    let b = defaultBudget(T0);
    expect(can(b, 'setPiece', gates(), T0)).toBe(true);
    b = spend(b, 'setPiece', T0);
    expect(can(b, 'setPiece', gates(), T0)).toBe(false);
    expect(can(b, 'setPiece', gates(), T0 + 14 * MIN + 59_000)).toBe(false);
    expect(can(b, 'setPiece', gates(), T0 + 15 * MIN)).toBe(true);
    // capacity caps the refill
    const full = refill(b, T0 + 10 * 3_600_000);
    expect(full.tokens.setPiece).toBe(1);
    expect(full.tokens.sound).toBe(2);
  });

  it('28. DND or quiet hours block every unprompted kind; inQuietHours handles wrap past midnight', () => {
    const b = defaultBudget(T0);
    for (const k of BUDGET_KINDS) {
      expect(can(b, k, gates(), T0), k).toBe(true);
      expect(can(b, k, gates({ dnd: true }), T0), `${k} dnd`).toBe(false);
      expect(can(b, k, gates({ quietHours: true }), T0), `${k} quiet`).toBe(false);
    }
    const qh = { enabled: true, start: '22:00', end: '08:00' };
    expect(inQuietHours(qh, 23 * 60 + 30)).toBe(true);
    expect(inQuietHours(qh, 7 * 60 + 59)).toBe(true);
    expect(inQuietHours(qh, 8 * 60)).toBe(false);
    expect(inQuietHours(qh, 21 * 60 + 59)).toBe(false);
    expect(inQuietHours(qh, 22 * 60)).toBe(true);
    expect(inQuietHours({ ...qh, enabled: false }, 23 * 60)).toBe(false);
    const day = { enabled: true, start: '09:00', end: '17:00' };
    expect(inQuietHours(day, 12 * 60)).toBe(true);
    expect(inQuietHours(day, 17 * 60)).toBe(false);
    expect(inQuietHours(day, 3 * 60)).toBe(false);
    expect(inQuietHours({ enabled: true, start: '25:00', end: '08:00' }, 60)).toBe(false);
  });

  it('28b. activity gates: active blocks setPiece/bubble/approach, away blocks everything; settings switches', () => {
    const b = defaultBudget(T0);
    const active = gates({ activity: 'active' });
    expect(can(b, 'setPiece', active, T0)).toBe(false);
    expect(can(b, 'bubble', active, T0)).toBe(false);
    expect(can(b, 'approach', active, T0)).toBe(false);
    expect(can(b, 'sound', active, T0)).toBe(true);
    for (const k of BUDGET_KINDS) expect(can(b, k, gates({ activity: 'away' }), T0), k).toBe(false);
    expect(can(b, 'sound', gates({ sounds: false }), T0)).toBe(false);
    expect(can(b, 'bubble', gates({ speechBubbles: false }), T0)).toBe(false);
    expect(can(b, 'invite', gates({ invitesEnabled: false }), T0)).toBe(false);
    const silent = silence(b, T0 + 10 * MIN);
    for (const k of BUDGET_KINDS) expect(can(silent, k, gates(), T0 + 9 * MIN), k).toBe(false);
    expect(can(silent, 'setPiece', gates(), T0 + 10 * MIN)).toBe(true);
  });

  it('29. three invite declines in a row: can(invite) is false for 7 days', () => {
    let b = defaultBudget(T0);
    b = recordInviteDecline(b, T0);
    b = recordInviteDecline(b, T0 + 1000);
    expect(can(b, 'invite', gates(), T0 + 2000)).toBe(true);
    b = recordInviteDecline(b, T0 + 2000);
    expect(can(b, 'invite', gates(), T0 + 2000)).toBe(false);
    expect(can(b, 'invite', gates(), T0 + 2000 + 7 * 24 * 3_600_000 - 1)).toBe(false);
    expect(can(b, 'invite', gates(), T0 + 2000 + 7 * 24 * 3_600_000)).toBe(true);
    // an accept resets the streak
    let c = recordInviteDecline(recordInviteDecline(defaultBudget(T0), T0), T0);
    c = recordInviteAccept(c);
    c = recordInviteDecline(c, T0);
    expect(can(c, 'invite', gates(), T0)).toBe(true);
    // invites are 2 per day
    let d = spend(spend(defaultBudget(T0), 'invite', T0), 'invite', T0);
    expect(can(d, 'invite', gates(), T0)).toBe(false);
    expect(can(d, 'invite', gates(), T0 + 12 * 3_600_000)).toBe(true);
    d = refill(d, T0 + 12 * 3_600_000);
    expect(d.tokens.invite).toBeCloseTo(1, 9);
  });

  it('30. spend on an empty bucket throws', () => {
    const b = spend(defaultBudget(T0), 'bubble', T0);
    expect(() => spend(b, 'bubble', T0)).toThrow(/underflow/);
    expect(() => spend(b, 'bubble', T0 + 30 * MIN)).not.toThrow();
    let s = defaultBudget(T0);
    s = spend(s, 'sound', T0);
    s = spend(s, 'sound', T0);
    expect(() => spend(s, 'sound', T0)).toThrow();
  });
});
