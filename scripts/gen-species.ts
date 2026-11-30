// Embeds design/species/*.json, design/prompts/seed-lines/*.json and the
// Bible / Few-shot / Banned sections of design/prompts/bibles/*.md into
// src/shared/species/generated.ts as typed consts.
//
//   npx tsx scripts/gen-species.ts

import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { repoRoot } from './lib/paths.js';
import { generateSpeciesSource } from './lib/gen-species-core.js';

const ROOT = repoRoot();
const out = join(ROOT, 'src', 'shared', 'species', 'generated.ts');
writeFileSync(out, generateSpeciesSource(ROOT));
console.log(`wrote ${out}`);
