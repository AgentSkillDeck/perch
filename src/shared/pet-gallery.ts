/**
 * The pet gallery index (docs/GALLERY_INDEX.md): a JSON file in a public GitHub repo that lists community pet packs.
 * Pure TS, no Node or DOM: parsing, validation and the host allowlist live here so they can be unit-tested and the
 * Den and main agree on the shape. Fetching, hashing and installing live in src/main/pet-gallery*.ts.
 *
 * Packs are data only. An entry points at a .zip that goes through the normal "Import pet…" validator; nothing in the
 * index or a pack is ever run.
 */

/** The index Perch reads when the user opens Den › Gallery and clicks "Browse pets". */
export const GALLERY_INDEX_URL = 'https://raw.githubusercontent.com/AgentSkillDeck/perch-gallery/main/index.json';

/** Where people send pets (shown in the Den and in the docs). */
export const GALLERY_REPO_URL = 'https://github.com/AgentSkillDeck/perch-gallery';

export const GALLERY_INDEX_FORMAT = 1;

/**
 * Hosts the gallery may contact. raw.githubusercontent.com serves the index, previews and pack zips in the repo;
 * github.com plus the two asset hosts cover a `download` that points at a GitHub release asset (and its redirect).
 */
export const GALLERY_HOSTS = ['raw.githubusercontent.com', 'github.com', 'objects.githubusercontent.com', 'release-assets.githubusercontent.com'] as const;

/** The index file itself (bytes). */
export const MAX_INDEX_BYTES = 1024 * 1024;
/** Entries read from one index; the rest are ignored. */
export const MAX_INDEX_PACKS = 500;
/** A pack download. Smaller than the importer's 64 MB cap on purpose: gallery packs should be light. */
export const MAX_GALLERY_PACK_BYTES = 32 * 1024 * 1024;
/** A preview image. */
export const MAX_PREVIEW_BYTES = 2 * 1024 * 1024;

const ID_RE = /^[a-z][a-z0-9_-]{0,63}$/;
const SHA256_RE = /^[0-9a-f]{64}$/;

export interface GalleryPack {
  /** the pack's pet.json id; the download must contain the same id */
  id: string;
  name: string;
  author: string;
  /** SPDX id or a short licence name, e.g. "CC-BY-4.0" */
  licence: string;
  /** one line, optional */
  description: string;
  type: 'sprite' | 'gltf';
  /** Shown in kid-safe mode. Missing means false. */
  kidSafe: boolean;
  /** https URL of a PNG, GIF, WebP or JPEG (allow-listed host) */
  preview: string;
  /** https URL of the pack .zip (allow-listed host) */
  download: string;
  /** lowercase hex sha256 of the zip */
  sha256: string;
  /** exact byte size of the zip */
  size: number;
  /** optional link to the author's page (allow-listed for the default browser: github.com only) */
  authorUrl?: string;
}

export interface GalleryIndex {
  format: 1;
  packs: GalleryPack[];
  /** one line per entry that was skipped, e.g. "packs[3] (fox): sha256 must be 64 hex characters" */
  skipped: string[];
}

export type IndexParseResult = { ok: true; index: GalleryIndex } | { ok: false; error: string };

export interface GalleryUrlOptions {
  /** dev builds only: a local test server (PERCH_GALLERY_INDEX) */
  allowLoopback?: boolean;
}

/** https, an allow-listed host, default port, no credentials. Loopback http only when asked (dev). */
export function isAllowedGalleryUrl(url: unknown, opts: GalleryUrlOptions = {}): url is string {
  if (typeof url !== 'string' || url.length > 2048) return false;
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return false;
  }
  if (u.username || u.password) return false;
  if (u.protocol === 'https:' && (GALLERY_HOSTS as readonly string[]).includes(u.hostname) && (u.port === '' || u.port === '443')) return true;
  if (opts.allowLoopback && u.protocol === 'http:' && (u.hostname === '127.0.0.1' || u.hostname === 'localhost')) return true;
  return false;
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/** Trim, collapse whitespace, drop control characters, cap length. */
function cleanText(v: unknown, max: number): string {
  if (typeof v !== 'string') return '';
  return v.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
}

