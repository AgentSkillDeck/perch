import { app, protocol } from 'electron';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { existsSync } from 'node:fs';
import { inflateRawSync } from 'node:zlib';
import {
  checkSheetFits,
  MAX_SHEET_BYTES,
  PACK_FILE_EXTENSIONS,
  readPngSize,
  readWebpSize,
  validateManifest,
  type PetManifest,
} from '../shared/pet-format.js';
import { commonZipRoot, isSafeZipPath, listZipEntries, readZipEntry } from '../shared/zip.js';
import { PET_SCHEME, type PackInfo } from '../shared/ipc.js';

export interface LoadedPack {
  manifest: PetManifest;
  dir: string;
  builtIn: boolean;
}

const MIME: Record<string, string> = {
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.json': 'application/json',
  '.glb': 'model/gltf-binary',
  '.gltf': 'model/gltf+json',
  '.bin': 'application/octet-stream',
};

export class PackError extends Error {}

/**
 * Finds, validates, imports and serves pet packs.
 * Built-in packs live in resources/pets (read-only); user packs in userData/pets.
 */
export class PackManager {
  private packs = new Map<string, LoadedPack>();
  readonly builtInDir: string;
  readonly userDir: string;

  /** rendered portraits for the Settings pet cards (scripts/copy-portraits.ts) */
  readonly portraitsDir: string;

  constructor() {
    this.builtInDir = app.isPackaged
      ? path.join(process.resourcesPath, 'pets')
      : path.join(app.getAppPath(), 'resources', 'pets');
    this.portraitsDir = app.isPackaged ? path.join(process.resourcesPath, 'portraits') : path.join(app.getAppPath(), 'resources', 'portraits');
    this.userDir = path.join(app.getPath('userData'), 'pets');
  }

  /** perch-pet://portrait/<species>.png when a rendered portrait exists for the pack's species, else ''. */
  portraitUrl(pack: LoadedPack): string {
    const m = pack.manifest;
    const species = m.type === 'procedural' ? (m.model ?? m.id) : m.id;
    if (!/^[a-z][a-z0-9_-]*$/.test(species)) return '';
    return existsSync(path.join(this.portraitsDir, `${species}.png`)) ? `${PET_SCHEME}://portrait/${species}.png` : '';
  }

  /** The rendered portrait file for the pack's species, or null (the Scrapbook's year card draws it). */
  portraitFile(pack: LoadedPack): string | null {
    const m = pack.manifest;
    const species = m.type === 'procedural' ? (m.model ?? m.id) : m.id;
    if (!/^[a-z][a-z0-9_-]*$/.test(species)) return null;
    const f = path.join(this.portraitsDir, `${species}.png`);
    return existsSync(f) ? f : null;
  }

  /** Call after app.whenReady(). Serves perch-pet://<id>/<file>, path-traversal safe. */
  registerProtocol(): void {
    protocol.handle(PET_SCHEME, async (request) => {
      try {
        const url = new URL(request.url);
        const id = url.hostname;
        if (id === 'portrait') {
          const name = decodeURIComponent(url.pathname).replace(/^\/+/, '');
          if (!/^[a-z][a-z0-9_-]*\.png$/.test(name)) return new Response('forbidden', { status: 403 });
          const data = await fs.readFile(path.join(this.portraitsDir, name));
          return new Response(data, { status: 200, headers: { 'content-type': 'image/png', 'cache-control': 'max-age=3600', 'access-control-allow-origin': '*' } });
        }
        const pack = this.packs.get(id);
        if (!pack) return new Response('unknown pet', { status: 404 });
        const rel = decodeURIComponent(url.pathname).replace(/^\/+/, '');
        const file = safeJoin(pack.dir, rel);
        if (!file) return new Response('forbidden', { status: 403 });
        const ext = path.extname(file).toLowerCase();
        if (!PACK_FILE_EXTENSIONS.includes(ext)) return new Response('forbidden', { status: 403 });
        const data = await fs.readFile(file);
        return new Response(data, {
          status: 200,
          headers: { 'content-type': MIME[ext] ?? 'application/octet-stream', 'cache-control': 'no-cache', 'access-control-allow-origin': '*' },
        });
      } catch {
        return new Response('not found', { status: 404 });
      }
    });
  }

  async scan(): Promise<void> {
    const found = new Map<string, LoadedPack>();
    for (const [dir, builtIn] of [
      [this.builtInDir, true],
      [this.userDir, false],
    ] as const) {
      let names: string[] = [];
      try {
        names = (await fs.readdir(dir, { withFileTypes: true })).filter((d) => d.isDirectory()).map((d) => d.name);
      } catch {
        continue;
      }
      for (const name of names) {
        const packDir = path.join(dir, name);
        try {
          const manifest = await readManifest(packDir);
          // built-ins are scanned first: a user pack never shadows one, the same rule import applies (review L7)
          if (found.has(manifest.id)) {
            console.warn(`[perch] duplicate pet id "${manifest.id}" in ${packDir}; ignoring`);
            continue;
          }
          found.set(manifest.id, { manifest, dir: packDir, builtIn });
        } catch (err) {
          console.warn(`[perch] skipping pet pack ${packDir}: ${(err as Error).message}`);
        }
      }
    }
    this.packs = found;
  }

