import { describe, expect, it } from 'vitest';
import { LineCache, RECENT_KEEP } from '../src/main/brain/line-cache.js';
import { getSeedLines } from '../src/shared/species/index.js';
import { RECENT_EXCLUDE } from '../src/shared/lines.js';
import { mulberry32 } from './helpers/rng.js';

const q = { bodyMood: 'content' as const, kidMode: true, slots: { name: 'Mochi', tap_count: 3, time_of_day: 'evening' } };

/** A fake file system for one cache file. */
function memFs() {
  const files = new Map<string, string>();
  return {
    files,
    readFile: async (f: string) => {
      const t = files.get(f);
      if (t === undefined) throw new Error('ENOENT');
      return t;
    },
    writeFile: async (f: string, t: string) => void files.set(f, t),
  };
}

describe('LineCache recent ids survive a relaunch', () => {
  it('keeps about 40 recent ids per species (280 seed lines each)', () => {
    expect(RECENT_KEEP).toBeGreaterThanOrEqual(32);
    expect(RECENT_KEEP).toBeLessThanOrEqual(64);
    expect(getSeedLines('cat').length).toBeGreaterThanOrEqual(200);
  });

  it('persists the recent ids and does not serve them first after a restart', async () => {
    const fs = memFs();
    const a = new LineCache({ file: '/x/brain-lines.json', rng: mulberry32(7), debounceMs: 0, ...fs });
    await a.load();
    const served: string[] = [];
    for (let i = 0; i < 20; i++) served.push(a.quickLine('cat', 'tap', q)!.id);
    await a.flush();
    const saved = JSON.parse(fs.files.get('/x/brain-lines.json')!);
    expect(saved.version).toBe(1);
    expect(saved.recent.cat).toEqual(served);

    // relaunch: a fresh cache on the same file, different rng
    const b = new LineCache({ file: '/x/brain-lines.json', rng: mulberry32(99), debounceMs: 0, ...fs });
    await b.load();
    expect(b.recentLineIds('cat')).toEqual(served);
    const tapSeeds = getSeedLines('cat').filter((l) => l.trigger === 'tap').length;
    const unused = tapSeeds - new Set(served).size;
    const next: string[] = [];
    for (let i = 0; i < Math.min(10, unused); i++) next.push(b.quickLine('cat', 'tap', q)!.id);
    // none of the last RECENT_EXCLUDE lines, and (while unused seeds remain) none of the restored ones at all
    for (const id of next) expect(served.slice(-RECENT_EXCLUDE)).not.toContain(id);
    for (const id of next) expect(served).not.toContain(id);
  });

  it('trims to RECENT_KEEP and ignores junk in the file', async () => {
    const fs = memFs();
    const ids = Array.from({ length: RECENT_KEEP + 15 }, (_, i) => `seed-cat-${i}`);
    fs.files.set('/f.json', JSON.stringify({ version: 1, buckets: {}, recent: { cat: [...ids, 42, '<script>'], 'Bad Species!': ['x'], dog: 'nope' } }));
    const c = new LineCache({ file: '/f.json', ...fs });
    await c.load();
    expect(c.recentLineIds('cat')).toEqual(ids.slice(-RECENT_KEEP).filter((x) => /^[\w.:|-]+$/.test(x)));
    expect(c.recentLineIds('dog')).toEqual([]);
    expect(c.recentLineIds('Bad Species!')).toEqual([]);
  });

  it('an old file without recent still loads', async () => {
    const fs = memFs();
    fs.files.set('/f.json', JSON.stringify({ version: 1, buckets: {} }));
    const c = new LineCache({ file: '/f.json', ...fs });
    await c.load();
    expect(c.recentLineIds('cat')).toEqual([]);
    expect(c.quickLine('cat', 'tap', q)).not.toBeNull();
  });
});
