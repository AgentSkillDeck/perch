/**
 * "Import Shimeji…": turn a Shimeji-ee image set (a folder or .zip of shime1.png … shime46.png, optional
 * conf/actions.xml) into a Perch sprite pack, then install it through the normal importer (PackManager.importFrom),
 * so the result is validated like any other pack. The mapping and pixel work are pure (src/shared/shimeji.ts);
 * this file reads the files and uses Electron's nativeImage to decode the frames and encode the sheet.
 */
import { nativeImage } from 'electron';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { inflateRawSync } from 'node:zlib';
import { MAX_FRAME_SIZE } from '../shared/pet-format.js';
import {
  blitPixels,
  cellOffset,
  parseShimejiActions,
  pickShimejiSet,
  planShimejiSheet,
  shimejiManifest,
  shimejiPackId,
  shimejiPetName,
  type ShimejiAction,
} from '../shared/shimeji.js';
import { isSafeZipPath, listZipEntries, readZipEntry } from '../shared/zip.js';
import { PackError, type LoadedPack, type PackManager } from './packs.js';

/** One frame file. */
const MAX_FRAME_BYTES = 4 * 1024 * 1024;
/** Everything read from a folder or zip. */
const MAX_TOTAL_BYTES = 64 * 1024 * 1024;
/** Files looked at while walking a folder. */
const MAX_WALK_ENTRIES = 2000;
const MAX_DEPTH = 4;

type Reader = { paths: string[]; read(rel: string): Promise<Uint8Array> };

async function folderReader(root: string): Promise<Reader> {
  const paths: string[] = [];
  const walk = async (dir: string, rel: string, depth: number): Promise<void> => {
    if (depth > MAX_DEPTH || paths.length >= MAX_WALK_ENTRIES) return;
    const entries = await fs.readdir(dir, { withFileTypes: true }).catch(() => []);
    for (const e of entries) {
      if (paths.length >= MAX_WALK_ENTRIES) return;
      if (e.name.startsWith('.')) continue;
      const r = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) await walk(path.join(dir, e.name), r, depth + 1);
      else if (e.isFile() && /\.(png|xml)$/i.test(e.name)) paths.push(r);
    }
  };
  await walk(root, '', 0);
  return {
    paths,
    async read(rel) {
      const file = path.join(root, ...rel.split('/'));
      const st = await fs.stat(file);
      if (st.size > MAX_FRAME_BYTES) throw new PackError(`${rel} is too large.`);
      return new Uint8Array(await fs.readFile(file));
    },
  };
}

async function zipReader(zipPath: string): Promise<Reader> {
  const st = await fs.stat(zipPath);
  if (st.size > MAX_TOTAL_BYTES) throw new PackError('The zip is too large.');
  const buf = new Uint8Array(await fs.readFile(zipPath));
  let entries;
  try {
    entries = listZipEntries(buf);
  } catch (err) {
    const msg = (err as Error).message;
    throw new PackError(/too many entries/.test(msg) ? "This zip has too many files. Unzip it and pick one character's image folder." : `Could not read zip: ${msg}`);
  }
  const files = new Map(entries.filter((e) => !e.isDirectory && isSafeZipPath(e.name)).map((e) => [e.name, e]));
  return {
    paths: [...files.keys()],
    async read(rel) {
      const e = files.get(rel);
      if (!e) throw new PackError(`${rel} is missing.`);
      if (e.size > MAX_FRAME_BYTES) throw new PackError(`${rel} is too large.`);
      try {
        return readZipEntry(buf, e, (d, maxOut) => new Uint8Array(inflateRawSync(d, { maxOutputLength: Math.max(1, maxOut) })));
      } catch (err) {
        throw new PackError(`Could not extract ${rel}: ${(err as Error).message}`);
      }
    },
  };
}

interface Frame {
  w: number;
  h: number;
  /** 4 bytes per pixel, nativeImage's bitmap order (copied as is) */
  px: Uint8Array;
}