/** Validate one entry. Returns the pack or the list of problems. */
export function validateGalleryPack(v: unknown, opts: GalleryUrlOptions = {}): { ok: true; pack: GalleryPack } | { ok: false; errors: string[] } {
  if (!isRecord(v)) return { ok: false, errors: ['must be an object'] };
  const errors: string[] = [];
  const id = typeof v.id === 'string' ? v.id : '';
  if (!ID_RE.test(id)) errors.push('id must be lowercase letters, digits, "-" or "_" (1-64 chars)');
  const name = cleanText(v.name, 64);
  if (!name) errors.push('name is required (max 64 chars)');
  const author = cleanText(v.author, 64);
  if (!author) errors.push('author is required');
  const licence = cleanText(v.licence ?? v.license, 64);
  if (!licence) errors.push('licence is required, e.g. "CC-BY-4.0"');
  const description = cleanText(v.description, 200);
  const type = v.type === undefined ? 'sprite' : v.type;
  if (type !== 'sprite' && type !== 'gltf') errors.push('type must be "sprite" or "gltf"');
  if (v.kidSafe !== undefined && typeof v.kidSafe !== 'boolean') errors.push('kidSafe must be true or false');
  if (!isAllowedGalleryUrl(v.preview, opts)) errors.push('preview must be an https URL on raw.githubusercontent.com or github.com');
  if (!isAllowedGalleryUrl(v.download, opts)) errors.push('download must be an https URL on raw.githubusercontent.com or github.com');
  else if (!new URL(v.download).pathname.toLowerCase().endsWith('.zip')) errors.push('download must be a .zip');
  const sha256 = typeof v.sha256 === 'string' ? v.sha256.trim().toLowerCase() : '';
  if (!SHA256_RE.test(sha256)) errors.push('sha256 must be 64 hex characters');
  const size = v.size;
  if (typeof size !== 'number' || !Number.isInteger(size) || size < 1) errors.push('size must be the zip size in bytes');
  else if (size > MAX_GALLERY_PACK_BYTES) errors.push(`size is over the ${MAX_GALLERY_PACK_BYTES / 1024 / 1024} MB limit`);
  let authorUrl: string | undefined;
  if (v.authorUrl !== undefined) {
    if (typeof v.authorUrl === 'string' && isGithubProfileUrl(v.authorUrl)) authorUrl = v.authorUrl;
    else errors.push('authorUrl must be an https://github.com/… link');
  }
  if (errors.length) return { ok: false, errors };
  const pack: GalleryPack = {
    id,
    name,
    author,
    licence,
    description,
    type: type as 'sprite' | 'gltf',
    kidSafe: v.kidSafe === true,
    preview: v.preview as string,
    download: v.download as string,
    sha256,
    size: size as number,
  };
  if (authorUrl) pack.authorUrl = authorUrl;
  return { ok: true, pack };
}

function isGithubProfileUrl(url: string): boolean {
  try {
    const u = new URL(url);
    return u.protocol === 'https:' && u.hostname === 'github.com' && !u.username && !u.password && (u.port === '' || u.port === '443');
  } catch {
    return false;
  }
}

/**
 * Parse the index text. One bad entry is skipped (with a reason), not the whole index; duplicate ids keep the first.
 * Only an unreadable file or an unknown `format` fails.
 */
export function parseGalleryIndex(text: string, opts: GalleryUrlOptions = {}): IndexParseResult {
  if (text.length > MAX_INDEX_BYTES) return { ok: false, error: 'The gallery list is too large.' };
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return { ok: false, error: 'The gallery list is not valid JSON.' };
  }
  if (!isRecord(json)) return { ok: false, error: 'The gallery list is not a JSON object.' };
  if (json.format !== GALLERY_INDEX_FORMAT) {
    return { ok: false, error: 'The gallery list uses a newer format. Update Perch to browse it.' };
  }
  if (!Array.isArray(json.packs)) return { ok: false, error: 'The gallery list has no "packs" array.' };
  const packs: GalleryPack[] = [];
  const skipped: string[] = [];
  const seen = new Set<string>();
  json.packs.slice(0, MAX_INDEX_PACKS).forEach((entry, i) => {
    const label = isRecord(entry) && typeof entry.id === 'string' ? `packs[${i}] (${entry.id.slice(0, 64)})` : `packs[${i}]`;
    const r = validateGalleryPack(entry, opts);
    if (!r.ok) {
      skipped.push(`${label}: ${r.errors.join('; ')}`);
      return;
    }
    if (seen.has(r.pack.id)) {
      skipped.push(`${label}: duplicate id`);
      return;
    }
    seen.add(r.pack.id);
    packs.push(r.pack);
  });
  if (json.packs.length > MAX_INDEX_PACKS) skipped.push(`only the first ${MAX_INDEX_PACKS} packs are read`);
  return { ok: true, index: { format: 1, packs, skipped } };
}

/** The packs to show. Kid-safe mode shows only packs marked kidSafe (the Den says so; nothing is hidden silently). */
export function visibleGalleryPacks(packs: readonly GalleryPack[], kidMode: boolean): { shown: GalleryPack[]; hiddenForKids: number } {
  if (!kidMode) return { shown: [...packs], hiddenForKids: 0 };
  const shown = packs.filter((p) => p.kidSafe);
  return { shown, hiddenForKids: packs.length - shown.length };
}

/**
 * Check a downloaded pack against its index entry. `sha256` is the hex digest of `byteLength` bytes (computed by the
 * caller). Returns a user-facing problem, or null when the bytes are the ones the index promised.
 */
