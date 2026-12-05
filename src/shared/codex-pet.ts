/**
 * Codex Pets (OpenAI Codex, May 2026; community gallery: github.com/legeling/awesome-codex-pet) → Perch sprite packs.
 * Pure TS, no Node or DOM: parsing, licence checks, header-only image checks and the pet.json mapping live here so
 * they can be unit-tested. Reading files, fetching and installing are in src/main/codex-import.ts.
 *
 * A Codex pet is two data files: pet.json ({ id, displayName, description, spriteVersionNumber, spritesheetPath })
 * and a sprite atlas of 192×208 cells, 8 columns wide:
 *   v1: 1536×1872, 9 rows (the standard states)
 *   v2: 1536×2288, the same 9 rows plus 2 rows of 16 look directions (Perch ignores those)
 * The gallery adds submission.json (author, licence, source). Codex's own pet.json carries no licence.
 *
 * The atlas is copied byte for byte (no pixels change); Perch's pet.json just says which rows to play.
 */
import { readPngSize, readWebpSize, type AnimationDef } from './pet-format.js';

export const CODEX_CELL_W = 192;
export const CODEX_CELL_H = 208;
export const CODEX_COLUMNS = 8;
export const CODEX_SHEETS = {
  1: { width: 1536, height: 1872 },
  2: { width: 1536, height: 2288 },
} as const;
export type CodexVersion = keyof typeof CODEX_SHEETS;

/** pet.json and submission.json are tiny; anything bigger is not a Codex pet. */
export const MAX_CODEX_JSON_BYTES = 64 * 1024;
/** A licence file read only for its first lines. */
export const MAX_LICENCE_FILE_BYTES = 64 * 1024;
/** The atlas (the real ones are 0.2–3 MB). Same cap as any Perch sheet. */
export const MAX_CODEX_SHEET_BYTES = 16 * 1024 * 1024;

/** Where gallery pets are fetched from (raw files in the public repo; nothing else is contacted). */
export const CODEX_GALLERY_RAW = 'https://raw.githubusercontent.com/legeling/awesome-codex-pet/main/pets';
export const CODEX_GALLERY_REPO = 'https://github.com/legeling/awesome-codex-pet';

/**
 * The standard rows (hatch-pet animation-rows.md): used columns and the row's loop length in ms.
 * fps = frames / seconds, so the loop takes as long as it does in Codex.
 */
export const CODEX_ROWS = {
  idle: { row: 0, frames: 6, ms: 1100 },
  runningRight: { row: 1, frames: 8, ms: 1060 },
  runningLeft: { row: 2, frames: 8, ms: 1060 },
  waving: { row: 3, frames: 4, ms: 700 },
  jumping: { row: 4, frames: 5, ms: 840 },
  failed: { row: 5, frames: 8, ms: 1220 },
  waiting: { row: 6, frames: 6, ms: 1010 },
  busy: { row: 7, frames: 6, ms: 820 },
  review: { row: 8, frames: 6, ms: 1030 },
} as const;
type CodexRow = keyof typeof CODEX_ROWS;

function anim(r: CodexRow, speed = 1, loop?: boolean): AnimationDef {
  const d = CODEX_ROWS[r];
  const a: AnimationDef = { row: d.row, frames: d.frames, fps: Math.round(((d.frames * 1000) / d.ms) * speed * 10) / 10 };
  if (loop === false) a.loop = false;
  return a;
}

/**
 * Perch state → Codex row. Codex has no sleep or sit pose, so those use its calmest rows. Walking uses running-right
 * (Perch mirrors it for left). States not listed fall back to idle (pet-format resolveAnimation).
 */
export function codexAnimations(): Record<string, AnimationDef> {
  return {
    idle: anim('idle'),
    walk: anim('runningRight'),
    run: anim('runningRight', 1.6),
    sit: anim('waiting'),
    sleep: anim('idle', 0.45),
    drag: anim('waving'),
    fall: anim('jumping'),
    happy: anim('jumping'),
    hop: anim('jumping'),
    dance: anim('jumping'),
    spin: anim('jumping'),
    wave: anim('waving'),
    bow: anim('waving'),
    think: anim('review'),
    stare: anim('review'),
    sniff: anim('review'),
    reach: anim('busy'),
    knead: anim('busy'),
    groom: anim('busy'),
    dizzy: anim('failed'),
    faint: anim('failed'),
    offended: anim('failed'),
    shrug: anim('failed'),
  };
}

// ---------- images (header only: nothing is decoded) ----------

