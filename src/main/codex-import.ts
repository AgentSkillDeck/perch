/**
 * "Import a Codex pet" (Den › Gallery): a Codex pet folder or .zip, or a link to a pet in awesome-codex-pet, becomes a
 * Perch sprite pack (src/shared/codex-pet.ts) and goes through the normal importer (PackManager.importFrom), so the
 * result is validated like any other pack.
 *
 * Data only: two JSON files are parsed, the sprite sheet's header is checked and its bytes are copied unchanged.
 * Nothing from a pet is run. No electron import, so the whole flow is unit-tested (tests/codex-import.test.ts); the
 * IPC and the network session (the gallery's host allowlist) are in pet-gallery-ipc.ts.
 */
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { inflateRawSync } from 'node:zlib';
import {
  assessCodexLicence,
  checkCodexSheet,
  codexGalleryFileUrl,
  codexSlugFromInput,
  codexToPerchManifest,
  licenceFromFile,
  MAX_CODEX_JSON_BYTES,
  MAX_CODEX_SHEET_BYTES,
  MAX_LICENCE_FILE_BYTES,
  parseCodexPetJson,
  parseCodexSubmission,
  type CodexCredit,
} from '../shared/codex-pet.js';
import { commonZipRoot, isSafeZipPath, listZipEntries, readZipEntry } from '../shared/zip.js';
import { PackError } from './packs.js';
import { readCapped, TooLargeError, type FetchLike } from './pet-gallery.js';

/** A Codex pet zip: two small JSON files and a sheet; anything near this is not one. */
const MAX_ZIP_BYTES = 32 * 1024 * 1024;
const LICENCE_FILES = ['license', 'license.md', 'license.txt', 'licence', 'licence.md', 'licence.txt', 'copying'];

/** The files of a Codex pet, as read from disk or the gallery. Only these are ever looked at. */
export interface CodexFiles {
  petJson: Uint8Array;
  /** the sheet named by pet.json's spritesheetPath, if present */
  sheet(name: string): Promise<Uint8Array | null>;
  submission?: Uint8Array;
  licenceFile?: Uint8Array;
}

export interface CodexImportResult {
  id: string;
  name: string;
  author: string;
  licence: string;
}

export interface CodexImportDeps {
  /** PackManager.importFrom: installs a validated pack folder, replacing one with the same id */
  installFolder(dir: string): Promise<{ id: string; name: string }>;
  makeTempDir(): Promise<string>;
  /** the gallery's fetch (isolated session, host allowlist); only needed for links */
  fetch?: FetchLike;
  jsonTimeoutMs?: number;
  sheetTimeoutMs?: number;
}

const utf8 = (b: Uint8Array): string => new TextDecoder('utf-8').decode(b);

/** "Copyright (c) 2026 Flamur Maliqi" → "Flamur Maliqi" (for a pet whose only credit is its LICENSE file). */
export function authorFromLicence(text: string): string {
  const m = /^\s*Copyright\s+(?:\(c\)|©)?\s*(?:\d{4}(?:\s*[-–,]\s*\d{4})*\s+)?(.+?)\s*$/im.exec(text.slice(0, 4000));
  const who = m?.[1]?.replace(/\.$/, '').replace(/[\u0000-\u001f\u007f]/g, '').trim() ?? '';
  return who.length > 0 && who.length <= 64 && !/^the\b|^holders?\b|^owner\b|[<>\[\]{}]/i.test(who) ? who : '';
}

