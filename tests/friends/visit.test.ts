import { describe, expect, it } from 'vitest';
import { canHost, phaseDeadline, pickVisitPlay, startVisit, stepVisit, VISIT, type HostState, type Visit, type VisitEvent } from '../../src/shared/friends/visit.js';

const ctx = { reducedMotion: false, travelAllowed: true };
const half = () => 0.5;

function run(v: Visit, ev: VisitEvent, now: number) {
  return stepVisit(v, ev, now, ctx);
}

describe('visit lifecycle', () => {
  it('walks in, greets, plays, stays, waves and leaves', () => {
    let t = 1000;
    const s0 = startVisit('p_guest1', t, half);
    expect(s0.actions).toEqual([{ type: 'walkIn' }]);
    expect(s0.visit.phase).toBe('arrive');
    expect(s0.visit.stayMs).toBe(Math.round((VISIT.stayMs[0] + VISIT.stayMs[1]) / 2));

    let s = run(s0.visit, { type: 'arrived' }, (t += 5000));
    expect(s.visit.phase).toBe('greet');
    expect(s.actions).toEqual([{ type: 'startJoint', defId: 'greet' }]);

    s = run(s.visit, { type: 'jointEnded' }, (t += 4000));
    expect(s.visit.phase).toBe('play');
    expect(s.actions).toEqual([{ type: 'startJoint', defId: 'followLeader' }]);

    s = run(s.visit, { type: 'jointEnded' }, (t += 12000));
    expect(s.visit.phase).toBe('stay');
    expect(s.actions).toEqual([]);

    s = run(s.visit, { type: 'tick' }, t + s.visit.stayMs - 1);
    expect(s.visit.phase).toBe('stay');
    s = run(s.visit, { type: 'tick' }, (t += s.visit.stayMs));
    expect(s.visit.phase).toBe('wave');
    expect(s.actions).toEqual([{ type: 'wave' }]);

    s = run(s.visit, { type: 'tick' }, (t += VISIT.waveMs));
    expect(s.visit.phase).toBe('leave');
    expect(s.actions).toEqual([{ type: 'walkOut' }]);

    s = run(s.visit, { type: 'arrived' }, (t += 3000));
    expect(s.visit.phase).toBe('gone');
    expect(s.actions).toEqual([{ type: 'remove' }]);

    // gone is final
    expect(run(s.visit, { type: 'tick' }, t + 1e9).actions).toEqual([]);
    expect(run(s.visit, { type: 'sendHome' }, t + 1e9).actions).toEqual([]);
  });

  it('every phase moves on by itself at its deadline', () => {
    let s = startVisit('g', 0, half);
    const seen: string[] = [s.visit.phase];
    for (let i = 0; i < 10 && s.visit.phase !== 'gone'; i++) {
      s = run(s.visit, { type: 'tick' }, phaseDeadline(s.visit));
      seen.push(s.visit.phase);
    }
    expect(seen).toEqual(['arrive', 'greet', 'play', 'stay', 'wave', 'leave', 'gone']);
    expect(s.actions).toEqual([{ type: 'remove' }]);
  });

  it('a greet that cannot start becomes a hello, then they play', () => {
    let s = run(startVisit('g', 0, half).visit, { type: 'arrived' }, 100);
    s = run(s.visit, { type: 'jointFailed' }, 200);
    expect(s.visit.phase).toBe('greet');
    expect(s.actions).toEqual([{ type: 'hello' }]);
    expect(phaseDeadline(s.visit)).toBe(200 + VISIT.helloMs);
    s = run(s.visit, { type: 'tick' }, 200 + VISIT.helloMs);
    expect(s.visit.phase).toBe('play');
  });

  it('a play that cannot start skips to staying', () => {
    let s = run(startVisit('g', 0, half).visit, { type: 'arrived' }, 100);
    s = run(s.visit, { type: 'jointEnded' }, 200);
    s = run(s.visit, { type: 'jointFailed' }, 300);
    expect(s.visit.phase).toBe('stay');
  });

  it('ignores events that do not belong to the phase', () => {
    const s0 = startVisit('g', 0, half);
    expect(run(s0.visit, { type: 'jointEnded' }, 10).visit).toBe(s0.visit);
    const stay: Visit = { ...s0.visit, phase: 'stay', phaseAt: 0 };
    expect(run(stay, { type: 'arrived' }, 10).visit).toBe(stay);
  });

  it('send home: waves first, or turns round while still walking in', () => {
    const s0 = startVisit('g', 0, half);
    expect(run(s0.visit, { type: 'sendHome' }, 10).actions).toEqual([{ type: 'walkOut' }]);
    const stay: Visit = { ...s0.visit, phase: 'stay', phaseAt: 0 };
    const w = run(stay, { type: 'sendHome' }, 10);
    expect(w.visit.phase).toBe('wave');
    expect(w.actions).toEqual([{ type: 'wave' }]);
    // a second goodbye while leaving does nothing
    expect(run(w.visit, { type: 'sendHome' }, 20).actions).toEqual([]);
  });

  it('an interruption removes the guest at once from any phase', () => {
    for (const phase of ['arrive', 'greet', 'play', 'stay', 'wave', 'leave'] as const) {
      const v: Visit = { ...startVisit('g', 0, half).visit, phase };
      const s = run(v, { type: 'interrupt' }, 5);
      expect(s.visit.phase).toBe('gone');
      expect(s.actions).toEqual([{ type: 'remove' }]);
    }
  });

  it('plays something gentle: copycat when walking around is off or motion is reduced', () => {
    expect(pickVisitPlay({ reducedMotion: false, travelAllowed: true })).toBe('followLeader');
    expect(pickVisitPlay({ reducedMotion: true, travelAllowed: true })).toBe('copycat');
    expect(pickVisitPlay({ reducedMotion: false, travelAllowed: false })).toBe('copycat');
  });
});

describe('may a guest come in', () => {
  const base: HostState = { visiting: false, paused: false, shy: false, fullscreen: false, pets: 2, maxOnScreen: 3 };
  it('welcomes a visitor beside a full household: visitors do not count toward the cap', () => {
    expect(canHost(base, 'Mochi')).toEqual({ ok: true });
  });
  it('refuses politely, one reason at a time', () => {
    const r = canHost({ ...base, visiting: true }, 'Mochi');
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.reason).toBe('visiting');
      expect(r.message).toContain('Mochi');
    }
    expect(canHost({ ...base, paused: true }, '')).toMatchObject({ reason: 'paused' });
    expect(canHost({ ...base, shy: true }, 'M')).toMatchObject({ reason: 'shy' });
    expect(canHost({ ...base, fullscreen: true }, 'M')).toMatchObject({ reason: 'fullscreen' });
    expect(canHost({ ...base, pets: 3 }, 'M')).toMatchObject({ reason: 'noRoom' });
  });
});
