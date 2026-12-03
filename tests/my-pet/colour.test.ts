import { describe, expect, it } from 'vitest';
import { autoPalette, dominantColours, foregroundScore, hexRgb, rgbToOklab, samplePatch, type Pixels } from '../../src/shared/my-pet/colour.js';
import { derivePalette, hexToOklch } from '../../src/shared/pet-palette.js';

type Rgb = [number, number, number];

/** A w×h RGBA image filled by `f(x, y)`. */
function image(w: number, h: number, f: (x: number, y: number) => Rgb | null): Pixels {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const c = f(x, y);
      const i = (y * w + x) * 4;
      if (!c) continue; // transparent
      data[i] = c[0];
      data[i + 1] = c[1];
      data[i + 2] = c[2];
      data[i + 3] = 255;
    }
  }
  return { data, width: w, height: h };
}

/** Distance in OKLab between two hex colours. */
function dist(a: string, b: string): number {
  const p = rgbToOklab(hexRgb(a));
  const q = rgbToOklab(hexRgb(b));
  return Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
}

const GINGER: Rgb = [214, 128, 58];
const CREAM: Rgb = [246, 228, 200];
const GRASS: Rgb = [70, 140, 60];
const BLACK_COAT: Rgb = [24, 22, 24];
const DARK_BROWN: Rgb = [80, 50, 30];

describe('tap sampling', () => {
  it('a plain patch reads as its colour', () => {
    const img = image(40, 40, () => GINGER);
    expect(samplePatch(img, 20, 20)).toBe('#d6803a');
  });

  it('glare and deep shadow are ignored while they are a minority of the patch', () => {
    // ginger coat with a white highlight in the middle and a few black specks
    const img = image(40, 40, (x, y) => {
      if (Math.hypot(x - 20, y - 20) < 2.5) return [255, 255, 255];
      if ((x + y) % 11 === 0) return [0, 0, 0];
      return GINGER;
    });
    expect(samplePatch(img, 20, 20, 6)).toBe('#d6803a');
  });

  it('a black coat stays black and a white coat stays white (the extremes ARE the colour there)', () => {
    expect(samplePatch(image(30, 30, () => [8, 8, 10]), 15, 15)).toBe('#08080a');
    expect(samplePatch(image(30, 30, () => [250, 250, 248]), 15, 15)).toBe('#fafaf8');
  });

  it('the median shrugs off a stray coloured fleck', () => {
    const img = image(40, 40, (x, y) => (x === 21 && y === 20 ? [0, 0, 255] : CREAM));
    expect(samplePatch(img, 20, 20, 4)).toBe('#f6e4c8');
  });

  it('off-image and transparent taps give null; near an edge it uses what is there', () => {
    const img = image(20, 20, (x) => (x < 10 ? null : GINGER));
    expect(samplePatch(img, -1, 5)).toBeNull();
    expect(samplePatch(img, 25, 5)).toBeNull();
    expect(samplePatch(img, 2, 10, 2)).toBeNull();
    expect(samplePatch(img, 19, 0, 6)).toBe('#d6803a');
  });
});