/** The atlas must be a still PNG or WebP of exactly the size its version says. Returns a problem or null. */
export function checkCodexSheet(bytes: Uint8Array, version: CodexVersion): { ext: '.png' | '.webp' } | { error: string } {
  if (bytes.byteLength > MAX_CODEX_SHEET_BYTES) return { error: `The sprite sheet is too large (max ${MAX_CODEX_SHEET_BYTES / 1024 / 1024} MB).` };
  const want = CODEX_SHEETS[version];
  const webp = readWebpSize(bytes);
  const png = webp ? null : readPngSize(bytes);
  if (!webp && !png) return { error: 'The sprite sheet is not a PNG or WebP image.' };
  if (webp?.animated) return { error: 'The sprite sheet is an animated WebP; Codex pets use a still sheet.' };
  const got = (webp ?? png)!;
  if (got.width !== want.width || got.height !== want.height) {
    const other = (Object.keys(CODEX_SHEETS) as unknown as CodexVersion[]).map(Number).find((v) => {
      const s = CODEX_SHEETS[v as CodexVersion];
      return s.width === got.width && s.height === got.height;
    });
    const hint = other ? ` That is the size of a version ${other} sheet; pet.json says version ${version}.` : '';
    return { error: `The sprite sheet is ${got.width}×${got.height}, but a version ${version} Codex pet is ${want.width}×${want.height}.${hint}` };
  }
  return { ext: webp ? '.webp' : '.png' };
}

// ---------- Codex pet.json ----------

