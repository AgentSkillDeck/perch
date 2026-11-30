import { describe, it, expect } from 'vitest';
import { LineCache, DEFAULT_LOW_WATER, DEFAULT_MAX_PER_BUCKET, RETIRE_USED_COUNT, bucketKey } from '../src/main/brain/line-cache.js';
import { getSeedLines } from '../src/shared/species/index.js';
import type { Line } from '../src/shared/lines.js';
import { mulberry32 } from './helpers/rng.js';

const slots = { name: 'Mochi', tap_count: 3, time_of_day: 'evening' };
const q = { bodyMood: 'content' as const, kidMode: true, slots };

let n = 0;
const gen = (say: string, over: Partial<Line> = {}): Line => ({
  id: `g${++n}-${say.replace(/\W+/g, '')}`,
  trigger: 'tap',
  mood: 'happy',
  action: 'wave',
  say,
  source: 'gen',
  usedCount: 0,
  lastUsedAt: 0,
  ...over,
});

describe('LineCache defaults', () => {
  it('low water 10, cap 60, bucket keys unchanged', () => {
    expect(DEFAULT_LOW_WATER).toBe(10);
    expect(DEFAULT_MAX_PER_BUCKET).toBe(60);
    expect(bucketKey('cat', 'tap')).toBe('cat|tap');
  });
});

describe('LineCache seeds', () => {
  it('serves the species seed pack when empty, never consumes it, and fills slots', () => {
    const c = new LineCache({ rng: mulberry32(1) });
    const seedSays = new Set(getSeedLines('cat').filter((l) => l.trigger === 'tap').map((l) => l.say));
    const a = c.quickLine('cat', 'tap', q);
    expect(a).not.toBeNull();
    expect(a!.source).toBe('seed');
    expect(c.count('cat', 'tap')).toBe(0);
    expect(c.needsRefill('cat', 'tap')).toBe(true);
    const seen = new Set<string>([a!.id]);
    const available = c.pool('cat', 'tap').length; // 7 cat tap seeds
    expect(available).toBe(seedSays.size);
    for (let i = 1; i < Math.min(available, 8); i++) {
      const l = c.quickLine('cat', 'tap', q)!;
      expect(seen.has(l.id)).toBe(false);
      seen.add(l.id);
      expect(l.say).not.toContain('{');
    }
    // once every line was served the cache still serves (never null while seeds exist)
    expect(c.quickLine('cat', 'tap', q)).not.toBeNull();
    const tapped = [...seen].some((id) => getSeedLines('cat').find((s) => s.id === id)?.say.includes('{tap_count}'));
    expect(tapped).toBe(true);
  });

  it('serves every species and bonk levels; returns null for an unknown species', () => {
    const c = new LineCache({ rng: mulberry32(2) });
    for (const sp of ['cat', 'dog', 'dragon', 'duck', 'frog', 'penguin', 'slime']) {
      expect(c.quickLine(sp, 'tap', q)).not.toBeNull();
      expect(c.quickLine(sp, 'fallback', q)).not.toBeNull();
    }
    expect(c.quickLine('cat', 'bonk', { ...q, level: 3 })?.level).toBe(3);
    expect(c.quickLine('unicorn', 'tap', q)).toBeNull();
  });

  it('prefers moods compatible with the body mood', () => {
    const c = new LineCache({ rng: mulberry32(3) });
    c.add('cat', 'tap', [gen('happy one', { mood: 'happy' }), gen('sleepy one', { mood: 'sleepy' })]);
    // seeds are in the pool too, so assert the mood class rather than one line
    // 4 compatible lines exist (seed calm, gentle, sleepy + the generated sleepy one)
    for (let i = 0; i < 3; i++) expect(['sleepy', 'calm', 'gentle']).toContain(c.quickLine('cat', 'tap', { ...q, bodyMood: 'sleepy' })?.mood);
    // a bucket whose only compatible line is generated serves it
    c.add('cat', 'doubleTap', [gen('calm double', { mood: 'calm', trigger: 'doubleTap' })]);
    expect(c.quickLine('cat', 'doubleTap', { ...q, bodyMood: 'sleepy' })?.say).toBe('calm double');
  });

  it('with smart replies off only seed lines are served', () => {
    const c = new LineCache({ rng: mulberry32(4) });
    c.add('cat', 'tap', Array.from({ length: 12 }, (_, i) => gen(`generated ${i}`)));
    for (let i = 0; i < 20; i++) expect(c.quickLine('cat', 'tap', { ...q, smartReplies: false })?.source).toBe('seed');
    expect(c.unusedCount('cat', 'tap')).toBe(12);
  });
});