describe('automatic colours (dominant-colour extraction)', () => {
  /** a ginger pet with a cream belly patch, in the middle of a green lawn */
  const pet = image(120, 90, (x, y) => {
    const inPet = Math.abs(x - 60) < 34 && Math.abs(y - 45) < 28;
    if (!inPet) return GRASS;
    if (y > 54 && Math.abs(x - 60) < 18) return CREAM;
    return GINGER;
  });

  it('finds the coat and not the lawn behind it', () => {
    const c = autoPalette(pet)!;
    expect(dist(c.body, '#d6803a')).toBeLessThan(0.03);
    expect(dist(c.body, '#468c3c')).toBeGreaterThan(0.1);
  });

  it('a clearly lighter colour on the pet becomes the belly', () => {
    const c = autoPalette(pet)!;
    expect(c.belly).toBeDefined();
    expect(dist(c.belly!, '#f6e4c8')).toBeLessThan(0.04);
  });

  it('a border-hugging colour scores as background', () => {
    const clusters = dominantColours(pet, 4);
    const lawn = clusters.find((c) => dist(c.hex, '#468c3c') < 0.05)!;
    const coat = clusters.find((c) => dist(c.hex, '#d6803a') < 0.05)!;
    expect(lawn.border).toBeGreaterThan(coat.border);
    expect(foregroundScore(coat)).toBeGreaterThan(foregroundScore(lawn));
  });

  it('is deterministic: same pixels, same answer', () => {
    expect(autoPalette(pet)).toEqual(autoPalette(pet));
    expect(dominantColours(pet)).toEqual(dominantColours(pet));
  });

  it('a black dog on a pale floor is black, with brown markings when it has them', () => {
    const img = image(100, 100, (x, y) => {
      const d = Math.hypot(x - 50, y - 50);
      if (d > 36) return [232, 226, 214];
      if (y < 40 && Math.abs(x - 50) < 8) return DARK_BROWN; // a tan stripe
      return BLACK_COAT;
    });
    const c = autoPalette(img)!;
    expect(dist(c.body, '#181618')).toBeLessThan(0.05);
    expect(c.markings).toBeDefined();
    expect(dist(c.markings!, '#50321e')).toBeLessThan(0.06);
    // the rig keeps a black coat dark (the palette clamps lightness to its floor, never to grey-white)
    expect(hexToOklch(derivePalette('dog', c).base).L).toBeLessThan(0.3);
  });

  it('an all-white cat stays white; an all-black one stays black', () => {
    const white = autoPalette(image(60, 60, () => [248, 248, 246]))!;
    expect(white.body).toBe('#f8f8f6');
    const black = autoPalette(image(60, 60, () => [6, 6, 6]))!;
    expect(black.body).toBe('#060606');
  });

  it('a few glare pixels do not become a colour', () => {
    const img = image(80, 80, (x, y) => ((x * 7 + y * 3) % 50 === 0 ? [255, 255, 255] : GINGER));
    const clusters = dominantColours(img, 4);
    expect(clusters.every((c) => dist(c.hex, '#ffffff') > 0.1)).toBe(true);
  });

  it('an empty or fully transparent image gives null', () => {
    expect(autoPalette({ data: new Uint8ClampedArray(0), width: 0, height: 0 })).toBeNull();
    expect(autoPalette(image(10, 10, () => null))).toBeNull();
  });

  it('a pet sitting against a pale wall over a timber floor: the coat, not the wall', () => {
    // the shape of a real snapshot: the pet fills the middle, the wall reaches round its head
    const W = 320;
    const H = 240;
    const img = image(W, H, (x0, y0) => {
      const x = x0 * 2;
      const y = y0 * 2;
      let c: Rgb = y < 300 ? [196, 206, 214] : (x / 80) % 2 >= 1 ? [168, 128, 92] : [158, 118, 84];
      const body = ((x - 320) / 150) ** 2 + ((y - 270) / 120) ** 2 < 1;
      const head = ((x - 330) / 70) ** 2 + ((y - 150) / 62) ** 2 < 1;
      if (body || head) {
        c = GINGER;
        if (((x - 325) / 55) ** 2 + ((y - 300) / 70) ** 2 < 1) c = CREAM;
        if (body && y < 240 && Math.floor(x / 18) % 3 === 0) c = [170, 92, 40];
      }
      return c;
    });
    const c = autoPalette(img)!;
    expect(dist(c.body, '#d6803a'), c.body).toBeLessThan(0.05);
    expect(c.belly && dist(c.belly, '#f6e4c8')).toBeLessThan(0.05);
  });

  it('a close-up that fills the frame still reads the coat (the corners are the sofa)', () => {
    const img = image(200, 150, (x, y) => (((x - 100) / 110) ** 2 + ((y - 75) / 85) ** 2 < 1 ? [120, 120, 126] : [150, 40, 50]));
    const c = autoPalette(img)!;
    expect(dist(c.body, '#78787e')).toBeLessThan(0.03);
  });

  it('a big photo stays cheap (grid sampling)', () => {
    const big = image(1600, 1200, (x, y) => (Math.hypot(x - 800, y - 600) < 400 ? GINGER : GRASS));
    const t = performance.now();
    const c = autoPalette(big)!;
    expect(performance.now() - t).toBeLessThan(1500);
    expect(dist(c.body, '#d6803a')).toBeLessThan(0.03);
  });
});
