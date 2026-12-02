import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { mulberry32 } from '../helpers/rng.js';
import { checkPlayFile, pickPlayLine, playPool, triggersFor, PLAY_TRIGGERS, type PlayLineFile, type PlayLineUse } from '../../src/shared/attention/lines.js';
import { SPECIES_IDS } from '../../src/shared/species/index.js';
import { TRIGGERS } from '../../src/shared/behaviour/vocab.js';

const ROOT = resolve(__dirname, '..', '..');
const DIR = join(ROOT, 'design', 'attention', 'lines');
const FILES = readdirSync(DIR).filter((f) => f.endsWith('.json')).sort();

describe('play lines (design/attention/SPEC.md §4)', () => {
  it('every species has a file', () => {
    expect(FILES.map((f) => f.replace(/\.json$/, ''))).toEqual([...SPECIES_IDS].sort());
  });

  for (const f of FILES) {
    it(`${f}: every line passes filterOutput in kid and adult mode, clampOutput leaves it alone, coverage and variety`, () => {
      const file = JSON.parse(readFileSync(join(DIR, f), 'utf8')) as PlayLineFile;
      expect(checkPlayFile(file, f.replace(/\.json$/, '')).map((i) => `${i.where}: ${i.problem}`)).toEqual([]);
    });
  }

  it('play triggers stay out of the LLM batch triggers', () => {
    for (const t of PLAY_TRIGGERS) expect((TRIGGERS as readonly string[]).includes(t)).toBe(false);
    expect(triggersFor('cat')).toContain('laserDone');
    expect(triggersFor('dog')).toContain('tugWin');
    expect(triggersFor('frog')).not.toContain('laserDone');
  });

  it('pickPlayLine: never the last 3, LRU across the bucket, fills {name}', () => {
    const pool = playPool('dog');
    const rng = mulberry32(4);
    let recent: string[] = [];
    let use: Record<string, PlayLineUse> = {};
    const seen = new Set<string>();
    for (let i = 0; i < 30; i++) {
      const l = pickPlayLine(pool, { trigger: 'delighted', bodyMood: 'playful', kidMode: true }, recent, use, { name: 'Biscuit', tap_count: 0, time_of_day: '' }, rng)!;
      expect(recent.slice(-2)).not.toContain(l.id); // a 3-line bucket skips its last 2
      expect(l.say).not.toContain('{');
      seen.add(l.id);
      recent = [...recent, l.id].slice(-3);
      use = { ...use, [l.id]: { lastUsedAt: i + 1, usedCount: (use[l.id]?.usedCount ?? 0) + 1 } };
    }
    expect(seen.size).toBe(pool.filter((l) => l.trigger === 'delighted').length);
    expect(pickPlayLine(pool, { trigger: 'laserDone', bodyMood: 'content', kidMode: true }, [], {}, { name: 'x', tap_count: 0, time_of_day: '' }, rng)).toBeNull();
  });
});
