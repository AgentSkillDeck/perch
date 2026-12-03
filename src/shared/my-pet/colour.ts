/**
 * On-device colour picking from a photo of a real pet ("Make one like my pet", Look step). Pure functions on RGBA
 * pixel arrays (a canvas ImageData, or a plain array in tests); nothing leaves the computer.
 *
 * - samplePatch: the colour around one tap, as the per-channel median of a small disc. Glare (near white) and deep
 *   shadow (near black) are ignored while they are a minority of the patch, so a shiny spot on a black coat does not
 *   turn it grey, and a black or white coat still reads as black or white.
 * - dominantColours / autoPalette: "Pick automatically". A centre-weighted k-means in OKLab over a downscaled grid of
 *   samples; colours that crowd the photo's border are treated as background. The biggest foreground colour is the
 *   coat, a clearly lighter one the belly, a clearly different one the markings.
 */
import type { CustomColor, Hex } from '../pet-palette.js';

export interface Pixels {
  /** RGBA, row-major, 4 bytes per pixel */
  data: ArrayLike<number>;
  width: number;
  height: number;
}

type Rgb = [number, number, number];
type Lab = [number, number, number];

function hex2(n: number): string {
  return Math.round(Math.min(255, Math.max(0, n)))
    .toString(16)
    .padStart(2, '0');
}

export function rgbToHex([r, g, b]: Rgb): Hex {
  return `#${hex2(r)}${hex2(g)}${hex2(b)}`;
}

function srgbToLinear(c: number): number {
  const v = c / 255;
  return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
}

/** sRGB 0..255 → OKLab (L 0..1). */
export function rgbToOklab([r, g, b]: Rgb): Lab {
  const lr = srgbToLinear(r);
  const lg = srgbToLinear(g);
  const lb = srgbToLinear(b);
  const l = Math.cbrt(0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb);
  const m = Math.cbrt(0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb);
  const s = Math.cbrt(0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb);
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s];
}

function labDist(a: Lab, b: Lab): number {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}

/** Glare: very bright and nearly colourless. */
export function isGlare([r, g, b]: Rgb): boolean {
  return Math.min(r, g, b) >= 236 && Math.max(r, g, b) - Math.min(r, g, b) <= 18;
}

/** Deep shadow: nearly black. */
export function isShadow([r, g, b]: Rgb): boolean {
  return Math.max(r, g, b) <= 14;
}

function px(img: Pixels, x: number, y: number): { rgb: Rgb; a: number } {
  const i = (y * img.width + x) * 4;
  return { rgb: [img.data[i] ?? 0, img.data[i + 1] ?? 0, img.data[i + 2] ?? 0], a: img.data[i + 3] ?? 255 };
}

function median(values: number[]): number {
  const v = [...values].sort((a, b) => a - b);
  const n = v.length;
  if (n === 0) return 0;
  return n % 2 ? v[(n - 1) / 2] : (v[n / 2 - 1] + v[n / 2]) / 2;
}

/** Share of a patch the extremes may take and still be dropped (above it they ARE the colour). */
export const EXTREME_MINORITY = 0.5;

/**
 * The colour around (x, y): per-channel median of the opaque pixels within `radius`, glare and deep shadow left out
 * while they are under half the patch. Null when the point is off the image or the patch is transparent.
 */
export function samplePatch(img: Pixels, x: number, y: number, radius = 6): Hex | null {
  const cx = Math.round(x);
  const cy = Math.round(y);
  if (!(cx >= 0 && cy >= 0 && cx < img.width && cy < img.height)) return null;
  const r = Math.max(0, Math.round(radius));
  const all: Rgb[] = [];
  for (let dy = -r; dy <= r; dy++) {
    for (let dx = -r; dx <= r; dx++) {
      if (dx * dx + dy * dy > r * r) continue;
      const sx = cx + dx;
      const sy = cy + dy;
      if (sx < 0 || sy < 0 || sx >= img.width || sy >= img.height) continue;
      const p = px(img, sx, sy);
      if (p.a < 128) continue;
      all.push(p.rgb);
    }
  }
  if (all.length === 0) return null;
  const glare = all.filter(isGlare).length;
  const shadow = all.filter(isShadow).length;
  let keep = all.filter((c) => !(glare / all.length < EXTREME_MINORITY && isGlare(c)) && !(shadow / all.length < EXTREME_MINORITY && isShadow(c)));
  if (keep.length === 0) keep = all;
  return rgbToHex([median(keep.map((c) => c[0])), median(keep.map((c) => c[1])), median(keep.map((c) => c[2]))]);
}

