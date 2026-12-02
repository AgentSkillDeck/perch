/**
 * The ladder and refresh against a real input trace: idle seconds → classifyActivity → the gates, exactly as main will
 * feed them (a 5 s idle poll). Ordinary use (input every 30–90 s, occasional 2 min lulls) must still let the ladder
 * climb: activity only defers a due step, it never resets the gap.
 */
import { describe, expect, it } from 'vitest';
import { mulberry32 } from '../helpers/rng.js';
import { classifyActivity, defaultActivity, type ActivityState } from '../../src/shared/behaviour/activity.js';
import { defaultBudget, refill, type Gates } from '../../src/shared/behaviour/budget.js';
import { hardGatesOpen, type InterruptCtx } from '../../src/shared/attention/gates.js';
import { idleLadder, levelDef, stepLadder, type LadderEffect, type SeekerPet } from '../../src/shared/attention/ladder.js';
import { hideSpot, startHide } from '../../src/shared/attention/games.js';
import { planShyExit } from '../../src/shared/household/shy-exit.js';
import type { AttentionLevel } from '../../src/shared/settings.js';
import { wpet } from '../multi-pet/helpers.js';

const MIN = 60_000;
const GATES: Gates = { dnd: false, quietHours: false, activity: 'present', sounds: true, speechBubbles: true, invitesEnabled: true };

/** Input every 30–90 s, and every ~8 min a 2 min lull. Returns idle seconds at time t (ms). */
function trace(seed: number, totalMs: number): (t: number) => number {
  const rng = mulberry32(seed);
  const inputs: number[] = [];
  let t = 0;
  while (t < totalMs) {
    inputs.push(t);
    t += rng() < 0.12 ? 120_000 + rng() * 10_000 : 30_000 + rng() * 60_000;
  }
  return (now) => {
    let last = 0;
    for (const i of inputs) if (i <= now) last = i;
    return (now - last) / 1000;
  };
}

function climb(level: AttentionLevel, seed: number, totalMs = 60 * MIN) {
  const idle = trace(seed, totalMs);
  const rng = mulberry32(seed);
  let act: ActivityState = defaultActivity(0);
  let s = idleLadder();
  let budget = defaultBudget(0);
  const pet: SeekerPet = { id: 'p_a', species: 'cat', needs: { tiredness: 0.2, boredom: 0.8, affection: 0.7, curiosity: 0.5 }, mood: 'playful', asleep: false, available: true, x: 300, width: 64, displayId: 1 };
  const log: { at: number; e: LadderEffect }[] = [];
  for (let now = 0; now <= totalMs; now += 5000) {
    act = classifyActivity(act, idle(now), now);
    budget = refill(budget, now);
    const ictx: InterruptCtx = { now, dnd: false, quietHours: false, silentUntil: 0, shy: false, meeting: false, fullscreen: false, activity: act.activity, paused: false };
    const r = stepLadder(s, { now, level, pets: [pet], sinceInteractionMs: 60 * MIN, gatesOpen: hardGatesOpen(ictx), activity: act.activity, budget, budgetGates: { ...GATES, activity: act.activity }, sounds: true, reducedMotion: false, cursor: { x: 800, displayId: 1 }, floors: { 1: { left: 0, right: 1470 } } }, rng);
    s = r.state;
    budget = r.budget;
    for (const e of r.effects) log.push({ at: now, e });
  }
  return log.filter((l) => l.e.type === 'step').map((l) => ({ at: l.at, n: l.e.type === 'step' ? l.e.n : 0, sulk: false })).concat(log.filter((l) => l.e.type === 'sulk').map((l) => ({ at: l.at, n: 7, sulk: true })));
}

describe('attention ladder under a real activity trace', () => {
  for (const seed of [1, 2, 3, 4, 5]) {
    it(`Normal reaches step 6 and sulks; Chill reaches step 2; Clingy is fastest (seed ${seed})`, () => {
      const normal = climb('normal', seed);
      expect(Math.max(...normal.map((x) => x.n))).toBe(7);
      const six = normal.find((x) => x.n === 6)!;
      expect(six.at).toBeLessThan(40 * MIN);
      // steps are never closer than the gap
      const steps = normal.filter((x) => !x.sulk);
      for (let i = 1; i < steps.length; i++) expect(steps[i].at - steps[i - 1].at).toBeGreaterThanOrEqual(levelDef('normal').stepGapMs);
      const chill = climb('chill', seed);
      expect(Math.max(...chill.map((x) => x.n))).toBe(2);
      const clingy = climb('clingy', seed);
      expect(clingy.find((x) => x.n === 6)!.at).toBeLessThanOrEqual(six.at);
    });
  }
});

describe('shared display edges (the pet never shows up on the neighbour)', () => {
  it('hide and seek uses the outer edge; with neighbours on both sides it hides in place', () => {
    const pet = { id: 'p', species: 'dog', x: 60, width: 64, displayId: 1, facing: 1 as const };
    // the left wall is shared with another display: hide on the right, even though left is nearer
    const spot = hideSpot(pet, { left: 0, right: 1470, y: 886, sharedLeft: true })!;
    expect(spot.edge).toBe('right');
    expect(hideSpot(pet, { left: 0, right: 1470, y: 886, sharedLeft: true, sharedRight: true })).toBeNull();
    const inPlace = startHide(pet, { left: 0, right: 1470, y: 886, sharedLeft: true, sharedRight: true }, 0, false);
    expect(inPlace.actions.some((a) => a.type === 'goTo')).toBe(false);
  });

  it('shy exit leaves through an outer wall, or fades when both walls are shared', () => {
    const pets = [wpet('a', 'cat', 80), wpet('b', 'dog', 600)];
    const plan = planShyExit(pets, { 1: { left: 0, right: 1470, y: 886, sharedLeft: true } });
    expect(plan.every((p) => p.edge === 'right')).toBe(true);
    expect(plan.find((p) => p.leader)!.petId).toBe('b');
    const fade = planShyExit(pets, { 1: { left: 0, right: 1470, y: 886, sharedLeft: true, sharedRight: true } });
    expect(fade.every((p) => p.edge === 'fade')).toBe(true);
  });
});