/** Validate, check the licence, write a Perch pack to a temp folder and install it. Throws PackError. */
export async function convertCodex(files: CodexFiles, deps: CodexImportDeps, galleryCredit?: CodexCredit): Promise<CodexImportResult> {
  if (files.petJson.byteLength > MAX_CODEX_JSON_BYTES) throw new PackError('pet.json is too large for a Codex pet.');
  const parsed = parseCodexPetJson(utf8(files.petJson));
  if (!parsed.ok) throw new PackError(parsed.error);
  const pet = parsed.value;

  // credit: the gallery's submission.json, else a licence in pet.json, else a LICENSE file next to it
  const credit: CodexCredit = galleryCredit ?? (files.submission ? parseCodexSubmission(utf8(files.submission)) : { author: '', licence: '' });
  if (!credit.licence) {
    try {
      const j = JSON.parse(utf8(files.petJson)) as Record<string, unknown>;
      const own = j.license ?? j.licence;
      if (typeof own === 'string') credit.licence = own;
      if (!credit.author && typeof j.author === 'string') credit.author = j.author.slice(0, 64);
    } catch {
      /* parseCodexPetJson already accepted it */
    }
  }
  if (files.licenceFile && files.licenceFile.byteLength <= MAX_LICENCE_FILE_BYTES) {
    const text = utf8(files.licenceFile);
    if (!credit.licence) credit.licence = licenceFromFile(text);
    if (!credit.author) credit.author = authorFromLicence(text);
  }
  const verdict = assessCodexLicence(credit.licence);
  if (!verdict.ok) throw new PackError(verdict.message);

  const sheet = await files.sheet(pet.spritesheetPath);
  if (!sheet) throw new PackError(`pet.json names "${pet.spritesheetPath}", but that file isn't with it.`);
  const check = checkCodexSheet(sheet, pet.version);
  if ('error' in check) throw new PackError(check.error);

  const sheetName = `spritesheet${check.ext}`;
  const manifest = codexToPerchManifest(pet, credit, verdict, sheetName);
  const tmp = await deps.makeTempDir();
  try {
    await fs.writeFile(path.join(tmp, 'pet.json'), JSON.stringify(manifest, null, 2), 'utf8');
    await fs.writeFile(path.join(tmp, sheetName), sheet);
    const installed = await deps.installFolder(tmp);
    return { id: installed.id, name: installed.name, author: String(manifest.author), licence: verdict.label };
  } finally {
    await fs.rm(tmp, { recursive: true, force: true }).catch(() => undefined);
  }
}

// ---------- from a file the user picked ----------

/** Read a Codex pet from a folder, its pet.json, or a .zip (top level, or inside a single top-level folder). */
export async function readCodexSource(sourcePath: string): Promise<CodexFiles> {
  const stat = await fs.stat(sourcePath).catch(() => null);
  if (!stat) throw new PackError(`"${sourcePath}" does not exist.`);
  if (stat.isDirectory()) return readCodexFolder(sourcePath);
  const lower = sourcePath.toLowerCase();
  if (lower.endsWith('.json')) return readCodexFolder(path.dirname(sourcePath));
  if (lower.endsWith('.zip')) return readCodexZip(sourcePath, stat.size);
  throw new PackError('Choose a Codex pet folder, its pet.json, or a .zip.');
}

async function readSmallFile(file: string, max: number): Promise<Uint8Array | null> {
  const st = await fs.lstat(file).catch(() => null);
  if (!st || !st.isFile()) return null; // no symlinks, no folders
  if (st.size > max) throw new PackError(`${path.basename(file)} is too large.`);
  return new Uint8Array(await fs.readFile(file));
}

async function readCodexFolder(dir: string): Promise<CodexFiles> {
  const names = await fs.readdir(dir).catch(() => [] as string[]);
  const byLower = new Map(names.map((n) => [n.toLowerCase(), n]));
  const petJson = await readSmallFile(path.join(dir, 'pet.json'), MAX_CODEX_JSON_BYTES);
  if (!petJson) throw new PackError('There is no pet.json there. Choose the Codex pet folder (pet.json and spritesheet.webp).');
  const sub = byLower.get('submission.json');
  const lic = LICENCE_FILES.map((n) => byLower.get(n)).find(Boolean);
  return {
    petJson,
    submission: sub ? ((await readSmallFile(path.join(dir, sub), MAX_CODEX_JSON_BYTES)) ?? undefined) : undefined,
    licenceFile: lic ? ((await readSmallFile(path.join(dir, lic), MAX_LICENCE_FILE_BYTES)) ?? undefined) : undefined,
    sheet: async (name) => (names.includes(name) ? readSmallFile(path.join(dir, name), MAX_CODEX_SHEET_BYTES) : null),
  };
}

