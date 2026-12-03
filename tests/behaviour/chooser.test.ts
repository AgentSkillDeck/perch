import { describe, expect, it } from 'vitest';
import { mulberry32 } from '../helpers/rng.js';
import {
  IDLE_BEHAVIOUR,
  chooseBehaviour,
  curveFactor,
  dayFlavour,
  emptyMemory,
  logUniform,
  recordPick,
  scoreBehaviour,
  type ChooserCtx,
  type ChooserMemory,
} from '../../src/shared/behaviour/chooser.js';
import { DEFAULT_NEEDS } from '../../src/shared/behaviour/needs.js';
import { deriveMood } from '../../src/shared/behaviour/mood.js';
import { can, defaultBudget, refill, spend, type BudgetState, type Gates } from '../../src/shared/behaviour/budget.js';
import { requireSpecies } from '../../src/shared/species/index.js';
import type { BehaviourDef, SpeciesDef } from '../../src/shared/species/types.js';
import type { Needs } from '../../src/shared/behaviour/vocab.js';

const cat = requireSpecies('cat');
const T0 = new Date(2026, 0, 5, 12, 0, 0).getTime();

function ctx(over: Partial<ChooserCtx> = {}): ChooserCtx {
  const needs: Needs = over.needs ?? { ...DEFAULT_NEEDS };
  return {
    now: T0,
    needs,
    mood: deriveMood(needs, 0),
    personality: cat.personality,
    travelAllowed: true,
    reducedMotion: false,
    mischief: false,
    cursorOnDisplay: true,
    awakeMs: 0,
    activity: 'present',
    budget: defaultBudget(T0),
    flavour: {},
    ...over,
  };
}

function independentPicks(c: ChooserCtx, n: number, seed = 1, sp: SpeciesDef = cat): Record<string, number> {
  const rng = mulberry32(seed);
  const mem = emptyMemory();
  const counts: Record<string, number> = {};
  for (let i = 0; i < n; i++) {
    const p = chooseBehaviour(sp, c, mem, rng);
    counts[p.def.id] = (counts[p.def.id] ?? 0) + 1;
  }
  return counts;
}

function share(counts: Record<string, number>, pred: (id: string) => boolean): number {
  let total = 0;
  let hit = 0;
  for (const [id, n] of Object.entries(counts)) {
    total += n;
    if (pred(id)) hit += n;
  }
  return hit / total;
}

const kindOf = (id: string) => cat.behaviours.find((b) => b.id === id)?.kind ?? 'ambient';

