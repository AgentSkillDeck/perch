// Generates the built-in pet packs (resources/pets/<id>/) and the example pack
// (examples/my-first-pet/). Zero dependencies: procedural pixel art -> PNG.
//
//   npx tsx scripts/gen-pets.ts

import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { repoRoot } from './lib/paths.js';
import { Pix, hex, type Color } from './lib/pixel.js';

const ROOT = repoRoot();

// ---------------------------------------------------------------------------
// Sheet layout shared by all built-in pets.

type AnimName = 'idle' | 'walk' | 'run' | 'sit' | 'sleep' | 'drag' | 'fall' | 'happy';

interface AnimSpec {
  row: number;
  frames: number;
  fps: number;
}

const ANIMS: Record<AnimName, AnimSpec> = {
  idle: { row: 0, frames: 4, fps: 6 },
  walk: { row: 1, frames: 6, fps: 10 },
  run: { row: 2, frames: 6, fps: 16 },
  sit: { row: 3, frames: 2, fps: 3 },
  sleep: { row: 4, frames: 2, fps: 2 },
  drag: { row: 5, frames: 2, fps: 8 },
  fall: { row: 6, frames: 2, fps: 8 },
  happy: { row: 7, frames: 4, fps: 10 },
};

const ANIM_ORDER: AnimName[] = ['idle', 'walk', 'run', 'sit', 'sleep', 'drag', 'fall', 'happy'];

const LOGICAL = 32;
const SCALE = 2;
const FRAME = LOGICAL * SCALE; // 64
const COLS = 6;
const ROWS = 8;

type FrameFn = (f: number) => Pix;
type PetDrawers = Record<AnimName, FrameFn>;

interface PetDef {
  id: string;
  name: string;
  outline: Color;
  quips: string[];
  draw: PetDrawers;
}

function buildSheet(def: PetDef): Pix {
  const sheet = new Pix(FRAME * COLS, FRAME * ROWS);
  for (const name of ANIM_ORDER) {
    const spec = ANIMS[name];
    for (let f = 0; f < spec.frames; f++) {
      const frame = def.draw[name](f);
      if (frame.width !== LOGICAL || frame.height !== LOGICAL) {
        throw new Error(`${def.id}/${name}[${f}] is ${frame.width}x${frame.height}, expected ${LOGICAL}`);
      }
      frame.outline(def.outline);
      sheet.blit(frame.scaled(SCALE), f * FRAME, spec.row * FRAME);
    }
  }
  return sheet;
}

function writePet(def: PetDef): void {
  const dir = join(ROOT, 'resources', 'pets', def.id);
  mkdirSync(dir, { recursive: true });
  const sheet = buildSheet(def);
  writeFileSync(join(dir, 'sheet.png'), sheet.toPng());
  const json = {
    format: 1,
    id: def.id,
    name: def.name,
    author: 'Perch',
    sheet: 'sheet.png',
    frameWidth: FRAME,
    frameHeight: FRAME,
    scale: 1,
    animations: Object.fromEntries(ANIM_ORDER.map((n) => [n, ANIMS[n]])),
    quips: def.quips,
  };
  writeFileSync(join(dir, 'pet.json'), JSON.stringify(json, null, 2) + '\n');
  console.log(`wrote ${dir}/sheet.png (${sheet.width}x${sheet.height}) + pet.json`);
}

// ---------------------------------------------------------------------------
// Drawing helpers.

type Pt = readonly [number, number];

/** Quadratic bezier drawn as 2x2 blocks (thickness 2). Optional striped bands. */
function thickCurve(p: Pix, a: Pt, b: Pt, c: Pt, color: Color, stripe?: Color): void {
  const steps = 28;
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const u = 1 - t;
    const x = u * u * a[0] + 2 * u * t * b[0] + t * t * c[0];
    const y = u * u * a[1] + 2 * u * t * b[1] + t * t * c[1];
    const isStripe = stripe && ((t > 0.36 && t < 0.48) || (t > 0.66 && t < 0.78));
    const col = isStripe ? stripe : color;
    p.fillRect(Math.round(x), Math.round(y), 2, 2, col);
  }
}

/** A leg: 2px wide column from yTop to yBot, foot displaced horizontally by `offset`. */
function leg(p: Pix, x: number, yTop: number, yBot: number, offset: number, color: Color, paw?: Color): void {
  const h = Math.max(1, yBot - yTop);
  for (let y = yTop; y <= yBot; y++) {
    const xx = x + Math.round((offset * (y - yTop)) / h);
    p.fillRect(xx, y, 2, 1, color);
  }
  if (paw) {
    const fx = x + offset;
    p.set(fx + 2, yBot, paw);
  }
}

/** Little floating 'z' for sleep frames. */
function drawZ(p: Pix, x: number, y: number, color: Color, size = 4): void {
  p.hline(x, x + size - 1, y, color);
  p.line(x + size - 1, y + 1, x, y + size - 2, color);
  p.hline(x, x + size - 1, y + size - 1, color);
}