async function readCodexZip(zipPath: string, size: number): Promise<CodexFiles> {
  if (size > MAX_ZIP_BYTES) throw new PackError(`The zip is too large for a Codex pet (max ${MAX_ZIP_BYTES / 1024 / 1024} MB).`);
  const buf = new Uint8Array(await fs.readFile(zipPath));
  let entries;
  try {
    entries = listZipEntries(buf);
  } catch (err) {
    throw new PackError(`Could not read the zip: ${(err as Error).message}`);
  }
  const usable = entries.filter((e) => !e.isDirectory && isSafeZipPath(e.name) && !e.name.startsWith('__MACOSX/'));
  const root = commonZipRoot(usable);
  const top = new Map<string, (typeof usable)[number]>();
  for (const e of usable) {
    if (!e.name.startsWith(root)) continue;
    const rel = e.name.slice(root.length);
    if (!rel.includes('/') && !rel.includes('\\')) top.set(rel, e);
  }
  const read = (rel: string, max: number): Uint8Array | null => {
    const e = top.get(rel);
    if (!e) return null;
    if (e.size > max) throw new PackError(`${rel} is too large.`);
    try {
      return readZipEntry(buf, e, (d, maxOut) => new Uint8Array(inflateRawSync(d, { maxOutputLength: Math.max(1, maxOut) })));
    } catch (err) {
      throw new PackError(`Could not extract ${rel}: ${(err as Error).message}`);
    }
  };
  const petJson = read('pet.json', MAX_CODEX_JSON_BYTES);
  if (!petJson) throw new PackError('The zip has no pet.json at its top level (or inside a single top-level folder).');
  const lic = [...top.keys()].find((k) => LICENCE_FILES.includes(k.toLowerCase()));
  return {
    petJson,
    submission: read('submission.json', MAX_CODEX_JSON_BYTES) ?? undefined,
    licenceFile: lic ? (read(lic, MAX_LICENCE_FILE_BYTES) ?? undefined) : undefined,
    sheet: async (name) => read(name, MAX_CODEX_SHEET_BYTES),
  };
}

export async function importCodexFromPath(sourcePath: string, deps: CodexImportDeps): Promise<CodexImportResult> {
  return convertCodex(await readCodexSource(sourcePath), deps);
}

// ---------- from a link to awesome-codex-pet ----------

async function fetchCapped(fetchFn: FetchLike, url: string, max: number, timeoutMs: number): Promise<{ status: number; bytes?: Uint8Array }> {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const res = await fetchFn(url, { signal: ctl.signal });
    if (!res.ok) return { status: res.status };
    return { status: res.status, bytes: await readCapped(res, max) };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * A link (or slug) → the pet's slug → three files from raw.githubusercontent.com. The licence is checked before the
 * sheet is downloaded, so a pet Perch won't copy costs two tiny requests.
 */
export async function importCodexFromLink(input: unknown, deps: CodexImportDeps): Promise<CodexImportResult> {
  const slug = codexSlugFromInput(input);
  if (!slug) throw new PackError("That doesn't look like a pet from awesome-codex-pet. Paste a link like codexpet.top/pets/pixel-duck--flamurmaliqi.");
  if (!deps.fetch) throw new PackError('Links are not available here.');
  const fetchFn = deps.fetch;
  const jsonMs = deps.jsonTimeoutMs ?? 15_000;
  const get = async (file: string, max: number, ms: number): Promise<Uint8Array | null> => {
    let r;
    try {
      r = await fetchCapped(fetchFn, codexGalleryFileUrl(slug, file), max, ms);
    } catch (err) {
      if (err instanceof TooLargeError) throw new PackError(`${file} is too large for a Codex pet.`);
      throw new PackError("Couldn't reach GitHub. Check your connection and try again.");
    }
    if (r.status === 404) return null;
    if (!r.bytes) throw new PackError(`GitHub didn't send ${file} (HTTP ${r.status}). Try again later.`);
    return r.bytes;
  };
  const petJson = await get('pet.json', MAX_CODEX_JSON_BYTES, jsonMs);
  if (!petJson) throw new PackError(`There's no pet called "${slug}" in awesome-codex-pet. Check the link.`);
  const submission = await get('submission.json', MAX_CODEX_JSON_BYTES, jsonMs);
  const credit = submission ? parseCodexSubmission(utf8(submission)) : { author: '', licence: '' };
  // refuse early (before the big download) when the licence won't do
  const verdict = assessCodexLicence(credit.licence);
  if (!verdict.ok) {
    if (verdict.reason === 'missing' || verdict.reason === 'unknown') {
      throw new PackError("The gallery doesn't say what licence this pet is under, so Perch won't copy it. Ask its maker if you'd like it.");
    }
    throw new PackError(verdict.message);
  }
  const files: CodexFiles = {
    petJson,
    submission: submission ?? undefined,
    sheet: (name) => get(name, MAX_CODEX_SHEET_BYTES, deps.sheetTimeoutMs ?? 120_000),
  };
  return convertCodex(files, deps, credit);
}
