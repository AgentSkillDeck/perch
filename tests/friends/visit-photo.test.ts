import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { bytesToBase64, CARD_KIND, jpegSize, parseCard, photoBytes, PHOTO_MAX_BYTES, validPhoto } from '../../src/shared/friends/card.js';
import { roundBitmap } from '../../src/shared/friends/round-photo.js';

/** A minimal JPEG header (SOI, APP0, SOF0 with the given size, EOI); enough for the header checks. */
function fakeJpeg(width: number, height: number, pad = 0): Uint8Array {
  const app0 = [0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00];
  const sof0 = [0xff, 0xc0, 0x00, 0x11, 0x08, height >> 8, height & 0xff, width >> 8, width & 0xff, 0x03, 0x01, 0x22, 0x00, 0x02, 0x11, 0x01, 0x03, 0x11, 0x01];
  return new Uint8Array([0xff, 0xd8, ...app0, ...sof0, ...new Array(pad).fill(0), 0xff, 0xd9]);
}

function fakePng(width: number, height: number): Uint8Array {
  const b = new Uint8Array(33);
  b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
  const dv = new DataView(b.buffer);
  dv.setUint32(8, 13);
  b.set([0x49, 0x48, 0x44, 0x52], 12);
  dv.setUint32(16, width);
  dv.setUint32(20, height);
  return b;
}

const b64 = (b: Uint8Array) => bytesToBase64(b);
const card = (photo: unknown) => JSON.stringify({ kind: CARD_KIND, version: 1, species: 'cat', color: null, name: 'Sock', bio: '', accessories: [], portrait: null, photo });

describe('a card photo the receiver sees: validation', () => {
  it('reads the size from a JPEG header', () => {
    expect(jpegSize(fakeJpeg(384, 512))).toEqual({ width: 384, height: 512 });
    expect(jpegSize(new Uint8Array([0xff, 0xd8, 0xff, 0xd9, 0, 0, 0, 0, 0, 0, 0]))).toBeNull();
  });

  it('takes a JPEG or PNG as plain base64 or as a data: URL', () => {
    for (const bytes of [fakeJpeg(384, 512), fakePng(300, 300)]) {
      expect(photoBytes(b64(bytes))).toEqual(bytes);
      const mime = bytes[0] === 0xff ? 'jpeg' : 'png';
      expect(photoBytes(`data:image/${mime};base64,${b64(bytes)}`)).toEqual(bytes);
    }
    // the card keeps plain base64 whichever way it came
    expect(validPhoto(`data:image/jpeg;base64,${b64(fakeJpeg(10, 10))}`)).toBe(b64(fakeJpeg(10, 10)));
  });

  it('never a link, never another kind of file, never garbage', () => {
    for (const v of [
      'https://example.com/cat.jpg',
      'http://127.0.0.1/x.png',
      'file:///etc/passwd',
      `data:image/svg+xml;base64,${b64(new TextEncoder().encode('<svg/>'))}`,
      `data:text/html;base64,${b64(fakeJpeg(10, 10))}`,
      `data:image/gif;base64,${b64(new TextEncoder().encode('GIF89a'))}`,
      b64(new TextEncoder().encode('just some text, not a photo')),
      '%%%not base64%%%',
      '',
      null,
      42,
      { src: 'x' },
    ]) expect(photoBytes(v), String(v).slice(0, 40)).toBeNull();
  });

  it('caps the file size and the pixel size (no decompression bombs: checked from the header, before decoding)', () => {
    expect(photoBytes(b64(fakeJpeg(100, 100, PHOTO_MAX_BYTES)))).toBeNull();
    expect(photoBytes(b64(fakeJpeg(20000, 20000)))).toBeNull();
    expect(photoBytes(b64(fakePng(20000, 20000)))).toBeNull();
    expect(photoBytes(b64(fakeJpeg(2048, 1536)))).not.toBeNull();
  });

  it('a card with a broken photo still opens, without the photo', () => {
    const ok = parseCard(card(b64(fakeJpeg(384, 512))), { kidMode: false });
    expect(ok.ok && ok.card.photo).toBe(b64(fakeJpeg(384, 512)));
    for (const bad of ['https://example.com/cat.jpg', b64(fakePng(20000, 20000)), 'xyz']) {
      const r = parseCard(card(bad), { kidMode: false });
      expect(r.ok).toBe(true);
      if (!r.ok) continue;
      expect(r.card.photo).toBeUndefined();
      expect(r.dropped).toContain('photo');
    }
  });
});

describe('a card photo the receiver sees: small and round in the visit prompt', () => {
  it('clears the corners, keeps the middle, softens the edge', () => {
    const side = 32;
    const buf = roundBitmap(new Uint8Array(side * side * 4).fill(255), side);
    const a = (x: number, y: number) => buf[(y * side + x) * 4 + 3];
    expect(a(0, 0)).toBe(0);
    expect(a(side - 1, side - 1)).toBe(0);
    expect(a(16, 16)).toBe(255);
    expect(a(16, 1)).toBe(255);
    const edge = [...Array(side).keys()].map((x) => a(x, 3)).filter((v) => v > 0 && v < 255);
    expect(edge.length).toBeGreaterThan(0);
    // colour goes with alpha (premultiplied bitmaps stay valid)
    expect(buf[0]).toBe(0);
  });

  it('leaves a bitmap of the wrong length alone', () => {
    const buf = new Uint8Array(10).fill(7);
    expect(roundBitmap(buf, 32)).toEqual(new Uint8Array(10).fill(7));
  });

  it('the visit prompt uses the photo first, the portrait otherwise, and the photo only from the card itself', () => {
    const src = readFileSync(join(__dirname, '..', '..', 'src/main/friends.ts'), 'utf8');
    const visit = src.slice(src.indexOf('const importText'), src.indexOf('const importFile'));
    expect(visit).toMatch(/let icon = photoIcon\(card\);[\s\S]*!icon && card\.portrait/);
    const fn = src.slice(src.indexOf('export function photoIcon'), src.indexOf('export function registerFriends'));
    expect(fn).toContain('photoBytes(card.photo)');
    expect(fn).not.toMatch(/fetch\(|net\.|https?:|createFromPath|createFromDataURL/);
  });
});
