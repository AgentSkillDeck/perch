/**
 * Coats and markings (Den › Pets › Coat & markings). Pure; shared by the Den, main and the overlay.
 *
 * - A cat's coat is a pattern drawn by a shader on the existing rig (src/renderer/overlay/pets/coat.ts): classic and
 *   mackerel tabby, tortoiseshell, tuxedo, calico, colourpoint, ginger, solid black or grey. Each coat is a pattern plus
 *   one of the cat's colour presets, so picking "Tuxedo" also picks black and white; a custom colour (from a photo)
 *   keeps its own colours and only changes the pattern.
 * - Long hair (cats): a ruff, a plumed tail and soft fluffy shading.
 * - Markings: up to MAX_PATCHES painted patches (a point on the pet's body at rest, a radius and a colour), so a twin
 *   can have its real pet's white sock or the patch over one eye. Data, not pixels: small, easy to clean, and undo is a
 *   pop.
 * - No coat set: the pet looks exactly as it did before (existing cats keep their stripes).
 */
import { hexToOklch, normalizeHex, type CustomColor, type Hex } from './pet-palette.js';

export const COAT_PATTERNS = ['solid', 'classic', 'mackerel', 'tortie', 'tuxedo', 'calico', 'colourpoint'] as const;
export type CoatPattern = (typeof COAT_PATTERNS)[number];

/** Shader ids (coat.ts): 0 = the rig's own look. */
export const PATTERN_INDEX: Record<CoatPattern, number> = { solid: 1, classic: 2, mackerel: 3, tortie: 4, tuxedo: 5, calico: 6, colourpoint: 7 };

/** The cat coats offered in the Den, in order: a pattern with the cat colour preset it comes in. */
export interface CoatPreset {
  id: string;
  name: string;
  pattern: CoatPattern;
  /** a colour preset id of the cat rig (design/species/cat.json colours) */
  color: string;
  /** one line for the chip's tooltip */
  blurb: string;
}

export const CAT_COATS: readonly CoatPreset[] = [
  { id: 'tabby', name: 'Tabby', pattern: 'classic', color: 'brown-tabby', blurb: 'Classic tabby: swirls on the sides and an M on the forehead' },
  { id: 'mackerel', name: 'Mackerel tabby', pattern: 'mackerel', color: 'grey', blurb: 'Thin stripes down the sides, like a fish skeleton' },
  { id: 'tortie', name: 'Tortoiseshell', pattern: 'tortie', color: 'tortie', blurb: 'Black and ginger, mottled together' },
  { id: 'tuxedo', name: 'Tuxedo', pattern: 'tuxedo', color: 'tuxedo', blurb: 'Black with a white chest, socks and chin' },
  { id: 'calico', name: 'Calico', pattern: 'calico', color: 'calico', blurb: 'White with big ginger and black patches' },
  { id: 'colourpoint', name: 'Colourpoint', pattern: 'colourpoint', color: 'colourpoint', blurb: 'Pale body with dark ears, face, paws and tail' },
  { id: 'ginger', name: 'Ginger', pattern: 'classic', color: 'orange', blurb: 'Ginger tabby' },
  { id: 'black', name: 'Solid black', pattern: 'solid', color: 'black', blurb: 'All black' },
  { id: 'grey', name: 'Solid grey', pattern: 'solid', color: 'grey', blurb: 'All grey (a blue, if you ask a breeder)' },
];

export function catCoat(id: string | undefined): CoatPreset | undefined {
  return CAT_COATS.find((c) => c.id === id);
}

/** A painted patch: a point on the body at rest (rig units, [x, y, z]), a radius and a colour. */
export interface CoatPatch {
  p: [number, number, number];
  r: number;
  c: Hex;
}

export interface PetCoat {
  /** a cat coat id (CAT_COATS); absent = the rig's own look */
  coat?: string;
  longHair?: boolean;
  patches?: CoatPatch[];
}

export const MAX_PATCHES = 32;
export const PATCH_R_MIN = 0.03;
export const PATCH_R_MAX = 0.3;
/** Rest-space bounds a patch point must be inside (every rig is about 1 unit tall, centred, feet at 0). */
const BOUND = 1.6;

/** Brush colours for the markings painter. */
export const BRUSH_COLOURS: readonly { id: string; name: string; hex: Hex }[] = [
  { id: 'white', name: 'White', hex: '#f8f4ec' },
  { id: 'black', name: 'Black', hex: '#2b2728' },
  { id: 'ginger', name: 'Ginger', hex: '#e0873a' },
  { id: 'brown', name: 'Brown', hex: '#7a4a2c' },
  { id: 'grey', name: 'Grey', hex: '#8f96a1' },
  { id: 'cream', name: 'Cream', hex: '#f1dcb4' },
];

/** Species that can wear coats and markings (the shader is wired into these rigs). */
export const COAT_SPECIES: ReadonlySet<string> = new Set(['cat', 'dog', 'retriever', 'doodle']);
/** Species with the cat coat patterns and the long-hair switch. */
export const PATTERN_SPECIES: ReadonlySet<string> = new Set(['cat']);

