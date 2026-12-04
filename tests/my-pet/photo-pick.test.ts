import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { convertToJpeg } from '../../src/main/photo-convert.js';

const ROOT = join(__dirname, '..', '..');
const read = (p: string) => readFileSync(join(ROOT, p), 'utf8');
const mac = process.platform === 'darwin' && existsSync('/usr/bin/sips');
const tmp = mkdtempSync(join(os.tmpdir(), 'perch-photo-test-'));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

/** width and height from a baseline/progressive JPEG's SOF marker */
function jpegSize(b: Buffer): { w: number; h: number } {
  let i = 2;
  while (i < b.length) {
    const marker = b[i + 1];
    const len = b.readUInt16BE(i + 2);
    if (marker >= 0xc0 && marker <= 0xc3) return { h: b.readUInt16BE(i + 5), w: b.readUInt16BE(i + 7) };
    i += 2 + len;
  }
  return { w: 0, h: 0 };
}

function sips(...args: string[]): void {
  execFileSync('/usr/bin/sips', args, { stdio: 'ignore' });
}

describe('Make one like my pet: photos Chromium cannot decode', () => {
  it.runIf(mac)('a HEIC photo comes back as a JPEG, shrunk to the longest side asked for', async () => {
    const heic = join(tmp, 'big.heic');
    sips('-s', 'format', 'heic', join(ROOT, 'assets/brand/icon-1024.png'), '--out', heic);
    const out = await convertToJpeg(heic, 600);
    expect(out).not.toBeNull();
    expect(out![0]).toBe(0xff);
    expect(out![1]).toBe(0xd8);
    expect(jpegSize(out!)).toEqual({ w: 600, h: 600 });
  });

  it.runIf(mac)('a small HEIC is not enlarged', async () => {
    const small = join(tmp, 'small.png');
    sips('-z', '40', '60', join(ROOT, 'assets/brand/icon-1024.png'), '--out', small);
    const heic = join(tmp, 'small.heic');
    sips('-s', 'format', 'heic', small, '--out', heic);
    const out = await convertToJpeg(heic, 1600);
    expect(jpegSize(out!)).toEqual({ w: 60, h: 40 });
  });

  it.runIf(mac)('a TIFF converts too', async () => {
    const tiff = join(tmp, 'p.tiff');
    sips('-s', 'format', 'tiff', join(ROOT, 'assets/brand/icon-1024.png'), '--out', tiff);
    expect(jpegSize((await convertToJpeg(tiff, 1600))!)).toEqual({ w: 1024, h: 1024 });
  });

  it('a file that is not a photo, or another OS, gives null (the picker then says it cannot read it)', async () => {
    const txt = join(tmp, 'note.heic');
    writeFileSync(txt, 'not a photo');
    expect(await convertToJpeg(txt, 1600)).toBeNull();
    expect(await convertToJpeg(join(tmp, 'missing.heic'), 1600)).toBeNull();
    expect(await convertToJpeg(join(ROOT, 'assets/brand/icon-1024.png'), 1600, 'win32')).toBeNull();
  });

  it('main converts HEIC/TIFF before falling back to nativeImage (which returns an empty image for them)', () => {
    const main = read('src/main/my-pet.ts');
    const conv = main.indexOf('await convertToJpeg(file');
    const fallback = main.indexOf('nativeImage.createFromPath(file)');
    expect(conv).toBeGreaterThan(0);
    expect(conv).toBeLessThan(fallback);
  });
});
