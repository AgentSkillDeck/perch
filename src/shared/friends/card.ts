/**
 * Pet cards (design/desk-friends.md §2): a small `.perchpet` file a friend can open to have your pet visit their
 * desk. One JSON object, with the portrait PNG embedded as base64. Pure; usable from main, renderer and tests.
 *
 * A card holds only species, colour, name, a short bio line, accessory ids and a portrait; and, for a pet made with
 * "Make one like my pet", its profile (memorial, personality dials, memories) and, only when the user ticks
 * "Include the photo", the small photo. Never ids, positions, dates, paths, needs or the chooser's memory. Parsing builds a fresh object field by field (it never spreads the input), so
 * unknown keys, `__proto__` and anything else a hand-edited or hostile file carries are dropped by construction.
 */
import { sanitizeColorChoice, type PetColorChoice } from '../pet-palette.js';
import { sanitizePetName } from '../settings.js';
import { filterOutput } from '../safety.js';
import { getSpecies } from '../species/index.js';
import { getAccessory, type Wear } from '../wardrobe.js';
import { sanitizePetProfile, type PetProfile } from '../my-pet/profile.js';
import { filterProfile } from '../my-pet/memory-lines.js';

export const CARD_KIND = 'perch-pet-card';
export const CARD_VERSION = 1;
export const CARD_EXT = 'perchpet';
/** the whole file, checked before JSON.parse (a 256 px portrait is ~60–120 KB as base64) */
export const CARD_MAX_BYTES = 400_000;
/** the decoded portrait */
export const PORTRAIT_MAX_BYTES = 256_000;
export const PORTRAIT_MAX_SIDE = 512;
export const BIO_MAX = 80;
export const ACCESSORIES_MAX = 6;
/** the decoded photo ("Include the photo"): a ≤512 px JPEG */
export const PHOTO_MAX_BYTES = 150_000;
const ACCESSORY_RE = /^[a-z0-9][a-z0-9_-]{0,31}$/;

export interface PetCard {
  kind: typeof CARD_KIND;
  version: number;
  species: string;
  color: PetColorChoice | null;
  /** sanitised; '' = the species' default name */
  name: string;
  bio: string;
  /** wardrobe ids (cosmetic; drawn when the host's Perch knows them) */
  accessories: string[];
  /** base64 PNG without a data: prefix, or null */
  portrait: string | null;
  /** "Make one like my pet": memorial, dials and memories (absent for an ordinary pet) */
  profile?: PetProfile;
  /** base64 JPEG of the real pet, only when the user ticked "Include the photo" */
  photo?: string;
}

export type CardError = 'too-big' | 'not-json' | 'not-a-card' | 'newer-version' | 'unknown-species';

export type ParseResult = { ok: true; card: PetCard; dropped: string[] } | { ok: false; reason: CardError };

export interface CardOptions {
  /** stricter text filter for names and bios (kid-safe mode) */
  kidMode: boolean;
  /** which species this Perch can show; default: the built-in species */
  knownSpecies?: (id: string) => boolean;
}

const builtIn = (id: string): boolean => !!getSpecies(id);

/** Polite copy for each refusal (the Den shows it under the button). */
export const CARD_ERROR_COPY: Record<CardError, string> = {
  'too-big': 'That card is too big. Pet cards are small files.',
  'not-json': 'That file is not a pet card.',
  'not-a-card': 'That file is not a pet card.',
  'newer-version': 'That card is from a newer Perch. Update Perch to open it.',
  'unknown-species': 'That pet is a kind this Perch does not have yet.',
};

