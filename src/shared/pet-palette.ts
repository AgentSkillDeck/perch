/**
 * Custom pet colours: the settings shape, validation, and the palette a rig paints with, derived from one body
 * colour with perceptual (OKLCH) rules. Pure, no imports, deterministic. Re-exported by src/shared/pet-colors.ts.
 *
 * Rules (tests/pet-palette.test.ts):
 * - the body lightness is clamped to 0.24..0.92 so a pure black or white pet still shows shading;
 * - light / dark shades sit at least MIN_SPREAD apart in lightness;
 * - the belly is lighter and less saturated than the body, markings darker;
 * - mammals get a pinkish nose; duck and penguin keep their species beak and feet;
 * - the eye (pupil) colour always has at least 3:1 contrast against the body.
 */

export type Hex = string;

/** What the user picked. Only `body` is required; the rest default to values derived from it. */
export interface CustomColor {
  body: Hex;
  belly?: Hex;
  markings?: Hex;
  eyes?: Hex;
}

/** A pet's colour setting: a preset id, or a custom colour. */
export type PetColorChoice = string | { custom: CustomColor };

/** Everything a rig needs to paint itself. All '#rrggbb'. */
export interface PetPalette {
  base: Hex;
  light: Hex;
  dark: Hex;
  belly: Hex;
  markings: Hex;
  nose: Hex;
  paws: Hex;
  eye: Hex;
  /** duck and penguin only: bill / beak and feet */
  beak?: Hex;
  feet?: Hex;
}

export const MAX_SAVED_COLORS = 6;
export const MIN_SPREAD = 0.22;
export const BODY_L_MIN = 0.24;
export const BODY_L_MAX = 0.92;
export const MIN_EYE_CONTRAST = 3;

const MAMMALS = new Set(['cat', 'dog', 'retriever', 'doodle', 'bunny', 'hamster', 'guineapig', 'kangaroo']);
/** species beak / feet, kept for every custom colour */
const BEAKS: Record<string, { beak: Hex; feet: Hex }> = {
  duck: { beak: '#ff8a2a', feet: '#ff8a2a' },
  penguin: { beak: '#ff9a2e', feet: '#ff9a2e' },
  lyrebird: { beak: '#1c1a18', feet: '#4a4430' },
  cockatoo: { beak: '#2a2b2e', feet: '#55575c' },
};

const HEX = /^#[0-9a-f]{6}$/;

