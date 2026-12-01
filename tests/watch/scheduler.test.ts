import { describe, expect, it } from 'vitest';
import { defaultScheduler, enqueue, gatesAllow, markShown, next, QUEUE_TTL_MS, requeue, type BtwCandidate, type SchedulerGates } from '../../src/shared/watch/btw-scheduler.js';
import { defaultWatchSettings, sanitizeWatchSettings, type WatchSettings } from '../../src/shared/watch/settings.js';

const T0 = 1_700_000_000_000;
const MIN = 60_000;

function cand(over: Partial<BtwCandidate> = {}): BtwCandidate {
  return { kind: 'facts', trigger: 'fact', message: { text: 'btw cats' }, key: 'facts', queuedAt: T0, ...over };
}
function gates(over: Partial<SchedulerGates> = {}): SchedulerGates {
  return { dnd: false, quietHours: false, shy: false, activity: 'present', speechBubbles: true, ...over };
}
function settings(over: Partial<WatchSettings> = {}): WatchSettings {
  return { ...defaultWatchSettings(), ...over };
}

describe('btw scheduler', () => {
  it('shows one, then nothing for 45 min (normal)', () => {
    let s = enqueue(defaultScheduler(), cand(), settings());
    s = enqueue(s, cand({ kind: 'battery', trigger: 'battery20', key: 'battery20' }), settings());
    let r = next(s, settings(), gates(), T0 + 1);
    expect(r.candidate?.key).toBe('facts');
    s = markShown(r.state, T0 + 1);
    r = next(s, settings(), gates(), T0 + 44 * MIN);
    expect(r.candidate).toBeNull();
    r = next(s, settings(), gates(), T0 + 46 * MIN);
    expect(r.candidate?.key).toBe('battery20');
  });

  it('rare = 2 h, off = never (and nothing is even queued)', () => {
    let s = enqueue(defaultScheduler(), cand({ queuedAt: T0 + 100 * MIN }), settings({ btwFrequency: 'rare' }));
    s = markShown(s, T0);
    expect(next(s, settings({ btwFrequency: 'rare' }), gates(), T0 + 100 * MIN).candidate).toBeNull();
    expect(next(s, settings({ btwFrequency: 'rare' }), gates(), T0 + 121 * MIN).candidate).not.toBeNull();
    expect(enqueue(defaultScheduler(), cand(), settings({ btwFrequency: 'off' })).queue).toHaveLength(0);
  });

  it('never during DND, quiet hours, shy, typing, away, or bubbles off', () => {
    const s = enqueue(defaultScheduler(), cand(), settings());
    for (const g of [gates({ dnd: true }), gates({ quietHours: true }), gates({ shy: true }), gates({ activity: 'active' }), gates({ activity: 'away' }), gates({ speechBubbles: false })]) {
      expect(gatesAllow(g)).toBe(false);
      expect(next(s, settings(), g, T0 + 1).candidate).toBeNull();
    }
    expect(next(s, settings(), gates(), T0 + 1).candidate).not.toBeNull();
  });

  it('per-type toggles drop candidates on entry and on the way out', () => {
    const off = settings({ btw: { ...defaultWatchSettings().btw, facts: false } });
    expect(enqueue(defaultScheduler(), cand(), off).queue).toHaveLength(0);
    const s = enqueue(defaultScheduler(), cand(), settings());
    const r = next(s, off, gates(), T0 + 1);
    expect(r.candidate).toBeNull();
    expect(r.state.queue).toHaveLength(0);
  });

  it('urgent bypasses the gap but not the gates', () => {
    let s = markShown(defaultScheduler(), T0);
    s = enqueue(s, cand({ kind: 'battery', trigger: 'battery10', key: 'battery10', urgent: true }), settings());
    expect(next(s, settings(), gates(), T0 + MIN).candidate?.key).toBe('battery10');
    expect(next(s, settings(), gates({ dnd: true }), T0 + MIN).candidate).toBeNull();
  });

  it('expires stale candidates, dedupes by key, and requeues at the front', () => {
    let s = enqueue(defaultScheduler(), cand({ queuedAt: T0 }), settings());
    s = enqueue(s, cand({ message: { text: 'newer' }, queuedAt: T0 + 1 }), settings());
    expect(s.queue).toHaveLength(1);
    expect(s.queue[0].message.text).toBe('newer');
    expect(next(s, settings(), gates(), T0 + QUEUE_TTL_MS + 2).state.queue).toHaveLength(0);
    const other = cand({ key: 'other', queuedAt: T0 });
    s = requeue(enqueue(s, other, settings()), other);
    expect(s.queue[0].key).toBe('other');
  });

  it('sanitizes settings: bad values fall back, unknown kinds are dropped', () => {
    const s = sanitizeWatchSettings({ btwFrequency: 'loud', btw: { facts: false, nope: true }, workdayEnd: '25:99', lastSecurityNudgeAt: -5, privacy: 'yes' });
    expect(s.btwFrequency).toBe('normal');
    expect(s.btw.facts).toBe(false);
    expect((s.btw as Record<string, unknown>).nope).toBeUndefined();
    expect(s.workdayEnd).toBe('17:30');
    expect(s.lastSecurityNudgeAt).toBe(0);
    expect(s.privacy).toBe(true);
    expect(sanitizeWatchSettings(undefined)).toEqual(defaultWatchSettings());
  });
});
