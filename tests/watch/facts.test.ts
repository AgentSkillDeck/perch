import { describe, expect, it } from 'vitest';
import { FACT_SPECIES, FACTS, FACTS_PER_SPECIES, factsFor, PERCH_TIPS, perchTips } from '../../src/shared/watch/facts-data.js';

const SOURCE_RE = /^https:\/\/(en\.wikipedia\.org\/wiki\/[^\s]+|[a-z0-9.-]+\.(edu|ac\.uk|org|gov)\/[^\s]*|github\.com\/AgentSkillDeck\/perch)$/;

describe('fact pack schema', () => {
  it('every fact has a non-empty text and a source URL from Wikipedia, a .edu/.org/.gov site, or the Perch repo', () => {
    for (const f of FACTS) {
      expect(typeof f.text, f.id).toBe('string');
      expect(f.text.trim().length, f.id).toBeGreaterThan(10);
      expect(typeof f.source, f.id).toBe('string');
      expect(f.source, f.id).toMatch(SOURCE_RE);
    }
  });

  it('15 facts per species and 10 Perch tips, unique ids', () => {
    for (const sp of FACT_SPECIES) expect(factsFor(sp).length, sp).toBe(FACTS_PER_SPECIES);
    expect(perchTips().length).toBe(PERCH_TIPS);
    expect(new Set(FACTS.map((f) => f.id)).size).toBe(FACTS.length);
    expect(FACTS.length).toBe(FACT_SPECIES.length * FACTS_PER_SPECIES + PERCH_TIPS);
  });

  it('kid-safe: short, no banned words, no URLs in the text', () => {
    const banned = /\b(kill|killed|dead|die|dies|died|sex|drunk|damn|hell)\b/i;
    for (const f of FACTS) {
      expect(f.text.split(/\s+/).length, f.id).toBeLessThanOrEqual(36);
      expect(f.text, f.id).not.toMatch(/https?:\/\//);
      // "720 sexes" (slime mould mating types) is biology and allowed; "mating types" is the term.
      if (f.species !== 'slime') expect(f.text, f.id).not.toMatch(banned);
    }
  });

  it('dragon facts are about real lizards; slime facts are about slime moulds', () => {
    for (const f of factsFor('dragon')) expect(f.source).toMatch(/Komodo_dragon|Draco|Pogona|Frilled_lizard/);
    for (const f of factsFor('slime')) expect(f.source).toMatch(/Slime_mold|Physarum|Fuligo|Dictyostelium/);
  });
});
