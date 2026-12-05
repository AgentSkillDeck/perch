/**
 * The flavour scheduler (behaviour/flavour.ts): the new species behaviours stay rare and charming, never spammy.
 */
import { describe, expect, it } from 'vitest';
import { mulberry32 } from '../helpers/rng.js';
import {
  FLAVOUR, FLAVOUR_GAP_MS, FLAVOUR_PER_HOUR, FLAVOUR_RARE_PER_DAY, emptyFlavour, flavourAllowed, flavourScoreMul, isFlavour, recordFlavour,
  type FlavourMemory,
} from '../../src/shared/behaviour/flavour.js';
import { chooseBehaviour, emptyMemory, recordPick, type ChooserMemory } from '../../src/shared/behaviour/chooser.js';
import { defaultBudget, refill, spend, can, type BudgetState, type Gates } from '../../src/shared/behaviour/budget.js';
import { deriveMood } from '../../src/shared/behaviour/mood.js';
import { requireSpecies } from '../../src/shared/species/index.js';
import type { Needs } from '../../src/shared/behaviour/vocab.js';

const MIN = 60_000;
const T0 = new Date(2026, 0, 5, 9, 0, 0).getTime();

describe('flavour cap', () => {
  it('allows the first one, then enforces the gap', () => {
    let m = emptyFlavour();
    expect(flavourAllowed(m, T0, 'ambient')).toBe(true);
    m = recordFlavour(m, T0, 'ambient');
    expect(flavourAllowed(m, T0 + FLAVOUR_GAP_MS - 1, 'ambient')).toBe(false);
    expect(flavourAllowed(m, T0 + FLAVOUR_GAP_MS, 'ambient')).toBe(true);
  });

  it('at most FLAVOUR_PER_HOUR in any rolling hour', () => {
    let m = emptyFlavour();
    for (let i = 0; i < FLAVOUR_PER_HOUR; i++) m = recordFlavour(m, T0 + i * 10 * MIN, 'ambient');
    const after = T0 + FLAVOUR_PER_HOUR * 10 * MIN;
    expect(flavourAllowed(m, after, 'ambient')).toBe(false);
    // the first one leaves the hour window
    expect(flavourAllowed(m, T0 + 60 * MIN, 'ambient')).toBe(true);
  });

  it('at most FLAVOUR_RARE_PER_DAY rare ones a day, reset the next day', () => {
    let m = emptyFlavour();
    for (let i = 0; i < FLAVOUR_RARE_PER_DAY; i++) m = recordFlavour(m, T0 + i * 2 * 60 * MIN, 'rare');
    const later = T0 + 5 * 60 * MIN;
    expect(flavourAllowed(m, later, 'rare')).toBe(false);
    expect(flavourAllowed(m, later, 'ambient')).toBe(true);
    expect(flavourAllowed(m, T0 + 24 * 60 * MIN, 'rare')).toBe(true);
  });

  it('flavourScoreMul blocks every flavour id (and only those) while capped', () => {
    const cat = requireSpecies('cat');
    const kindOf = (id: string) => cat.behaviours.find((b) => b.id === id)?.kind;
    expect(flavourScoreMul('cat', emptyFlavour(), T0, kindOf)).toBeUndefined();
    const m = recordFlavour(emptyFlavour(), T0, 'ambient');
    const mul = flavourScoreMul('cat', m, T0 + MIN, kindOf)!;
    expect(Object.keys(mul).sort()).toEqual([...FLAVOUR.cat!].sort());
    expect(Object.values(mul).every((v) => v === 0)).toBe(true);
    expect(flavourScoreMul('lyrebird', m, T0, kindOf)).toBeUndefined();
  });

  it('isFlavour knows the new ids, not the old ones', () => {
    expect(isFlavour('cat', 'trillChat')).toBe(true);
    expect(isFlavour('cat', 'loaf')).toBe(false);
    expect(isFlavour('kangaroo', 'forearmLick')).toBe(true);
  });
});

describe('the chooser with the flavour cap, over a simulated day', () => {
  const simulate = (species: string, seed: number, hours: number) => {
    const sp = requireSpecies(species);
    const rng = mulberry32(seed);
    let mem: ChooserMemory = emptyMemory();
    let fl: FlavourMemory = emptyFlavour();
    let budget: BudgetState = defaultBudget(T0);
    const gates: Gates = { dnd: false, quietHours: false, activity: 'present', sounds: true, speechBubbles: true, invitesEnabled: true };
    const needs: Needs = { tiredness: 0.4, boredom: 0.7, affection: 0.6, curiosity: 0.6 };
    const kindOf = (id: string) => sp.behaviours.find((b) => b.id === id)?.kind;
    const picks: { id: string; at: number; kind: string }[] = [];
    let now = T0;
    // a pick every 30 s (much faster than real behaviours last), so the cap is what limits flavour moments
    for (let i = 0; i < hours * 120; i++) {
      budget = refill(budget, now);
      const p = chooseBehaviour(
        sp,
        {
          now, needs, mood: deriveMood(needs, 0), personality: sp.personality, travelAllowed: true, reducedMotion: false, mischief: true,
          cursorOnDisplay: true, awakeMs: 3 * 3_600_000, activity: 'present', budget, gates, scoreMul: flavourScoreMul(species, fl, now, kindOf),
        },
        mem,
        rng,
      );
      if ((p.def.kind === 'setPiece' || p.def.kind === 'rare') && can(budget, 'setPiece', gates, now)) budget = spend(budget, 'setPiece', now);
      mem = recordPick(mem, p.def.id, now);
      if (isFlavour(species, p.def.id)) {
        fl = recordFlavour(fl, now, p.def.kind);
        picks.push({ id: p.def.id, at: now, kind: p.def.kind });
      }
      now += 30_000;
    }
    return picks;
  };

  it.each(Object.keys(FLAVOUR))('%s: ≤ 2 an hour, ≥ 12 min apart, ≤ 2 rare a day, and they do happen', (species) => {
    const picks = simulate(species, 11, 8);
    expect(picks.length, species).toBeGreaterThan(0);
    for (let i = 0; i < picks.length; i++) {
      if (i > 0) expect(picks[i]!.at - picks[i - 1]!.at, species).toBeGreaterThanOrEqual(FLAVOUR_GAP_MS);
      const inHour = picks.filter((p) => p.at <= picks[i]!.at && picks[i]!.at - p.at < 60 * MIN).length;
      expect(inHour, species).toBeLessThanOrEqual(FLAVOUR_PER_HOUR);
    }
    expect(picks.filter((p) => p.kind === 'rare').length, species).toBeLessThanOrEqual(FLAVOUR_RARE_PER_DAY);
    expect(picks.length, species).toBeLessThanOrEqual(8 * FLAVOUR_PER_HOUR);
  });

  it('no single flavour behaviour takes over (a fair spread across the set)', () => {
    for (const species of Object.keys(FLAVOUR)) {
      const picks = simulate(species, 5, 24);
      const counts = new Map<string, number>();
      for (const p of picks) counts.set(p.id, (counts.get(p.id) ?? 0) + 1);
      expect(counts.size, species).toBeGreaterThanOrEqual(2);
      if (process.env.FLAVOUR_DEBUG) console.log(species, picks.length, JSON.stringify([...counts]));
      if (!process.env.FLAVOUR_DEBUG) for (const [id, n] of counts) expect(n / picks.length, `${species}/${id}`).toBeLessThanOrEqual(0.6);
    }
  });
});