const round = (v: number) => Math.round(v * 1000) / 1000;

export function sanitizePatch(v: unknown): CoatPatch | null {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
  const r = v as Record<string, unknown>;
  if (!Array.isArray(r.p) || r.p.length !== 3) return null;
  const p = r.p.map((n) => (typeof n === 'number' && Number.isFinite(n) ? round(n) : NaN));
  if (p.some((n) => Number.isNaN(n) || Math.abs(n) > BOUND)) return null;
  if (typeof r.r !== 'number' || !Number.isFinite(r.r)) return null;
  const c = normalizeHex(r.c);
  if (!c) return null;
  return { p: [p[0], p[1], p[2]], r: round(Math.min(PATCH_R_MAX, Math.max(PATCH_R_MIN, r.r))), c };
}

/** A clean coat, or null when it says nothing (no coat, no long hair, no patches). */
export function sanitizeCoat(v: unknown): PetCoat | null {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
  const r = v as Record<string, unknown>;
  const out: PetCoat = {};
  if (typeof r.coat === 'string' && catCoat(r.coat)) out.coat = r.coat;
  if (r.longHair === true) out.longHair = true;
  if (Array.isArray(r.patches)) {
    const patches = r.patches.map(sanitizePatch).filter((x): x is CoatPatch => x !== null);
    if (patches.length) out.patches = patches.slice(-MAX_PATCHES); // the newest win
  }
  return out.coat || out.longHair || out.patches ? out : null;
}

/** Add a patch (the oldest falls off past MAX_PATCHES). */
export function addPatch(coat: PetCoat | null, patch: CoatPatch): PetCoat {
  const patches = [...(coat?.patches ?? []), patch].slice(-MAX_PATCHES);
  return { ...(coat ?? {}), patches };
}

/** Undo: the last patch off. */
export function undoPatch(coat: PetCoat | null): PetCoat | null {
  if (!coat?.patches?.length) return coat;
  const patches = coat.patches.slice(0, -1);
  const out: PetCoat = { ...coat, patches };
  if (!patches.length) delete out.patches;
  return sanitizeCoat(out);
}

/** The rubber: patches whose centre is within `r` of `p` go. */
export function erasePatches(coat: PetCoat | null, p: readonly [number, number, number], r: number): PetCoat | null {
  if (!coat?.patches?.length) return coat;
  const keep = coat.patches.filter((x) => Math.hypot(x.p[0] - p[0], x.p[1] - p[1], x.p[2] - p[2]) > r);
  return sanitizeCoat({ ...coat, patches: keep });
}

// ---------------------------------------------------------------- a starting coat from a photo

/** Hue in degrees, chroma and lightness of a colour (OKLCH). */
function lch(hex: Hex): { L: number; C: number; h: number } {
  const c = hexToOklch(hex);
  return { L: c.L, C: c.C, h: c.h };
}

/** Ginger, orange, red or cream-orange: warm hue with some colour in it. */
function isGinger(hex: Hex): boolean {
  const c = lch(hex);
  return c.C >= 0.07 && c.h >= 35 && c.h <= 85 && c.L >= 0.45;
}
const isWhite = (hex: Hex) => lch(hex).L >= 0.86 && lch(hex).C < 0.05;
const isDark = (hex: Hex) => lch(hex).L < 0.36;

/**
 * "Make one like my pet" picks colours from the photo (my-pet/colour.ts autoPalette); this turns them into a sensible
 * starting cat coat the owner can change. Rules of thumb from how coats look in photos:
 * - black or dark with white → tuxedo; white with ginger (and maybe dark) → calico; dark with ginger → tortoiseshell;
 * - pale cream with dark markings → colourpoint; ginger → ginger tabby;
 * - a mid coat with clearly darker markings → mackerel tabby when grey, classic tabby when brown;
 * - nothing else to go on → solid (black when dark, grey otherwise).
 */
export function coatFromColours(c: CustomColor): string {
  const body = normalizeHex(c.body) ?? '#9a9a9a';
  const belly = normalizeHex(c.belly);
  const marks = normalizeHex(c.markings);
  const b = lch(body);
  if (isWhite(body) && marks && isGinger(marks)) return 'calico';
  if (isDark(body) && marks && isGinger(marks)) return belly && isWhite(belly) ? 'calico' : 'tortie';
  if (isDark(body) && belly && isWhite(belly)) return 'tuxedo';
  if (b.L >= 0.7 && b.C < 0.09 && marks && lch(marks).L < 0.5) return 'colourpoint';
  if (isGinger(body)) return 'ginger';
  if (marks && b.L - lch(marks).L > 0.1 && !isDark(body)) return b.C < 0.04 ? 'mackerel' : 'tabby';
  return isDark(body) ? 'black' : 'grey';
}