export interface CodexPet {
  id: string;
  displayName: string;
  description: string;
  version: CodexVersion;
  spritesheetPath: string;
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/** Trim, collapse whitespace, drop control characters, cap length. */
export function cleanText(v: unknown, max: number): string {
  if (typeof v !== 'string') return '';
  return v.replace(/[\u0000-\u001f\u007f\u2028\u2029]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
}

const CODEX_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
const SHEET_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}\.(webp|png)$/i;

export type Parsed<T> = { ok: true; value: T } | { ok: false; error: string };

export function parseCodexPetJson(text: string): Parsed<CodexPet> {
  if (text.length > MAX_CODEX_JSON_BYTES) return { ok: false, error: 'pet.json is too large for a Codex pet.' };
  let j: unknown;
  try {
    j = JSON.parse(text);
  } catch {
    return { ok: false, error: 'pet.json is not valid JSON.' };
  }
  if (!isRecord(j)) return { ok: false, error: 'pet.json is not a JSON object.' };
  if (j.format !== undefined && j.spritesheetPath === undefined) {
    return { ok: false, error: 'This is already a Perch pet. Use Import pet… in Den › Pet instead.' };
  }
  const id = typeof j.id === 'string' ? j.id.trim() : '';
  if (!CODEX_ID_RE.test(id)) return { ok: false, error: 'pet.json has no usable "id", so this does not look like a Codex pet.' };
  const displayName = cleanText(j.displayName ?? j.name, 64) || id;
  const description = cleanText(j.description, 200);
  const v = j.spriteVersionNumber;
  if (v !== undefined && v !== 1 && v !== 2) return { ok: false, error: `pet.json has spriteVersionNumber ${JSON.stringify(v)}; Perch knows versions 1 and 2.` };
  const sheet = j.spritesheetPath === undefined ? 'spritesheet.webp' : j.spritesheetPath;
  if (typeof sheet !== 'string' || !SHEET_NAME_RE.test(sheet)) {
    return { ok: false, error: '"spritesheetPath" must be a plain file name ending in .webp or .png.' };
  }
  return { ok: true, value: { id, displayName, description, version: (v ?? 1) as CodexVersion, spritesheetPath: sheet } };
}

// ---------- licences ----------

export type LicenceVerdict =
  | { ok: true; licence: string; label: string; nonCommercial: boolean }
  | { ok: false; reason: 'missing' | 'unknown' | 'no-redistribution' | 'unclear'; message: string };

const NO_LICENCE_MSG =
  "This pet doesn't say what licence it's under, so Perch won't copy it. If it's from awesome-codex-pet, paste its link instead; otherwise ask its maker.";

/** Phrases that forbid (or need permission for) passing the pet on. Checked before anything is allowed. */
const FORBIDS: RegExp[] = [
  /all rights reserved/i,
  /\b(?:re)?distribution\b[^.;。]{0,40}\b(?:prohibited|forbidden|not (?:allowed|permitted)|requires? (?:prior |written |explicit )?permission)/i,
  /\b(?:no|not for|do not|don't|may not|must not|cannot|can't)\s+(?:be\s+)?(?:re-?)?distribut/i,
  /\bderivatives? (?:and \w+ )?(?:are |is )?(?:prohibited|forbidden|not (?:allowed|permitted)|requires? (?:prior |written )?permission)/i,
  /禁止(?:转载|轉載|分发|分發|传播|傳播|二次分发|再分发|二传|二傳)/,
  /(?:不得|严禁|嚴禁)(?:转载|轉載|分发|分發|传播|傳播)/,
];

const UNKNOWN: RegExp[] = [/\bunknown licen[cs]e\b/i, /\blicen[cs]e\s*[:：]?\s*(?:unknown|none|n\/a|tbd)\b/i, /\bunlicensed\b/i, /^(?:none|n\/a|unknown|tbd|-)$/i];

/** Short labels for licences Perch recognises; `nc` marks non-commercial terms. */
function recognise(t: string): { label: string; nc: boolean } | null {
  // non-commercial terms anywhere win the flag (a pet can name a software licence for its repo and NC for the art)
  const ncText = /\bnon[\s-]?commercial\b|非商业|非商業|非商用/i.test(t);
  const cc = /\bCC[\s-]*(BY(?:[\s-]*(?:NC|SA|ND))*)(?:[\s-]*(\d\.\d))?/i.exec(t);
  if (cc) {
    const parts = cc[1].toUpperCase().split(/[\s-]+/);
    const label = `CC ${parts.join('-')}${cc[2] ? ` ${cc[2]}` : ''}`;
    return { label, nc: ncText || parts.includes('NC') };
  }
  if (ncText) return { label: 'Non-commercial', nc: true };
  if (/\bCC[\s-]*0\b|\bCC0\b|public domain/i.test(t)) return { label: 'CC0', nc: false };
  if (/\bMIT\b/.test(t)) return { label: 'MIT', nc: false };
  if (/\bApache\b/i.test(t)) return { label: 'Apache-2.0', nc: false };
  if (/\bBSD\b/.test(t)) return { label: 'BSD', nc: false };
  if (/\bISC\b/.test(t)) return { label: 'ISC', nc: false };
  return null;
}

/**
 * Can Perch copy this pet onto the user's desk? Refuses no licence, an unknown licence and terms that forbid passing it
 * on (or need permission). Allows permissive licences and non-commercial terms (Perch is free and the pet stays on this
 * computer); anything Perch can't read is refused rather than guessed.
 */
export function assessCodexLicence(raw: unknown): LicenceVerdict {
  const licence = cleanText(raw, 600);
  if (!licence) return { ok: false, reason: 'missing', message: NO_LICENCE_MSG };
  if (UNKNOWN.some((r) => r.test(licence))) return { ok: false, reason: 'unknown', message: NO_LICENCE_MSG };
  if (FORBIDS.some((r) => r.test(licence))) {
    return { ok: false, reason: 'no-redistribution', message: "This pet's licence doesn't allow copies without the maker's permission, so Perch won't import it." };
  }
  const known = recognise(licence);
  if (!known) {
    return { ok: false, reason: 'unclear', message: `Perch can't tell what this pet's licence allows ("${licence.slice(0, 80)}"), so it won't copy it.` };
  }
  return { ok: true, licence, label: known.label, nonCommercial: known.nc };
}

/** First lines of a LICENSE file → a licence name Perch recognises, or ''. Only clear, well-known headings count. */
export function licenceFromFile(text: string): string {
  const head = text.slice(0, 2000);
  const first = head.split(/\r?\n/).map((l) => l.trim()).find((l) => l.length > 0) ?? '';
  if (/^(?:The )?MIT License\b/i.test(first) || /^MIT$/i.test(first)) return 'MIT License';
  if (/^Apache License\b/i.test(first) && /Version 2\.0/i.test(head)) return 'Apache-2.0';
  if (/^(?:CC0 1\.0 Universal|Creative Commons (?:Legal Code\s*)?CC0)/i.test(first) || /^CC0 1\.0/i.test(first)) return 'CC0 1.0';
  const cc = /Creative Commons\s+(Attribution(?:-(?:NonCommercial|ShareAlike|NoDerivatives|NoDerivs))*)\s+(\d\.\d)/i.exec(head);
  if (cc) {
    const parts = cc[1].split('-').map((p) => ({ attribution: 'BY', noncommercial: 'NC', sharealike: 'SA', noderivatives: 'ND', noderivs: 'ND' })[p.toLowerCase()] ?? '');
    return `CC ${parts.join('-')} ${cc[2]}`;
  }
  return '';
}

// ---------- submission.json (the gallery's credit file) ----------

export interface CodexCredit {
  author: string;
  licence: string;
  /** https://github.com/… only */
  authorUrl?: string;
  /** https URL of the pet's source page, kept in pet.json for the credit */
  source?: string;
}

export function isHttpsUrl(v: unknown, max = 300): v is string {
  if (typeof v !== 'string' || v.length > max) return false;
  try {
    const u = new URL(v);
    return u.protocol === 'https:' && !u.username && !u.password && !!u.hostname;
  } catch {
    return false;
  }
}

/** Author and licence from submission.json. A bad file gives an empty credit (the licence check then refuses). */
export function parseCodexSubmission(text: string): CodexCredit {
  let j: unknown;
  try {
    j = text.length <= MAX_CODEX_JSON_BYTES ? JSON.parse(text) : null;
  } catch {
    j = null;
  }
  if (!isRecord(j)) return { author: '', licence: '' };
  const credit: CodexCredit = {
    author: cleanText(j.author, 64) || cleanText(j.author_handle, 64),
    licence: cleanText(j.license ?? j.licence, 600),
  };
  if (isHttpsUrl(j.author_url) && new URL(j.author_url).hostname === 'github.com') credit.authorUrl = j.author_url;
  if (isHttpsUrl(j.source_url)) credit.source = j.source_url;
  return credit;
}

// ---------- gallery links ----------

const SLUG_RE = /^[a-z0-9][a-z0-9_-]{0,62}--[a-z0-9][a-z0-9_-]{0,62}$/i;

/**
 * A link to a pet in awesome-codex-pet → its folder slug, or null. Accepts the site page (codexpet.top/pets/<slug>),
 * GitHub tree/blob/raw links under pets/<slug>, or the bare slug ("pixel-duck--flamurmaliqi"). Only the slug is used:
 * files are always fetched from CODEX_GALLERY_RAW, never from the pasted host.
 */
export function codexSlugFromInput(input: unknown): string | null {
  if (typeof input !== 'string') return null;
  const s = input.trim();
  if (!s || s.length > 500) return null;
  if (SLUG_RE.test(s)) return s.toLowerCase();
  let u: URL;
  try {
    u = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(s) ? s : `https://${s}`);
  } catch {
    return null;
  }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
  const host = u.hostname.toLowerCase().replace(/^www\./, '');
  const parts = u.pathname.split('/').filter(Boolean).map((p) => {
    try {
      return decodeURIComponent(p);
    } catch {
      return '';
    }
  });
  let slug: string | undefined;
  if (host === 'codexpet.top') {
    if (parts[0] === 'pets') slug = parts[1];
  } else if (host === 'github.com') {
    // /legeling/awesome-codex-pet/(tree|blob)/<ref>/pets/<slug>[/file]
    if (parts[0]?.toLowerCase() === 'legeling' && parts[1]?.toLowerCase() === 'awesome-codex-pet' && (parts[2] === 'tree' || parts[2] === 'blob') && parts[4] === 'pets') slug = parts[5];
  } else if (host === 'raw.githubusercontent.com') {
    // /legeling/awesome-codex-pet/<ref>/pets/<slug>/<file>
    if (parts[0]?.toLowerCase() === 'legeling' && parts[1]?.toLowerCase() === 'awesome-codex-pet' && parts[3] === 'pets') slug = parts[4];
  }
  return slug && SLUG_RE.test(slug) ? slug.toLowerCase() : null;
}

