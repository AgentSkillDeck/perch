/**
 * Photos Chromium and Electron's nativeImage can't decode (HEIC from an iPhone, TIFF): macOS converts them with
 * `sips`, which ships with every Mac and decodes whatever Image I/O can. The result is a JPEG no larger than
 * `maxSide`, with the photo's orientation kept as an EXIF tag (the Den applies it). Local files only.
 */
import { execFile } from 'node:child_process';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const SIPS = '/usr/bin/sips';

function sips(args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(SIPS, args, { timeout: 20_000 }, (err, stdout) => (err ? reject(err) : resolve(String(stdout))));
  });
}

/** JPEG bytes of `file` at ≤ maxSide px, or null when this OS can't convert it (or it isn't a photo). */
export async function convertToJpeg(file: string, maxSide = 1600, platform: NodeJS.Platform = process.platform): Promise<Buffer | null> {
  if (platform !== 'darwin') return null;
  let dir: string | null = null;
  try {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'perch-photo-'));
    const out = path.join(dir, 'photo.jpg');
    // -Z also enlarges, so only pass it for a photo bigger than maxSide
    const info = await sips(['-g', 'pixelWidth', '-g', 'pixelHeight', file]);
    const side = Math.max(...[...info.matchAll(/pixel(?:Width|Height):\s*(\d+)/g)].map((m) => Number(m[1])), 0);
    if (!side) return null;
    await sips(['-s', 'format', 'jpeg', '-s', 'formatOptions', '90', ...(side > maxSide ? ['-Z', String(maxSide)] : []), file, '--out', out]);
    const bytes = await fs.readFile(out);
    return bytes.length > 2 && bytes[0] === 0xff && bytes[1] === 0xd8 ? bytes : null;
  } catch {
    return null;
  } finally {
    if (dir) await fs.rm(dir, { recursive: true, force: true }).catch(() => undefined);
  }
}
