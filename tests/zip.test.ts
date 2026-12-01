import { describe, expect, it } from 'vitest';
import { deflateRawSync, inflateRawSync } from 'node:zlib';
import { commonZipRoot, isSafeZipPath, listZipEntries, readZipEntry } from '../src/shared/zip.js';

/** Tiny zip writer for tests (store or deflate). */
function makeZip(files: { name: string; data: Buffer; deflate?: boolean }[]): Buffer {
  const crcTable = new Uint32Array(256).map((_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc32 = (b: Buffer) => {
    let c = 0xffffffff;
    for (const x of b) c = crcTable[(c ^ x) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const f of files) {
    const name = Buffer.from(f.name, 'utf8');
    const method = f.deflate ? 8 : 0;
    const comp = f.deflate ? deflateRawSync(f.data) : f.data;
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0);
    lh.writeUInt16LE(20, 4);
    lh.writeUInt16LE(method, 8);
    lh.writeUInt32LE(crc32(f.data), 14);
    lh.writeUInt32LE(comp.length, 18);
    lh.writeUInt32LE(f.data.length, 22);
    lh.writeUInt16LE(name.length, 26);
    const local = Buffer.concat([lh, name, comp]);
    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0);
    ch.writeUInt16LE(method, 10);
    ch.writeUInt32LE(crc32(f.data), 16);
    ch.writeUInt32LE(comp.length, 20);
    ch.writeUInt32LE(f.data.length, 24);
    ch.writeUInt16LE(name.length, 28);
    ch.writeUInt32LE(offset, 42);
    centrals.push(Buffer.concat([ch, name]));
    locals.push(local);
    offset += local.length;
  }
  const cd = Buffer.concat(centrals);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(files.length, 8);
  eocd.writeUInt16LE(files.length, 10);
  eocd.writeUInt32LE(cd.length, 12);
  eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cd, eocd]);
}

const inflate = (d: Uint8Array) => new Uint8Array(inflateRawSync(d));

describe('zip reader', () => {
  it('lists and extracts stored and deflated entries', () => {
    const zip = makeZip([
      { name: 'my-pet/pet.json', data: Buffer.from('{"a":1}') },
      { name: 'my-pet/sheet.png', data: Buffer.alloc(5000, 7), deflate: true },
      { name: 'my-pet/', data: Buffer.alloc(0) },
    ]);
    const entries = listZipEntries(new Uint8Array(zip));
    expect(entries.map((e) => e.name)).toEqual(['my-pet/pet.json', 'my-pet/sheet.png', 'my-pet/']);
    expect(entries[2].isDirectory).toBe(true);
    expect(commonZipRoot(entries)).toBe('my-pet/');
    const json = readZipEntry(new Uint8Array(zip), entries[0], inflate);
    expect(Buffer.from(json).toString()).toBe('{"a":1}');
    const png = readZipEntry(new Uint8Array(zip), entries[1], inflate);
    expect(png.length).toBe(5000);
    expect(png[4999]).toBe(7);
  });

  it('commonZipRoot is empty for flat or mixed archives', () => {
    expect(commonZipRoot(listZipEntries(new Uint8Array(makeZip([{ name: 'pet.json', data: Buffer.from('{}') }]))))).toBe('');
    const mixed = makeZip([
      { name: 'a/pet.json', data: Buffer.from('{}') },
      { name: 'b/sheet.png', data: Buffer.from('x') },
    ]);
    expect(commonZipRoot(listZipEntries(new Uint8Array(mixed)))).toBe('');
  });

  it('rejects non-zip data', () => {
    expect(() => listZipEntries(new Uint8Array(100))).toThrow(/not a zip/);
  });

  it('isSafeZipPath blocks traversal and absolute paths', () => {
    expect(isSafeZipPath('pet.json')).toBe(true);
    expect(isSafeZipPath('folder/sheet.png')).toBe(true);
    expect(isSafeZipPath('../evil')).toBe(false);
    expect(isSafeZipPath('a/../../evil')).toBe(false);
    expect(isSafeZipPath('/etc/passwd')).toBe(false);
    expect(isSafeZipPath('C:\\x')).toBe(false);
    expect(isSafeZipPath('')).toBe(false);
  });
});

describe('review M2: zip limits', () => {
  it('passes the declared size to inflate as the output cap and rejects a mismatch', () => {
    const data = Buffer.alloc(4096, 7);
    const zip = makeZip([{ name: 'pet.json', data, deflate: true }]);
    const [e] = listZipEntries(new Uint8Array(zip));
    let capSeen = -1;
    const out = readZipEntry(new Uint8Array(zip), e, (d, maxOut) => {
      capSeen = maxOut;
      return new Uint8Array(inflateRawSync(d, { maxOutputLength: maxOut }));
    });
    expect(capSeen).toBe(4096);
    expect(out.length).toBe(4096);
    // a lying central directory (declares 1 KB, inflates to 4 KB): the capped inflate throws, nothing is allocated
    const lying = { ...e, size: 1024 };
    expect(() => readZipEntry(new Uint8Array(zip), lying, (d, maxOut) => new Uint8Array(inflateRawSync(d, { maxOutputLength: maxOut })))).toThrow();
  });
  it('rejects an entry whose data runs past the end of the archive', () => {
    const zip = makeZip([{ name: 'pet.json', data: Buffer.from('{}') }]);
    const [e] = listZipEntries(new Uint8Array(zip));
    expect(() => readZipEntry(new Uint8Array(zip), { ...e, compressedSize: zip.length + 10, size: zip.length + 10 }, (d) => d)).toThrow(/past the end/);
  });
});
