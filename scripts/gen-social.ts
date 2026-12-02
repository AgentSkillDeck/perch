// Embeds design/multi-pet (social.json, pair lines) and design/attention (attention.json, play lines) as typed
// consts:
//   src/shared/household/social-generated.ts
//   src/shared/attention/generated.ts
//
//   npx tsx scripts/gen-social.ts

import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { repoRoot } from './lib/paths.js';
import { generateAttentionSource, generateSocialSource } from './lib/gen-social-core.js';

const ROOT = repoRoot();
const social = join(ROOT, 'src', 'shared', 'household', 'social-generated.ts');
const attention = join(ROOT, 'src', 'shared', 'attention', 'generated.ts');
writeFileSync(social, generateSocialSource(ROOT));
writeFileSync(attention, generateAttentionSource(ROOT));
console.log(`wrote ${social}\nwrote ${attention}`);