describe('chooser', () => {
  it('10. over 10,000 sequential picks the same id never repeats back to back', () => {
    const rng = mulberry32(42);
    let mem: ChooserMemory = emptyMemory();
    let now = T0;
    let prev: string | null = null;
    const seen = new Set<string>();
    for (let i = 0; i < 10_000; i++) {
      const p = chooseBehaviour(cat, ctx({ now, awakeMs: now - T0 }), mem, rng);
      expect(p.def.id, `pick ${i}`).not.toBe(prev);
      prev = p.def.id;
      seen.add(p.def.id);
      mem = recordPick(mem, p.def.id, now);
      now += 30_000;
    }
    expect(seen.size).toBeGreaterThan(4);
    expect(mem.history.length).toBe(6);
  });

  it('11. a behaviour in cooldown is never picked; a 20-min zoomies cooldown holds over 2 h', () => {
    const sp: SpeciesDef = {
      ...cat,
      behaviours: cat.behaviours.map((b) => (b.id === 'zoomies' ? { ...b, cooldownMs: 20 * 60_000, base: 5 } : b)),
    };
    const rng = mulberry32(7);
    let mem: ChooserMemory = emptyMemory();
    let now = T0;
    let zoomiesAt: number[] = [];
    const needs: Needs = { tiredness: 0.1, boredom: 0.85, affection: 0.3, curiosity: 0.3 };
    for (let i = 0; i < 240; i++) {
      const p = chooseBehaviour(sp, ctx({ now, needs, awakeMs: 3_600_000 }), mem, rng);
      const last = mem.lastPlayed[p.def.id];
      if (last !== undefined && p.def.id !== IDLE_BEHAVIOUR.id) {
        expect(now - last, `${p.def.id} at pick ${i}`).toBeGreaterThanOrEqual(p.def.cooldownMs);
      }
      if (p.def.id === 'zoomies') zoomiesAt.push(now);
      mem = recordPick(mem, p.def.id, now);
      now += 30_000;
    }
    expect(zoomiesAt.length).toBeGreaterThanOrEqual(2);
    for (let i = 1; i < zoomiesAt.length; i++) expect(zoomiesAt[i] - zoomiesAt[i - 1]).toBeGreaterThanOrEqual(20 * 60_000);
    zoomiesAt = [];
  });

  it('12. travel behaviours never when travelAllowed is false; notReducedMotion never under reduced motion', () => {
    const needs: Needs = { tiredness: 0.1, boredom: 0.85, affection: 0.3, curiosity: 0.3 };
    const noTravel = independentPicks(ctx({ needs, travelAllowed: false, awakeMs: 3_600_000 }), 2000, 3);
    for (const id of Object.keys(noTravel)) {
      const b = cat.behaviours.find((x) => x.id === id);
      if (b) expect(b.gates, id).not.toContain('travel');
    }
    const reduced = independentPicks(ctx({ needs, reducedMotion: true, awakeMs: 3_600_000 }), 2000, 4);
    for (const id of Object.keys(reduced)) {
      const b = cat.behaviours.find((x) => x.id === id);
      if (b) expect(b.gates, id).not.toContain('notReducedMotion');
    }
    expect(reduced.wander ?? 0).toBeGreaterThan(0); // travel still fine under reduced motion at the chooser level
  });

  it('13. need response: tiredness 0.9 → naps ≥ 40%; tiredness 0.1 → naps ≤ 10%', () => {
    const tired = independentPicks(ctx({ needs: { ...DEFAULT_NEEDS, tiredness: 0.9 } }), 4000, 11);
    expect(share(tired, (id) => kindOf(id) === 'nap')).toBeGreaterThanOrEqual(0.4);
    const fresh = independentPicks(ctx({ needs: { ...DEFAULT_NEEDS, tiredness: 0.1 } }), 4000, 12);
    expect(share(fresh, (id) => kindOf(id) === 'nap')).toBeLessThanOrEqual(0.1);
  });

  it('14. distribution sanity: neutral needs → ambient + nap ≥ 55%', () => {
    const counts = independentPicks(ctx(), 5000, 21);
    expect(share(counts, (id) => kindOf(id) === 'ambient' || kindOf(id) === 'nap')).toBeGreaterThanOrEqual(0.55);
  });

  it('15. all vetoed → fallbackBehaviour; fallback in cooldown → stay/idle; never throws', () => {
    const gated: SpeciesDef = {
      ...cat,
      behaviours: cat.behaviours.map((b) => ({ ...b, gates: ['travel'] as BehaviourDef['gates'] })),
    };
    const rng = mulberry32(5);
    const p1 = chooseBehaviour(gated, ctx({ travelAllowed: false }), emptyMemory(), rng);
    expect(p1.def.id).toBe(cat.fallbackBehaviour);
    expect(p1.durationMs).toBeGreaterThanOrEqual(p1.def.durationMs[0]);
    expect(p1.durationMs).toBeLessThanOrEqual(1.5 * p1.def.durationMs[1]);

    const mem = recordPick(emptyMemory(), cat.fallbackBehaviour, T0 - 1000);
    const p2 = chooseBehaviour(gated, ctx({ travelAllowed: false }), mem, rng);
    expect(p2.def.id).toBe('idle');
    expect(p2.def.body).toBe('stay');
    expect(p2.def.anim).toBe('idle');
    expect(p2.durationMs).toBeGreaterThanOrEqual(4000);
    expect(p2.durationMs).toBeLessThanOrEqual(8000);

    // degenerate inputs
    const empty: SpeciesDef = { ...cat, behaviours: [] };
    expect(() => chooseBehaviour(empty, ctx(), emptyMemory(), rng)).not.toThrow();
    expect(chooseBehaviour(empty, ctx(), emptyMemory(), rng).def.id).toBe('idle');
    const broken = { ...cat, behaviours: [{ ...cat.behaviours[0], needs: null as unknown as BehaviourDef['needs'] }] } as SpeciesDef;
    expect(() => chooseBehaviour(broken, ctx(), emptyMemory(), rng)).not.toThrow();
  });

  it('16. curveFactor: up(1)=2.5, up(0)=0.25, peak(0.5)=2.5', () => {
    expect(curveFactor(1, { kind: 'up', strength: 1 })).toBeCloseTo(2.5, 12);
    expect(curveFactor(0, { kind: 'up', strength: 1 })).toBeCloseTo(0.25, 12);
    expect(curveFactor(0.5, { kind: 'peak', strength: 1 })).toBeCloseTo(2.5, 12);
    expect(curveFactor(0, { kind: 'down', strength: 1 })).toBeCloseTo(2.5, 12);
    expect(curveFactor(1, { kind: 'down', strength: 1 })).toBeCloseTo(0.25, 12);
    expect(curveFactor(0.5, { kind: 'up', strength: 1 })).toBeCloseTo(1.375, 12); // smoothstep midpoint
    expect(curveFactor(0.3, { kind: 'up', strength: 0 })).toBe(1);
  });

  it('17. dayFlavour is deterministic per date+species and varies across 7 days', () => {
    const ids = cat.behaviours.map((b) => b.id);
    const a = dayFlavour('cat', '2026-01-05', ids);
    const b = dayFlavour('cat', '2026-01-05', ids);
    expect(a).toEqual(b);
    const vals = Object.values(a).sort();
    expect(vals).toEqual([0.8, 1.2, 1.2]);
    let differs = false;
    for (let d = 6; d <= 11; d++) {
      const day = `2026-01-${String(d).padStart(2, '0')}`;
      if (JSON.stringify(dayFlavour('cat', day, ids)) !== JSON.stringify(a)) differs = true;
    }
    expect(differs).toBe(true);
    // seeded by species too (any one day may collide by chance: compare a week)
    const week = (sp: string) => [5, 6, 7, 8, 9, 10, 11].map((d) => JSON.stringify(dayFlavour(sp, `2026-01-${String(d).padStart(2, '0')}`, ids)));
    expect(week('dog')).not.toEqual(week('cat'));
    expect(dayFlavour('cat', '2026-01-05', [])).toEqual({});
  });

  it('18. set-piece rate with the real budget: ≤ 16 over 4 h present, 0 over 4 h active', () => {
    const simulate = (activity: 'present' | 'active', seed: number): number => {
      const rng = mulberry32(seed);
      let mem: ChooserMemory = emptyMemory();
      let budget: BudgetState = defaultBudget(T0);
      const gates: Gates = { dnd: false, quietHours: false, activity, sounds: true, speechBubbles: true, invitesEnabled: true };
      let now = T0;
      let setPieces = 0;
      const needs: Needs = { tiredness: 0.1, boredom: 0.85, affection: 0.3, curiosity: 0.3 };
      for (let i = 0; i < 480; i++) {
        budget = refill(budget, now);
        const c = ctx({ now, needs, activity, budget, gates, awakeMs: 3_600_000, mischief: true });
        const p = chooseBehaviour(cat, c, mem, rng);
        if (p.def.kind === 'setPiece' || p.def.kind === 'rare') {
          expect(can(budget, 'setPiece', gates, now)).toBe(true);
          budget = spend(budget, 'setPiece', now);
          setPieces++;
        }
        mem = recordPick(mem, p.def.id, now);
        now += 30_000;
      }
      return setPieces;
    };
    const present = simulate('present', 31);
    expect(present).toBeLessThanOrEqual(16);
    expect(present).toBeGreaterThan(0);
    expect(simulate('active', 32)).toBe(0);
  });

  it('scoreBehaviour: the last pick scores 0, cooldown scores 0, jitter stays in range', () => {
    const def = cat.behaviours.find((b) => b.id === 'loaf')!;
    const rng = mulberry32(1);
    const base = scoreBehaviour(def, cat, ctx(), emptyMemory(), rng);
    expect(base).toBeGreaterThan(0);
    const justPlayed = recordPick(emptyMemory(), 'loaf', T0 - 1);
    expect(scoreBehaviour(def, cat, ctx(), justPlayed, rng)).toBe(0);
    const inCooldown: ChooserMemory = { ...emptyMemory(), lastPlayed: { loaf: T0 - 1000 } };
    expect(scoreBehaviour(def, cat, ctx(), inCooldown, rng)).toBe(0);
    const longAgo: ChooserMemory = { ...emptyMemory(), lastPlayed: { loaf: T0 - 10 * 60_000 } };
    expect(scoreBehaviour(def, cat, ctx(), longAgo, rng)).toBeGreaterThan(0);
  });

  it('logUniform stays in [min, max] and favours the low end', () => {
    const rng = mulberry32(9);
    let below = 0;
    for (let i = 0; i < 2000; i++) {
      const v = logUniform(80, 360, rng);
      expect(v).toBeGreaterThanOrEqual(80);
      expect(v).toBeLessThanOrEqual(360);
      if (v < 220) below++;
    }
    expect(below / 2000).toBeGreaterThan(0.55);
  });

  it('recordPick keeps 6 of history and resets playsToday on a new local day', () => {
    let mem = emptyMemory();
    for (let i = 0; i < 8; i++) mem = recordPick(mem, `b${i}`, T0 + i);
    expect(mem.history).toEqual(['b2', 'b3', 'b4', 'b5', 'b6', 'b7']);
    mem = recordPick(mem, 'zoomies', T0);
    mem = recordPick(mem, 'zoomies', T0 + 1);
    expect(mem.playsToday.zoomies).toBe(2);
    mem = recordPick(mem, 'zoomies', T0 + 24 * 3_600_000);
    expect(mem.playsToday.zoomies).toBe(1);
  });
});