/** Convert and install. Throws PackError with a user-facing message. */
export async function importShimeji(packs: PackManager, sourcePath: string): Promise<LoadedPack> {
  const stat = await fs.stat(sourcePath).catch(() => null);
  if (!stat) throw new PackError(`"${sourcePath}" does not exist.`);
  if (!stat.isDirectory() && !sourcePath.toLowerCase().endsWith('.zip')) throw new PackError('Choose a folder or a .zip with the shime1.png … shime46.png images.');
  const reader = stat.isDirectory() ? await folderReader(sourcePath) : await zipReader(sourcePath);
  const picked = pickShimejiSet(reader.paths);
  if (!picked.ok) throw new PackError(picked.error);
  const { set } = picked;

  let actions: Map<string, ShimejiAction> | undefined;
  if (set.actionsXml) {
    try {
      actions = parseShimejiActions(new TextDecoder('utf-8').decode(await reader.read(set.actionsXml)));
    } catch {
      actions = undefined; // a broken actions.xml falls back to the standard numbering
    }
  }
  const plan = planShimejiSheet(set.frames.keys(), actions);
  if (!plan.ok) throw new PackError(plan.error);

  // decode each frame the plan uses, once
  const frames = new Map<string, Frame>();
  let total = 0;
  for (const name of new Set(plan.rows.flatMap((r) => r.images))) {
    const bytes = await reader.read(set.frames.get(name)!);
    total += bytes.byteLength;
    if (total > MAX_TOTAL_BYTES) throw new PackError('The image set is too large.');
    const img = nativeImage.createFromBuffer(Buffer.from(bytes));
    if (img.isEmpty()) throw new PackError(`${name} is not a valid PNG.`);
    const { width: w, height: h } = img.getSize();
    if (w < 1 || h < 1 || w > MAX_FRAME_SIZE || h > MAX_FRAME_SIZE) throw new PackError(`${name} is ${w}×${h}; frames must be at most ${MAX_FRAME_SIZE}×${MAX_FRAME_SIZE}.`);
    const px = new Uint8Array(img.toBitmap());
    if (px.byteLength !== w * h * 4) throw new PackError(`${name} could not be decoded.`);
    frames.set(name, { w, h, px });
  }
  const cellW = Math.max(8, ...[...frames.values()].map((f) => f.w));
  const cellH = Math.max(8, ...[...frames.values()].map((f) => f.h));
  const sheetW = cellW * plan.columns;
  const sheetH = cellH * plan.rows.length;
  const sheet = new Uint8Array(sheetW * sheetH * 4);
  plan.rows.forEach((row, r) => {
    row.images.forEach((name, c) => {
      const f = frames.get(name)!;
      const off = cellOffset(cellW, cellH, f.w, f.h);
      // Shimeji faces left; Perch draws pets facing right and mirrors them when they walk left
      blitPixels(sheet, sheetW, f.px, f.w, f.h, c * cellW + off.x, r * cellH + off.y, true);
    });
  });
  const png = nativeImage.createFromBitmap(Buffer.from(sheet.buffer, sheet.byteOffset, sheet.byteLength), { width: sheetW, height: sheetH }).toPNG();

  const label = set.dir ? set.dir.slice(set.dir.lastIndexOf('/') + 1) : path.basename(sourcePath);
  const usefulLabel = /^(img|images?|shimeji)$/i.test(label) ? path.basename(sourcePath) : label;
  const manifest = shimejiManifest({ id: shimejiPackId(usefulLabel), name: shimejiPetName(usefulLabel), frameWidth: cellW, frameHeight: cellH, rows: plan.rows });

  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'perch-shimeji-'));
  try {
    await fs.writeFile(path.join(tmp, 'pet.json'), JSON.stringify(manifest, null, 2), 'utf8');
    await fs.writeFile(path.join(tmp, 'sheet.png'), png);
    return await packs.importFrom(tmp);
  } finally {
    await fs.rm(tmp, { recursive: true, force: true }).catch(() => undefined);
  }
}
