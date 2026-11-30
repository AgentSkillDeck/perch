// Generates tray icons and the app icon: a simple cat-head silhouette.
//
//   npx tsx scripts/gen-icons.ts
//
//   resources/icons/trayTemplate.png     16x16  macOS template (black + alpha)
//   resources/icons/trayTemplate@2x.png  32x32
//   resources/icons/tray.png             32x32  coloured (Linux)
//   resources/icons/tray@2x.png          64x64
//   resources/icons/tray.ico             16/32/48/256 PNG entries (Windows)
//   build/icon.png                       1024x1024 app icon

import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { repoRoot } from './lib/paths.js';
import { encodeIco } from './lib/png.js';
import { Pix, hex, type Color } from './lib/pixel.js';

const ROOT = repoRoot();
const ICONS = join(ROOT, 'resources', 'icons');
const BUILD = join(ROOT, 'build');

const C = {
  body: hex('#e8923a'),
  light: hex('#f6c98b'),
  stripe: hex('#b85f1f'),
  out: hex('#3a2416'),
  eye: hex('#2b1d14'),
  pink: hex('#f08a9b'),
  black: hex('#000000'),
};

type Tri = readonly [number, number, number, number, number, number];

interface Geometry {
  size: number;
  head: { cx: number; cy: number; r: number };
  earL: Tri;
  earR: Tri;
  innerL: Tri;
  innerR: Tri;
  eyes: { x: number; y: number; w: number; h: number }[];
  nose: { x: number; y: number; w: number; h: number };
  stripes: { x: number; y: number; h: number }[];
}

// Hand-placed geometry per native size (not scaled from each other).
const GEOM: Record<16 | 32, Geometry> = {
  16: {
    size: 16,
    head: { cx: 7.5, cy: 9, r: 5.5 },
    earL: [2, 8, 6, 4, 3, 1],
    earR: [13, 8, 9, 4, 12, 1],
    innerL: [3, 7, 5, 5, 4, 3],
    innerR: [12, 7, 10, 5, 11, 3],
    eyes: [
      { x: 4, y: 9, w: 2, h: 2 },
      { x: 10, y: 9, w: 2, h: 2 },
    ],
    nose: { x: 7, y: 12, w: 2, h: 1 },
    stripes: [{ x: 7, y: 5, h: 2 }],
  },
  32: {
    size: 32,
    head: { cx: 15.5, cy: 18, r: 11 },
    earL: [3, 15, 12, 8, 5, 2],
    earR: [28, 15, 19, 8, 26, 2],
    innerL: [5, 13, 10, 9, 6, 5],
    innerR: [26, 13, 21, 9, 25, 5],
    eyes: [
      { x: 9, y: 17, w: 3, h: 4 },
      { x: 20, y: 17, w: 3, h: 4 },
    ],
    nose: { x: 15, y: 24, w: 2, h: 2 },
    stripes: [
      { x: 13, y: 9, h: 3 },
      { x: 15.5, y: 8, h: 3 },
      { x: 18, y: 9, h: 3 },
    ],
  },
};

function tri(p: Pix, t: Tri, c: Color): void {
  p.fillTriangle(t[0], t[1], t[2], t[3], t[4], t[5], c);
}

/** Pure black silhouette with eye holes (macOS template image). */
function templateHead(size: 16 | 32): Pix {
  const g = GEOM[size];
  const p = new Pix(size, size);
  tri(p, g.earL, C.black);
  tri(p, g.earR, C.black);
  p.fillCircle(g.head.cx, g.head.cy, g.head.r, C.black);
  for (const e of g.eyes) p.fillRect(e.x, e.y, e.w, e.h, [0, 0, 0, 0]);
  if (size === 32) p.fillRect(g.nose.x, g.nose.y, g.nose.w, g.nose.h, [0, 0, 0, 0]);
  return p;
}

/** Orange tabby head with dark outline. */
function colourHead(size: 16 | 32): Pix {
  const g = GEOM[size];
  const p = new Pix(size, size);
  tri(p, g.earL, C.body);
  tri(p, g.earR, C.body);
  p.fillCircle(g.head.cx, g.head.cy, g.head.r, C.body);
  tri(p, g.innerL, C.pink);
  tri(p, g.innerR, C.pink);
  for (const s of g.stripes) p.fillRect(Math.round(s.x), s.y, 1, s.h, C.stripe);
  // muzzle
  if (size === 32) {
    p.fillEllipse(g.head.cx, g.head.cy + 7, 4, 2.5, C.light);
  } else {
    p.fillRect(6, 12, 4, 2, C.light);
  }
  for (const e of g.eyes) {
    p.fillRect(e.x, e.y, e.w, e.h, C.eye);
    if (size === 32) p.set(e.x, e.y, [255, 255, 255, 255]);
  }
  p.fillRect(g.nose.x, g.nose.y, g.nose.w, g.nose.h, C.pink);
  p.outline(C.out);
  return p;
}

function assertTemplate(p: Pix, label: string): void {
  for (let i = 0; i < p.width * p.height; i++) {
    const a = p.data[i * 4 + 3]!;
    if (a === 0) continue;
    if (p.data[i * 4] !== 0 || p.data[i * 4 + 1] !== 0 || p.data[i * 4 + 2] !== 0) {
      throw new Error(`${label}: template image contains a non-black pixel`);
    }
  }
}

mkdirSync(ICONS, { recursive: true });
mkdirSync(BUILD, { recursive: true });

const t16 = templateHead(16);
const t32 = templateHead(32);
assertTemplate(t16, 'trayTemplate.png');
assertTemplate(t32, 'trayTemplate@2x.png');
writeFileSync(join(ICONS, 'trayTemplate.png'), t16.toPng());
writeFileSync(join(ICONS, 'trayTemplate@2x.png'), t32.toPng());

const c16 = colourHead(16);
const c32 = colourHead(32);
writeFileSync(join(ICONS, 'tray.png'), c32.toPng());
writeFileSync(join(ICONS, 'tray@2x.png'), c32.scaled(2).toPng());

const ico = encodeIco([
  { width: 16, height: 16, png: c16.toPng() },
  { width: 32, height: 32, png: c32.toPng() },
  { width: 48, height: 48, png: c16.scaled(3).toPng() },
  { width: 256, height: 256, png: c32.scaled(8).toPng() },
]);
writeFileSync(join(ICONS, 'tray.ico'), ico);

const app = c32.scaled(32); // 1024x1024, crisp pixel art
writeFileSync(join(BUILD, 'icon.png'), app.toPng());

console.log(
  [
    `wrote ${ICONS}/trayTemplate.png (16x16), trayTemplate@2x.png (32x32)`,
    `wrote ${ICONS}/tray.png (32x32), tray@2x.png (64x64), tray.ico (16/32/48/256)`,
    `wrote ${BUILD}/icon.png (${app.width}x${app.height})`,
  ].join('\n'),
);