// ---------------------------------------------------------------- dominant colours

export interface ColourCluster {
  hex: Hex;
  /** centre-weighted share of the photo, 0..1 (all clusters sum to 1) */
  weight: number;
  /** share of this colour's samples that lie in the outer frame, 0..1 (high = probably background) */
  border: number;
  /** OKLab lightness */
  l: number;
}

/** Outer frame width, as a fraction of each side. */
const FRAME = 0.12;

function mulberry(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

interface Sample {
  rgb: Rgb;
  lab: Lab;
  w: number;
  edge: boolean;
}

/** About `grid`×`grid` samples (box-averaged cells), each weighted by a centred Gaussian. */
function gridSamples(img: Pixels, grid: number): Sample[] {
  const out: Sample[] = [];
  if (img.width < 1 || img.height < 1) return out;
  const cols = Math.min(grid, img.width);
  const rows = Math.min(grid, img.height);
  const cw = img.width / cols;
  const ch = img.height / rows;
  const sigma = 0.32;
  for (let gy = 0; gy < rows; gy++) {
    for (let gx = 0; gx < cols; gx++) {
      const x0 = Math.floor(gx * cw);
      const x1 = Math.max(x0 + 1, Math.floor((gx + 1) * cw));
      const y0 = Math.floor(gy * ch);
      const y1 = Math.max(y0 + 1, Math.floor((gy + 1) * ch));
      // up to 3×3 points per cell keeps a 4000 px photo cheap
      const stepX = Math.max(1, Math.floor((x1 - x0) / 3));
      const stepY = Math.max(1, Math.floor((y1 - y0) / 3));
      let r = 0;
      let g = 0;
      let b = 0;
      let n = 0;
      for (let y = y0; y < y1; y += stepY) {
        for (let x = x0; x < x1; x += stepX) {
          const p = px(img, x, y);
          if (p.a < 128) continue;
          r += p.rgb[0];
          g += p.rgb[1];
          b += p.rgb[2];
          n++;
        }
      }
      if (n === 0) continue;
      const rgb: Rgb = [r / n, g / n, b / n];
      const u = (gx + 0.5) / cols - 0.5;
      const v = (gy + 0.5) / rows - 0.5;
      const w = Math.exp(-(u * u + v * v) / (2 * sigma * sigma));
      const fu = (gx + 0.5) / cols;
      const fv = (gy + 0.5) / rows;
      const edge = fu < FRAME || fu > 1 - FRAME || fv < FRAME || fv > 1 - FRAME;
      out.push({ rgb, lab: rgbToOklab(rgb), w, edge });
    }
  }
  return out;
}

/**
 * The photo's main colours, biggest (centre-weighted) first. Deterministic for the same pixels. Glare and deep shadow
 * are left out while they are a small part of the photo (under 15%), so a black or white pet keeps its coat.
 */
export function dominantColours(img: Pixels, k = 5, grid = 48): ColourCluster[] {
  let samples = gridSamples(img, grid);
  if (samples.length === 0) return [];
  const total = samples.reduce((a, s) => a + s.w, 0);
  const extremeW = samples.filter((s) => isGlare(s.rgb) || isShadow(s.rgb)).reduce((a, s) => a + s.w, 0);
  if (extremeW / total < 0.15) {
    const kept = samples.filter((s) => !isGlare(s.rgb) && !isShadow(s.rgb));
    if (kept.length) samples = kept;
  }
  const kk = Math.max(1, Math.min(k, samples.length));
  // k-means++ seeding with a fixed seed
  const rng = mulberry(samples.length * 2654435761 + kk);
  const centres: Lab[] = [samples[Math.floor(rng() * samples.length)].lab];
  while (centres.length < kk) {
    const d2 = samples.map((s) => s.w * Math.min(...centres.map((c) => labDist(s.lab, c))) ** 2);
    const sum = d2.reduce((a, b) => a + b, 0);
    if (sum <= 1e-12) break;
    let t = rng() * sum;
    let pick = samples.length - 1;
    for (let i = 0; i < d2.length; i++) {
      t -= d2[i];
      if (t <= 0) {
        pick = i;
        break;
      }
    }
    centres.push(samples[pick].lab);
  }
  const assign = new Array<number>(samples.length).fill(0);
  for (let iter = 0; iter < 14; iter++) {
    let moved = false;
    for (let i = 0; i < samples.length; i++) {
      let best = 0;
      let bd = Infinity;
      for (let c = 0; c < centres.length; c++) {
        const d = labDist(samples[i].lab, centres[c]);
        if (d < bd) {
          bd = d;
          best = c;
        }
      }
      if (assign[i] !== best) moved = true;
      assign[i] = best;
    }
    for (let c = 0; c < centres.length; c++) {
      let w = 0;
      const acc: Lab = [0, 0, 0];
      for (let i = 0; i < samples.length; i++) {
        if (assign[i] !== c) continue;
        const sw = samples[i].w;
        w += sw;
        acc[0] += samples[i].lab[0] * sw;
        acc[1] += samples[i].lab[1] * sw;
        acc[2] += samples[i].lab[2] * sw;
      }
      if (w > 0) centres[c] = [acc[0] / w, acc[1] / w, acc[2] / w];
    }
    if (!moved && iter > 0) break;
  }
  const sumW = samples.reduce((a, s) => a + s.w, 0);
  const out: ColourCluster[] = [];
  for (let c = 0; c < centres.length; c++) {
    const members = samples.filter((_, i) => assign[i] === c);
    if (members.length === 0) continue;
    const w = members.reduce((a, s) => a + s.w, 0);
    // the cluster's colour: the weighted per-channel median of its members, so cells that straddle an edge (half
    // coat, half belly) do not tint it
    const rgb: Rgb = [0, 1, 2].map((ch) => weightedMedian(members.map((s) => [s.rgb[ch], s.w]))) as Rgb;
    out.push({ hex: rgbToHex(rgb), weight: w / sumW, border: members.filter((s) => s.edge).length / members.length, l: rgbToOklab(rgb)[0] });
  }
  return out.sort((a, b) => b.weight - a.weight);
}

/** Distance from p to the segment a–b in OKLab. */
function segmentDist(p: Lab, a: Lab, b: Lab): number {
  const ab: Lab = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  const len2 = ab[0] ** 2 + ab[1] ** 2 + ab[2] ** 2;
  const t = len2 > 0 ? Math.min(1, Math.max(0, ((p[0] - a[0]) * ab[0] + (p[1] - a[1]) * ab[1] + (p[2] - a[2]) * ab[2]) / len2)) : 0;
  return labDist(p, [a[0] + ab[0] * t, a[1] + ab[1] * t, a[2] + ab[2] * t]);
}

function weightedMedian(pairs: [number, number][]): number {
  const v = [...pairs].sort((a, b) => a[0] - b[0]);
  const half = v.reduce((a, p) => a + p[1], 0) / 2;
  let acc = 0;
  for (const [x, w] of v) {
    acc += w;
    if (acc >= half) return x;
  }
  return v.length ? v[v.length - 1][0] : 0;
}

/** How much a cluster looks like the pet rather than the floor behind it. */
export function foregroundScore(c: ColourCluster): number {
  // the outer frame is ~42% of the photo: a colour spread evenly has border ≈ 0.42; the pet, framed in the middle,
  // far less; a wall or floor that wraps round it about half or more
  const bg = Math.min(1, Math.max(0, (c.border - 0.2) / 0.3));
  return c.weight * (1 - 0.95 * bg);
}

/**
 * "Pick automatically": coat (body), and when the photo shows them, a lighter belly and contrasting markings.
 * Null for an empty or fully transparent image.
 */
export function autoPalette(img: Pixels): CustomColor | null {
  const clusters = dominantColours(img, 7);
  if (clusters.length === 0) return null;
  const scored = clusters.map((c) => ({ c, s: foregroundScore(c), lab: rgbToOklab(hexRgb(c.hex)) })).sort((a, b) => b.s - a.s);
  const body = scored[0];
  const out: CustomColor = { body: body.c.hex };
  // belly and markings come from the pet itself: mostly inside the frame, and not a speck
  const rest = scored.slice(1).filter((x) => x.s >= 0.1 * body.s && x.c.border <= 0.35);
  // a belly is pale (cream, white, light fawn); a darker second colour, like tan points on a black dog, is markings
  const belly = rest.filter((x) => x.lab[0] > body.lab[0] + 0.08 && x.lab[0] >= 0.6).sort((a, b) => b.s - a.s)[0];
  if (belly) out.belly = belly.c.hex;
  // a blend of coat and belly (cells on the edge between them) is not a marking
  const blend = (x: Lab) => !!belly && segmentDist(x, body.lab, belly.lab) < 0.035;
  const markings = rest
    .filter((x) => x !== belly && labDist(x.lab, body.lab) > 0.12 && !blend(x.lab))
    .sort((a, b) => b.s * labDist(b.lab, body.lab) - a.s * labDist(a.lab, body.lab))[0];
  if (markings) out.markings = markings.c.hex;
  return out;
}

export function hexRgb(hex: Hex): Rgb {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
