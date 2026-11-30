import { describe, it, expect } from 'vitest';
import { LineCache, SEED_LINES, bucketKey } from '../src/main/brain/line-cache.js';
import { parseReplyBatch, buildBatchPrompt, batchSchema, type BrainContext } from '../src/shared/brain-types.js';

const line = (say: string) => ({ say, action: 'wave', mood: 'happy' as const });

describe('LineCache', () => {
  it('serves seeds when empty and does not consume them', () => {
    const c = new LineCache({ rng: () => 0 });
    const a = c.take('cat', 'tap');
    expect(a?.say).toBe(SEED_LINES['*|tap'][0].say);
    expect(c.count('cat', 'tap')).toBe(0);
    expect(c.needsRefill('cat', 'tap')).toBe(true);
    // avoids repeating the most recent seed
    expect(c.take('cat', 'tap')?.say).toBe(SEED_LINES['*|tap'][1].say);
  });

  it('prefers species-specific seeds and returns null for unknown triggers', () => {
    const c = new LineCache({ rng: () => 0, seeds: { [bucketKey('duck', 'tap')]: [line('quack')] } });
    expect(c.take('duck', 'tap')?.say).toBe('quack');
    expect(c.take('duck', 'nonsense')).toBeNull();
  });

  it('consumes generated lines, dedupes, respects maxPerBucket and lowWater', () => {
    const c = new LineCache({ rng: () => 0, lowWater: 2, maxPerBucket: 3 });
    expect(c.add('cat', 'tap', [line('a'), line('A'), line('b'), line('c'), line('d')])).toBe(3);
    expect(c.count('cat', 'tap')).toBe(3);
    expect(c.needsRefill('cat', 'tap')).toBe(false);
    expect(c.take('cat', 'tap')?.say).toBe('a');
    expect(c.take('cat', 'tap')?.say).toBe('b');
    expect(c.needsRefill('cat', 'tap')).toBe(true);
    expect(c.recent('cat', 'tap')).toEqual(['a', 'b']);
    c.take('cat', 'tap');
    expect(c.count('cat', 'tap')).toBe(0);
    expect(c.take('cat', 'tap')?.say).toBe(SEED_LINES['*|tap'][0].say); // back to seeds
  });

  it('prefers a requested mood', () => {
    const c = new LineCache({ rng: () => 0 });
    c.add('cat', 'tap', [line('happy one'), { say: 'sleepy one', action: 'none', mood: 'sleepy' }]);
    expect(c.take('cat', 'tap', 'sleepy')?.say).toBe('sleepy one');
  });

  it('persists to the file (debounced) and loads it back', async () => {
    const writes: string[] = [];
    const c = new LineCache({ file: '/x/lines.json', debounceMs: 0, writeFile: async (_f, t) => void writes.push(t) });
    c.add('cat', 'tap', [line('persisted')]);
    expect(writes).toHaveLength(0);
    await c.flush();
    expect(writes).toHaveLength(1);
    expect(JSON.parse(writes[0])).toEqual({ version: 1, buckets: { 'cat|tap': [line('persisted')] } });

    const c2 = new LineCache({ file: '/x/lines.json', readFile: async () => writes[0] });
    await c2.load();
    expect(c2.count('cat', 'tap')).toBe(1);

    const c3 = new LineCache({ file: '/x/lines.json', readFile: async () => 'not json' });
    await c3.load();
    expect(c3.count('cat', 'tap')).toBe(0);
  });
});

describe('batch prompt + parse', () => {
  const ctx: BrainContext = {
    petName: 'Mochi',
    species: 'cat',
    personality: 'playful',
    allowedActions: ['wave', 'none'],
    allowedSounds: ['purr'],
    event: 'tap',
    timeOfDay: 'night',
    history: [],
  };

  it('buildBatchPrompt asks for N lines and lists recent says to avoid', () => {
    const p = buildBatchPrompt(ctx, 10, ['old joke']);
    expect(p.system).toContain('{"lines": [ ...10 items... ]}');
    expect(p.user).toContain('Write 10 different replies');
    expect(p.user).toContain('Do not repeat these: "old joke"');
    expect(batchSchema(ctx, 10)).toMatchObject({ properties: { lines: { type: 'array', maxItems: 10 } }, required: ['lines'] });
  });

  it('parseReplyBatch handles {"lines"}, bare arrays, envelopes, fences and junk', () => {
    const items = [
      { say: 'one', action: 'wave', mood: 'happy' },
      { say: 'two', action: 'rm -rf /', mood: 'angry', sound: 'purr' },
      { say: 'one', action: 'wave', mood: 'happy' },
      { say: '', action: 'wave', mood: 'happy' },
      'nope',
    ];
    const expected = [
      { say: 'one', action: 'wave', mood: 'happy' },
      { say: 'two', action: 'none', mood: 'happy', sound: 'purr' },
    ];
    expect(parseReplyBatch(JSON.stringify({ lines: items }), ctx)).toEqual(expected);
    expect(parseReplyBatch(JSON.stringify(items), ctx)).toEqual(expected);
    expect(parseReplyBatch('```json\n' + JSON.stringify({ lines: items }) + '\n```', ctx)).toEqual(expected);
    expect(parseReplyBatch(JSON.stringify({ result: JSON.stringify({ lines: items }) }), ctx)).toEqual(expected);
    expect(parseReplyBatch(JSON.stringify({ structured_output: { lines: items } }), ctx)).toEqual(expected);
    expect(parseReplyBatch(JSON.stringify({ response: JSON.stringify({ lines: items }) }), ctx)).toEqual(expected);
    expect(parseReplyBatch('{"say":"single","action":"wave","mood":"calm"}', ctx)).toEqual([{ say: 'single', action: 'wave', mood: 'calm' }]);
    expect(parseReplyBatch('nothing here', ctx)).toEqual([]);
    expect(parseReplyBatch('', ctx)).toEqual([]);
  });
});
