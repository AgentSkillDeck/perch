import { describe, expect, it } from 'vitest';
import { decayRuffle, deriveMood, tempoFor } from '../../src/shared/behaviour/mood.js';
import { DEFAULT_NEEDS } from '../../src/shared/behaviour/needs.js';
import { BODY_MOODS, type Personality } from '../../src/shared/behaviour/vocab.js';

const P: Personality = { energetic: 0.5, sociable: 0.5, curious: 0.5, lazy: 0.5, silly: 0.5, bold: 0.5 };

describe('mood', () => {
  it('6. ruffle 0.5 with tiredness 0.9 gives ruffled (rule order)', () => {
    expect(deriveMood({ ...DEFAULT_NEEDS, tiredness: 0.9 }, 0.5)).toBe('ruffled');
    expect(deriveMood({ ...DEFAULT_NEEDS, tiredness: 0.9 }, 0.39)).toBe('sleepy');
  });

  it('7. tiredness 0.75 → sleepy; boredom 0.7 with tiredness 0.4 → playful, with 0.6 → not', () => {
    expect(deriveMood({ ...DEFAULT_NEEDS, tiredness: 0.75 }, 0)).toBe('sleepy');
    expect(deriveMood({ ...DEFAULT_NEEDS, boredom: 0.7, tiredness: 0.4 }, 0)).toBe('playful');
    expect(deriveMood({ ...DEFAULT_NEEDS, boredom: 0.7, tiredness: 0.6 }, 0)).not.toBe('playful');
    expect(deriveMood({ ...DEFAULT_NEEDS, boredom: 0.7, tiredness: 0.6 }, 0)).toBe('content');
    expect(deriveMood({ ...DEFAULT_NEEDS, affection: 0.65 }, 0)).toBe('affectionate');
    expect(deriveMood({ ...DEFAULT_NEEDS, curiosity: 0.65 }, 0)).toBe('curious');
    expect(deriveMood(DEFAULT_NEEDS, 0)).toBe('content');
  });

  it('8. decayRuffle(1, 30 s) = 0.5 and decayRuffle(1, 100 s) < 0.1', () => {
    expect(decayRuffle(1, 30_000)).toBeCloseTo(0.5, 12);
    expect(decayRuffle(1, 100_000)).toBeLessThan(0.1);
    expect(decayRuffle(0.3, 0)).toBe(0.3);
    expect(decayRuffle(5, 0)).toBe(1); // clamped
  });

  it('9. tempoFor stays within [0.6, 1.4] across a 0..1 grid', () => {
    for (let e = 0; e <= 1; e += 0.1) {
      for (let t = 0; t <= 1; t += 0.1) {
        for (let r = 0; r <= 1; r += 0.25) {
          const v = tempoFor({ ...DEFAULT_NEEDS, tiredness: t }, r, { ...P, energetic: e });
          expect(v).toBeGreaterThanOrEqual(0.6);
          expect(v).toBeLessThanOrEqual(1.4);
        }
      }
    }
    expect(tempoFor({ ...DEFAULT_NEEDS, tiredness: 0 }, 0, { ...P, energetic: 0.5 })).toBeCloseTo(1.0, 9);
    expect(BODY_MOODS).toContain(deriveMood(DEFAULT_NEEDS, 0));
  });
});