export function codexGalleryFileUrl(slug: string, file: 'pet.json' | 'submission.json' | string): string {
  return `${CODEX_GALLERY_RAW}/${encodeURIComponent(slug)}/${encodeURIComponent(file)}`;
}

// ---------- Perch pet.json ----------

/** A Perch id for a Codex pet: "codex-" + the Codex id, lowercased and trimmed to Perch's id rules. */
export function perchIdForCodex(codexId: string): string {
  const body = codexId
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/-{3,}/g, '--')
    .replace(/^[-_]+|[-_]+$/g, '');
  return `codex-${body || 'pet'}`.slice(0, 64).replace(/[-_]+$/, '');
}

/** On screen a 192×208 cell at half size: about the size of Perch's own pets. */
export const CODEX_SCALE = 0.5;

/** The Perch sprite pack for a Codex pet whose licence passed assessCodexLicence. */
export function codexToPerchManifest(pet: CodexPet, credit: CodexCredit, licence: Extract<LicenceVerdict, { ok: true }>, sheetName: string): Record<string, unknown> {
  const m: Record<string, unknown> = {
    format: 1,
    id: perchIdForCodex(pet.id),
    name: pet.displayName,
    author: credit.author || 'unknown',
    licence: licence.licence,
    type: 'sprite',
    sheet: sheetName,
    frameWidth: CODEX_CELL_W,
    frameHeight: CODEX_CELL_H,
    scale: CODEX_SCALE,
    smooth: true,
    animations: codexAnimations(),
    origin: { kind: 'codex', id: pet.id, version: pet.version },
  };
  if (credit.source) m.source = credit.source;
  else if (credit.authorUrl) m.source = credit.authorUrl;
  return m;
}

/** "CC BY 4.0", "MIT", "Non-commercial": the short form for a card; the full text goes in the tooltip. */
export function licenceLabel(licence: string | undefined): string {
  if (!licence) return '';
  const known = recognise(licence);
  if (known) return known.label;
  return licence.length > 28 ? `${licence.slice(0, 27)}…` : licence;
}