/** thickCurve with a 1px dark edge above it so a same-coloured tail reads over a body. */
function edgedCurve(p: Pix, a: Pt, b: Pt, c: Pt, color: Color, stripe: Color, edge: Color): void {
  thickCurve(p, [a[0], a[1] - 1], [b[0], b[1] - 1], [c[0], c[1] - 1], edge);
  thickCurve(p, [a[0] - 1, a[1]], [b[0] - 1, b[1]], [c[0] - 1, c[1]], edge);
  thickCurve(p, a, b, c, color, stripe);
}

// ---------------------------------------------------------------------------
// CAT

const CAT = {
  body: hex('#e8923a'),
  light: hex('#f6c98b'),
  stripe: hex('#b85f1f'),
  shade: hex('#cf7a2c'),
  out: hex('#3a2416'),
  pink: hex('#f08a9b'),
  eye: hex('#2b1d14'),
  white: hex('#ffffff'),
};

type Eyes = 'open' | 'closed' | 'happy' | 'wide' | 'half';

function catEyes(p: Pix, cx: number, cy: number, eyes: Eyes): void {
  const xs = [cx, cx + 3];
  for (const x of xs) {
    switch (eyes) {
      case 'open':
        p.fillRect(x, cy - 1, 2, 2, CAT.eye);
        break;
      case 'half':
        p.hline(x, x + 1, cy, CAT.eye);
        break;
      case 'closed':
        p.hline(x, x + 1, cy, CAT.eye);
        break;
      case 'happy':
        p.set(x - 1, cy, CAT.eye);
        p.set(x, cy - 1, CAT.eye);
        p.set(x + 1, cy, CAT.eye);
        break;
      case 'wide':
        p.fillRect(x - 1, cy - 2, 3, 3, CAT.white);
        p.fillRect(x, cy - 1, 2, 2, CAT.eye);
        break;
    }
  }
}

/** Cat head, radius 5, centred at (cx, cy), facing right. */
function catHead(p: Pix, cx: number, cy: number, eyes: Eyes, earTwitch = false): void {
  // ears (behind head)
  p.fillTriangle(cx - 5, cy - 2, cx - 1, cy - 5, cx - 4, cy - 8 + (earTwitch ? 1 : 0), CAT.body);
  p.fillTriangle(cx + 1, cy - 5, cx + 5, cy - 2, cx + 4, cy - 8, CAT.body);
  p.set(cx - 4, cy - 6 + (earTwitch ? 1 : 0), CAT.pink);
  p.set(cx + 4, cy - 6, CAT.pink);
  p.fillCircle(cx, cy, 5, CAT.body);
  // forehead markings
  p.vline(cx - 1, cy - 4, cy - 3, CAT.stripe);
  p.vline(cx + 1, cy - 4, cy - 3, CAT.stripe);
  // muzzle + nose
  p.fillEllipse(cx + 3, cy + 2, 2, 1, CAT.light);
  p.set(cx + 5, cy + 1, CAT.pink);
  catEyes(p, cx, cy - 1, eyes);
}

interface CatStand {
  dy?: number;
  /** foot offsets: [farBack, nearBack, farFront, nearFront] */
  legs?: [number, number, number, number];
  legBottom?: number;
  eyes?: Eyes;
  tail?: 'up' | 'flick' | 'low' | 'back' | 'straight';
  run?: boolean;
  earTwitch?: boolean;
}

function catStanding(o: CatStand = {}): Pix {
  const p = new Pix(LOGICAL, LOGICAL);
  const dy = o.dy ?? 0;
  const legs = o.legs ?? [0, 0, 0, 0];
  const legBottom = o.legBottom ?? 29;
  const eyes = o.eyes ?? 'open';
  const run = o.run ?? false;

  const bodyCx = run ? 13 : 13;
  const bodyCy = (run ? 22 : 21) + dy;
  const rx = run ? 8 : 7;
  const ry = run ? 4 : 5;
  const headCx = run ? 23 : 21;
  const headCy = (run ? 15 : 14) + dy;

  // tail
  const tb: Pt = [bodyCx - rx + 1, bodyCy - 2];
  switch (o.tail ?? 'up') {
    case 'up':
      thickCurve(p, tb, [tb[0] - 4, tb[1] - 3], [tb[0] - 2, tb[1] - 10], CAT.body, CAT.stripe);
      break;
    case 'flick':
      thickCurve(p, tb, [tb[0] - 5, tb[1] - 2], [tb[0] - 6, tb[1] - 9], CAT.body, CAT.stripe);
      break;
    case 'low':
      thickCurve(p, tb, [tb[0] - 5, tb[1] + 1], [tb[0] - 6, tb[1] - 4], CAT.body, CAT.stripe);
      break;
    case 'back':
      thickCurve(p, tb, [tb[0] - 5, tb[1] - 1], [tb[0] - 9, tb[1] - 1], CAT.body, CAT.stripe);
      break;
    case 'straight':
      thickCurve(p, tb, [tb[0] - 2, tb[1] - 5], [tb[0] - 1, tb[1] - 11], CAT.body, CAT.stripe);
      break;
  }

  const legTop = bodyCy + 2;
  const backX = bodyCx - 6;
  const frontX = bodyCx + 3;
  // far legs
  leg(p, backX, legTop, legBottom, legs[0], CAT.shade);
  leg(p, frontX, legTop, legBottom, legs[2], CAT.shade);
  // body
  p.fillEllipse(bodyCx, bodyCy, rx, ry, CAT.body);
  p.fillEllipse(bodyCx + 1, bodyCy + ry - 1, rx - 3, 1, CAT.light);
  // back stripes
  for (const sx of [bodyCx - 4, bodyCx - 1, bodyCx + 2]) {
    p.vline(sx, bodyCy - ry, bodyCy - ry + 2, CAT.stripe);
  }
  // chest/neck fill between body and head
  p.fillRect(headCx - 4, headCy + 3, 5, bodyCy - headCy - 1, CAT.body);
  // near legs
  leg(p, backX + 3, legTop, legBottom, legs[1], CAT.body, CAT.light);
  leg(p, frontX + 3, legTop, legBottom, legs[3], CAT.body, CAT.light);
  // head
  catHead(p, headCx, headCy, eyes, o.earTwitch);
  return p;
}

