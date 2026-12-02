import { describe, expect, it } from 'vitest';
import { mulberry32 } from '../helpers/rng.js';
import { defaultBudget, refill, type BudgetState, type Gates } from '../../src/shared/behaviour/budget.js';
import { delightedHearts, idleLadder, ladderBlocksJoints, levelDef, pickSeeker, respondLadder, stepLadder, type LadderEffect, type LadderInput, type LadderState, type SeekerPet } from '../../src/shared/attention/ladder.js';
import { interruptBlock, mayInterrupt, type InterruptCtx } from '../../src/shared/attention/gates.js';
import type { AttentionLevel } from '../../src/shared/settings.js';
import { ANIMS } from '../../src/shared/behaviour/vocab.js';
import { ATTENTION } from '../../src/shared/attention/generated.js';
import { SPECIES_IDS } from '../../src/shared/species/index.js';

const GATES: Gates = { dnd: false, quietHours: false, activity: 'present', sounds: true, speechBubbles: true, invitesEnabled: true };
const FLOORS = { 1: { left: 0, right: 1470 }, 2: { left: 1470, right: 3390 } };
const MIN = 60_000;

function pet(over: Partial<SeekerPet> = {}): SeekerPet {
  return { id: 'p_a', species: 'dog', needs: { tiredness: 0.2, boredom: 0.8, affection: 0.7, curiosity: 0.5 }, mood: 'playful', asleep: false, available: true, x: 300, width: 64, displayId: 1, ...over };
}

function input(now: number, over: Partial<LadderInput> = {}): LadderInput {
  return { now, level: 'normal', pets: [pet()], sinceInteractionMs: 60 * MIN, gatesOpen: true, activity: 'present', budget: defaultBudget(0), budgetGates: GATES, sounds: true, reducedMotion: false, cursor: { x: 900, displayId: 1 }, floors: FLOORS, ...over };
}

/** Drive the ladder at 1 s ticks for `ms`, budget refilling. Returns every effect with its time. */
function drive(ms: number, over: Partial<LadderInput> = {}, start: LadderState = idleLadder(), seed = 1, budget0?: BudgetState) {
  const rng = mulberry32(seed);
  let s = start;
  let budget = budget0 ?? defaultBudget(0);
  const log: { at: number; e: LadderEffect }[] = [];
  for (let now = 0; now <= ms; now += 1000) {
    budget = refill(budget, now);
    const r = stepLadder(s, { ...input(now, over), budget }, rng);
    s = r.state;
    budget = r.budget;
    for (const e of r.effects) log.push({ at: now, e });
  }
  return { s, log, budget };
}

const steps = (log: { e: LadderEffect }[]) => log.filter((l) => l.e.type === 'step').map((l) => (l.e.type === 'step' ? l.e.n : 0));

