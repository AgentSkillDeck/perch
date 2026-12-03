import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { mulberry32 } from '../helpers/rng.js';
import { checkSeasonCorpus, checkSeasonFile, pickSeasonLine, seasonPool, SET_TRIGGERS, type SeasonLineFile } from '../../src/shared/seasons/lines.js';
import { primarySets, SEASON_SETS } from '../../src/shared/seasons/events.js';
import { SPECIES_IDS } from '../../src/shared/species/index.js';
import { generateSeasonsSource } from '../../scripts/lib/gen-social-core.js';

const ROOT = resolve(__dirname, '..', '..');
const DIR = join(ROOT, 'design', 'seasons', 'lines');
const FILES = readdirSync(DIR).filter((f) => f.endsWith('.json')).sort();
const load = (f: string) => JSON.parse(readFileSync(join(DIR, f), 'utf8')) as SeasonLineFile;
const slots = { name: 'Mochi', tap_count: 0, time_of_day: '' };

describe('season lines (design/seasons/lines)', () => {
  it('every species has a file', () => {
    expect(FILES.map((f) => f.replace(/\.json$/, ''))).toEqual([...SPECIES_IDS].sort());
  });

  for (const f of FILES) {
    it(`${f}: safe in kid and adult mode, short, species-true, every moment covered, no near-repeats`, () => {
      expect(checkSeasonFile(load(f), f.replace(/\.json$/, '')).map((i) => `${i.where}: ${i.problem}`)).toEqual([]);
    });
  }

  it('no line is said word for word by two species', () => {
    expect(checkSeasonCorpus(FILES.map(load))).toEqual([]);
  });

  it('src/shared/seasons/generated.ts is up to date', () => {
    const onDisk = readFileSync(join(ROOT, 'src', 'shared', 'seasons', 'generated.ts'), 'utf8');
    expect(onDisk === generateSeasonsSource(ROOT), 'run `npm run gen:seasons`').toBe(true);
  });

  it('the validator catches what it should', () => {
    const good = load('cat.json');
    const broken: SeasonLineFile = {
      species: 'cat',
      version: 1,
      lines: [
        ...good.lines.filter((l) => !(l.set === 'halloween' && l.trigger === 'greet')),
        { id: 'cat-season-900', set: 'winter', trigger: 'idle', mood: 'calm', action: 'none', say: 'A ghost made of snow. Boo.', emoji: [] },
        { id: 'cat-season-901', set: 'winter', trigger: 'idle', mood: 'calm', action: 'fly' as never, say: 'Snow is fine I suppose', emoji: ['🎃'] },
        { id: 'bad', set: 'spring' as never, trigger: 'idle', mood: 'calm', action: 'none', say: good.lines[0].say, emoji: [] },
      ],
    };
    const problems = checkSeasonFile(broken, 'cat').map((i) => i.problem).join('\n');
    expect(problems).toMatch(/halloween\/greet: 0 lines/);
    expect(problems).toMatch(/kid-word/); // "ghost" is not for kid mode
    expect(problems).toMatch(/action fly/);
    expect(problems).toMatch(/emoji 🎃/);
    expect(problems).toMatch(/unknown set spring/);
    expect(problems).toMatch(/id must be/);
    expect(problems).toMatch(/too close to/);
    expect(checkSeasonCorpus([good, { ...good, species: 'dog' }]).length).toBe(good.lines.length);
  });

  it('Christmas and New Year lines are said in both hemispheres, so they never mention snow or cold', () => {
    const wintry = /\b(snow\w*|cold\w*|ice|icy|frost\w*|freez\w*|brr+|winter\w*|chilly|mittens?|sledg?e?\w*)\b/i;
    for (const sp of SPECIES_IDS) {
      const lines = seasonPool(sp).filter((l) => l.set === 'christmas' || l.set === 'newyear');
      expect(lines.filter((l) => l.set === 'christmas').length, `${sp} christmas`).toBeGreaterThanOrEqual(6);
      expect(lines.filter((l) => l.set === 'newyear').length, `${sp} newyear`).toBeGreaterThanOrEqual(6);
      for (const l of lines) {
        expect(wintry.test(l.say), `${l.id}: ${l.say}`).toBe(false);
        expect(l.emoji.some((e) => e.startsWith('❄') || e === '🧊'), l.id).toBe(false);
      }
    }
  });

  it('every set covers its moments for every species', () => {
    for (const sp of SPECIES_IDS) {
      const pool = seasonPool(sp);
      for (const set of SEASON_SETS) for (const t of SET_TRIGGERS[set]) expect(pool.some((l) => l.set === set && l.trigger === t), `${sp} ${set}/${t}`).toBe(true);
    }
    expect(seasonPool('no-such-pack')).toEqual([]);
  });
});