function catSit(f: number): Pix {
  const p = new Pix(LOGICAL, LOGICAL);
  const breathe = f === 1 ? -1 : 0;
  // tail curled along the ground in front
  // haunches
  p.fillEllipse(12, 23, 6, 6, CAT.body);
  // chest column
  p.fillRect(13, 14 + breathe, 7, 12 - breathe, CAT.body);
  p.fillEllipse(16, 25, 3, 3, CAT.light); // chest/belly light
  // stripes on back
  p.vline(8, 19, 21, CAT.stripe);
  p.vline(10, 17, 19, CAT.stripe);
  p.vline(12, 16 + breathe, 18 + breathe, CAT.stripe);
  // far front leg
  leg(p, 14, 21, 29, 0, CAT.shade);
  // near front leg
  leg(p, 17, 21, 29, 0, CAT.body, CAT.light);
  // back paw peeking
  p.fillRect(9, 28, 3, 2, CAT.shade);
  // tail wraps around front
  edgedCurve(p, [7, 25], [5, 31], [21, 28], CAT.body, CAT.stripe, CAT.out);
  // head
  catHead(p, 18, 10 + breathe, f === 1 ? 'half' : 'open');
  return p;
}

function catSleep(f: number): Pix {
  const p = new Pix(LOGICAL, LOGICAL);
  const puff = f === 1 ? 1 : 0;
  // body: long low loaf (ellipse clipped flat at the ground)
  p.fillEllipse(13, 26, 9, 5 + puff * 0.5, CAT.body);
  p.fillRect(0, 30, LOGICAL, 2, [0, 0, 0, 0]);
  p.fillEllipse(12, 28, 6, 1, CAT.light);
  // stripes along the back
  for (const sx of [7, 10, 13]) p.vline(sx, 21 - puff, 23 - puff, CAT.stripe);
  // tail curled around the front
  edgedCurve(p, [5, 26], [4, 31], [17, 29], CAT.body, CAT.stripe, CAT.out);
  // head resting on paws, on the right
  p.fillTriangle(17, 21, 20, 19, 17, 16, CAT.body); // back ear
  p.fillTriangle(23, 19, 26, 21, 25, 16, CAT.body); // front ear
  p.set(18, 18, CAT.pink);
  p.set(25, 18, CAT.pink);
  p.fillCircle(21, 24, 4.5, CAT.body);
  p.fillRect(17, 25, 9, 5, CAT.body);
  p.vline(20, 20, 21, CAT.stripe);
  p.vline(22, 20, 21, CAT.stripe);
  // closed eyes
  p.hline(21, 22, 24, CAT.eye);
  p.hline(24, 25, 24, CAT.eye);
  p.fillEllipse(24, 27, 2, 1, CAT.light);
  p.set(26, 26, CAT.pink);
  // paws tucked under chin
  p.fillRect(21, 29, 3, 1, CAT.light);
  p.fillRect(25, 29, 2, 1, CAT.light);
  if (f === 1) drawZ(p, 27, 13, CAT.white, 4);
  return p;
}

function catDrag(f: number): Pix {
  const p = new Pix(LOGICAL, LOGICAL);
  const sway = f === 1 ? 1 : 0;
  // tail dangling
  thickCurve(p, [12, 22], [7, 24], [8 + sway, 30], CAT.body, CAT.stripe);
  // legs hanging below body
  const legTop = 23;
  leg(p, 11, legTop, 29, sway, CAT.shade);
  leg(p, 17, legTop, 29, sway, CAT.shade);
  // body hanging vertically
  p.fillEllipse(16, 18, 5, 6, CAT.body);
  p.fillEllipse(17, 20, 2, 3, CAT.light);
  p.vline(12, 15, 17, CAT.stripe);
  p.vline(12, 20, 22, CAT.stripe);
  leg(p, 14, legTop, 29, sway, CAT.body, CAT.light);
  leg(p, 20, legTop, 29, sway, CAT.body, CAT.light);
  // head, slightly up (held by the scruff)
  catHead(p, 16, 9, 'wide');
  return p;
}