describe('attention ladder (design/attention/SPEC.md §1)', () => {
  it('climbs 1 → 6 in order, one step per gap, then sulks, forgives and cools down', () => {
    const { log, s } = drive(30 * MIN);
    expect(steps(log)).toEqual([1, 2, 3, 4, 5, 6]);
    const at = log.filter((l) => l.e.type === 'step').map((l) => l.at);
    for (let i = 1; i < at.length; i++) expect(at[i] - at[i - 1]).toBeGreaterThanOrEqual(levelDef('normal').stepGapMs);
    const kinds = log.map((l) => l.e.type);
    expect(kinds.slice(-3)).toEqual(['sulk', 'forgive', 'end']);
    expect(s.phase).toBe('cooldown');
    expect(s.cooldownUntil - log[log.length - 1].at).toBe(levelDef('normal').sulkCooldownMs);
  });

  it('a missing token holds the step; it never skips to a louder one', () => {
    // no approach tokens: step 2 holds until the bucket refills (2 per hour)
    const empty: BudgetState = { ...defaultBudget(0), tokens: { ...defaultBudget(0).tokens, approach: 0 } };
    const { log } = drive(40 * MIN, {}, idleLadder(), 1, empty);
    const got = steps(log);
    // the order never skips
    for (let i = 0; i < got.length; i++) expect(got[i]).toBe(i + 1);
    // 1 approach token refills in 30 min: step 2 waits for it (retrying every 30 s), then the climb goes on
    const step2 = log.find((l) => l.e.type === 'step' && l.e.n === 2)!;
    expect(step2.at).toBeGreaterThanOrEqual(30 * MIN);
    expect(step2.at).toBeLessThanOrEqual(30 * MIN + 31_000);
    expect(got).toContain(3);
  });

  it('Chill never goes past step 2 and ends quietly (no sulk)', () => {
    const { log } = drive(90 * MIN, { level: 'chill' });
    expect(Math.max(...steps(log))).toBe(2);
    expect(log.some((l) => l.e.type === 'sulk')).toBe(false);
    expect(log.some((l) => l.e.type === 'end' && l.e.quiet)).toBe(true);
  });

  it('a response at every step delights the seeker, boosts affection, and resets with a cooldown', () => {
    for (let n = 1; n <= 6; n++) {
      // climb to step n
      let s = idleLadder();
      const rng = mulberry32(n);
      let budget = defaultBudget(0);
      for (let now = 0; now < 20 * MIN && s.step < n; now += 1000) {
        budget = refill(budget, now);
        const r = stepLadder(s, { ...input(now), budget }, rng);
        s = r.state;
        budget = r.budget;
      }
      expect(s.step).toBe(n);
      const r = respondLadder(s, 'p_a', n === 5 ? 'toyThrow' : 'tap', 'normal', 1_000_000);
      const d = r.effects[0];
      expect(d.type).toBe('delighted');
      if (d.type === 'delighted') {
        expect(d.effects.affection).toBeLessThan(0);
        expect(d.line).toBe('delighted');
        expect(d.startFetch).toBe(n === 5);
      }
      expect(r.state.phase).toBe('cooldown');
      expect(r.state.cooldownUntil).toBe(1_000_000 + levelDef('normal').respondCooldownMs);
    }
  });

  it('touching the other pet ends the ladder quietly; before step 1 a touch is just an interaction', () => {
    const climbing: LadderState = { ...idleLadder(), phase: 'climbing', seeker: 'p_a', step: 3, stepAt: 0, nextAt: 10 };
    const r = respondLadder(climbing, 'p_b', 'tap', 'normal', 50);
    expect(r.effects).toEqual([{ type: 'end', petId: 'p_a', quiet: true }]);
    expect(respondLadder(idleLadder(), 'p_a', 'tap', 'normal', 50).effects).toEqual([]);
    // a response mid-sulk forgives at once, delighted
    const sulk: LadderState = { ...climbing, phase: 'sulk' };
    expect(respondLadder(sulk, 'p_a', 'pet', 'normal', 50).effects[0].type).toBe('delighted');
  });

  it('gates closing pause the ladder without a sulk; it resumes the same step a full gap later', () => {
    let s = idleLadder();
    const rng = mulberry32(3);
    let budget = defaultBudget(0);
    const log: { at: number; e: LadderEffect }[] = [];
    for (let now = 0; now <= 40 * MIN; now += 1000) {
      budget = refill(budget, now);
      const open = !(now > 3 * MIN && now < 25 * MIN); // a long meeting in the middle
      const r = stepLadder(s, { ...input(now), budget, gatesOpen: open }, rng);
      s = r.state;
      budget = r.budget;
      for (const e of r.effects) log.push({ at: now, e });
    }
    expect(log.filter((l) => l.at > 3 * MIN && l.at < 25 * MIN)).toEqual([]);
    const after = log.filter((l) => l.at >= 25 * MIN && l.e.type === 'step');
    expect(after[0].at).toBeGreaterThanOrEqual(25 * MIN + levelDef('normal').stepGapMs - 1000);
    expect(steps(log)).toEqual([...steps(log)].sort((a, b) => a - b));
    expect(log.some((l) => l.e.type === 'sulk' && l.at < 30 * MIN)).toBe(false);
  });

  it('does not start before the ignore time, without a bored or needy pet, or with the gates closed', () => {
    expect(drive(5 * MIN, { sinceInteractionMs: 10 * MIN }).log).toEqual([]);
    expect(drive(5 * MIN, { pets: [pet({ needs: { tiredness: 0.2, boredom: 0.3, affection: 0.3, curiosity: 0.5 } })] }).log).toEqual([]);
    expect(drive(5 * MIN, { gatesOpen: false }).log).toEqual([]);
    expect(drive(5 * MIN, { pets: [pet({ asleep: true })] }).log).toEqual([]);
    // Clingy starts sooner than Normal, Normal sooner than Chill
    const ig = (l: AttentionLevel) => levelDef(l).ignoreMs;
    expect(ig('clingy')).toBeLessThan(ig('normal'));
    expect(ig('normal')).toBeLessThan(ig('chill'));
  });

  it('one seeker per household: the neediest awake pet', () => {
    const a = pet({ id: 'p_a', needs: { tiredness: 0, boredom: 0.7, affection: 0.6, curiosity: 0 } });
    const b = pet({ id: 'p_b', needs: { tiredness: 0, boredom: 0.9, affection: 0.9, curiosity: 0 } });
    const c = pet({ id: 'p_c', needs: { tiredness: 0, boredom: 1, affection: 1, curiosity: 0 }, asleep: true });
    expect(pickSeeker([a, b, c])!.id).toBe('p_b');
    const { log } = drive(20 * MIN, { pets: [a, b] });
    expect(new Set(log.map((l) => l.e.petId))).toEqual(new Set(['p_b']));
  });

  it('step 2 never targets another display: the cursor elsewhere means turn toward it and stop', () => {
    const { log } = drive(10 * MIN, { cursor: { x: 2000, displayId: 2 } });
    const s2 = log.find((l) => l.e.type === 'step' && l.e.n === 2)!.e;
    expect(s2.type === 'step' && s2.targetX).toBeNull();
    expect(s2.type === 'step' && s2.faceDir).toBe(1);
    const near = drive(10 * MIN, { cursor: { x: 1460, displayId: 1 } }).log.find((l) => l.e.type === 'step' && l.e.n === 2)!.e;
    if (near.type === 'step') {
      expect(near.targetX).not.toBeNull();
      expect(near.targetX!).toBeLessThanOrEqual(1470 - 32);
    }
  });

  it('each step pays its own kind: approach, sound (not when sounds are off), setPiece, approach; step 6 only buys its line', () => {
    const b0 = defaultBudget(0);
    const { budget } = drive(12 * MIN, {}, idleLadder(), 5, b0);
    expect(budget.tokens.approach).toBeLessThan(b0.tokens.approach);
    expect(budget.tokens.setPiece).toBeLessThan(b0.tokens.setPiece + 0.01);
    const quiet = drive(12 * MIN, { sounds: false }, idleLadder(), 5);
    const call = quiet.log.find((l) => l.e.type === 'step' && l.e.n === 3)!.e;
    expect(call.type === 'step' && call.sound).toBeNull();
    // step 6 with no bubble token is a silent stare, not a hold
    const noBubble: BudgetState = { ...defaultBudget(0), tokens: { ...defaultBudget(0).tokens, bubble: 0 }, updatedAt: 0 };
    const silent = drive(14 * MIN, {}, idleLadder(), 5, noBubble);
    const six = silent.log.find((l) => l.e.type === 'step' && l.e.n === 6);
    expect(six).toBeDefined();
  });

  it('reduced motion: no walk for step 2, the invite still plays; hearts are capped', () => {
    const { log } = drive(12 * MIN, { reducedMotion: true });
    const s2 = log.find((l) => l.e.type === 'step' && l.e.n === 2)!.e;
    expect(s2.type === 'step' && s2.targetX).toBeNull();
    expect(s2.type === 'step' && s2.anim).toBe('reach');
    expect(delightedHearts(true)).toBeLessThanOrEqual(3);
  });

  it('every species has an invite whose anims are known or declared new with a fallback', () => {
    const known = new Set<string>([...ANIMS]);
    const fresh = new Map(ATTENTION.newAnims.map((a) => [a.id, a.fallback]));
    for (const sp of SPECIES_IDS) {
      const inv = ATTENTION.invites[sp];
      expect(inv, sp).toBeDefined();
      for (const a of [inv.anim, inv.then]) expect(known.has(a) || (fresh.has(a) && known.has(fresh.get(a)!)), `${sp} ${a}`).toBe(true);
    }
    for (const v of Object.values(ATTENTION.ladder.sulkAnim)) expect(known.has(v)).toBe(true);
  });

  it('the ladder blocks joint behaviours from step 2 on', () => {
    expect(ladderBlocksJoints(idleLadder())).toBe(false);
    expect(ladderBlocksJoints({ ...idleLadder(), phase: 'climbing', step: 1 })).toBe(false);
    expect(ladderBlocksJoints({ ...idleLadder(), phase: 'climbing', step: 2 })).toBe(true);
    expect(ladderBlocksJoints({ ...idleLadder(), phase: 'sulk', step: 6 })).toBe(true);
  });
});

describe('mayInterrupt (SPEC §1.5)', () => {
  const ok: InterruptCtx = { now: 10, dnd: false, quietHours: false, silentUntil: 0, shy: false, meeting: false, fullscreen: false, activity: 'present', paused: false };
  it('closes for DND, quiet hours, distress silence, shy, meetings, fullscreen, typing, away and paused', () => {
    expect(mayInterrupt(ok)).toBe(true);
    expect(interruptBlock({ ...ok, dnd: true })).toBe('dnd');
    expect(interruptBlock({ ...ok, quietHours: true })).toBe('quietHours');
    expect(interruptBlock({ ...ok, silentUntil: 20 })).toBe('silenced');
    expect(interruptBlock({ ...ok, shy: true })).toBe('shy');
    expect(interruptBlock({ ...ok, meeting: true })).toBe('meeting');
    expect(interruptBlock({ ...ok, fullscreen: true })).toBe('fullscreen');
    expect(interruptBlock({ ...ok, activity: 'active' })).toBe('typing');
    expect(interruptBlock({ ...ok, activity: 'away' })).toBe('away');
    expect(interruptBlock({ ...ok, paused: true })).toBe('paused');
  });
});