describe('pickSeasonLine', () => {
  it('draws only from the active sets and the moment', () => {
    const pool = seasonPool('dog');
    const rng = mulberry32(3);
    for (let i = 0; i < 20; i++) {
      const l = pickSeasonLine(pool, { sets: ['festive'], trigger: 'greet', bodyMood: 'playful', kidMode: true }, [], slots, rng)!;
      expect(l.set).toBe('festive');
      expect(l.trigger).toBe('greet');
    }
    expect(pickSeasonLine(pool, { sets: ['halloween'], trigger: 'idle', bodyMood: 'content', kidMode: true }, [], slots, rng)).toBeNull();
    expect(pickSeasonLine(pool, { sets: [], trigger: 'greet', bodyMood: 'content', kidMode: true }, [], slots, rng)).toBeNull();
  });

  it('no repeats until the bucket is used up, and never the same line twice in a row', () => {
    const pool = seasonPool('penguin');
    const rng = mulberry32(9);
    const q = { sets: ['winter', 'festive'] as const, trigger: 'idle' as const, bodyMood: 'content' as const, kidMode: true };
    const bucket = pool.filter((l) => l.trigger === 'idle' && (l.set === 'winter' || l.set === 'festive'));
    let recent: string[] = [];
    const firstRound = new Set<string>();
    for (let i = 0; i < bucket.length; i++) {
      const l = pickSeasonLine(pool, { ...q, sets: [...q.sets] }, recent, slots, rng)!;
      expect(firstRound.has(l.id)).toBe(false);
      firstRound.add(l.id);
      recent = [...recent, l.id];
    }
    expect(firstRound.size).toBe(bucket.length);
    for (let i = 0; i < 30; i++) {
      const l = pickSeasonLine(pool, { ...q, sets: [...q.sets] }, recent, slots, rng)!;
      expect(l.id).not.toBe(recent[recent.length - 1]);
      recent = [...recent, l.id].slice(-12);
    }
  });
});

describe('which set speaks', () => {
  it('a trick line comes only from the trick’s own event', () => {
    const rng = mulberry32(5);
    for (const sp of ['dog', 'cat', 'penguin']) {
      for (let i = 0; i < 40; i++) {
        const l = pickSeasonLine(seasonPool(sp), { sets: ['winter'], trigger: 'trick', bodyMood: 'playful', kidMode: true }, [], slots, rng)!;
        expect(l.set).toBe('winter');
      }
    }
  });

  it('a birthday hello is about the birthday; other days mix the active seasons', () => {
    expect(primarySets({ sets: ['birthday', 'winter', 'festive'] })).toEqual(['birthday']);
    expect(primarySets({ sets: ['winter', 'festive'] })).toEqual(['winter', 'festive']);
    expect(primarySets({ sets: ['festive'] })).toEqual(['festive']);
    expect(primarySets({ sets: ['christmas', 'winter', 'festive'] })).toEqual(['christmas']);
    expect(primarySets({ sets: ['newyear', 'festive'] })).toEqual(['newyear']);
    expect(primarySets({ sets: ['birthday', 'christmas', 'festive'] })).toEqual(['birthday']);
  });
});
