import { describe, expect, it } from 'vitest';
import { mulberry32 } from '../helpers/rng.js';
import {
  bonkLevelFor,
  defaultInteractionState,
  route,
  tickInteractions,
  type Interaction,
  type InteractionState,
  type ReactionOut,
} from '../../src/shared/behaviour/interactions.js';
import { INTERACTION_EFFECTS } from '../../src/shared/behaviour/needs.js';

const OPTS = { gentle: false, reducedMotion: false };

function tapsAt(times: number[], st = defaultInteractionState(), opts = OPTS, seed = 1) {
  const rng = mulberry32(seed);
  const outs: ReactionOut[] = [];
  for (const t of times) {
    const r = route(st, { kind: 'tap' }, t, opts, rng);
    st = r.state;
    outs.push(r.out);
  }
  return { state: st, outs };
}

describe('interactions', () => {
  it('19. taps at 0, 1000, 2000 → tap, tap, bonk1; 3000 → bonk2 with runTapDoes false', () => {
    const { outs } = tapsAt([0, 1000, 2000, 3000]);
    expect(outs.map((o) => o.reaction)).toEqual(['tap', 'tap', 'bonk1', 'bonk2']);
    expect(outs[0].runTapDoes).toBe(true);
    expect(outs[1].runTapDoes).toBe(true);
    expect(outs[2].runTapDoes).toBe(false);
    expect(outs[3].runTapDoes).toBe(false);
    expect(outs[2].hitStopMs).toBe(60);
    expect(outs[3].hitStopMs).toBe(0);
    expect(outs[2].ruffleDelta).toBeCloseTo(0.25);
    expect(outs[2].needFx).toEqual(INTERACTION_EFFECTS.bonk);
    expect(outs[0].needFx).toEqual(INTERACTION_EFFECTS.tap);
    expect(outs[3].line).toEqual({ trigger: 'bonk', level: 2 });
  });

  it('20. a tap 1600 ms after the previous resets the streak', () => {
    const { outs, state } = tapsAt([0, 1000, 2000, 3600]);
    expect(outs[2].reaction).toBe('bonk1');
    expect(outs[3].reaction).toBe('tap');
    expect(outs[3].runTapDoes).toBe(true);
    expect(state.streak).toBe(1);
    expect(state.bonkLevel).toBe(0);
  });

  it('21. a double tap counts as 2: tap + doubleTap within 1500 ms → streak 3, bonk1', () => {
    const rng = mulberry32(1);
    let st = defaultInteractionState();
    st = route(st, { kind: 'tap' }, 0, OPTS, rng).state;
    const r = route(st, { kind: 'doubleTap' }, 800, OPTS, rng);
    expect(r.state.streak).toBe(3);
    expect(r.out.reaction).toBe('bonk1');
    expect(r.out.runTapDoes).toBe(false);
    // a lone double tap is the doubleTap reaction with its own row
    const lone = route(defaultInteractionState(), { kind: 'doubleTap' }, 0, OPTS, rng);
    expect(lone.out.reaction).toBe('doubleTap');
    expect(lone.out.needFx).toEqual(INTERACTION_EFFECTS.doubleTap);
    expect(lone.out.runTapDoes).toBe(false);
  });

  it('22. nine rapid taps reach bonk5 (every 3rd bonk is a trick instead); the 4th faint within an hour plays as bonk3 with a walk-away', () => {
    expect([1, 2, 3, 4, 5, 6, 7, 8].map(bonkLevelFor)).toEqual([0, 0, 1, 2, 3, 4, 4, 5]);
    let st: InteractionState = defaultInteractionState();
    const results: ReactionOut[] = [];
    for (let ladder = 0; ladder < 4; ladder++) {
      const base = ladder * 20_000;
      const times = Array.from({ length: 9 }, (_, i) => base + i * 200);
      const r = tapsAt(times, st);
      st = r.state;
      results.push(r.outs[8]);
      expect(r.outs.map((o) => o.reaction)).toEqual(['tap', 'tap', 'bonk1', 'bonk2', 'tap', 'bonk4', 'bonk4', 'tap', ladder < 3 ? 'bonk5' : 'bonk3']);
      // recovery after the faint (or 4 s without taps)
      const early = tickInteractions(st, times[8] + 1000);
      expect(early.out).toBeNull();
      const rec = tickInteractions(st, times[8] + 5000);
      expect(rec.out?.reaction).toBe('recover');
      if (ladder < 3) expect(rec.out?.line).toEqual({ trigger: 'bonk', level: 5 });
      else expect(rec.out?.line).toBeNull();
      st = rec.state;
      expect(st.bonkLevel).toBe(0);
      expect(st.streak).toBe(0);
    }
    expect(results.slice(0, 3).every((o) => o.reaction === 'bonk5' && !o.walkAway)).toBe(true);
    expect(results[3].reaction).toBe('bonk3');
    expect(results[3].walkAway).toBe(true);
    expect(st.faintTimes.length).toBe(3);
    // an hour later the cap has rolled off
    const later = tapsAt(Array.from({ length: 9 }, (_, i) => 3_700_000 + i * 200), st);
    expect(later.outs[8].reaction).toBe('bonk5');
    expect(later.state.ruffle).toBeLessThanOrEqual(1);
  });

  it('22b. a recover is due 4 s after the last tap of an unfinished ladder', () => {
    const { state } = tapsAt([0, 500, 1000, 1500]); // bonk2
    expect(tickInteractions(state, 1500 + 3999).out).toBeNull();
    const rec = tickInteractions(state, 1500 + 4000);
    expect(rec.out?.reaction).toBe('recover');
    expect(rec.out?.line).toBeNull();
    // nothing to recover from when there is no ladder
    expect(tickInteractions(defaultInteractionState(), 10_000).out).toBeNull();
  });

  it('23. gentle mode never returns bonk4 or bonk5', () => {
    const times = Array.from({ length: 12 }, (_, i) => i * 200);
    const { outs } = tapsAt(times, defaultInteractionState(), { gentle: true, reducedMotion: false });
    for (const o of outs) {
      expect(o.reaction).not.toBe('bonk4');
      expect(o.reaction).not.toBe('bonk5');
    }
    expect(outs[3].reaction).toBe('bonk2');
    expect(outs[3].walkAway).toBe(false);
    expect(outs[4].reaction).toBe('tap'); // every 3rd bonk is a trick instead
    expect(outs[4].runTapDoes).toBe(true);
    expect(outs[5].reaction).toBe('bonk2');
    expect(outs[5].walkAway).toBe(true);
    expect(outs[11].reaction).toBe('bonk2');
  });

  it('24. dragEnd 899 → drop, no ruffle; 900 → throw +0.10; the third throw in 60 s lands dizzy then shrug', () => {
    const rng = mulberry32(3);
    let st = defaultInteractionState();
    const drop = route(st, { kind: 'dragEnd', vx: 899, vy: 0 }, 0, OPTS, rng);
    expect(drop.out.reaction).toBeNull();
    expect(drop.out.ruffleDelta).toBe(0);
    expect(drop.state.ruffle).toBe(0);
    const dropLand = route(drop.state, { kind: 'landed', impact: 300 }, 500, OPTS, rng);
    expect(dropLand.out.reaction).toBeNull();
    expect(dropLand.out.line).toBeNull();

    const throwOne = route(st, { kind: 'dragEnd', vx: 900, vy: 0 }, 1000, OPTS, rng);
    expect(throwOne.out.reaction).toBe('throwAir');
    expect(throwOne.out.ruffleDelta).toBeCloseTo(0.1);
    expect(throwOne.state.ruffle).toBeCloseTo(0.1);
    expect(throwOne.out.needFx).toEqual(INTERACTION_EFFECTS.throw);
    st = throwOne.state;
    let land = route(st, { kind: 'landed', impact: 500 }, 1800, OPTS, rng);
    expect(land.out.reaction).toBe('throwLand');
    expect(land.out.then).toBeNull();
    st = land.state;

    st = route(st, { kind: 'dragEnd', vx: 600, vy: 800 }, 5000, OPTS, rng).state; // hypot 1000
    land = route(st, { kind: 'landed', impact: 500 }, 5800, OPTS, rng);
    expect(land.out.reaction).toBe('throwLand');
    st = land.state;

    const third = route(st, { kind: 'dragEnd', vx: 0, vy: -1200 }, 9000, OPTS, rng);
    expect(third.out.reaction).toBe('throwAir');
    expect(third.state.dizzyOnLand).toBe(true);
    land = route(third.state, { kind: 'landed', impact: 500 }, 9800, OPTS, rng);
    expect(land.out.reaction).toBe('dizzy');
    expect(land.out.then).toBe('throwLand');
    expect(land.state.airborneThrow).toBe(false);

    // a throw > 60 s later starts a fresh count
    const much = route(land.state, { kind: 'dragEnd', vx: 2000, vy: 0 }, 80_000, OPTS, rng);
    expect(much.state.throwTimes.length).toBe(1);
    expect(much.state.dizzyOnLand).toBe(false);
  });

  it('24b. throw line is requested roughly 1 in 2 landings', () => {
    const rng = mulberry32(8);
    let st = defaultInteractionState();
    let lines = 0;
    for (let i = 0; i < 200; i++) {
      const t = i * 100_000;
      st = route(st, { kind: 'dragEnd', vx: 1500, vy: 0 }, t, OPTS, rng).state;
      const r = route(st, { kind: 'landed', impact: 400 }, t + 500, OPTS, rng);
      st = r.state;
      if (r.out.line) {
        expect(r.out.line.trigger).toBe('throw');
        lines++;
      }
    }
    expect(lines).toBeGreaterThan(70);
    expect(lines).toBeLessThan(130);
  });

  it('26. a tap line is requested at most every 3rd tap and never within 8 s of the last line', () => {
    const rng = mulberry32(2);
    let st = defaultInteractionState();
    let lastLine = -Infinity;
    let lineCount = 0;
    for (let i = 1; i <= 60; i++) {
      const t = i * 2000; // 2 s apart: never a streak
      const r = route(st, { kind: 'tap' }, t, OPTS, rng);
      st = r.state;
      expect(r.out.reaction).toBe('tap');
      if (r.out.line) {
        expect(r.out.line.trigger).toBe('tap');
        expect(i % 3).toBe(0);
        expect(t - lastLine).toBeGreaterThanOrEqual(8000);
        lastLine = t;
        lineCount++;
      }
    }
    expect(lineCount).toBeGreaterThan(0);
    expect(lineCount).toBeLessThanOrEqual(20);
    expect(st.tapCount).toBe(60);
    // taps 3 and 6 are only 6 s apart: the 6th gets no line
    const quick = tapsAt([0, 2000, 4000, 6000, 8000, 10_000]);
    expect(quick.outs[2].line).toEqual({ trigger: 'tap' });
    expect(quick.outs[5].line).toBeNull();
  });

  it('squish, petting, fetch and chat rows', () => {
    const rng = mulberry32(4);
    let st = defaultInteractionState();
    expect(route(st, { kind: 'press' }, 0, OPTS, rng).out.reaction).toBeNull();
    expect(route(st, { kind: 'squishStart' }, 0, OPTS, rng).out.reaction).toBe('squish');
    const rel = route(st, { kind: 'squishEnd', heldMs: 2000 }, 2000, OPTS, rng);
    expect(rel.out.reaction).toBe('squishRelease');
    expect(rel.out.hearts).toBe(true);
    expect(rel.out.needFx).toEqual(INTERACTION_EFFECTS.squish);
    expect(rel.out.line).toEqual({ trigger: 'squish' });
    expect(route(st, { kind: 'squishEnd', heldMs: 900 }, 2000, OPTS, rng).out.hearts).toBe(false);

    // petting: per-second effects, line after 5 s once per session, petLong at 45 s, nap at 90 s
    let r = route(st, { kind: 'rub', intensity: 0.5, activeMs: 0 }, 10_000, OPTS, rng);
    expect(r.out.reaction).toBe('petting');
    expect(r.out.needFx.affection ?? 0).toBe(0); // first sample, no dt yet
    expect(r.out.line).toBeNull();
    st = r.state;
    r = route(st, { kind: 'rub', intensity: 0.5, activeMs: 1000 }, 11_000, OPTS, rng);
    expect(r.out.needFx.affection).toBeCloseTo(-0.02);
    expect(r.out.needFx.tiredness).toBeCloseTo(0.003);
    st = r.state;
    r = route(st, { kind: 'rub', intensity: 0.5, activeMs: 5000 }, 15_000, OPTS, rng);
    expect(r.out.line).toEqual({ trigger: 'pet' });
    st = r.state;
    r = route(st, { kind: 'rub', intensity: 0.5, activeMs: 6000 }, 16_000, OPTS, rng);
    expect(r.out.line).toBeNull();
    st = r.state;
    r = route(st, { kind: 'rub', intensity: 0.5, activeMs: 45_000 }, 55_000, OPTS, rng);
    expect(r.out.reaction).toBe('petLong');
    expect(r.out.needFx.tiredness).toBeCloseTo(0.15 + 0.003);
    st = r.state;
    r = route(st, { kind: 'rub', intensity: 0.5, activeMs: 46_000 }, 56_000, OPTS, rng);
    expect(r.out.reaction).toBe('petting');
    st = r.state;
    r = route(st, { kind: 'rub', intensity: 0.5, activeMs: 90_000 }, 100_000, OPTS, rng);
    expect(r.out.nap).toBe(true);
    st = route(r.state, { kind: 'rubEnd' }, 101_000, OPTS, rng).state;
    expect(st.lastRubAt).toBeNull();
    expect(st.petLongDone).toBe(false);
    expect(st.petLineDone).toBe(true);
    r = route(st, { kind: 'rub', intensity: 0.5, activeMs: 6000 }, 200_000, OPTS, rng);
    expect(r.out.line).toBeNull(); // once per session

    const f = route(st, { kind: 'fetchDone' }, 300_000, OPTS, rng);
    expect(f.out.needFx).toEqual(INTERACTION_EFFECTS.fetchDone);
    expect(f.out.line).toEqual({ trigger: 'fetch' });
    for (const kind of ['chat', 'voice'] as const) {
      const c = route(st, { kind } as Interaction, 400_000, OPTS, rng);
      expect(c.out.needFx).toEqual(INTERACTION_EFFECTS.chat);
      expect(c.out.reaction).toBeNull();
    }
  });
});

describe('fast clicking still gets tricks', () => {
  it('a long burst of quick clicks runs a trick at least every 3rd click', () => {
    const times = Array.from({ length: 20 }, (_, i) => i * 150);
    const { outs } = tapsAt(times, defaultInteractionState());
    let gap = 0;
    for (const o of outs) {
      gap = o.runTapDoes ? 0 : gap + 1;
      expect(gap).toBeLessThan(3);
    }
  });
});


it('fast double taps also get a trick every few clicks', () => {
  let st = defaultInteractionState();
  let gap = 0;
  for (let i = 0; i < 12; i++) {
    const r = route(st, { kind: 'doubleTap' }, i * 300, OPTS, () => 0.9);
    st = r.state;
    gap = r.out.runTapDoes || r.out.reaction === 'doubleTap' ? 0 : gap + 1;
    expect(gap).toBeLessThan(3);
  }
});