/** '#RGB', '#RRGGBB' or 'RRGGBB' (any case) to '#rrggbb'; anything else is null. */
export function normalizeHex(v: unknown): Hex | null {
  if (typeof v !== 'string') return null;
  let s = v.trim().toLowerCase();
  if (!s.startsWith('#')) s = '#' + s;
  if (/^#[0-9a-f]{3}$/.test(s)) s = '#' + s[1] + s[1] + s[2] + s[2] + s[3] + s[3];
  return HEX.test(s) ? s : null;
}

export function isHex(v: unknown): v is Hex {
  return typeof v === 'string' && HEX.test(v);
}

/** Untrusted → a CustomColor with valid hex only (null without a valid body). */
export function sanitizeCustomColor(v: unknown): CustomColor | null {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return null;
  const r = v as Record<string, unknown>;
  const body = normalizeHex(r.body);
  if (!body) return null;
  const out: CustomColor = { body };
  for (const k of ['belly', 'markings', 'eyes'] as const) {
    const h = normalizeHex(r[k]);
    if (h) out[k] = h;
  }
  return out;
}

const PRESET_ID = /^[a-z0-9_-]{1,32}$/;

/** Untrusted → a preset id or { custom }, else null. */
export function sanitizeColorChoice(v: unknown): PetColorChoice | null {
  if (typeof v === 'string') return PRESET_ID.test(v) ? v : null;
  if (typeof v === 'object' && v !== null && !Array.isArray(v) && 'custom' in v) {
    const c = sanitizeCustomColor((v as { custom: unknown }).custom);
    return c ? { custom: c } : null;
  }
  return null;
}

export function isCustomChoice(v: PetColorChoice | null | undefined): v is { custom: CustomColor } {
  return typeof v === 'object' && v !== null && 'custom' in v;
}

export function sameCustom(a: CustomColor, b: CustomColor): boolean {
  return a.body === b.body && a.belly === b.belly && a.markings === b.markings && a.eyes === b.eyes;
}

/** Untrusted → at most MAX_SAVED_COLORS valid, distinct swatches. */
export function sanitizeSavedList(v: unknown): CustomColor[] {
  if (!Array.isArray(v)) return [];
  const out: CustomColor[] = [];
  for (const x of v) {
    const c = sanitizeCustomColor(x);
    if (c && !out.some((y) => sameCustom(y, c))) out.push(c);
    if (out.length >= MAX_SAVED_COLORS) break;
  }
  return out;
}

/** Save a swatch: newest first, no duplicates, capped at MAX_SAVED_COLORS (the oldest drops). */
export function addSavedColor(list: readonly CustomColor[], c: CustomColor): CustomColor[] {
  return [c, ...list.filter((x) => !sameCustom(x, c))].slice(0, MAX_SAVED_COLORS);
}

export function removeSavedColor(list: readonly CustomColor[], index: number): CustomColor[] {
  return list.filter((_, i) => i !== index);
}

// ---------------------------------------------------------------------------------------------------------------
// Colour math: sRGB ↔ OKLab / OKLCH (Björn Ottosson), WCAG contrast
// ---------------------------------------------------------------------------------------------------------------

export interface Oklch {
  L: number;
  C: number;
  h: number;
}

const toLin = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const toGamma = (c: number) => (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055);

function hexToRgb(hex: Hex): [number, number, number] {
  const n = parseInt(hex.slice(1), 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

function rgbToHex([r, g, b]: [number, number, number]): Hex {
  const c = (v: number) => Math.round(Math.min(1, Math.max(0, v)) * 255).toString(16).padStart(2, '0');
  return `#${c(r)}${c(g)}${c(b)}`;
}

export function hexToOklch(hex: Hex): Oklch {
  const [r, g, b] = hexToRgb(hex).map(toLin) as [number, number, number];
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const L = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s;
  const a = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const bb = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  const C = Math.hypot(a, bb);
  const h = C < 1e-4 ? 0 : ((Math.atan2(bb, a) * 180) / Math.PI + 360) % 360;
  return { L, C, h };
}

function oklchToLinear({ L, C, h }: Oklch): [number, number, number] {
  const a = C * Math.cos((h * Math.PI) / 180);
  const b = C * Math.sin((h * Math.PI) / 180);
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s, -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s];
}

/** OKLCH to hex, reducing chroma until it fits sRGB (keeps lightness and hue). */
export function oklchToHex(c: Oklch): Hex {
  const L = Math.min(1, Math.max(0, c.L));
  let C = Math.max(0, c.C);
  for (let i = 0; i < 24; i++) {
    const rgb = oklchToLinear({ L, C, h: c.h });
    if (rgb.every((v) => v >= -1e-4 && v <= 1 + 1e-4)) return rgbToHex(rgb.map(toGamma) as [number, number, number]);
    C *= 0.85;
  }
  return rgbToHex(oklchToLinear({ L, C: 0, h: c.h }).map(toGamma) as [number, number, number]);
}

export function luminance(hex: Hex): number {
  const [r, g, b] = hexToRgb(hex).map(toLin);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrast(a: Hex, b: Hex): number {
  const x = luminance(a);
  const y = luminance(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/**
 * An eye colour with at least MIN_EYE_CONTRAST against the body: the wanted colour if it already has it, else the
 * same hue made darker (light bodies) or lighter, towards amber, on dark bodies (black cats have amber eyes).
 */
export function eyeFor(body: Hex, wanted: Hex | undefined): Hex {
  const want = wanted ?? '#1e1a18';
  if (contrast(want, body) >= MIN_EYE_CONTRAST) return want;
  const w = hexToOklch(want);
  const bodyL = hexToOklch(body).L;
  // try darker first when the body is light, else lighter (amber when the user did not choose)
  const tryDark = bodyL >= 0.5;
  for (const dir of tryDark ? [-1, 1] : [1, -1]) {
    const hue = !wanted && dir > 0 ? 75 : w.h;
    const chroma = !wanted && dir > 0 ? 0.15 : w.C;
    for (let L = w.L; L >= 0 && L <= 1; L += dir * 0.02) {
      const c = oklchToHex({ L, C: chroma, h: hue });
      if (contrast(c, body) >= MIN_EYE_CONTRAST) return c;
    }
  }
  return bodyL >= 0.5 ? '#000000' : '#ffffff';
}

/** The full palette for a species from a custom colour. Deterministic. */
export function derivePalette(species: string, custom: CustomColor): PetPalette {
  const body = normalizeHex(custom.body) ?? '#9a9a9a';
  const b = hexToOklch(body);
  const L0 = clamp(b.L, BODY_L_MIN, BODY_L_MAX);
  const C0 = Math.min(b.C, 0.26);
  const base = oklchToHex({ L: L0, C: C0, h: b.h });
  let lightL = Math.min(0.97, L0 + 0.12);
  let darkL = Math.max(0.12, L0 - 0.14);
  if (lightL - darkL < MIN_SPREAD) {
    // near either clamp: push the other way so the spread holds
    if (lightL >= 0.97) darkL = lightL - MIN_SPREAD;
    else lightL = darkL + MIN_SPREAD;
  }
  const light = oklchToHex({ L: lightL, C: C0 * 0.85, h: b.h });
  const dark = oklchToHex({ L: darkL, C: Math.min(0.3, C0 * 1.05), h: b.h });
  const bellyL = L0 >= 0.84 ? Math.min(0.985, L0 + 0.05) : clamp(Math.max(L0 + 0.2, 0.84), 0, 0.97);
  const belly = normalizeHex(custom.belly) ?? oklchToHex({ L: bellyL, C: C0 * 0.4, h: b.h });
  const markings = normalizeHex(custom.markings) ?? oklchToHex({ L: Math.max(0.1, darkL - 0.06), C: Math.min(0.3, C0 * 1.15), h: b.h });
  let nose = dark;
  if (MAMMALS.has(species)) {
    nose = oklchToHex({ L: 0.72, C: 0.09, h: 10 });
    if (contrast(nose, base) < 1.35) nose = oklchToHex({ L: L0 > 0.6 ? 0.55 : 0.85, C: 0.1, h: 10 });
  }
  const pal: PetPalette = { base, light, dark, belly, markings, nose, paws: light, eye: eyeFor(base, normalizeHex(custom.eyes) ?? undefined) };
  const beak = BEAKS[species];
  if (beak) {
    // the bill and feet stay the species' orange whatever the body (markings colour the wings, not the beak)
    pal.beak = beak.beak;
    pal.feet = beak.feet;
  }
  return pal;
}

/** A pleasant random body colour (mid chroma, mid lightness), from a 0..1 rng. */
export function randomCustom(rng: () => number = Math.random): CustomColor {
  return { body: oklchToHex({ L: 0.45 + rng() * 0.4, C: 0.04 + rng() * 0.13, h: rng() * 360 }) };
}

// HSL helpers for the picker (H 0..360, S and L 0..100)
export function hslToHex(h: number, s: number, l: number): Hex {
  const S = clamp(s, 0, 100) / 100;
  const Lx = clamp(l, 0, 100) / 100;
  const k = (n: number) => (n + ((h % 360) + 360) / 30) % 12;
  const a = S * Math.min(Lx, 1 - Lx);
  const f = (n: number) => Lx - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
  return rgbToHex([f(0), f(8), f(4)]);
}

export function hexToHsl(hex: Hex): { h: number; s: number; l: number } {
  const [r, g, b] = hexToRgb(hex);
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  const d = max - min;
  let h = 0;
  let s = 0;
  if (d > 0) {
    s = d / (1 - Math.abs(2 * l - 1));
    if (max === r) h = 60 * (((g - b) / d) % 6);
    else if (max === g) h = 60 * ((b - r) / d + 2);
    else h = 60 * ((r - g) / d + 4);
  }
  return { h: Math.round((h + 360) % 360), s: Math.round(s * 100), l: Math.round(l * 100) };
}