function catFall(f: number): Pix {
  const p = new Pix(LOGICAL, LOGICAL);
  const spread = f === 0 ? 4 : 5;
  const dy = f === 0 ? 0 : 1;
  const bodyCy = 17 + dy;
  // tail straight up (whoa)
  thickCurve(p, [7, bodyCy - 2], [4, bodyCy - 7], [7, bodyCy - 12], CAT.body, CAT.stripe);
  // far legs splayed
  leg(p, 8, bodyCy + 3, bodyCy + 9, -spread, CAT.shade);
  leg(p, 16, bodyCy + 3, bodyCy + 9, spread, CAT.shade);
  p.fillEllipse(13, bodyCy, 7, 5, CAT.body);
  p.fillEllipse(14, bodyCy + 4, 4, 1, CAT.light);
  for (const sx of [9, 12, 15]) p.vline(sx, bodyCy - 5, bodyCy - 3, CAT.stripe);
  p.fillRect(17, bodyCy - 4, 5, 5, CAT.body);
  leg(p, 10, bodyCy + 3, bodyCy + 9, -spread + 1, CAT.body, CAT.light);
  leg(p, 18, bodyCy + 3, bodyCy + 9, spread - 1, CAT.body, CAT.light);
  catHead(p, 22, bodyCy - 6, 'wide');
  return p;
}

const catDraw: PetDrawers = {
  idle: (f) => {
    const tails = ['up', 'flick', 'up', 'up'] as const;
    return catStanding({
      tail: tails[f]!,
      eyes: f === 3 ? 'closed' : 'open',
      earTwitch: f === 1,
    });
  },
  walk: (f) => {
    // diagonal pairs: (nearFront, farBack) vs (farFront, nearBack)
    const A = [3, 1, -2, -3, -1, 2];
    const bob = [0, -1, 0, 0, -1, 0];
    const a = A[f]!;
    return catStanding({
      dy: bob[f]!,
      legs: [a, -a, -a, a],
      tail: 'up',
      eyes: 'open',
    });
  },
  run: (f) => {
    // gallop: front pair and back pair move together
    const F = [5, 4, -1, -4, -1, 3];
    const B = [-5, -3, 1, 4, 2, -3];
    const bob = [0, -3, -2, 0, -1, -3];
    return catStanding({
      run: true,
      dy: bob[f]!,
      legs: [B[f]! - 1, B[f]!, F[f]! - 1, F[f]!],
      tail: 'back',
      eyes: 'open',
    });
  },
  sit: catSit,
  sleep: catSleep,
  drag: catDrag,
  fall: catFall,
  happy: (f) => {
    const hop = [0, -3, -5, -2];
    const air = hop[f]! < 0;
    return catStanding({
      dy: hop[f]!,
      legs: air ? [-1, 1, 1, -1] : [0, 0, 0, 0],
      legBottom: air ? 27 + hop[f]! : 29,
      tail: f % 2 === 0 ? 'up' : 'straight',
      eyes: 'happy',
    });
  },
};

const cat: PetDef = {
  id: 'cat',
  name: 'Pixel Cat',
  outline: CAT.out,
  quips: [
    'mrrp?',
    'feed me',
    'I knocked nothing over. yet.',
    'this spot is mine now',
    'did you hear that?',
    'pspsps works on you too',
    'nap time. again.',
    'I require chin scratches',
    'a bird. A BIRD.',
    'purrrr',
    'the box is the best toy',
  ],
  draw: catDraw,
};

// ---------------------------------------------------------------------------
// SLIME

const SLIME = {
  body: hex('#5fd3a0'),
  dark: hex('#2f9a6c'),
  out: hex('#17453a'),
  white: hex('#ffffff'),
  eye: hex('#17453a'),
  mouth: hex('#17453a'),
  pink: hex('#e47f8e'),
  bubble: hex('#bff0ff'),
};

type SlimeEyes = 'open' | 'closed' | 'wide' | 'happy';
type SlimeMouth = 'none' | 'dot' | 'smile' | 'grin' | 'o';

interface SlimeOpts {
  w: number; // width in px
  h: number; // height in px
  baseY?: number; // bottom row (inclusive)
  cx?: number;
  lean?: number; // px of forward shear from bottom to top
  eyes?: SlimeEyes;
  mouth?: SlimeMouth;
  eyeDy?: number;
  bubble?: number; // 0 none, 1 small, 2 big
}

