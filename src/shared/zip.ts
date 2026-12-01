/**
 * Minimal, dependency-free ZIP reader (store + deflate). Enough for pet packs.
 * Pure TS apart from the inflate function you pass in (node:zlib inflateRawSync).
 */

export interface ZipEntry {
  name: string;
  compressedSize: number;
  size: number;
  method: number;
  localHeaderOffset: number;
  isDirectory: boolean;
}

/** `maxOut` is the declared uncompressed size: never produce more than that. */
export type InflateRaw = (data: Uint8Array, maxOut: number) => Uint8Array;

const SIG_EOCD = 0x06054b50;
const SIG_CENTRAL = 0x02014b50;
const SIG_LOCAL = 0x04034b50;

export const ZIP_MAX_ENTRIES = 200;
export const ZIP_MAX_ENTRY_BYTES = 32 * 1024 * 1024;

export function listZipEntries(buf: Uint8Array): ZipEntry[] {
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  // Find End Of Central Directory (scan backwards; comment can be up to 65535 bytes).
  let eocd = -1;
  const minPos = Math.max(0, buf.length - 22 - 65535);
  for (let i = buf.length - 22; i >= minPos; i--) {
    if (dv.getUint32(i, true) === SIG_EOCD) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error('not a zip file (no end-of-central-directory record)');
  const count = dv.getUint16(eocd + 10, true);
  const cdOffset = dv.getUint32(eocd + 16, true);
  if (count > ZIP_MAX_ENTRIES) throw new Error(`zip has too many entries (${count} > ${ZIP_MAX_ENTRIES})`);

  const entries: ZipEntry[] = [];
  let p = cdOffset;
  const decoder = new TextDecoder('utf-8');
  for (let i = 0; i < count; i++) {
    if (p + 46 > buf.length || dv.getUint32(p, true) !== SIG_CENTRAL) throw new Error('corrupt zip central directory');
    const method = dv.getUint16(p + 10, true);
    const compressedSize = dv.getUint32(p + 20, true);
    const size = dv.getUint32(p + 24, true);
    const nameLen = dv.getUint16(p + 28, true);
    const extraLen = dv.getUint16(p + 30, true);
    const commentLen = dv.getUint16(p + 32, true);
    const localHeaderOffset = dv.getUint32(p + 42, true);
    const name = decoder.decode(buf.subarray(p + 46, p + 46 + nameLen));
    entries.push({
      name,
      compressedSize,
      size,
      method,
      localHeaderOffset,
      isDirectory: name.endsWith('/'),
    });
    p += 46 + nameLen + extraLen + commentLen;
  }
  return entries;
}

export function readZipEntry(buf: Uint8Array, entry: ZipEntry, inflateRaw: InflateRaw): Uint8Array {
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const p = entry.localHeaderOffset;
  if (p + 30 > buf.length || dv.getUint32(p, true) !== SIG_LOCAL) throw new Error(`corrupt zip local header for ${entry.name}`);
  const nameLen = dv.getUint16(p + 26, true);
  const extraLen = dv.getUint16(p + 28, true);
  const start = p + 30 + nameLen + extraLen;
  if (entry.size > ZIP_MAX_ENTRY_BYTES) throw new Error(`${entry.name} is too large (${entry.size} bytes)`);
  if (start + entry.compressedSize > buf.length) throw new Error(`${entry.name}: data runs past the end of the archive`);
  const data = buf.subarray(start, start + entry.compressedSize);
  if (entry.method === 0) {
    if (data.length !== entry.size) throw new Error(`${entry.name}: size mismatch`);
    return data;
  }
  if (entry.method === 8) {
    // the caller's inflate must cap its output at entry.size (zlib maxOutputLength): the declared size is untrusted
    // and a few KB can inflate to gigabytes otherwise (review M2)
    const out = inflateRaw(data, entry.size);
    if (out.length !== entry.size) throw new Error(`${entry.name}: size mismatch after inflate`);
    return out;
  }
  throw new Error(`${entry.name}: unsupported compression method ${entry.method}`);
}

/** True if an archive path is safe to extract relative to a target folder. */
export function isSafeZipPath(name: string): boolean {
  if (name.length === 0 || name.length > 255) return false;
  if (name.startsWith('/') || name.startsWith('\\') || /^[a-zA-Z]:/.test(name)) return false;
  const parts = name.split(/[\\/]/);
  return parts.every((part) => part !== '..' && !part.includes('\0'));
}

/**
 * Pet packs are often zipped with a single top-level folder. Return the common
 * leading folder (with trailing slash) if every file shares one, else ''.
 */
export function commonZipRoot(entries: ZipEntry[]): string {
  const files = entries.filter((e) => !e.isDirectory && !e.name.startsWith('__MACOSX/'));
  if (files.length === 0) return '';
  const firstSlash = files[0].name.indexOf('/');
  if (firstSlash < 0) return '';
  const root = files[0].name.slice(0, firstSlash + 1);
  return files.every((f) => f.name.startsWith(root)) ? root : '';
}
