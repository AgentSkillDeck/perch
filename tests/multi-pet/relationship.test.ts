import { describe, expect, it } from 'vitest';
import { mulberry32 } from '../helpers/rng.js';
import { applyJointOutcome, driftRelationship, favouriteGame, initialRelationship, playBaseline, sanitizeRelationship, stage } from '../../src/shared/household/relationship.js';
import { requireSpecies } from '../../src/shared/species/index.js';
import type { JointCategory } from '../../src/shared/household/social-types.js';

const cat = requireSpecies('cat').personality;
const dog = requireSpecies('dog').personality;
const MIN = 60_000;
const DEFS: { id: string; category: JointCategory }[] = [
  { id: 'greet', category: 'greet' },
  { id: 'tag', category: 'play' },
  { id: 'stareContest', category: 'contest' },
  { id: 'napNear', category: 'rest' },
  { id: 'copycat', category: 'mimic' },
];

describe('relationship (SPEC §3.1)', () => {
  it('7. familiarity and fondness never decrease over 30 simulated days of any mix (1,000 seeds)', { timeout: 60_000 }, () => {
    for (let seed = 1; seed <= 1000; seed++) {
      const rng = mulberry32(seed);
      let now = 1_700_000_000_000;
      let r = initialRelationship(cat, dog, now);
      const base = playBaseline(cat, dog);
      for (let step = 0; step < 60; step++) {
        const dt = Math.floor(rng() * 12 * 60 * MIN);
        now += dt;
        const prev = r;
        if (rng() < 0.5) r = driftRelationship(r, dt, { coPresent: rng() < 0.6, bothPlayful: rng() < 0.3, baseline: base, now });
        else r = applyJointOutcome(r, DEFS[Math.floor(rng() * DEFS.length)], rng() < 0.3 ? 'interrupted' : 'completed', now, rng() < 0.8);
        expect(r.familiarity).toBeGreaterThanOrEqual(prev.familiarity);
        expect(r.fondness).toBeGreaterThanOrEqual(prev.fondness);
        expect(r.familiarity).toBeLessThanOrEqual(1);
        expect(r.rivalry).toBeLessThanOrEqual(0.5);
        expect(r.playfulness).toBeGreaterThanOrEqual(0.1);
      }
    }
  });

  it('8. rivalry never exceeds 0.5 and falls below 0.05 within 3 h without contests', () => {
    let now = 0;
    let r = initialRelationship(cat, dog, now);
    for (let i = 0; i < 20; i++) r = applyJointOutcome(r, DEFS[2], 'completed', now);
    expect(r.rivalry).toBe(0.5);
    for (let m = 0; m < 180; m += 10) {
      now += 10 * MIN;
      r = driftRelationship(r, 10 * MIN, { coPresent: true, bothPlayful: false, baseline: 0.4, now });
    }
    expect(r.rivalry).toBeLessThan(0.05);
  });

  it('9. stage thresholds', () => {
    expect(stage({ familiarity: 0.1, fondness: 0.9 })).toBe('new friends');
    expect(stage({ familiarity: 0.15, fondness: 0.1 })).toBe('pals');
    expect(stage({ familiarity: 0.4, fondness: 0.39 })).toBe('pals');
    expect(stage({ familiarity: 0.4, fondness: 0.4 })).toBe('good pals');
    expect(stage({ familiarity: 0.7, fondness: 0.6 })).toBe('best pals');
  });

  it('10. an interrupted outcome adds familiarity only', () => {
    const r = initialRelationship(cat, dog, 0);
    const i = applyJointOutcome(r, DEFS[1], 'interrupted', 10);
    expect(i.familiarity).toBeGreaterThan(r.familiarity);
    expect(i.fondness).toBe(r.fondness);
    expect(i.playfulness).toBe(r.playfulness);
    expect(i.rivalry).toBe(r.rivalry);
    expect(i.jointCounts).toEqual({});
  });

  it('presence familiarity is capped per day; a long gap is clamped to 30 min of drift', () => {
    let r = initialRelationship(cat, dog, 0);
    const now = Date.UTC(2026, 11, 2, 12);
    for (let h = 0; h < 10; h++) r = driftRelationship(r, 3_600_000, { coPresent: true, bothPlayful: false, baseline: 0.4, now: now + h * 60_000 });
    expect(r.familiarity).toBeCloseTo(0.12, 5);
    const big = driftRelationship(initialRelationship(cat, dog, 0), 10 * 3_600_000, { coPresent: true, bothPlayful: false, baseline: 0.4, now });
    expect(big.familiarity).toBeCloseTo(0.015, 5);
  });

  it('a decided contest adds rivalry, a tie does not; favourite game; greet introduces', () => {
    const r = initialRelationship(cat, dog, 0);
    expect(applyJointOutcome(r, DEFS[2], 'completed', 1, true).rivalry).toBeCloseTo(0.08);
    expect(applyJointOutcome(r, DEFS[2], 'completed', 1, false).rivalry).toBe(0);
    let x = applyJointOutcome(r, DEFS[0], 'completed', 1);
    expect(x.introduced).toBe(true);
    x = applyJointOutcome(applyJointOutcome(x, DEFS[1], 'completed', 2), DEFS[1], 'completed', 3);
    expect(favouriteGame(x)).toBe('tag');
  });

  it('sanitizeRelationship repairs garbage', () => {
    const fb = initialRelationship(cat, dog, 5);
    expect(sanitizeRelationship(null, fb)).toBe(fb);
    const s = sanitizeRelationship({ familiarity: 7, rivalry: 3, jointCounts: { tag: 2, 'bad key!': 1 }, introduced: 'yes' }, fb);
    expect(s.familiarity).toBe(1);
    expect(s.rivalry).toBe(0.5);
    expect(s.jointCounts).toEqual({ tag: 2 });
    expect(s.introduced).toBe(false);
  });
});
