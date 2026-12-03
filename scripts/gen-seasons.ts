// Embeds the season lines (design/seasons/lines/<species>.json) as a typed const:
//   src/shared/seasons/generated.ts
//
//   npx tsx scripts/gen-seasons.ts

import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { repoRoot } from './lib/paths.js';
import { generateSeasonsSource } from './lib/gen-social-core.js';

const out = join(repoRoot(), 'src', 'shared', 'seasons', 'generated.ts');
writeFileSync(out, generateSeasonsSource(repoRoot()));
console.log(`wrote ${out}`);
