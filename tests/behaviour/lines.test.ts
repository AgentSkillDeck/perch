import { describe, expect, it } from 'vitest';
import { mulberry32 } from '../helpers/rng.js';
import { fillSlots, linesForSpecies, markLineUsed, pickLine, seedToLine, wordCount, type Line, type Slots } from '../../src/shared/lines.js';
import { SPECIES_IDS } from '../../src/shared/species/index.js';

const SLOTS: Slots = { name: 'Mochi', tap_count: 7, time_of_day: 'morning' };

function line(id: string, over: Partial<Line> = {}): Line {
  return { id, trigger: 'tap', mood: 'calm', action: 'none', say: `line ${id}`, source: 'seed', usedCount: 0, lastUsedAt: 0, ...over };
}

describe('lines', () => {
  it('35. pickLine never returns any of the last 8 served; prefers a compatible mood; falls back; null when empty', () => {
    const rng = mulberry32(1);
    const pool = Array.from({ length: 12 }, (_, i) => line(`t${i}`, { mood: 'calm' }));
    let recent: string[] = [];
    let served = pool;
    for (let i = 0; i < 300; i++) {
      const l = pickLine(served, { trigger: 'tap', bodyMood: 'content', kidMode: true }, recent, SLOTS, rng);
      expect(l).not.toBeNull();
      expect(recent.slice(-8)).not.toContain(l!.id);
      recent = [...recent, l!.id];
      served = markLineUsed(served, l!.id, i + 1);
    }
    // every line gets a turn under LRU
    const counts = new Map<string, number>();
    for (const id of recent) counts.set(id, (counts.get(id) ?? 0) + 1);
    expect(counts.size).toBe(12);
    expect(Math.max(...counts.values()) - Math.min(...counts.values())).toBeLessThanOrEqual(1);

    // mood preference: content prefers calm/happy/proud over dramatic
    const mixed = [line('a', { trigger: 'idle', mood: 'dramatic' }), line('b', { trigger: 'idle', mood: 'calm' })];
    expect(pickLine(mixed, { trigger: 'idle', bodyMood: 'content', kidMode: true }, [], SLOTS, rng)!.id).toBe('b');
    expect(pickLine(mixed, { trigger: 'idle', bodyMood: 'ruffled', kidMode: true }, [], SLOTS, rng)!.id).toBe('a');
    // falls back to any mood
    const only = [line('d', { trigger: 'idle', mood: 'dramatic' })];
    expect(pickLine(only, { trigger: 'idle', bodyMood: 'content', kidMode: true }, [], SLOTS, rng)!.id).toBe('d');
    // empty bucket
    expect(pickLine(only, { trigger: 'fetch', bodyMood: 'content', kidMode: true }, [], SLOTS, rng)).toBeNull();
    expect(pickLine(only, { trigger: 'idle', bodyMood: 'content', kidMode: true }, ['d'], SLOTS, rng)).toBeNull();
    expect(pickLine([], { trigger: 'idle', bodyMood: 'content', kidMode: true }, [], SLOTS, rng)).toBeNull();
    // the pool is not mutated and the result is a filled copy
    const tpl = [line('s', { say: 'Hi {name}, tap {tap_count}' })];
    const got = pickLine(tpl, { trigger: 'tap', bodyMood: 'content', kidMode: true }, [], SLOTS, rng)!;
    expect(got.say).toBe('Hi Mochi, tap 7');
    expect(tpl[0].say).toBe('Hi {name}, tap {tap_count}');
  });

  it('35b. bonk level filter and kid-mode word cap', () => {
    const rng = mulberry32(2);
    const pool = [
      line('b2', { trigger: 'bonk', level: 2, mood: 'dramatic' }),
      line('b3', { trigger: 'bonk', level: 3, mood: 'dramatic' }),
      line('long', { trigger: 'idle', say: 'one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen' }),
      line('short', { trigger: 'idle', say: 'short one' }),
    ];
    expect(pickLine(pool, { trigger: 'bonk', level: 3, bodyMood: 'ruffled', kidMode: true }, [], SLOTS, rng)!.id).toBe('b3');
    expect(pickLine(pool, { trigger: 'bonk', level: 5, bodyMood: 'ruffled', kidMode: true }, [], SLOTS, rng)).toBeNull();
    for (let i = 0; i < 20; i++) {
      expect(pickLine(pool, { trigger: 'idle', bodyMood: 'content', kidMode: true }, [], SLOTS, rng)!.id).toBe('short');
    }
    const ids = new Set<string>();
    for (let i = 0; i < 40; i++) ids.add(pickLine(pool, { trigger: 'idle', bodyMood: 'content', kidMode: false }, [], SLOTS, rng)!.id);
    expect(ids.has('long')).toBe(true);
    expect(wordCount('  a  b c ')).toBe(3);
  });

  it('36. fillSlots substitutes known slots and removes unknown ones with no braces left', () => {
    expect(fillSlots('{name} has {tap_count}', SLOTS)).toBe('Mochi has 7');
    expect(fillSlots('Good {time_of_day}, {name}.', SLOTS)).toBe('Good morning, Mochi.');
    const out = fillSlots('Hello {nope} there {also_nope}!', SLOTS);
    expect(out).toBe('Hello there!');
    expect(out).not.toMatch(/[{}]/);
    expect(fillSlots('{weird} {name}', SLOTS)).toBe('Mochi');
    expect(fillSlots('plain', SLOTS)).toBe('plain');
  });

  it('seedToLine and linesForSpecies build a valid pool for every species', () => {
    for (const id of SPECIES_IDS) {
      const pool = linesForSpecies(id);
      expect(pool.length).toBeGreaterThan(10);
      for (const l of pool) {
        expect(l.source).toBe('seed');
        expect(l.usedCount).toBe(0);
        expect(l.lastUsedAt).toBe(0);
        if (l.trigger === 'bonk') expect(l.level).toBeGreaterThanOrEqual(1);
      }
      const bonk2 = pickLine(pool, { trigger: 'bonk', level: 2, bodyMood: 'ruffled', kidMode: true }, [], SLOTS, mulberry32(1));
      expect(bonk2?.level).toBe(2);
    }
    const seeded = seedToLine({ id: 'x', trigger: 'tap', mood: 'happy', action: 'none', say: 'hi', level: null, emoji: [] });
    expect('level' in seeded).toBe(false);
    expect(linesForSpecies('unicorn')).toEqual([]);
  });
});