function slimeBlob(o: SlimeOpts): Pix {
  const p = new Pix(LOGICAL, LOGICAL);
  const baseY = o.baseY ?? 29;
  const cx = o.cx ?? 15;
  const lean = o.lean ?? 0;
  const half = o.w / 2;
  const top = baseY - o.h + 1;

  // dome profile: flat bottom, round top, slightly tucked bottom corners
  const rowHalf = (y: number): number => {
    const t = (baseY - y) / o.h; // 0 at bottom .. ~1 at top
    let hw = half * Math.sqrt(Math.max(0, 1 - t * t));
    if (y === baseY) hw -= 1;
    return hw;
  };
  const rowShift = (y: number): number => Math.round((lean * (baseY - y)) / o.h);

  for (let y = top; y <= baseY; y++) {
    const hw = rowHalf(y);
    if (hw <= 0) continue;
    const sx = rowShift(y);
    const x0 = Math.round(cx - hw + 0.5) + sx;
    const x1 = Math.round(cx + hw - 0.5) + sx;
    p.hline(x0, x1, y, SLIME.body);
  }
  // shadow: bottom rows and back-left side
  for (let y = baseY - 1; y <= baseY; y++) {
    const hw = rowHalf(y);
    const sx = rowShift(y);
    const x0 = Math.round(cx - hw + 0.5) + sx + 1;
    const x1 = Math.round(cx + hw - 0.5) + sx - 1;
    p.hline(x0, x1, y, SLIME.dark);
  }
  for (let y = top + 3; y < baseY - 1; y++) {
    const hw = rowHalf(y);
    const sx = rowShift(y);
    const x0 = Math.round(cx - hw + 0.5) + sx;
    p.hline(x0, x0 + (y > top + 5 ? 1 : 0), y, SLIME.dark);
  }
  // highlight top-left
  const hy = top + 2;
  const hx = cx - Math.round(half * 0.45) + rowShift(hy);
  p.hline(hx, hx + 1, hy, SLIME.white);
  p.set(hx - 1, hy + 1, SLIME.white);

  // face
  const faceY = top + Math.round(o.h * 0.45) + (o.eyeDy ?? 0);
  const faceX = cx + 1 + rowShift(faceY);
  const eyes = o.eyes ?? 'open';
  const eyeXs = [faceX - 1, faceX + 3];
  for (const ex of eyeXs) {
    switch (eyes) {
      case 'open':
        p.fillRect(ex, faceY - 1, 2, 3, SLIME.eye);
        p.set(ex, faceY - 1, SLIME.white);
        break;
      case 'wide':
        p.fillRect(ex - 1, faceY - 2, 4, 4, SLIME.white);
        p.fillRect(ex, faceY - 1, 2, 2, SLIME.eye);
        break;
      case 'closed':
        p.hline(ex - 1, ex + 2, faceY, SLIME.eye);
        break;
      case 'happy':
        p.set(ex - 1, faceY, SLIME.eye);
        p.hline(ex, ex + 1, faceY - 1, SLIME.eye);
        p.set(ex + 2, faceY, SLIME.eye);
        break;
    }
  }
  const my = Math.min(faceY + 3, baseY - 2);
  switch (o.mouth ?? 'dot') {
    case 'none':
      break;
    case 'dot':
      p.set(faceX + 2, my, SLIME.mouth);
      break;
    case 'smile':
      p.set(faceX, my - 1, SLIME.mouth);
      p.hline(faceX + 1, faceX + 3, my, SLIME.mouth);
      p.set(faceX + 4, my - 1, SLIME.mouth);
      break;
    case 'grin':
      p.set(faceX - 1, my - 1, SLIME.mouth);
      p.hline(faceX, faceX + 4, my, SLIME.mouth);
      p.set(faceX + 5, my - 1, SLIME.mouth);
      p.hline(faceX, faceX + 4, my + 1, SLIME.mouth);
      p.hline(faceX + 1, faceX + 3, my + 1, SLIME.pink);
      break;
    case 'o':
      p.fillRect(faceX + 1, my - 1, 2, 2, SLIME.mouth);
      break;
  }
  // sleep bubble from the mouth
  if (o.bubble === 1) {
    p.fillRect(faceX + 6, my - 2, 2, 2, SLIME.bubble);
  } else if (o.bubble === 2) {
    p.fillCircle(faceX + 8, my - 4, 2, SLIME.bubble);
    p.set(faceX + 7, my - 5, SLIME.white);
  }
  return p;
}

const slimeDraw: PetDrawers = {
  idle: (f) => {
    const shapes: [number, number][] = [[18, 12], [19, 11], [18, 12], [17, 13]];
    const [w, h] = shapes[f]!;
    return slimeBlob({ w, h, eyes: 'open', mouth: 'smile' });
  },
  walk: (f) => {
    // squash -> stretch -> airborne -> apex -> falling -> land
    const seq: SlimeOpts[] = [
      { w: 20, h: 10 },
      { w: 15, h: 15 },
      { w: 15, h: 15, baseY: 25 },
      { w: 16, h: 13, baseY: 23 },
      { w: 16, h: 13, baseY: 26 },
      { w: 21, h: 9 },
    ];
    return slimeBlob({ ...seq[f]!, lean: f >= 1 && f <= 4 ? 1 : 0, eyes: 'open', mouth: 'smile' });
  },
  run: (f) => {
    const seq: SlimeOpts[] = [
      { w: 21, h: 9, lean: 2 },
      { w: 14, h: 16, lean: 3 },
      { w: 13, h: 15, baseY: 23, lean: 4 },
      { w: 14, h: 14, baseY: 21, lean: 4 },
      { w: 16, h: 12, baseY: 25, lean: 3 },
      { w: 22, h: 8, lean: 2 },
    ];
    return slimeBlob({ ...seq[f]!, eyes: 'open', mouth: 'o' });
  },
  sit: (f) => slimeBlob({ w: 21 + f, h: 10 - (f === 1 ? 1 : 0), eyes: 'happy', mouth: 'smile', eyeDy: 1 }),
  sleep: (f) => slimeBlob({ w: 24, h: 7, eyes: 'closed', mouth: 'dot', eyeDy: 0, bubble: f === 0 ? 1 : 2 }),
  drag: (f) => slimeBlob({ w: 12 - f, h: 18 + f, baseY: 25, eyes: 'wide', mouth: 'o', eyeDy: -3 }),
  fall: (f) => slimeBlob({ w: 13 + f, h: 17 - f, baseY: 27, eyes: 'wide', mouth: 'o', eyeDy: -2 }),
  happy: (f) => {
    const seq: SlimeOpts[] = [
      { w: 19, h: 11 },
      { w: 17, h: 13, baseY: 26 },
      { w: 16, h: 14, baseY: 24 },
      { w: 18, h: 12, baseY: 27 },
    ];
    return slimeBlob({ ...seq[f]!, eyes: 'happy', mouth: 'grin' });
  },
};

