import { describe, expect, it } from 'vitest';
import { chooseBehaviour, emptyMemory, type ChooserCtx } from '../../src/shared/behaviour/chooser.js';
import { DEFAULT_NEEDS, type Needs } from '../../src/shared/behaviour/needs.js';
import { deriveMood } from '../../src/shared/behaviour/mood.js';
import { defaultBudget } from '../../src/shared/behaviour/budget.js';
import { requireSpecies, getSeedLines, SPECIES_IDS } from '../../src/shared/species/index.js';
import { SEED_PACKS } from '../../src/shared/species/generated.js';
import { STRIDE_FRACTION, strideFor } from '../../src/shared/gait.js';
import { EMOJI_EXAMPLES, SPECIES_EMOJI, emojiAllowlist } from '../../src/shared/emoji.js';
import { PET_COLORS } from '../../src/shared/pet-colors.js';

const T0 = Date.UTC(2026, 0, 5, 12, 0, 0);
const hamster = requireSpecies('hamster');

function ctx(over: Partial<ChooserCtx> = {}): ChooserCtx {
  const needs: Needs = over.needs ?? { ...DEFAULT_NEEDS, boredom: 0.9 };
  return {
    now: T0,
    needs,
    mood: deriveMood(needs, 0),
    personality: hamster.personality,
    travelAllowed: true,
    reducedMotion: false,
    mischief: false,
    cursorOnDisplay: true,
    awakeMs: 3_600_000,
    activity: 'present',
    budget: defaultBudget(T0),
    flavour: {},
    ...over,
  };
}

function mulberry32(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function picks(c: ChooserCtx, n: number): Record<string, number> {
  const rng = mulberry32(7);
  const out: Record<string, number> = {};
  for (let i = 0; i < n; i++) {
    const id = chooseBehaviour(hamster, c, emptyMemory(), rng).def.id;
    out[id] = (out[id] ?? 0) + 1;
  }
  return out;
}

describe('bunny and hamster: species data', () => {
  it('both are registered with the design defaults', () => {
    expect(SPECIES_IDS).toContain('bunny');
    expect(SPECIES_IDS).toContain('hamster');
    expect(requireSpecies('bunny').defaultName).toBe('Clover');
    expect(hamster.defaultName).toBe('Barnaby');
    expect(PET_COLORS.bunny.map((c) => c.id)).toEqual(['white', 'lop-grey', 'brown', 'dutch']);
    expect(PET_COLORS.hamster.map((c) => c.id)).toEqual(['golden', 'winter-white', 'panda', 'grey']);
  });

  it('hop and scurry strides exist and differ', () => {
    expect(STRIDE_FRACTION.bunny).not.toBe(STRIDE_FRACTION.hamster);
    expect(strideFor('bunny', 100)).toBeCloseTo(34);
    expect(strideFor('hamster', 100)).toBeCloseTo(50);
  });

  it('allowlists keep the refused foods out, and the brain examples exist', () => {
    expect(SPECIES_EMOJI.bunny).toEqual(['🥕', '🥬', '🐰', '🌸']);
    expect(SPECIES_EMOJI.hamster).toEqual(['🌻', '🥦', '🐹', '💼']);
    for (const bad of ['🧅', '🍋']) {
      expect(emojiAllowlist('bunny')).not.toContain(bad);
      expect(emojiAllowlist('hamster')).not.toContain(bad);
    }
    expect(EMOJI_EXAMPLES.bunny).toContain('"emoji":["🌸"]');
    expect(EMOJI_EXAMPLES.hamster).toContain('"emoji":["💼"]');
  });

  it('the generator honours the hand-picked seed emoji: 25–55% of the curated lines carry one', () => {
    for (const id of ['bunny', 'hamster']) {
      const seeds = SEED_PACKS[id as keyof typeof SEED_PACKS];
      expect(seeds.length).toBeGreaterThanOrEqual(200);
      const withEmoji = seeds.filter((l) => l.emoji.length > 0);
      const ratio = withEmoji.length / seeds.length;
      expect(ratio, id).toBeGreaterThanOrEqual(0.25);
      expect(ratio, id).toBeLessThanOrEqual(0.55);
      for (const l of withEmoji) for (const e of l.emoji) expect(emojiAllowlist(id), l.id).toContain(e);
    }
    const carrot = SEED_PACKS.bunny.find((l) => /carrot/i.test(l.say) && l.emoji.length);
    expect(carrot?.emoji).toContain('🥕');
    // the other seven packs keep the hash assignment (about 40%)
    const cat = SEED_PACKS.cat.filter((l) => l.emoji.length).length / SEED_PACKS.cat.length;
    expect(cat).toBeGreaterThan(0.25);
    expect(cat).toBeLessThan(0.55);
  });

  it('agent trigger lines exist for both and flow into getSeedLines', () => {
    for (const id of ['bunny', 'hamster']) {
      const pool = getSeedLines(id);
      for (const t of ['agentWorking', 'agentQuiet', 'agentLong', 'agentsDone']) {
        expect(pool.filter((l) => l.trigger === t).length, `${id} ${t}`).toBeGreaterThanOrEqual(4);
      }
    }
  });
});

describe('hamster hoard gate (code-side scoreMul)', () => {
  it('hoard never fires while the cheeks are under 2, and dominates at 3', () => {
    const empty = picks(ctx({ scoreMul: { hoard: 0 } }), 600);
    expect(empty.hoard ?? 0).toBe(0);
    const free = picks(ctx(), 600);
    expect(free.hoard ?? 0).toBeGreaterThan(0);
    const full = picks(ctx({ scoreMul: { hoard: 6, cheekStuff: 0.3 } }), 600);
    expect(full.hoard ?? 0).toBeGreaterThan(free.hoard ?? 0);
  });

  it('a multiplier on an unknown id is ignored', () => {
    expect(() => picks(ctx({ scoreMul: { nope: 0 } }), 10)).not.toThrow();
  });
});