/** Free text from a stranger: NFKC, no control or invisible characters, one line, capped. */
export function cleanText(v: unknown, max: number): string {
  if (typeof v !== 'string') return '';
  return v
    .slice(0, max * 4)
    .normalize('NFKC')
    .replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, ' ')
    .replace(/[<>{}[\]\\`]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max)
    .trim();
}

/** Text that passes the pet's own line filter (links, slurs, unsafe words; kid words in kid-safe mode), else ''. */
function safeText(text: string, kidMode: boolean): string {
  if (!text) return '';
  const r = filterOutput(text, { kidMode });
  return r.ok ? r.text : '';
}

export function sanitizeAccessories(v: unknown): string[] {
  if (!Array.isArray(v)) return [];
  const out: string[] = [];
  for (const x of v.slice(0, 64)) {
    if (typeof x === 'string' && ACCESSORY_RE.test(x) && !out.includes(x)) out.push(x);
    if (out.length >= ACCESSORIES_MAX) break;
  }
  return out;
}

/** A card's accessory ids → what the visitor wears: known items only, one per slot (the first wins). */
export function cardWear(ids: readonly string[]): Wear {
  const out: Wear = {};
  for (const id of ids) {
    const a = getAccessory(id);
    if (a && !out[a.slot]) out[a.slot] = a.id;
  }
  return out;
}

// ---------------------------------------------------------------- base64 and PNG

const B64_RE = /^[A-Za-z0-9+/]+={0,2}$/;

export function bytesToBase64(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

export function base64ToBytes(b64: string): Uint8Array | null {
  if (!B64_RE.test(b64) || b64.length % 4 !== 0) return null;
  try {
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  } catch {
    return null;
  }
}

const PNG_SIG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

/** Width and height from a PNG's IHDR, or null when the bytes are not a PNG. */
export function pngSize(bytes: Uint8Array): { width: number; height: number } | null {
  if (bytes.length < 33) return null;
  for (let i = 0; i < 8; i++) if (bytes[i] !== PNG_SIG[i]) return null;
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (dv.getUint32(8) !== 13) return null;
  if (String.fromCharCode(bytes[12], bytes[13], bytes[14], bytes[15]) !== 'IHDR') return null;
  const width = dv.getUint32(16);
  const height = dv.getUint32(20);
  if (width < 1 || height < 1) return null;
  return { width, height };
}

/** JPEG bytes: SOI marker at the start, EOI near the end. */
export function isJpeg(bytes: Uint8Array): boolean {
  return bytes.length > 4 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
}

/** Longest side a card photo may claim (checked from its header, before anything decodes it). */
export const PHOTO_MAX_SIDE = 2048;

/** JPEG width and height from its first SOF marker (null when the markers don't add up). Header bytes only. */
export function jpegSize(bytes: Uint8Array): { width: number; height: number } | null {
  if (!isJpeg(bytes)) return null;
  let i = 2;
  for (let n = 0; n < 512 && i + 9 < bytes.length; n++) {
    if (bytes[i] !== 0xff) return null;
    const marker = bytes[i + 1];
    if (marker === 0xff) {
      i++;
      continue;
    }
    const len = (bytes[i + 2] << 8) | bytes[i + 3];
    if (len < 2) return null;
    // SOF0..SOF15, except DHT (c4), JPG (c8) and DAC (cc)
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      const height = (bytes[i + 5] << 8) | bytes[i + 6];
      const width = (bytes[i + 7] << 8) | bytes[i + 8];
      return width >= 1 && height >= 1 ? { width, height } : null;
    }
    if (marker === 0xda || marker === 0xd9) return null; // image data before any frame header
    i += 2 + len;
  }
  return null;
}

/**
 * A card photo: raw base64, or a `data:image/jpeg;base64,` / `data:image/png;base64,` URL (never a link to fetch).
 * The bytes must be a JPEG or PNG within PHOTO_MAX_BYTES whose header says at most PHOTO_MAX_SIDE px a side. Returns
 * the decoded bytes, or null for anything else.
 */
export function photoBytes(v: unknown): Uint8Array | null {
  if (typeof v !== 'string' || v.length === 0) return null;
  let b64 = v;
  if (v.startsWith('data:')) {
    const m = /^data:image\/(?:jpeg|png);base64,/.exec(v);
    if (!m) return null;
    b64 = v.slice(m[0].length);
  }
  if (b64.length === 0 || b64.length > Math.ceil(PHOTO_MAX_BYTES / 3) * 4) return null;
  const bytes = base64ToBytes(b64);
  if (!bytes || bytes.length > PHOTO_MAX_BYTES) return null;
  const size = isJpeg(bytes) ? jpegSize(bytes) : pngSize(bytes);
  if (!size || size.width > PHOTO_MAX_SIDE || size.height > PHOTO_MAX_SIDE) return null;
  return bytes;
}

/** A card photo (see photoBytes) as the plain base64 the card keeps, else null. */
export function validPhoto(v: unknown): string | null {
  const bytes = photoBytes(v);
  return bytes ? bytesToBase64(bytes) : null;
}

/** A base64 portrait that is a PNG within the limits, else null. */
export function validPortrait(v: unknown): string | null {
  if (typeof v !== 'string' || v.length === 0) return null;
  if (v.length > Math.ceil(PORTRAIT_MAX_BYTES / 3) * 4) return null;
  const bytes = base64ToBytes(v);
  if (!bytes || bytes.length > PORTRAIT_MAX_BYTES) return null;
  const size = pngSize(bytes);
  if (!size || size.width > PORTRAIT_MAX_SIDE || size.height > PORTRAIT_MAX_SIDE) return null;
  return v;
}

// ---------------------------------------------------------------- build and parse

export interface CardInput {
  species: string;
  color: PetColorChoice | null;
  name: string;
  bio?: string;
  accessories?: readonly string[];
  portraitPng?: Uint8Array | null;
  /** "Make one like my pet" profile; carried (memories kid-filtered) */
  profile?: PetProfile | null;
  /** the pet's photo; used only with includePhoto */
  photoJpeg?: Uint8Array | null;
  /** "Include the photo" (default off: the photo stays on this computer) */
  includePhoto?: boolean;
}

/** Your pet → a card. The same cleaning as import, so what you save is what a friend sees. */
export function buildCard(input: CardInput, opts: CardOptions = { kidMode: false }): PetCard {
  const portrait = input.portraitPng ? validPortrait(bytesToBase64(input.portraitPng)) : null;
  const card: PetCard = {
    kind: CARD_KIND,
    version: CARD_VERSION,
    species: input.species,
    color: input.color === null ? null : sanitizeColorChoice(input.color),
    name: safeText(sanitizePetName(input.name), opts.kidMode),
    bio: safeText(cleanText(input.bio ?? '', BIO_MAX), opts.kidMode),
    accessories: sanitizeAccessories(input.accessories ?? []),
    portrait,
  };
  const profile = filterProfile(sanitizePetProfile(input.profile), opts.kidMode);
  if (profile) card.profile = profile;
  const photo = input.includePhoto === true && input.photoJpeg ? validPhoto(bytesToBase64(input.photoJpeg)) : null;
  if (photo) card.photo = photo;
  return card;
}

export function serializeCard(card: PetCard): string {
  // key order fixed: kind first, so a peek at the file says what it is
  const out: Record<string, unknown> = { kind: card.kind, version: card.version, species: card.species, color: card.color, name: card.name, bio: card.bio, accessories: card.accessories, portrait: card.portrait };
  if (card.profile) out.profile = card.profile;
  if (card.photo) out.photo = card.photo;
  return JSON.stringify(out, null, 1);
}

/** A file's text → a clean card, or why not. Fields that fail their check are dropped (listed in `dropped`). */
export function parseCard(text: unknown, opts: CardOptions): ParseResult {
  if (typeof text !== 'string') return { ok: false, reason: 'not-json' };
  if (text.length > CARD_MAX_BYTES) return { ok: false, reason: 'too-big' };
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return { ok: false, reason: 'not-json' };
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return { ok: false, reason: 'not-a-card' };
  const r = raw as Record<string, unknown>;
  if (r.kind !== CARD_KIND) return { ok: false, reason: 'not-a-card' };
  if (typeof r.version !== 'number' || !Number.isInteger(r.version) || r.version < 1) return { ok: false, reason: 'not-a-card' };
  if (r.version > CARD_VERSION) return { ok: false, reason: 'newer-version' };
  const known = opts.knownSpecies ?? builtIn;
  if (typeof r.species !== 'string' || !/^[a-z0-9][a-z0-9_-]{0,63}$/.test(r.species) || !known(r.species)) return { ok: false, reason: 'unknown-species' };

  const dropped: string[] = [];
  const color = r.color === null || r.color === undefined ? null : sanitizeColorChoice(r.color);
  if (color === null && r.color !== null && r.color !== undefined) dropped.push('color');
  const rawName = typeof r.name === 'string' ? sanitizePetName(r.name) : '';
  const name = safeText(rawName, opts.kidMode);
  if (r.name !== undefined && r.name !== '' && !name) dropped.push('name');
  const rawBio = cleanText(r.bio, BIO_MAX);
  const bio = safeText(rawBio, opts.kidMode);
  if (r.bio !== undefined && r.bio !== '' && !bio) dropped.push('bio');
  const accessories = sanitizeAccessories(r.accessories);
  if (Array.isArray(r.accessories) && accessories.length < r.accessories.length) dropped.push('accessories');
  const portrait = validPortrait(r.portrait);
  if (r.portrait !== undefined && r.portrait !== null && !portrait) dropped.push('portrait');
  const card: PetCard = { kind: CARD_KIND, version: CARD_VERSION, species: r.species, color, name, bio, accessories, portrait };
  if (r.profile !== undefined) {
    const profile = filterProfile(sanitizePetProfile(r.profile), opts.kidMode);
    if (profile) card.profile = profile;
    else dropped.push('profile');
  }
  if (r.photo !== undefined && r.photo !== null) {
    const photo = validPhoto(r.photo);
    if (photo) card.photo = photo;
    else dropped.push('photo');
  }
  return { ok: true, card, dropped };
}

/** The file name to suggest when saving: the pet's name (or species), safe on every OS. */
export function cardFileName(card: Pick<PetCard, 'name' | 'species'>): string {
  const base = (card.name || card.species).replace(/[^\p{L}\p{N} _-]/gu, '').trim().slice(0, 40) || 'pet';
  return `${base}.${CARD_EXT}`;
}