const slime: PetDef = {
  id: 'slime',
  name: 'Slime',
  outline: SLIME.out,
  quips: [
    'blub',
    'squish',
    'I am 90% water',
    'wobble wobble',
    'do not lick me',
    'I left a tiny puddle. sorry',
    'bloop?',
    'I contain no bones',
    'squelch',
    'hug? I am very huggable',
  ],
  draw: slimeDraw,
};

// ---------------------------------------------------------------------------
// DUCK

const DUCK = {
  body: hex('#f5d33a'),
  dark: hex('#d9ad1f'),
  light: hex('#fff0a8'),
  bill: hex('#f08a24'),
  billDark: hex('#c96a12'),
  out: hex('#3b2a12'),
  eye: hex('#2a1e0a'),
  white: hex('#ffffff'),
  blue: hex('#8bd3f2'),
};

type DuckEyes = 'open' | 'closed' | 'happy' | 'wide';

function duckHead(p: Pix, cx: number, cy: number, eyes: DuckEyes): void {
  p.fillCircle(cx, cy, 4, DUCK.body);
  // tuft on top
  p.set(cx - 1, cy - 5, DUCK.body);
  p.set(cx, cy - 5, DUCK.body);
  // bill
  p.fillRect(cx + 4, cy, 4, 1, DUCK.bill);
  p.fillRect(cx + 4, cy + 1, 3, 1, DUCK.billDark);
  // eye
  const ex = cx + 1;
  switch (eyes) {
    case 'open':
      p.fillRect(ex, cy - 2, 2, 2, DUCK.eye);
      p.set(ex, cy - 2, DUCK.white);
      break;
    case 'closed':
      p.hline(ex, ex + 2, cy - 1, DUCK.eye);
      break;
    case 'happy':
      p.set(ex, cy - 1, DUCK.eye);
      p.set(ex + 1, cy - 2, DUCK.eye);
      p.set(ex + 2, cy - 1, DUCK.eye);
      break;
    case 'wide':
      p.fillRect(ex - 1, cy - 3, 3, 3, DUCK.white);
      p.fillRect(ex + 1, cy - 2, 1, 2, DUCK.eye);
      break;
  }
}

interface DuckStand {
  dy?: number;
  legs?: [number, number]; // far, near foot offsets
  legBottom?: number;
  eyes?: DuckEyes;
  wing?: 'down' | 'up' | 'flap';
  headDx?: number;
  headDy?: number;
  roll?: number; // -1..1, waddle lean: raises one side of the body
}

function duckStanding(o: DuckStand = {}): Pix {
  const p = new Pix(LOGICAL, LOGICAL);
  const dy = o.dy ?? 0;
  const legs = o.legs ?? [0, 0];
  const legBottom = o.legBottom ?? 29;
  const eyes = o.eyes ?? 'open';
  const wing = o.wing ?? 'down';
  const bodyCx = 13;
  const bodyCy = 21 + dy;

  // tail tuft
  p.fillTriangle(6, bodyCy - 1, 9, bodyCy - 4, 3, bodyCy - 6, DUCK.body);
  p.set(4, bodyCy - 5, DUCK.dark);
  // legs
  const legTop = bodyCy + 3;
  const farX = 11;
  const nearX = 14;
  const foot = (x: number, off: number, col: Color): void => {
    for (let y = legTop; y <= legBottom; y++) {
      const xx = x + Math.round((off * (y - legTop)) / Math.max(1, legBottom - legTop));
      p.set(xx, y, col);
    }
    p.hline(x + off - 1, x + off + 2, legBottom, col);
  };
  foot(farX, legs[0], DUCK.billDark);
  // body
  p.fillEllipse(bodyCx, bodyCy, 7, 5, DUCK.body);
  p.fillEllipse(bodyCx + 1, bodyCy + 3, 4, 1, DUCK.light);
  // wing
  if (wing === 'down') {
    p.fillEllipse(bodyCx - 1, bodyCy + 1, 4, 2, DUCK.dark);
    p.fillEllipse(bodyCx - 1, bodyCy + 1, 3, 1, DUCK.body);
  } else if (wing === 'up') {
    p.fillEllipse(bodyCx - 1, bodyCy - 5, 4, 2, DUCK.dark);
    p.fillEllipse(bodyCx - 1, bodyCy - 5, 3, 1, DUCK.body);
  } else {
    p.fillTriangle(bodyCx - 4, bodyCy - 1, bodyCx + 3, bodyCy - 1, bodyCx - 6, bodyCy - 9, DUCK.dark);
    p.fillTriangle(bodyCx - 3, bodyCy - 2, bodyCx + 1, bodyCy - 2, bodyCx - 5, bodyCy - 8, DUCK.body);
  }
  foot(nearX, legs[1], DUCK.bill);
  // neck + head
  const hx = 21 + (o.headDx ?? 0);
  const hy = 12 + dy + (o.headDy ?? 0);
  p.fillRect(hx - 3, hy + 2, 5, bodyCy - hy - 2, DUCK.body);
  duckHead(p, hx, hy, eyes);
  return p;
}

