import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { mulberry32 } from '../helpers/rng.js';
import {
  acceptPairBatch,
  BANTER_CONTEXTS,
  checkPairCorpus,
  checkPairFile,
  fillExchange,
  markExchangeUsed,
  pairSpecies,
  pickExchange,
  type ExchangeUse,
  type PairFile,
} from '../../src/shared/pair-lines.js';
import { fillSlots } from '../../src/shared/lines.js';
import { SOCIAL, PAIR_LINES } from '../../src/shared/household/social-generated.js';
import { ANIMS } from '../../src/shared/behaviour/vocab.js';
import { SPECIES_IDS } from '../../src/shared/species/index.js';
import { generateAttentionSource, generateSocialSource } from '../../scripts/lib/gen-social-core.js';

const ROOT = resolve(__dirname, '..', '..');
const DIR = join(ROOT, 'design', 'multi-pet', 'lines');
const FILES = readdirSync(DIR).filter((f) => f.endsWith('.json')).sort();
const specials = SOCIAL.specials.map((s) => ({ id: s.id, species: s.species, phase: s.phase, banter: s.banter }));
const load = (f: string) => JSON.parse(readFileSync(join(DIR, f), 'utf8')) as PairFile;

describe('pair banter seed lines (SPEC §4.2, tests 38–42)', () => {
  it('ships every seed pair from social.json', () => {
    expect(FILES.map((f) => f.replace(/\.json$/, ''))).toEqual([...SOCIAL.seedPairs].sort());
  });

  for (const f of FILES) {
    it(`38–42. ${f}: filterOutput (kid and adult, union Banned), clampOutput unchanged, ≤ 16 words, speaker actions, variety, contexts and specials`, () => {
      const issues = checkPairFile(load(f), f.replace(/\.json$/, ''), specials);
      expect(issues.map((i) => `${i.where}: ${i.problem}`)).toEqual([]);
    });
  }

  it('cross-file variety: no turn twice anywhere, no species overusing an opener', () => {
    expect(checkPairCorpus(FILES.map(load)).map((i) => `${i.where}: ${i.problem}`)).toEqual([]);
  });

  it('every banter context the joints use exists in at least one file', () => {
    const used = new Set(SOCIAL.behaviours.map((b) => b.banter).filter((b): b is string => !!b));
    const have = new Set(FILES.flatMap((f) => load(f).exchanges.map((e) => e.context)));
    for (const c of used) expect(have.has(c as never), c).toBe(true);
  });
});

describe('pair banter serving (test 43)', () => {
  const file = PAIR_LINES['cat-dog'];
  it('pickExchange never repeats the last 4; LRU covers the bucket; unknown context falls back to idle', () => {
    const rng = mulberry32(43);
    let recent: string[] = [];
    let use: Record<string, ExchangeUse> = {};
    for (let i = 0; i < 200; i++) {
      const ctx = BANTER_CONTEXTS[Math.floor(rng() * BANTER_CONTEXTS.length)];
      const ex = pickExchange(file, { context: ctx }, recent, use, rng);
      if (!ex) continue;
      expect(recent.slice(-4)).not.toContain(ex.id);
      ({ recent, use } = markExchangeUsed(recent, use, ex.id, i + 1));
    }
    expect(pickExchange(file, { context: 'agent' }, [], {}, rng)!.context).toBe('idle');
    expect(pickExchange(undefined, { context: 'greet' }, [], {}, rng)).toBeNull();
    expect(pickExchange(file, { context: 'play', special: 'catDogChase' }, [], {}, rng)!.special).toBe('catDogChase');
  });

  it('fillExchange resolves speakers by species and fills {name} and {other}', () => {
    const ex = file.exchanges.find((e) => e.turns.some((t) => t.say.includes('{other}')))!;
    const turns = fillExchange(ex, file, { id: 'p_dog', species: 'dog', name: 'Biscuit' }, { id: 'p_cat', species: 'cat', name: 'Mochi' });
    const withSlot = ex.turns.findIndex((t) => t.say.includes('{other}'));
    const speaker = ex.turns[withSlot].by === 'a' ? 'p_cat' : 'p_dog';
    expect(turns[withSlot].petId).toBe(speaker);
    expect(turns[withSlot].text).toContain(speaker === 'p_dog' ? 'Mochi' : 'Biscuit');
    expect(turns.every((t) => !t.text.includes('{'))).toBe(true);
    // same species: the first pet speaks for "a"
    const cc = PAIR_LINES['cat-cat'];
    const t2 = fillExchange(cc.exchanges[0], cc, { id: 'p1', species: 'cat', name: 'Miso' }, { id: 'p2', species: 'cat', name: 'Mochi' });
    expect(t2[0].petId).toBe(cc.exchanges[0].turns[0].by === 'a' ? 'p1' : 'p2');
  });

  it('fillSlots supports {other}; an unknown slot still disappears', () => {
    expect(fillSlots('Hi {other}, I am {name}.', { name: 'Pip', other: 'Mabel', tap_count: 0, time_of_day: '' })).toBe('Hi Mabel, I am Pip.');
    expect(fillSlots('Hi {other}!', { name: 'Pip', tap_count: 0, time_of_day: '' })).toBe('Hi!');
  });
});