export function checkGalleryDownload(entry: Pick<GalleryPack, 'sha256' | 'size' | 'name'>, byteLength: number, sha256: string): string | null {
  if (byteLength > MAX_GALLERY_PACK_BYTES) return `${entry.name} is too large to install.`;
  if (byteLength !== entry.size) return `${entry.name} did not download completely (size does not match the gallery). Try again later.`;
  if (sha256.toLowerCase() !== entry.sha256) return `${entry.name} does not match the gallery's checksum, so it was not installed.`;
  return null;
}

/** Image type from the first bytes. Previews must be one of these; anything else is refused. */
export function sniffImageType(bytes: Uint8Array): 'image/png' | 'image/gif' | 'image/webp' | 'image/jpeg' | null {
  const b = bytes;
  if (b.length >= 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 && b[4] === 0x0d && b[5] === 0x0a && b[6] === 0x1a && b[7] === 0x0a) return 'image/png';
  if (b.length >= 6 && b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x38 && (b[4] === 0x37 || b[4] === 0x39) && b[5] === 0x61) return 'image/gif';
  if (b.length >= 12 && b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) return 'image/webp';
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  return null;
}

// ---------- what the Den sees ----------

export type GalleryStatus =
  | { state: 'idle' }
  | { state: 'loading' }
  | { state: 'coming-soon' }
  | { state: 'error'; message: string }
  | { state: 'ready'; packs: GalleryPackView[]; hiddenForKids: number; skipped: number };

/** A pack as the Den shows it. `installed`: a user pack with this id exists. */
export interface GalleryPackView {
  id: string;
  name: string;
  author: string;
  licence: string;
  description: string;
  type: 'sprite' | 'gltf';
  kidSafe: boolean;
  sizeLabel: string;
  installed: boolean;
  hasAuthorUrl: boolean;
}

export type GalleryInstallResult = { ok: true; id: string; name: string } | { ok: false; cancelled?: boolean; error?: string };

/**
 * A gallery card's main button. Installing also puts the pet on the desk (pet-gallery-ipc.ts), so the pet that is
 * out now says so instead of a bare "Reinstall"; an installed pet that isn't out offers "Use". Reinstall stays as
 * its own small button on installed cards.
 */
export function galleryCardAction(installed: boolean, current: boolean): { label: string; kind: 'install' | 'use' | 'current' } {
  if (!installed) return { label: 'Install', kind: 'install' };
  return current ? { label: 'On your desk', kind: 'current' } : { label: 'Use', kind: 'use' };
}

/** The note after a successful install: where the pet went and how to swap back. */
export function galleryInstalledNote(name: string): { title: string; line: string } {
  return { title: `${name} is on your desk now`, line: 'Swap pets any time in Look & name.' };
}

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

export function packView(p: GalleryPack, installed: boolean): GalleryPackView {
  return {
    id: p.id,
    name: p.name,
    author: p.author,
    licence: p.licence,
    description: p.description,
    type: p.type,
    kidSafe: p.kidSafe,
    sizeLabel: formatBytes(p.size),
    installed,
    hasAuthorUrl: !!p.authorUrl,
  };
}

/** HTTP status → what the Den says. 404 (the repo or file is not there yet) is "coming soon", not an error. */
export function statusForHttp(status: number): GalleryStatus | null {
  if (status === 404) return { state: 'coming-soon' };
  if (status >= 200 && status < 300) return null;
  return { state: 'error', message: `The gallery did not answer (HTTP ${status}). Try again later.` };
}

/** window.perchGallery in the Den (src/preload/settings.ts). Every call is checked in main. */
export interface GalleryApi {
  /** the current state; never fetches */
  view(): Promise<GalleryStatus | null>;
  /** fetch the index (the user clicked Browse pets / Try again); kid-safe mode asks a grown-up first */
  browse(): Promise<GalleryStatus | null>;
  /** a data: URL for a listed pack's preview, or null */
  preview(id: string): Promise<string | null>;
  install(id: string): Promise<GalleryInstallResult>;
  openAuthor(id: string): Promise<void>;
  openRepo(): Promise<void>;
  /** "Import Shimeji…": pick a Shimeji-ee folder or .zip, convert it to a sprite pack and install it */
  importShimeji(): Promise<{ ok: boolean; cancelled?: boolean; id?: string; name?: string; error?: string }>;
  /** "Import a Codex pet" › Choose file…: a Codex pet folder, pet.json or .zip (src/main/codex-import.ts) */
  importCodexFile(): Promise<CodexImportReply>;
  /** "Import a Codex pet" › a link to a pet in awesome-codex-pet (or its slug) */
  importCodexLink(link: string): Promise<CodexImportReply>;
}

export type CodexImportReply =
  | { ok: true; id: string; name: string; author: string; licence: string }
  | { ok: false; cancelled?: boolean; error?: string };