const duckDraw: PetDrawers = {
  idle: (f) => duckStanding({ eyes: f === 3 ? 'closed' : 'open', headDy: f === 1 ? 1 : 0, headDx: f === 2 ? -1 : 0 }),
  walk: (f) => {
    const A = [3, 1, -2, -3, -1, 2];
    const bob = [0, -1, 0, 0, -1, 0];
    const a = A[f]!;
    return duckStanding({ dy: bob[f]!, legs: [-a, a], headDy: f % 3 === 1 ? -1 : 0 });
  },
  run: (f) => {
    const A = [5, 2, -3, -5, -2, 3];
    const bob = [0, -2, -3, -1, 0, -2];
    const a = A[f]!;
    return duckStanding({ dy: bob[f]!, legs: [-a, a], wing: f % 2 === 0 ? 'flap' : 'down', headDx: 1, headDy: 1 });
  },
  sit: (f) => {
    const p = new Pix(LOGICAL, LOGICAL);
    const b = f === 1 ? -1 : 0;
    p.fillTriangle(6, 23, 9, 20, 3, 18, DUCK.body);
    p.fillEllipse(13, 25 + b * 0.5, 8, 5.5 - b * 0.5, DUCK.body);
    p.fillRect(0, 30, LOGICAL, 2, [0, 0, 0, 0]);
    p.fillEllipse(13, 28, 5, 1, DUCK.light);
    p.fillEllipse(12, 24, 4, 2, DUCK.dark);
    p.fillEllipse(12, 24, 3, 1, DUCK.body);
    p.fillRect(18, 16 + b, 5, 10, DUCK.body);
    duckHead(p, 21, 14 + b, f === 1 ? 'closed' : 'open');
    return p;
  },
  sleep: (f) => {
    const p = new Pix(LOGICAL, LOGICAL);
    p.fillTriangle(5, 25, 8, 22, 2, 20, DUCK.body);
    p.fillEllipse(14, 27, 9, 4.5, DUCK.body);
    p.fillRect(0, 30, LOGICAL, 2, [0, 0, 0, 0]);
    p.fillEllipse(14, 29, 6, 1, DUCK.light);
    p.fillEllipse(12, 25, 5, 2, DUCK.dark);
    p.fillEllipse(12, 25, 4, 1, DUCK.body);
    // head tucked low, bill resting forward
    p.fillRect(16, 21, 4, 5, DUCK.body);
    duckHead(p, 19, 20, 'closed');
    if (f === 1) drawZ(p, 26, 11, DUCK.white, 4);
    return p;
  },
  drag: (f) => {
    const p = new Pix(LOGICAL, LOGICAL);
    const sway = f === 1 ? 1 : 0;
    // feet dangling
    for (const [x, col] of [[12, DUCK.billDark], [18, DUCK.bill]] as const) {
      p.vline(x + sway, 24, 28, col);
      p.hline(x + sway - 1, x + sway + 2, 29, col);
    }
    p.fillTriangle(10, 24, 13, 22, 8, 27, DUCK.body); // tail
    p.fillEllipse(16, 19, 5, 6, DUCK.body);
    p.fillEllipse(17, 21, 3, 2, DUCK.light);
    p.fillEllipse(13, 19, 2, 3, DUCK.dark);
    p.fillEllipse(13, 19, 1, 2, DUCK.body);
    p.fillRect(14, 10, 5, 6, DUCK.body);
    duckHead(p, 17, 8, 'wide');
    return p;
  },
  fall: (f) => {
    const p = new Pix(LOGICAL, LOGICAL);
    const bodyCy = 17;
    const spread = f === 0 ? 3 : 4;
    p.fillTriangle(6, bodyCy - 1, 9, bodyCy - 4, 3, bodyCy - 6, DUCK.body);
    // splayed feet
    for (const [x, off, col] of [[10, -spread, DUCK.billDark], [15, spread, DUCK.bill]] as const) {
      p.line(x, bodyCy + 4, x + off, bodyCy + 9, col);
      p.hline(x + off - 1, x + off + 2, bodyCy + 9, col);
    }
    p.fillEllipse(13, bodyCy, 7, 5, DUCK.body);
    p.fillEllipse(14, bodyCy + 3, 4, 1, DUCK.light);
    // wings out, alternating
    if (f === 0) {
      p.fillTriangle(9, bodyCy - 2, 15, bodyCy - 2, 6, bodyCy - 10, DUCK.dark);
      p.fillTriangle(10, bodyCy - 3, 13, bodyCy - 3, 7, bodyCy - 9, DUCK.body);
    } else {
      p.fillTriangle(8, bodyCy, 15, bodyCy, 4, bodyCy + 6, DUCK.dark);
      p.fillTriangle(9, bodyCy, 13, bodyCy, 6, bodyCy + 5, DUCK.body);
    }
    p.fillRect(18, bodyCy - 8, 5, 8, DUCK.body);
    duckHead(p, 21, bodyCy - 8, 'wide');
    return p;
  },
  happy: (f) => {
    const hop = [0, -3, -5, -2];
    const air = hop[f]! < 0;
    return duckStanding({
      dy: hop[f]!,
      legs: air ? [-1, 1] : [0, 0],
      legBottom: air ? 28 + hop[f]! : 29,
      eyes: 'happy',
      wing: air ? 'flap' : 'down',
      headDy: air ? -1 : 0,
    });
  },
};

