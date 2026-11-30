// Dev helper: composites every built-in sheet (and the example pack) side by
// side on a mid-grey background, upscaled 2x, so all frames can be eyeballed.
//
//   npx tsx scripts/preview.ts /tmp/perch-preview.png

import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { repoRoot } from './lib/paths.js';
import { decodePng } from './lib/png.js';
import { Pix, hex } from './lib/pixel.js';

const ROOT = repoRoot();
const out = process.argv[2] ?? '/tmp/perch-preview.png';
// optional: a single pack id (cat, slime, duck, example) to zoom in on
const only = process.argv[3];
const UPSCALE = only ? 3 : 2;
const GAP = 16;

interface Pack {
  label: string;
  dir: string;
}

const packs: Pack[] = [];
const petsDir = join(ROOT, 'resources', 'pets');
if (existsSync(petsDir)) {
  for (const id of readdirSync(petsDir).sort()) {
    if (existsSync(join(petsDir, id, 'pet.json'))) packs.push({ label: id, dir: join(petsDir, id) });
  }
}
const exampleDir = join(ROOT, 'examples', 'my-first-pet');
if (existsSync(join(exampleDir, 'pet.json'))) packs.push({ label: 'example', dir: exampleDir });
if (only) {
  const keep = packs.filter((p) => p.label === only);
  packs.length = 0;
  packs.push(...keep);
}
if (packs.length === 0) {
  console.error('no packs found; run gen-pets first');
  process.exit(1);
}

interface Loaded {
  pack: Pack;
  img: Pix;
  frameW: number;
  frameH: number;
}

const loaded: Loaded[] = packs.map((pack) => {
  const meta = JSON.parse(readFileSync(join(pack.dir, 'pet.json'), 'utf8')) as {
    sheet: string;
    frameWidth: number;
    frameHeight: number;
  };
  const png = decodePng(readFileSync(join(pack.dir, meta.sheet)));
  const img = new Pix(png.width, png.height);
  img.data.set(png.rgba);
  return { pack, img, frameW: meta.frameWidth, frameH: meta.frameHeight };
});

const totalW = loaded.reduce((s, l) => s + l.img.width, 0) + GAP * (loaded.length + 1);
const totalH = Math.max(...loaded.map((l) => l.img.height)) + GAP * 2;
const canvas = new Pix(totalW, totalH);
canvas.clear(hex('#777777'));

let x = GAP;
for (const l of loaded) {
  // alternate cell shading so frame bounds are visible
  const cols = Math.floor(l.img.width / l.frameW);
  const rows = Math.floor(l.img.height / l.frameH);
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      if ((r + c) % 2 === 0) canvas.fillRect(x + c * l.frameW, GAP + r * l.frameH, l.frameW, l.frameH, hex('#6e6e6e'));
    }
  }
  // ground line hint at logical row 30 of each 64px cell (y = 61) for 64px frames
  if (l.frameH === 64) {
    for (let r = 0; r < rows; r++) canvas.hline(x, x + l.img.width - 1, GAP + r * l.frameH + 61, hex('#5a5a5a'));
  }
  canvas.blit(l.img, x, GAP);
  x += l.img.width + GAP;
}

const big = canvas.scaled(UPSCALE);
writeFileSync(out, big.toPng());
console.log(`wrote ${out} (${big.width}x${big.height}): ${loaded.map((l) => l.pack.label).join(', ')}`);
