import { describe, expect, it } from 'vitest';
import { defaultBudget, refill, type BudgetState, type Gates } from '../../src/shared/behaviour/budget.js';
import { initialRefresh, intervalMs, pickKind, refreshPlan, respondRefresh, stepRefresh, type RefreshEvent, type RefreshInput, type RefreshState } from '../../src/shared/attention/refresh.js';
import type { Activity } from '../../src/shared/behaviour/activity.js';

const GATES: Gates = { dnd: false, quietHours: false, activity: 'present', sounds: true, speechBubbles: true, invitesEnabled: true };
const MIN = 60_000;

function inp(now: number, over: Partial<RefreshInput> = {}): RefreshInput {
  return { now, idleSec: 20, enabled: true, intervalMin: 50, gatesOpen: true, activity: 'present', budget: defaultBudget(0), budgetGates: GATES, petAsleep: false, ...over };
}

/** Feed the scheduler every 5 s (the existing idle poll). */
function run(ms: number, over: (now: number) => Partial<RefreshInput> = () => ({}), answer?: (e: RefreshEvent, s: RefreshState, now: number) => RefreshState) {
  let s = initialRefresh(0);
  let budget: BudgetState = defaultBudget(0);
  const log: { at: number; e: RefreshEvent }[] = [];
  for (let now = 0; now <= ms; now += 5000) {
    budget = refill(budget, now);
    const r = stepRefresh(s, { ...inp(now), budget, ...over(now) });
    s = r.state;
    budget = r.budget;
    for (const e of r.events) {
      log.push({ at: now, e });
      if (answer) s = answer(e, s, now);
    }
  }
  return { s, log };
}

const offers = (log: { at: number; e: RefreshEvent }[]) => log.filter((l) => l.e.type === 'offer');

describe('refresh moments (design/attention/SPEC.md §3)', () => {
  it('offers a break after 50 min of continuous activity, at a pause, with two buttons', () => {
    const { log } = run(60 * MIN, (now) => ({ activity: (now < 52 * MIN ? 'active' : 'present') as Activity }));
    const o = offers(log);
    expect(o).toHaveLength(1);
    expect(o[0].at).toBeGreaterThanOrEqual(52 * MIN); // waited for the pause; never while typing
    if (o[0].e.type === 'offer') {
      expect(o[0].e.declineButton).toBe('Not now');
      expect(o[0].e.line).toMatch(/^refresh/);
    }
  });

  it('a 5 min break restarts the session clock', () => {
    const { log } = run(120 * MIN, (now) => ({ idleSec: now > 40 * MIN && now < 46 * MIN ? 320 : 10 }));
    const o = offers(log);
    // nothing at 50 min: the break restarted the clock, so the first offer comes 50 min after the break ended
    expect(o[0].at).toBeGreaterThanOrEqual(46 * MIN + 50 * MIN - 5000);
  });

  it('never during DND, quiet hours, shy, meetings, fullscreen or paused (gates closed), nor without a bubble token', () => {
    expect(offers(run(120 * MIN, () => ({ gatesOpen: false })).log)).toEqual([]);
    const noToken: Partial<RefreshInput> = { budget: { ...defaultBudget(0), tokens: { ...defaultBudget(0).tokens, bubble: 0 }, updatedAt: 10 ** 12 } };
    const r = stepRefresh({ ...initialRefresh(0) }, { ...inp(60 * MIN), ...noToken });
    expect(r.events).toEqual([]);
  });

  it('accept resets; "Not now" doubles the interval (capped at 4 h); accept resets the backoff', () => {
    expect(intervalMs(50, 0)).toBe(50 * MIN);
    expect(intervalMs(50, 1)).toBe(100 * MIN);
    expect(intervalMs(50, 2)).toBe(200 * MIN);
    expect(intervalMs(50, 5)).toBe(240 * MIN);
    const declined = run(8 * 60 * MIN, () => ({}), (e, s, now) => (e.type === 'offer' ? respondRefresh(s, 'decline', now).state : s));
    const at = offers(declined.log).map((l) => l.at);
    expect(at.length).toBeGreaterThanOrEqual(3);
    expect(at[1] - at[0]).toBeGreaterThanOrEqual(100 * MIN - 5000);
    expect(at[2] - at[1]).toBeGreaterThanOrEqual(200 * MIN - 5000);
    const accepted = run(4 * 60 * MIN, () => ({}), (e, s, now) => (e.type === 'offer' ? respondRefresh(s, 'accept', now).state : s));
    const at2 = offers(accepted.log).map((l) => l.at);
    for (let i = 1; i < at2.length; i++) expect(at2[i] - at2[i - 1]).toBeLessThan(55 * MIN);
    expect(accepted.s.declines).toBe(0);
  });

  it('an ignored offer expires after 60 s, is not a decline, and comes back once after 15 min', () => {
    const { log, s } = run(2 * 60 * MIN);
    const o = offers(log);
    const exp = log.filter((l) => l.e.type === 'expired');
    expect(exp.length).toBeGreaterThanOrEqual(2);
    expect(o[1].at - o[0].at).toBeGreaterThanOrEqual(15 * MIN);
    // the retry still needs a bubble token (1 per 30 min), so it comes at 15 to 30 min
    expect(o[1].at - o[0].at).toBeLessThanOrEqual(31 * MIN);
    if (o[0].e.type === 'offer' && o[1].e.type === 'offer') {
      expect(o[1].e.offer.kind).toBe(o[0].e.offer.kind);
      expect(o[1].e.offer.retry).toBe(true);
    }
    expect(s.declines).toBe(0);
  });

  it('rotates suggestions; no play while the pet sleeps; no water twice within 2 h', () => {
    const s = initialRefresh(0);
    const k1 = pickKind(s, 0, false);
    const seen = new Set([k1]);
    let st: RefreshState = { ...s, lastOffered: { [k1]: 1 } };
    for (let i = 2; i <= 4; i++) {
      const k = pickKind(st, i * 60 * MIN * 3, false);
      expect(seen.has(k)).toBe(false);
      seen.add(k);
      st = { ...st, lastOffered: { ...st.lastOffered, [k]: i } };
    }
    expect(seen.size).toBe(4);
    for (let i = 0; i < 10; i++) expect(pickKind({ ...s, lastOffered: { stretch: 5, breathe: 6, water: 7 } }, 8, true)).not.toBe('play');
    expect(pickKind({ ...s, lastOffered: { stretch: 5, breathe: 6, play: 7, water: 0 } }, 60 * MIN, false)).not.toBe('water');
  });

  it('disabled (Chill without an explicit opt-in) never offers', () => {
    expect(offers(run(3 * 60 * MIN, () => ({ enabled: false })).log)).toEqual([]);
  });

  it('plans: stretch (breathe under reduced motion), the breathe trick, a 30 s fetch, water', () => {
    expect(refreshPlan('stretch', false).anim).toBe('stretch');
    expect(refreshPlan('stretch', true).anim).toBe('breathe');
    expect(refreshPlan('breathe', false).trick).toBe('breathe');
    expect(refreshPlan('play', false)).toMatchObject({ game: 'fetch', durationMs: 30_000 });
    expect(refreshPlan('water', false).anim).toBe('happy');
  });
});