const duck: PetDef = {
  id: 'duck',
  name: 'Rubber Duck',
  outline: DUCK.out,
  quips: [
    'quack',
    'explain your bug to me',
    'bread?',
    'waddle waddle',
    'I float. do you float?',
    'QUACK.',
    'have you tried turning it off',
    'puddle spotted',
    'not a chicken',
    'duck duck... goose?',
  ],
  draw: duckDraw,
};

// ---------------------------------------------------------------------------
// Example pack: a tiny ghost, 16x16 logical -> 32x32 frames.

const GHOST = {
  body: hex('#f4f4ff'),
  shade: hex('#cfd3ee'),
  out: hex('#3b3b5c'),
  eye: hex('#3b3b5c'),
  blush: hex('#f4a7b9'),
};

function ghostFrame(dy: number, wave: number, lean: number): Pix {
  const p = new Pix(16, 16);
  const top = 2 + dy;
  const bottom = 13 + dy;
  // dome top, straight sides
  for (let y = top; y <= bottom; y++) {
    const t = Math.max(0, (top + 5 - y) / 5);
    const hw = 5 * Math.sqrt(1 - t * t);
    const sx = Math.round((lean * (bottom - y)) / (bottom - top));
    if (hw <= 0) continue;
    p.hline(Math.round(8 - hw + 0.5) + sx, Math.round(8 + hw - 0.5) + sx, y, GHOST.body);
  }
  // wavy hem: cut notches that shift with `wave`
  for (let i = 0; i < 4; i++) {
    const nx = 3 + ((i * 3 + wave) % 10) + 1;
    p.set(nx, bottom, [0, 0, 0, 0]);
  }
  // shade along the left/bottom
  p.vline(3, top + 4, bottom - 1, GHOST.shade);
  for (let x = 4; x <= 12; x++) if (p.isOpaque(x, bottom)) p.set(x, bottom, GHOST.shade);
  // face
  p.vline(7 + lean, top + 4, top + 5, GHOST.eye);
  p.vline(10 + lean, top + 4, top + 5, GHOST.eye);
  p.set(6 + lean, top + 6, GHOST.blush);
  p.set(11 + lean, top + 6, GHOST.blush);
  p.set(9 + lean, top + 7, GHOST.eye);
  return p;
}

function writeExample(): void {
  const dir = join(ROOT, 'examples', 'my-first-pet');
  mkdirSync(dir, { recursive: true });
  const frameSize = 32;
  const sheet = new Pix(frameSize * 4, frameSize * 2);
  const idle = [ghostFrame(0, 0, 0), ghostFrame(-1, 1, 0)];
  const walk = [ghostFrame(0, 0, 1), ghostFrame(-1, 1, 1), ghostFrame(0, 2, 1), ghostFrame(-1, 3, 1)];
  idle.forEach((fr, i) => {
    fr.outline(GHOST.out);
    sheet.blit(fr.scaled(2), i * frameSize, 0);
  });
  walk.forEach((fr, i) => {
    fr.outline(GHOST.out);
    sheet.blit(fr.scaled(2), i * frameSize, frameSize);
  });
  writeFileSync(join(dir, 'sheet.png'), sheet.toPng());
  const json = {
    format: 1,
    id: 'my-first-pet',
    name: 'My First Pet',
    author: 'you',
    sheet: 'sheet.png',
    frameWidth: 32,
    frameHeight: 32,
    scale: 1.5,
    animations: {
      idle: { row: 0, frames: 2, fps: 4 },
      walk: { row: 1, frames: 4, fps: 8 },
    },
    quips: ['hello!'],
  };
  writeFileSync(join(dir, 'pet.json'), JSON.stringify(json, null, 2) + '\n');
  console.log(`wrote ${dir}/sheet.png (${sheet.width}x${sheet.height}) + pet.json`);
}

// ---------------------------------------------------------------------------

export const BUILTIN_PETS: PetDef[] = [cat, slime, duck];

for (const def of BUILTIN_PETS) writePet(def);
writeExample();