describe('LineCache generated lines', () => {
  it('add dedupes by normalised text (also against seeds), counts unused, tracks recent says', () => {
    const c = new LineCache({ rng: mulberry32(5), lowWater: 2, maxPerBucket: 3 });
    const seed = getSeedLines('cat').find((l) => l.trigger === 'tap')!.say;
    expect(c.add('cat', 'tap', [gen('a'), gen('A!'), gen(seed), gen('b'), gen('c'), gen('d')])).toBe(3);
    expect(c.count('cat', 'tap')).toBe(3);
    expect(c.unusedCount('cat', 'tap')).toBe(3);
    expect(c.needsRefill('cat', 'tap')).toBe(false);
    const l1 = c.quickLine('cat', 'tap', { ...q, bodyMood: 'affectionate' })!;
    const l2 = c.quickLine('cat', 'tap', { ...q, bodyMood: 'affectionate' })!;
    expect(c.recent('cat', 'tap')).toEqual([l1.say, l2.say]);
    expect(c.unusedCount('cat', 'tap', 'happy')).toBeLessThanOrEqual(3);
  });

  it('at the cap drops the most-used generated line first and never an unused one', () => {
    const c = new LineCache({ rng: mulberry32(6), maxPerBucket: 3 });
    c.add('cat', 'tap', [gen('u0', { usedCount: 0 }), gen('u2', { usedCount: 2 }), gen('u1', { usedCount: 1 })]);
    expect(c.add('cat', 'tap', [gen('new')])).toBe(1);
    expect(c.generated('cat', 'tap').map((l) => l.say).sort()).toEqual(['new', 'u0', 'u1']);
    // all unused: nothing can be evicted
    const full = new LineCache({ maxPerBucket: 2 });
    full.add('cat', 'tap', [gen('x'), gen('y')]);
    expect(full.add('cat', 'tap', [gen('z')])).toBe(0);
  });

  it('retires a generated line used 3+ times once a fresh one exists; seeds are never dropped', () => {
    let t = 0;
    const c = new LineCache({ rng: mulberry32(7), now: () => ++t });
    const worn = gen('worn out', { usedCount: RETIRE_USED_COUNT, mood: 'calm' });
    c.add('cat', 'tap', [worn]);
    expect(c.count('cat', 'tap')).toBe(1); // no fresh line yet: kept
    c.add('cat', 'tap', [gen('fresh', { mood: 'calm' })]);
    expect(c.generated('cat', 'tap').map((l) => l.say)).toEqual(['fresh']);
    // serving a line enough times retires it when another unused one is present
    c.add('cat', 'tap', [gen('spare', { mood: 'calm' })]);
    for (let i = 0; i < 3; i++) c.quickLine('cat', 'tap', { ...q, recent: ['none'] });
    const seedCount = getSeedLines('cat').filter((l) => l.trigger === 'tap').length;
    expect(c.seeds('cat').filter((l) => l.trigger === 'tap')).toHaveLength(seedCount);
  });

  it('never serves one of the last 8 ids while alternatives exist', () => {
    const c = new LineCache({ rng: mulberry32(8) });
    c.add('cat', 'tap', Array.from({ length: 20 }, (_, i) => gen(`line ${i}`)));
    const ids: string[] = [];
    for (let i = 0; i < 40; i++) {
      const l = c.quickLine('cat', 'tap', q)!;
      expect(ids.slice(-8)).not.toContain(l.id);
      ids.push(l.id);
    }
  });
});

describe('LineCache persistence', () => {
  it('persists only generated lines in the {version, buckets} shape (debounced) and loads them back', async () => {
    const writes: string[] = [];
    const c = new LineCache({ file: '/x/lines.json', debounceMs: 0, writeFile: async (_f, t) => void writes.push(t), now: () => 5 });
    c.quickLine('cat', 'tap', q); // a seed: not persisted
    c.add('cat', 'tap', [gen('persisted')]);
    expect(writes).toHaveLength(0);
    await c.flush();
    expect(writes).toHaveLength(1);
    const data = JSON.parse(writes[0]);
    expect(data.version).toBe(1);
    expect(Object.keys(data.buckets)).toEqual(['cat|tap']);
    expect(data.buckets['cat|tap'][0]).toMatchObject({ say: 'persisted', source: 'gen', usedCount: 0, createdAt: 5 });

    const c2 = new LineCache({ file: '/x/lines.json', readFile: async () => writes[0] });
    await c2.load();
    expect(c2.count('cat', 'tap')).toBe(1);

    const c3 = new LineCache({ file: '/x/lines.json', readFile: async () => 'not json' });
    await c3.load();
    expect(c3.count('cat', 'tap')).toBe(0);
  });

  it('migrates the legacy {say, action, mood} entries', async () => {
    const legacy = JSON.stringify({ version: 1, buckets: { 'cat|tap': [{ say: 'old one', action: 'wave', mood: 'happy' }, { say: '', action: 'x' }], 'cat|nonsense': [{ say: 'x', action: 'wave', mood: 'happy' }] } });
    const c = new LineCache({ file: '/x/lines.json', readFile: async () => legacy });
    await c.load();
    expect(c.count('cat', 'tap')).toBe(1);
    expect(c.generated('cat', 'tap')[0]).toMatchObject({ say: 'old one', trigger: 'tap', source: 'gen', usedCount: 0, action: 'wave', mood: 'happy' });
    expect(c.count('cat', 'nonsense')).toBe(0);
  });
});