describe('acceptPairBatch (test 44)', () => {
  const pool = PAIR_LINES['cat-dog'];
  const good = (n: number) => ({ turns: [{ by: 'b', say: `Sock number ${n} found under the dock.`, action: 'happy', mood: 'happy' }, { by: 'a', say: `Leave sock ${n} there. It suits the dock.`, action: 'sit', mood: 'proud' }] });
  it('drops non-alternating, over-long, wrong-action, filtered and duplicate exchanges; fails under 4 survivors', () => {
    const raw = {
      exchanges: [
        good(1),
        { turns: [{ by: 'a', say: 'Hi.', action: 'sit', mood: 'calm' }, { by: 'a', say: 'Hi again.', action: 'sit', mood: 'calm' }] },
        { turns: [{ by: 'a', say: 'one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen', action: 'sit', mood: 'calm' }, { by: 'b', say: 'Ok.', action: 'sit', mood: 'calm' }] },
        { turns: [{ by: 'a', say: 'Dancing now.', action: 'dance', mood: 'silly' }, { by: 'b', say: 'Same!', action: 'dance', mood: 'silly' }] },
        { turns: [{ by: 'a', say: 'You are stupid.', action: 'sit', mood: 'calm' }, { by: 'b', say: 'Hm.', action: 'sit', mood: 'calm' }] },
        { turns: pool.exchanges[0].turns },
      ],
    };
    const r = acceptPairBatch(raw, pool, 'idle', specials);
    expect(r.accepted).toHaveLength(1);
    expect(r.ok).toBe(false);
    const r2 = acceptPairBatch({ exchanges: [good(1), good(2), good(3), good(4)].map((e, i) => ({ turns: e.turns.map((t) => ({ ...t, say: t.say.replace('Sock', ['Ball', 'Leaf', 'Crumb', 'Button'][i]) })) })) }, pool, 'idle', specials);
    expect(r2.accepted.length).toBeGreaterThanOrEqual(1);
    expect(acceptPairBatch('nope', pool, 'idle', specials)).toEqual({ ok: false, accepted: [] });
  });
});

describe('social data (test 45) and generated files', () => {
  it('social.json: anims are known, special bases exist, species are real, P1 behaviours have banter contexts', () => {
    const anims = new Set<string>([...ANIMS, ...SOCIAL.newAnims.map((a) => a.id)]);
    for (const g of Object.values(SOCIAL.greetStyles)) {
      expect(anims.has(g.anim), g.anim).toBe(true);
      expect(anims.has(g.then), g.then).toBe(true);
    }
    const ids = new Set(SOCIAL.behaviours.map((b) => b.id));
    for (const s of SOCIAL.specials) {
      if (s.base && s.base !== 'user fetch') expect(ids.has(s.base), s.id).toBe(true);
      for (const part of s.species) for (const sp of part.split('|')) if (sp !== '*') expect((SPECIES_IDS as readonly string[]).includes(sp), sp).toBe(true);
    }
    for (const sp of Object.keys(SOCIAL.greetStyles)) expect((SPECIES_IDS as readonly string[]).includes(sp)).toBe(true);
    for (const b of SOCIAL.behaviours.filter((x) => x.phase === 1)) expect(b.banter).not.toBeNull();
    expect(pairSpecies('dog', 'cat')).toBe('cat-dog');
  });

  it('social-generated.ts and attention/generated.ts are not stale', () => {
    const social = readFileSync(join(ROOT, 'src', 'shared', 'household', 'social-generated.ts'), 'utf8').replace(/\r\n/g, '\n');
    const attention = readFileSync(join(ROOT, 'src', 'shared', 'attention', 'generated.ts'), 'utf8').replace(/\r\n/g, '\n');
    expect(social === generateSocialSource(ROOT), 'run `npm run gen:social`').toBe(true);
    expect(attention === generateAttentionSource(ROOT), 'run `npm run gen:social`').toBe(true);
  });
});
