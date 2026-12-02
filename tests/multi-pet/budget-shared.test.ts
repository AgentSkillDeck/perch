import { describe, expect, it } from 'vitest';
import { mulberry32 } from '../helpers/rng.js';
import { can, defaultBudget, refill, spend, type BudgetKind, type BudgetState } from '../../src/shared/behaviour/budget.js';
import { canStartJoint, spendForJoint, tryBanterToken } from '../../src/shared/household/budget-joint.js';
import { jointDef } from '../../src/shared/household/director.js';
import { GATES } from './helpers.js';

const KINDS: BudgetKind[] = ['bubble', 'sound', 'setPiece'];

/**
 * N pets each make unprompted requests (chooser lines, sounds, set pieces, joint set pieces) against ONE household
 * budget for 4 simulated hours. Returns the number of spends.
 */
function run(pets: number, activity: 'present' | 'active', seed: number): number {
  const rng = mulberry32(seed);
  let b: BudgetState = defaultBudget(0);
  let spends = 0;
  const gates = { ...GATES, activity };
  for (let now = 0; now < 4 * 3_600_000; now += 5_000) {
    b = refill(b, now);
    for (let p = 0; p < pets; p++) {
      if (rng() > 0.5) continue; // eager pets: every bucket is contested, so the ceiling is what is measured
      const kind = KINDS[Math.floor(rng() * KINDS.length)];
      if (rng() < 0.2 && pets > 1) {
        // a joint set piece for the pair: spends once for both
        const def = jointDef('tag')!;
        if (activity !== 'active' && canStartJoint(b, def, gates, now)) {
          b = spendForJoint(b, def, now);
          spends++;
        }
        continue;
      }
      if (can(b, kind, gates, now)) {
        b = spend(b, kind, now);
        // the budget lets sounds through while the user is active (BEHAVIOUR_SPEC §7); visual interruptions never
        if (activity === 'present' || kind !== 'sound') spends++;
      }
    }
  }
  return spends;
}

describe('one budget for the household (SPEC §2.8, test 19)', () => {
  it('over 4 h of present activity, 2 or 3 pets spend no more than 1 pet + 1; active spends no bubble or set piece', () => {
    for (const seed of [1, 2, 3]) {
      const one = run(1, 'present', seed);
      expect(one).toBeGreaterThan(20);
      expect(run(2, 'present', seed)).toBeLessThanOrEqual(one + 1);
      expect(run(3, 'present', seed)).toBeLessThanOrEqual(one + 1);
      expect(run(1, 'active', seed)).toBe(0);
      expect(run(2, 'active', seed)).toBe(0);
    }
  });

  it('a joint set piece spends exactly one setPiece token for two pets; ambient joints and introductions spend none', () => {
    const b = defaultBudget(0);
    const tag = jointDef('tag')!;
    const greet = jointDef('greet')!;
    expect(spendForJoint(b, tag, 0).tokens.setPiece).toBe(b.tokens.setPiece - 1);
    expect(spendForJoint(b, greet, 0)).toBe(b);
    expect(spendForJoint(b, tag, 0, true)).toBe(b);
    const empty = spendForJoint(b, tag, 0);
    expect(canStartJoint(empty, tag, GATES, 1)).toBe(false);
    expect(canStartJoint(empty, greet, GATES, 1)).toBe(true);
  });

  it('banter takes one bubble token per exchange, or the joint plays silently', () => {
    const b = defaultBudget(0);
    const first = tryBanterToken(b, GATES, 0);
    expect(first.ok).toBe(true);
    expect(tryBanterToken(first.budget, GATES, 1000).ok).toBe(false);
    expect(tryBanterToken(b, { ...GATES, speechBubbles: false }, 0).ok).toBe(false);
  });
});