  list(): LoadedPack[] {
    return [...this.packs.values()].sort((a, b) => Number(b.builtIn) - Number(a.builtIn) || a.manifest.name.localeCompare(b.manifest.name));
  }

  get(id: string): LoadedPack | undefined {
    return this.packs.get(id);
  }

  /** The requested pack, or the first available one. */
  resolve(id: string): LoadedPack {
    const p = this.packs.get(id) ?? this.packs.get('cat') ?? this.list()[0];
    if (!p) throw new PackError('No pet packs found. Reinstall Perch or import a pet.');
    return p;
  }

  info(pack: LoadedPack): PackInfo {
    return {
      manifest: pack.manifest,
      sheetUrl: pack.manifest.sheet ? `${PET_SCHEME}://${pack.manifest.id}/${encodeURIComponent(pack.manifest.sheet)}` : '',
      modelUrl:
        pack.manifest.type === 'gltf' && pack.manifest.model
          ? `${PET_SCHEME}://${pack.manifest.id}/${encodeURIComponent(pack.manifest.model)}`
          : '',
      builtIn: pack.builtIn,
      portraitUrl: this.portraitUrl(pack),
    };
  }

  /**
   * Import a pack from a folder or a .zip. Returns the installed pack. Throws PackError with a user-facing message.
   * `expectId` (the gallery): refuse, before anything is written, a pet.json whose id is not the one the index named.
   */
  async importFrom(sourcePath: string, opts: { expectId?: string } = {}): Promise<LoadedPack> {
    const stat = await fs.stat(sourcePath).catch(() => null);
    if (!stat) throw new PackError(`"${sourcePath}" does not exist.`);
    const files = stat.isDirectory() ? await readFolderPack(sourcePath) : await readZipPack(sourcePath);
    const manifest = parseAndValidate(files);
    if (opts.expectId !== undefined && manifest.id !== opts.expectId) {
      throw new PackError(`The pack's pet.json id is "${manifest.id}", not "${opts.expectId}" as the gallery says, so it was not installed.`);
    }
    if (manifest.type === 'sprite') {
      const sheet = manifest.sheet ?? '';
      const sheetBytes = files.get(sheet);
      if (!sheetBytes) throw new PackError(`pet.json names sheet "${sheet}" but that file is not in the pack.`);
      if (sheetBytes.length > MAX_SHEET_BYTES) throw new PackError(`The sprite sheet is too large (max ${MAX_SHEET_BYTES / 1024 / 1024} MB).`);
      const isPng = sheet.toLowerCase().endsWith('.png');
      const size = isPng ? readPngSize(sheetBytes) : readWebpSize(sheetBytes);
      if (!size) throw new PackError(`"${sheet}" is not a valid ${isPng ? 'PNG' : 'WebP'} file.`);
      const fit = checkSheetFits(manifest, size.width, size.height);
      if (fit.length) throw new PackError(`The sprite sheet does not match pet.json:\n• ${fit.join('\n• ')}`);
    } else if (manifest.type === 'gltf') {
      const model = manifest.model ?? '';
      if (!files.has(model)) throw new PackError(`pet.json names model "${model}" but that file is not in the pack.`);
    }
    const existing = this.packs.get(manifest.id);
    if (existing?.builtIn) {
      throw new PackError(`"${manifest.id}" is the id of a built-in pet. Change "id" in pet.json and import again.`);
    }
    const dest = path.join(this.userDir, manifest.id);
    const tmp = `${dest}.importing`;
    await fs.rm(tmp, { recursive: true, force: true });
    await fs.mkdir(tmp, { recursive: true });
    await fs.writeFile(path.join(tmp, 'pet.json'), JSON.stringify(manifest, null, 2), 'utf8');
    // Copy every allowed file (sheet, model, textures, .bin buffers).
    for (const [name, bytes] of files) {
      if (name === 'pet.json') continue;
      await fs.writeFile(path.join(tmp, name), bytes);
    }
    await fs.rm(dest, { recursive: true, force: true });
    await fs.rename(tmp, dest);
    const loaded: LoadedPack = { manifest, dir: dest, builtIn: false };
    this.packs.set(manifest.id, loaded);
    return loaded;
  }

  async remove(id: string): Promise<void> {
    const p = this.packs.get(id);
    if (!p) return;
    if (p.builtIn) throw new PackError('Built-in pets cannot be removed.');
    // Belt and braces: only delete inside the user pets folder.
    if (!isInside(this.userDir, p.dir)) throw new PackError('Refusing to delete outside the pets folder.');
    await fs.rm(p.dir, { recursive: true, force: true });
    this.packs.delete(id);
  }

