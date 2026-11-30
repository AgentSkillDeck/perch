import { describe, it, expect } from 'vitest';
import { acceptBatch, jaccard, normalizeText, wordSet, BATCH_MIN_ACCEPTED } from '../src/shared/batch.js';
import { requireSpecies } from '../src/shared/species/index.js';
import { linesForSpecies, type Line } from '../src/shared/lines.js';

const cat = requireSpecies('cat');
const pool = linesForSpecies('cat');
const opts = { kidMode: true, now: 1000 };

const WORDS = ['Alpha', 'Bravo', 'Charlie', 'Delta', 'Echo', 'Foxtrot', 'Golf', 'Hotel', 'India', 'Juliet', 'Kilo', 'Lima'];
const mk = (n: number, trigger = 'tap') => ({ lines: WORDS.slice(0, n).map((w, i) => ({ say: `${w} is my ${trigger} word number ${i + 1} today.`, action: 'wave', mood: 'silly' })) });

describe('acceptBatch', () => {
  it('accepts valid lines as source gen with createdAt and usedCount 0', () => {
    const r = acceptBatch(JSON.stringify(mk(12)), cat, { trigger: 'tap', mood: 'silly' }, pool, opts);
    expect(r.failed).toBe(false);
    expect(r.lines).toHaveLength(12);
    for (const l of r.lines) {
      expect(l).toMatchObject({ source: 'gen', usedCount: 0, lastUsedAt: 0, createdAt: 1000, trigger: 'tap', mood: 'silly', action: 'wave' });
      expect(l.id).toMatch(/^gen-cat-tap-/);
      expect(l.level).toBeUndefined();
    }
    expect(new Set(r.lines.map((l) => l.id)).size).toBe(12);
  });

  it('accepts an already-parsed object and Claude/Gemini envelopes', () => {
    expect(acceptBatch(mk(10), cat, { trigger: 'tap', mood: 'silly' }, pool, opts).lines).toHaveLength(10);
    expect(acceptBatch(JSON.stringify({ structured_output: mk(10) }), cat, { trigger: 'tap', mood: 'silly' }, pool, opts).lines).toHaveLength(10);
    expect(acceptBatch(JSON.stringify({ response: JSON.stringify(mk(10)) }), cat, { trigger: 'tap', mood: 'silly' }, pool, opts).lines).toHaveLength(10);
    expect(acceptBatch('garbage', cat, { trigger: 'tap', mood: 'silly' }, pool, opts)).toMatchObject({ failed: true, lines: [] });
  });

  it('drops invalid, filtered, duplicate, similar and over-used openers, one line at a time', () => {
    const batch = {
      lines: [
        ...mk(8).lines,
        { say: 'w '.repeat(25), action: 'wave', mood: 'silly' }, // too long
        { say: 'Visit www.example.com now', action: 'wave', mood: 'silly' }, // link
        { say: 'That was purr-fect', action: 'wave', mood: 'silly' }, // banned
        { say: "I felt that. I've decided it was my idea.", action: 'wave', mood: 'silly' }, // duplicate of a seed
        { say: 'Alpha is my tap word number 1 today!', action: 'wave', mood: 'silly' }, // duplicate (normalised)
        { say: 'Alpha is my tap word number 99 today.', action: 'wave', mood: 'silly' }, // Jaccard > 0.7 with line 1
        { say: 'Alpha does something completely different here.', action: 'wave', mood: 'silly' }, // 2nd 'alpha' is ok
        { say: 'Alpha third opener should be rejected now.', action: 'wave', mood: 'silly' }, // 3rd 'alpha' rejected
        { say: 'Zulu *stretches dramatically* yawns at the cursor.', action: 'wave', mood: 'silly' }, // asterisks stripped
        { say: 'Yankee line with unknown action', action: 'dance', mood: 'silly' }, // mapped to fallback
        { say: 'Xray line with unknown mood', action: 'wave', mood: 'grumpy' }, // invalid mood
        'nope',
      ],
    };
    const r = acceptBatch(batch, cat, { trigger: 'tap', mood: 'silly' }, pool, opts);
    const says = r.lines.map((l) => l.say);
    expect(says).toContain('Alpha does something completely different here.');
    expect(says).not.toContain('Alpha third opener should be rejected now.');
    expect(says).toContain('Zulu yawns at the cursor.');
    expect(r.lines.find((l) => l.say.startsWith('Yankee'))?.action).toBe(cat.actionFallback);
    expect(says.some((s) => s.includes('www'))).toBe(false);
    expect(says.some((s) => s.includes('purr'))).toBe(false);
    expect(says.some((s) => s.includes('number 99'))).toBe(false);
    expect(says.filter((s) => s.startsWith('Alpha'))).toHaveLength(2);
    expect(r.lines).toHaveLength(11);
    const reasons = r.rejected.map((x) => x.reason);
    expect(reasons).toContain('invalid');
    expect(reasons).toContain('link');
    expect(reasons).toContain('duplicate');
    expect(reasons).toContain('similar');
    expect(reasons).toContain('opener');
    expect(reasons.some((x) => x.startsWith('banned'))).toBe(true);
  });

  it('counts fewer than 8 survivors as failed', () => {
    const r = acceptBatch(mk(7), cat, { trigger: 'tap', mood: 'silly' }, pool, opts);
    expect(r.lines).toHaveLength(7);
    expect(r.failed).toBe(true);
    expect(BATCH_MIN_ACCEPTED).toBe(8);
  });

  it('assigns bonk levels round-robin 1..5 in output order', () => {
    const r = acceptBatch(mk(12, 'bonk'), cat, { trigger: 'bonk', mood: 'dramatic' }, pool, opts);
    expect(r.lines.map((l) => l.level)).toEqual([1, 2, 3, 4, 5, 1, 2, 3, 4, 5, 1, 2]);
  });

  it('kid mode drops lines over 16 words', () => {
    const long = { say: 'one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen', action: 'wave', mood: 'silly' };
    expect(acceptBatch({ lines: [long] }, cat, { trigger: 'tap', mood: 'silly' }, pool, { kidMode: true }).lines).toHaveLength(0);
    expect(acceptBatch({ lines: [long] }, cat, { trigger: 'tap', mood: 'silly' }, pool, { kidMode: false }).lines).toHaveLength(1);
  });

  it('dedupes only against the same trigger bucket in the pool', () => {
    const other: Line = { id: 'x', trigger: 'idle', mood: 'calm', action: 'none', say: 'Alpha is my tap word number 1 today.', source: 'gen', usedCount: 0, lastUsedAt: 0 };
    const r = acceptBatch(mk(8), cat, { trigger: 'tap', mood: 'silly' }, [...pool, other], opts);
    expect(r.lines).toHaveLength(8);
  });

  it('helpers', () => {
    expect(normalizeText("I'm Fine, really!")).toBe('imfinereally');
    expect(jaccard(wordSet('a b c'), wordSet('a b d'))).toBeCloseTo(0.5);
    expect(jaccard(new Set(), new Set())).toBe(1);
  });
});
