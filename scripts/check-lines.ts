// Validates the hand-written social and play lines.
//
//   npx tsx scripts/check-lines.ts                 # every pair file and every play file
//   npx tsx scripts/check-lines.ts cat-dog dog     # only these (pair names and/or species ids)
//
// Pair files: design/multi-pet/lines/<a>-<b>.json. Play files: design/attention/lines/<species>.json. Season files:
// design/seasons/lines/<species>.json. Exit code 1 when anything fails. The same checks run in
// tests/multi-pet/pair-lines.test.ts, tests/attention/lines.test.ts and tests/seasons/lines.test.ts.

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { repoRoot } from './lib/paths.js';
import { checkPairCorpus, checkPairFile, type PairFile, type SpecialSpecies } from '../src/shared/pair-lines.js';
import { checkPlayFile, type PlayLineFile } from '../src/shared/attention/lines.js';
import { checkSeasonCorpus, checkSeasonFile, type SeasonLineFile } from '../src/shared/seasons/lines.js';

const ROOT = repoRoot();
const PAIRS = join(ROOT, 'design', 'multi-pet', 'lines');
const PLAY = join(ROOT, 'design', 'attention', 'lines');
const SEASONS = join(ROOT, 'design', 'seasons', 'lines');
const social = JSON.parse(readFileSync(join(ROOT, 'design', 'multi-pet', 'social.json'), 'utf8')) as {
  specials: { id: string; species: [string, string]; phase: number; banter?: string | null }[];
};
const specials: SpecialSpecies[] = social.specials.map((s) => ({ id: s.id, species: s.species, phase: s.phase, banter: s.banter }));

const only = new Set(process.argv.slice(2));
let failures = 0;
const report = (where: string, problem: string) => {
  failures++;
  console.log(`  ${where}: ${problem}`);
};

const pairFiles: PairFile[] = [];
for (const f of readdirSync(PAIRS).filter((x) => x.endsWith('.json')).sort()) {
  const name = f.replace(/\.json$/, '');
  const file = JSON.parse(readFileSync(join(PAIRS, f), 'utf8')) as PairFile;
  pairFiles.push(file);
  if (only.size && !only.has(name)) continue;
  const issues = checkPairFile(file, name, specials);
  console.log(`${issues.length ? 'FAIL' : 'ok  '} pair ${name} (${file.exchanges?.length ?? 0} exchanges)`);
  for (const i of issues) report(i.where, i.problem);
}
if (!only.size || [...only].some((n) => n.includes('-'))) {
  const corpus = checkPairCorpus(pairFiles).filter((i) => !only.size || [...only].some((n) => i.where.startsWith(n) || n.split('-').includes(i.where)));
  console.log(`${corpus.length ? 'FAIL' : 'ok  '} pair corpus (cross-file variety)`);
  for (const i of corpus) report(i.where, i.problem);
}

if (existsSync(PLAY)) {
  for (const f of readdirSync(PLAY).filter((x) => x.endsWith('.json')).sort()) {
    const name = f.replace(/\.json$/, '');
    if (only.size && !only.has(name)) continue;
    const file = JSON.parse(readFileSync(join(PLAY, f), 'utf8')) as PlayLineFile;
    const issues = checkPlayFile(file, name);
    console.log(`${issues.length ? 'FAIL' : 'ok  '} play ${name} (${file.lines?.length ?? 0} lines)`);
    for (const i of issues) report(i.where, i.problem);
  }
}

if (existsSync(SEASONS)) {
  const files: SeasonLineFile[] = [];
  for (const f of readdirSync(SEASONS).filter((x) => x.endsWith('.json')).sort()) {
    const name = f.replace(/\.json$/, '');
    const file = JSON.parse(readFileSync(join(SEASONS, f), 'utf8')) as SeasonLineFile;
    files.push(file);
    if (only.size && !only.has(name)) continue;
    const issues = checkSeasonFile(file, name);
    console.log(`${issues.length ? 'FAIL' : 'ok  '} season ${name} (${file.lines?.length ?? 0} lines)`);
    for (const i of issues) report(i.where, i.problem);
  }
  const corpus = checkSeasonCorpus(files);
  console.log(`${corpus.length ? 'FAIL' : 'ok  '} season corpus (no line shared by two species)`);
  for (const i of corpus) report(i.where, i.problem);
}

console.log(failures ? `\n${failures} problem(s)` : '\nall good');
process.exit(failures ? 1 : 0);
