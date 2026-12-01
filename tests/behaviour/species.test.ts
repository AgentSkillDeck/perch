import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import Ajv2020 from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';
import { ACTIONS, ANIMS, MOODS, TRIGGERS } from '../../src/shared/behaviour/vocab.js';
import { SPECIES_IDS, allSpecies, getSpecies, getSeedLines, getBible } from '../../src/shared/species/index.js';
import { PET_COLORS } from '../../src/shared/pet-colors.js';
import { generateSpeciesSource, parseBible, stripAnnotation } from '../../scripts/lib/gen-species-core.js';

const ROOT = resolve(__dirname, '..', '..');
const SPECIES_DIR = join(ROOT, 'design', 'species');

function speciesFiles(): string[] {
  return readdirSync(SPECIES_DIR).filter((f) => f.endsWith('.json')).sort();
}

describe('species data pipeline', () => {
  it('37. every design/species/*.json validates against species.schema.json', () => {
    const schema = JSON.parse(readFileSync(join(ROOT, 'design', 'species.schema.json'), 'utf8'));
    const ajv = new Ajv2020({ allErrors: true, strict: false });
    addFormats(ajv);
    const validate = ajv.compile(schema);
    for (const f of speciesFiles()) {
      const data = JSON.parse(readFileSync(join(SPECIES_DIR, f), 'utf8'));
      const ok = validate(data);
      expect(ok, `${f}: ${ajv.errorsText(validate.errors)}`).toBe(true);
    }
    expect(speciesFiles().length).toBe(SPECIES_IDS.length);
  });

  it('38. anims are in ANIMS, actions in ACTIONS, fallbackBehaviour exists', () => {
    for (const sp of allSpecies()) {
      for (const b of sp.behaviours) {
        expect(ANIMS, `${sp.id}/${b.id}.anim`).toContain(b.anim);
        if (b.line) expect(TRIGGERS).toContain(b.line);
      }
      for (const [k, r] of Object.entries(sp.reactions)) {
        if (k === 'fetch') continue;
        expect(ANIMS, `${sp.id}/reactions.${k}.anim`).toContain((r as { anim: string }).anim);
      }
      for (const a of sp.actions) expect(ACTIONS, `${sp.id}.actions`).toContain(a);
      expect(sp.actions).toContain(sp.actionFallback);
      expect(sp.behaviours.some((b) => b.id === sp.fallbackBehaviour), `${sp.id}.fallbackBehaviour`).toBe(true);
      expect(sp.colors.some((c) => c.id === sp.defaultColor)).toBe(true);
    }
  });

  it('39. cat and slime colour ids equal the rig colour ids', () => {
    for (const id of ['cat', 'slime']) {
      const sp = getSpecies(id)!;
      expect(sp.colors.map((c) => c.id)).toEqual(PET_COLORS[id].map((c) => c.id));
    }
    // and the other rigs too, since settings.petColors stores these ids
    for (const id of SPECIES_IDS) {
      expect(getSpecies(id)!.colors.map((c) => c.id), id).toEqual(PET_COLORS[id].map((c) => c.id));
    }
  });

  it('generated.ts is not stale', () => {
    const fresh = generateSpeciesSource(ROOT);
    // a CRLF checkout (no .gitattributes honoured) must not read as stale
    const onDisk = readFileSync(join(ROOT, 'src', 'shared', 'species', 'generated.ts'), 'utf8').replace(/\r\n/g, '\n');
    expect(onDisk === fresh, 'run `npm run gen:species`').toBe(true);
  });

  it('seed lines use the vocabulary and match their species', () => {
    for (const id of SPECIES_IDS) {
      const lines = getSeedLines(id);
      expect(lines.length).toBeGreaterThanOrEqual(30);
      const sp = getSpecies(id)!;
      for (const l of lines) {
        expect(TRIGGERS, `${l.id}.trigger`).toContain(l.trigger);
        expect(MOODS, `${l.id}.mood`).toContain(l.mood);
        expect(sp.actions, `${l.id}.action`).toContain(l.action);
        expect(l.say.split(/\s+/).length).toBeLessThanOrEqual(20);
        if (l.trigger === 'bonk') expect([1, 2, 3, 4, 5]).toContain(l.level);
      }
      for (const t of ['tap', 'bonk', 'squish', 'pet', 'fallback'] as const) {
        expect(lines.some((l) => l.trigger === t), `${id} has ${t} lines`).toBe(true);
      }
    }
  });

  it('bibles parse into Bible / Few-shot / Banned with annotations stripped for matching', () => {
    for (const id of SPECIES_IDS) {
      const b = getBible(id)!;
      expect(b.bible).toMatch(/voice:/);
      expect((b.examples.match(/<example>/g) ?? []).length).toBe(3);
      expect(b.banned.length).toBeGreaterThanOrEqual(5);
      expect(b.banned.length).toBe(b.bannedMatch.length);
      for (const m of b.bannedMatch) expect(m).not.toMatch(/\([^)]*\)\s*$/);
    }
    expect(stripAnnotation('quack quack (as a joke)')).toBe('quack quack');
    expect(stripAnnotation('purr-fect')).toBe('purr-fect');
    const parsed = parseBible('# X\n\n## Bible\n\n```text\nvoice: a\n```\n\n## Few-shot\n\n```text\n<example>\n</example>\n```\n\n## Banned\n\n```text\nfoo (bar)\nbaz\n```\n');
    expect(parsed.bannedMatch).toEqual(['foo', 'baz']);
    expect(parsed.banned).toEqual(['foo (bar)', 'baz']);
  });

  it('species ids pass the settings petId regex and are rig ids', () => {
    for (const id of SPECIES_IDS) {
      expect(id).toMatch(/^[a-z0-9][a-z0-9_-]{0,63}$/);
      expect(getSpecies(id)!.rig).toBe(id);
    }
  });
});
