// Dumps the data the capture harness needs (default settings, pet manifests, species colours, trick ids,
// real agent / privacy lines) to /tmp/perch-capture/data.json. Read-only use of src/.
//   npx tsx scripts/capture/data.ts
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { defaultSettings } from '../../src/shared/settings.js';
import { allSpecies } from '../../src/shared/species/index.js';
import { ALL_TRICKS } from '../../src/shared/tricks/index.js';

const root = process.cwd(); // run from the repo root (see header)
const petsDir = join(root, 'resources', 'pets');
const manifests: Record<string, unknown> = {};
for (const id of readdirSync(petsDir)) {
  try {
    manifests[id] = JSON.parse(readFileSync(join(petsDir, id, 'pet.json'), 'utf8'));
  } catch {
    /* not a pack */
  }
}
const species = Object.fromEntries(allSpecies().map((s) => [s.id, { colors: s.colors, defaultColor: s.defaultColor, name: s.name, defaultName: s.defaultName }]));
const tricks = ALL_TRICKS.map((t) => ({ id: t.id, name: t.name, description: t.description, motion: t.motion, holdMs: t.holdMs, anim: t.anim, hidden: !!t.hidden, relief: !!t.relief }));
const TMP = process.env.PERCH_CAPTURE_TMP || '/tmp/perch-capture';
mkdirSync(TMP, { recursive: true });
writeFileSync(join(TMP, 'data.json'), JSON.stringify({ settings: defaultSettings(), manifests, species, tricks }, null, 1));
console.log(`wrote ${TMP}/data.json`, Object.keys(manifests).join(' '), tricks.map((t) => t.id).join(' '));
