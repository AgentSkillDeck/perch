import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { WATCH_LINES } from '../../src/shared/watch/lines-data.js';
import { fillWatchSlots, pickWatchLine, WATCH_RECENT_EXCLUDE } from '../../src/shared/watch/lines.js';
import { WATCH_TRIGGERS } from '../../src/shared/watch/types.js';
import { mulberry32 } from '../helpers/rng.js';

const SEED_JSON = path.resolve(__dirname, '../../design/watch/seed-lines.json');

describe('watch seed lines', () => {
  it('design/watch/seed-lines.json mirrors lines-data.ts', () => {
    const json = JSON.parse(readFileSync(SEED_JSON, 'utf8')) as { version: number; triggers: string[]; lines: unknown[] };
    expect(json.version).toBe(1);
    expect(json.triggers).toEqual([...WATCH_TRIGGERS]);
    expect(json.lines).toEqual(JSON.parse(JSON.stringify(WATCH_LINES)));
  });

  it('every trigger has at least one "any" line; ids are unique; kid-safe length', () => {
    const ids = new Set<string>();
    for (const l of WATCH_LINES) {
      expect(ids.has(l.id), l.id).toBe(false);
      ids.add(l.id);
      expect((WATCH_TRIGGERS as readonly string[]).includes(l.trigger), l.id).toBe(true);
      expect(l.say.split(/\s+/).length, l.id).toBeLessThanOrEqual(24);
    }
    for (const t of WATCH_TRIGGERS) expect(WATCH_LINES.some((l) => l.trigger === t && l.species === 'any'), t).toBe(true);
  });

  it('fills slots and tidies spacing', () => {
    expect(fillWatchSlots('🎤 {app} is using your mic', { app: 'Zoom' })).toBe('🎤 Zoom is using your mic');
    expect(fillWatchSlots('{percent}% battery {nope} .', { percent: 18 })).toBe('18% battery.');
  });

  it('picks species variants and shared lines, skipping recent ids', () => {
    const rng = mulberry32(7);
    const seen = new Set<string>();
    const recent: string[] = [];
    for (let i = 0; i < 40; i++) {
      const p = pickWatchLine('micOn', 'cat', recent, { app: 'Zoom' }, rng)!;
      expect(p.text).toContain('Zoom');
      seen.add(p.id);
      recent.push(p.id);
    }
    expect(seen.has('w-mic-cat')).toBe(true);
    expect(seen.size).toBeGreaterThan(2);
    // a species with no variant gets only "any"
    const p = pickWatchLine('micOff', 'hamster', [], {}, rng)!;
    expect(p.id.startsWith('w-micoff')).toBe(true);
    expect(pickWatchLine('fact', 'cat', [], { fact: 'cats sleep a lot' }, rng)!.text).toContain('cats sleep a lot');
  });

  it('consecutive picks always differ; bigger buckets respect the full recent window', () => {
    const rng = mulberry32(3);
    // cameraOn/dog: 1 species line + 3 shared = 4 → the last 3 are excluded
    let recent: string[] = [];
    for (let i = 0; i < 30; i++) {
      const p = pickWatchLine('cameraOn', 'dog', recent, { app: 'Teams' }, rng)!;
      expect(recent.slice(-3)).not.toContain(p.id);
      recent.push(p.id);
    }
    // micOn/cat: 1 + 3 = 4 as well; micOff/cat: 2 lines → alternate
    recent = [];
    for (let i = 0; i < 10; i++) {
      const p = pickWatchLine('micOff', 'cat', recent, {}, rng)!;
      expect(recent[recent.length - 1]).not.toBe(p.id);
      recent.push(p.id);
    }
    expect(WATCH_RECENT_EXCLUDE).toBeGreaterThanOrEqual(3);
  });
});