  async ensureUserDir(): Promise<void> {
    await fs.mkdir(this.userDir, { recursive: true });
  }
}

// ---------- helpers ----------

function isInside(root: string, file: string): boolean {
  const rel = path.relative(root, file);
  return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel);
}

/** Join and verify the result stays inside `root`. Returns null for traversal attempts. */
export function safeJoin(root: string, rel: string): string | null {
  if (rel.includes('\0')) return null;
  const resolvedRoot = path.resolve(root);
  const file = path.resolve(resolvedRoot, rel);
  return isInside(resolvedRoot, file) ? file : null;
}

async function readManifest(packDir: string): Promise<PetManifest> {
  const text = await fs.readFile(path.join(packDir, 'pet.json'), 'utf8');
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    throw new PackError('pet.json is not valid JSON');
  }
  const v = validateManifest(json);
  if (!v.ok) throw new PackError(v.errors.join('; '));
  const needed = v.manifest.type === 'sprite' ? v.manifest.sheet : v.manifest.type === 'gltf' ? v.manifest.model : undefined;
  if (needed) await fs.access(path.join(packDir, needed));
  return v.manifest;
}

type PackFiles = Map<string, Uint8Array>;

async function readFolderPack(dir: string): Promise<PackFiles> {
  const files: PackFiles = new Map();
  const entries = await fs.readdir(dir, { withFileTypes: true });
  let total = 0;
  for (const e of entries) {
    if (!e.isFile()) continue;
    const ext = path.extname(e.name).toLowerCase();
    if (!PACK_FILE_EXTENSIONS.includes(ext)) continue;
    const st = await fs.stat(path.join(dir, e.name));
    if (st.size > MAX_SHEET_BYTES) continue;
    total += st.size;
    if (total > MAX_PACK_BYTES) throw new PackError(`The pack is too large (max ${MAX_PACK_BYTES / 1024 / 1024} MB).`);
    files.set(e.name, new Uint8Array(await fs.readFile(path.join(dir, e.name))));
  }
  if (!files.has('pet.json')) {
    throw new PackError(`No pet.json in "${dir}". Choose the folder that contains pet.json.`);
  }
  return files;
}

/** Whole-pack cap (zip file on disk, and the extracted bytes of a zip or a folder) (review M2). */
export const MAX_PACK_BYTES = 64 * 1024 * 1024;

async function readZipPack(zipPath: string): Promise<PackFiles> {
  if (!zipPath.toLowerCase().endsWith('.zip')) throw new PackError('Choose a folder or a .zip file that contains pet.json.');
  const st = await fs.stat(zipPath);
  if (st.size > MAX_PACK_BYTES) throw new PackError(`The pack is too large (max ${MAX_PACK_BYTES / 1024 / 1024} MB).`);
  const buf = new Uint8Array(await fs.readFile(zipPath));
  let total = 0;
  let entries;
  try {
    entries = listZipEntries(buf);
  } catch (err) {
    throw new PackError(`Could not read zip: ${(err as Error).message}`);
  }
  const root = commonZipRoot(entries);
  const files: PackFiles = new Map();
  for (const e of entries) {
    if (e.isDirectory || !isSafeZipPath(e.name) || e.name.startsWith('__MACOSX/')) continue;
    if (!e.name.startsWith(root)) continue;
    const rel = e.name.slice(root.length);
    if (rel.includes('/') || rel.includes('\\')) continue; // only top-level files of the pack
    const ext = path.extname(rel).toLowerCase();
    if (!PACK_FILE_EXTENSIONS.includes(ext)) continue;
    if (e.size > MAX_SHEET_BYTES) continue;
    total += e.size;
    if (total > MAX_PACK_BYTES) throw new PackError(`The pack is too large (max ${MAX_PACK_BYTES / 1024 / 1024} MB).`);
    try {
      files.set(rel, readZipEntry(buf, e, (d, maxOut) => new Uint8Array(inflateRawSync(d, { maxOutputLength: Math.max(1, maxOut) }))));
    } catch (err) {
      throw new PackError(`Could not extract ${rel}: ${(err as Error).message}`);
    }
  }
  if (!files.has('pet.json')) throw new PackError('The zip has no pet.json at its top level (or inside a single top-level folder).');
  return files;
}

function parseAndValidate(files: PackFiles): PetManifest {
  const text = new TextDecoder('utf-8').decode(files.get('pet.json')!);
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    throw new PackError('pet.json is not valid JSON.');
  }
  const v = validateManifest(json);
  if (!v.ok) throw new PackError(`pet.json has problems:\n• ${v.errors.join('\n• ')}`);
  return v.manifest;
}
