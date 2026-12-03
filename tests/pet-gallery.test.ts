import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, existsSync, mkdirSync } from 'node:fs';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';

const USER_DATA = mkdtempSync(path.join(os.tmpdir(), 'perch-gallery-test-'));
vi.mock('electron', () => ({
  app: { isPackaged: false, getAppPath: () => USER_DATA, getPath: () => USER_DATA },
  protocol: { handle: () => undefined },
}));

import {
  GALLERY_INDEX_URL,
  MAX_GALLERY_PACK_BYTES,
  MAX_INDEX_BYTES,
  checkGalleryDownload,
  isAllowedGalleryUrl,
  parseGalleryIndex,
  sniffImageType,
  statusForHttp,
  validateGalleryPack,
  visibleGalleryPacks,
  type GalleryPack,
} from '../src/shared/pet-gallery';
import { PetGallery, readCapped, sha256Hex, type FetchLike, type ResponseLike, type GrownUpAsk } from '../src/main/pet-gallery';
import { PackManager } from '../src/main/packs';
import { makeZip } from './helpers/make-zip';

afterAll(() => rmSync(USER_DATA, { recursive: true, force: true }));

const ROOT = path.join(__dirname, '..');
const RAW = 'https://raw.githubusercontent.com/AgentSkillDeck/perch-gallery/main/packs';
const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');

function entry(over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 'pixel-fox',
    name: 'Pixel Fox',
    author: 'Someone',
    licence: 'CC-BY-4.0',
    description: 'A small orange fox.',
    type: 'sprite',
    kidSafe: true,
    preview: `${RAW}/pixel-fox/preview.png`,
    download: `${RAW}/pixel-fox/pixel-fox.zip`,
    sha256: 'a'.repeat(64),
    size: 1234,
    ...over,
  };
}

const index = (packs: unknown[]) => JSON.stringify({ format: 1, packs });

describe('gallery URLs', () => {
  it('allows https on the GitHub hosts only', () => {
    expect(isAllowedGalleryUrl(GALLERY_INDEX_URL)).toBe(true);
    expect(isAllowedGalleryUrl('https://github.com/a/b/releases/download/v1/x.zip')).toBe(true);
    expect(isAllowedGalleryUrl('https://release-assets.githubusercontent.com/x')).toBe(true);
    for (const bad of [
      'http://raw.githubusercontent.com/a/b/main/index.json', // not https
      'https://evil.example.com/index.json',
      'https://raw.githubusercontent.com.evil.com/x.zip',
      'https://user:pw@raw.githubusercontent.com/x.zip',
      'https://raw.githubusercontent.com:8443/x.zip',
      'file:///etc/passwd',
      'javascript:alert(1)',
      'not a url',
      '',
      42,
      null,
    ]) {
      expect(isAllowedGalleryUrl(bad), String(bad)).toBe(false);
    }
  });
  it('loopback http only when asked (dev test server)', () => {
    expect(isAllowedGalleryUrl('http://127.0.0.1:8123/index.json')).toBe(false);
    expect(isAllowedGalleryUrl('http://127.0.0.1:8123/index.json', { allowLoopback: true })).toBe(true);
    expect(isAllowedGalleryUrl('http://10.0.0.1/index.json', { allowLoopback: true })).toBe(false);
  });
});

describe('gallery index parsing', () => {
  it('reads a valid index and normalises fields', () => {
    const r = parseGalleryIndex(index([entry({ sha256: 'A'.repeat(64), license: undefined }), entry({ id: 'robo', type: 'gltf', kidSafe: undefined })]));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.index.packs.map((p) => p.id)).toEqual(['pixel-fox', 'robo']);
    expect(r.index.packs[0].sha256).toBe('a'.repeat(64));
    expect(r.index.packs[1].kidSafe).toBe(false); // missing kidSafe means not kid-safe
    expect(r.index.skipped).toEqual([]);
  });

  it('skips bad entries with a reason, keeps the good ones', () => {
    const r = parseGalleryIndex(
      index([
        entry({ id: 'ok' }),
        entry({ id: 'bad-url', download: 'https://evil.example.com/x.zip' }),
        entry({ id: 'http-url', preview: 'http://raw.githubusercontent.com/p.png' }),
        entry({ id: 'not-zip', download: `${RAW}/x/pet.exe` }),
        entry({ id: 'bad-hash', sha256: 'xyz' }),
        entry({ id: 'short-hash', sha256: 'a'.repeat(63) }),
        entry({ id: 'too-big', size: MAX_GALLERY_PACK_BYTES + 1 }),
        entry({ id: 'no-size', size: undefined }),
        entry({ id: 'Bad Id' }),
        entry({ id: 'no-licence', licence: '' }),
        entry({ id: 'script', type: 'script' }),
        entry({ id: 'kid', kidSafe: 'yes' }),
        entry({ id: 'author-url', authorUrl: 'https://evil.example.com/me' }),
        entry({ id: 'ok' }), // duplicate
        'nope',
      ]),
    );
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.index.packs.map((p) => p.id)).toEqual(['ok']);
    expect(r.index.skipped).toHaveLength(14);
    const why = r.index.skipped.join('\n');
    expect(why).toMatch(/bad-url.*download/);
    expect(why).toMatch(/http-url.*preview/);
    expect(why).toMatch(/not-zip.*\.zip/);
    expect(why).toMatch(/bad-hash.*sha256/);
    expect(why).toMatch(/too-big.*limit/);
    expect(why).toMatch(/duplicate/);
  });

  it('fails the whole list only for unreadable files or a newer format', () => {
    expect(parseGalleryIndex('{nope').ok).toBe(false);
    expect(parseGalleryIndex('[]').ok).toBe(false);
    expect(parseGalleryIndex(JSON.stringify({ format: 2, packs: [] }))).toEqual({ ok: false, error: expect.stringMatching(/Update Perch/) });
    expect(parseGalleryIndex(JSON.stringify({ format: 1 })).ok).toBe(false);
    expect(parseGalleryIndex(' '.repeat(MAX_INDEX_BYTES + 1)).ok).toBe(false);
  });

  it('strips control characters and caps text', () => {
    const r = validateGalleryPack(entry({ name: 'Fox\u0000\u001b[31m ' + 'x'.repeat(100), description: 'line\nbreak' }));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.pack.name).not.toMatch(/[\u0000-\u001f]/);
    expect(r.pack.name.length).toBeLessThanOrEqual(64);
    expect(r.pack.description).toBe('line break');
  });

  it('the draft gallery repo index parses (zero entries) and its README names the schema', () => {
    const text = readFileSync(path.join(ROOT, 'design/gallery-repo/index.json'), 'utf8');
    const r = parseGalleryIndex(text);
    expect(r).toEqual({ ok: true, index: { format: 1, packs: [], skipped: [] } });
    expect(readFileSync(path.join(ROOT, 'design/gallery-repo/README.md'), 'utf8')).toContain('sha256');
  });

  it('kid-safe mode shows only kid-safe packs and says how many are hidden', () => {
    const r = parseGalleryIndex(index([entry({ id: 'a' }), entry({ id: 'b', kidSafe: false }), entry({ id: 'c', kidSafe: undefined })]));
    if (!r.ok) throw new Error(r.error);
    expect(visibleGalleryPacks(r.index.packs, true)).toMatchObject({ hiddenForKids: 2, shown: [{ id: 'a' }] });
    expect(visibleGalleryPacks(r.index.packs, false).shown).toHaveLength(3);
  });

  it('404 is "coming soon", other failures are errors', () => {
    expect(statusForHttp(404)).toEqual({ state: 'coming-soon' });
    expect(statusForHttp(200)).toBeNull();
    expect(statusForHttp(500)).toMatchObject({ state: 'error' });
  });
});

describe('download checks', () => {
  const p = { name: 'Fox', size: 5, sha256: sha(new Uint8Array([1, 2, 3, 4, 5])) };
  it('accepts the exact bytes', () => {
    expect(checkGalleryDownload(p, 5, sha256Hex(new Uint8Array([1, 2, 3, 4, 5])))).toBeNull();
  });
  it('refuses a wrong hash, a wrong size and oversize', () => {
    expect(checkGalleryDownload(p, 5, sha(new Uint8Array([1, 2, 3, 4, 6])))).toMatch(/checksum/);
    expect(checkGalleryDownload(p, 4, p.sha256)).toMatch(/size/);
    expect(checkGalleryDownload({ ...p, size: MAX_GALLERY_PACK_BYTES + 1 }, MAX_GALLERY_PACK_BYTES + 1, p.sha256)).toMatch(/too large/);
  });
  it('readCapped stops at the cap without trusting headers', async () => {
    const stream = (chunks: number[]) =>
      new ReadableStream<Uint8Array>({
        start(c) {
          for (const n of chunks) c.enqueue(new Uint8Array(n));
          c.close();
        },
      });
    const res = (chunks: number[]): ResponseLike => ({ ok: true, status: 200, body: stream(chunks), arrayBuffer: async () => new ArrayBuffer(0) });
    expect((await readCapped(res([3, 3]), 6)).byteLength).toBe(6);
    await expect(readCapped(res([3, 3, 1]), 6)).rejects.toThrow(/more than/);
    await expect(readCapped({ ok: true, status: 200, arrayBuffer: async () => new ArrayBuffer(10) }, 9)).rejects.toThrow(/more than/);
  });
  it('previews must really be images', () => {
    expect(sniffImageType(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))).toBe('image/png');
    expect(sniffImageType(new TextEncoder().encode('GIF89a...'))).toBe('image/gif');
    expect(sniffImageType(new TextEncoder().encode('RIFF\0\0\0\0WEBPVP8 '))).toBe('image/webp');
    expect(sniffImageType(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]))).toBe('image/jpeg');
    expect(sniffImageType(new TextEncoder().encode('<svg onload=alert(1)>'))).toBeNull();
  });
});

// ---------- the service, with a fake fetch (no network) ----------

const sheet = readFileSync(path.join(ROOT, 'examples/my-first-pet/sheet.png'));
function petZip(id: string): Buffer {
  const manifest = JSON.parse(readFileSync(path.join(ROOT, 'examples/my-first-pet/pet.json'), 'utf8'));
  manifest.id = id;
  manifest.name = 'Gallery Fox';
  return makeZip([
    { name: 'fox/pet.json', data: Buffer.from(JSON.stringify(manifest)) },
    { name: 'fox/sheet.png', data: sheet, deflate: true },
    { name: 'fox/run-me.sh', data: Buffer.from('#!/bin/sh\necho pwned') },
  ]);
}

function fakeFetch(routes: Record<string, { status?: number; bytes?: Uint8Array } | Error>): FetchLike & { calls: string[] } {
  const calls: string[] = [];
  const fn = (async (url: string) => {
    calls.push(url);
    const r = routes[url];
    if (r instanceof Error) throw r;
    if (!r) return { ok: false, status: 404, arrayBuffer: async () => new ArrayBuffer(0) };
    const status = r.status ?? 200;
    const bytes = r.bytes ?? new Uint8Array();
    return { ok: status >= 200 && status < 300, status, arrayBuffer: async () => new Uint8Array(bytes).buffer };
  }) as unknown as FetchLike & { calls: string[] };
  fn.calls = calls;
  return fn;
}

describe('PetGallery', () => {
  let packs: PackManager;
  let kid = false;
  let grownUp = true;
  let asks: GrownUpAsk[] = [];
  beforeEach(async () => {
    kid = false;
    grownUp = true;
    asks = [];
    rmSync(path.join(USER_DATA, 'pets'), { recursive: true, force: true });
    mkdirSync(path.join(USER_DATA, 'pets'), { recursive: true });
    packs = new PackManager();
    await packs.scan();
  });

  const make = (fetchFn: FetchLike) =>
    new PetGallery({
      fetch: fetchFn,
      indexUrl: GALLERY_INDEX_URL,
      kidMode: () => kid,
      installedIds: () => new Set(packs.list().filter((p) => !p.builtIn).map((p) => p.manifest.id)),
      confirmGrownUp: async (ask) => {
        asks.push(ask);
        return grownUp;
      },
      installZip: async (zip, expectId) => {
        const p = await packs.importFrom(zip, { expectId });
        return { id: p.manifest.id, name: p.manifest.name };
      },
      makeTempDir: () => fs.mkdtemp(path.join(os.tmpdir(), 'perch-gallery-dl-')),
    });

  it('fetches nothing until browse', async () => {
    const f = fakeFetch({});
    const g = make(f);
    expect(g.view()).toEqual({ state: 'idle' });
    expect(await g.preview('pixel-fox')).toBeNull();
    expect(await g.install('pixel-fox')).toMatchObject({ ok: false });
    expect(f.calls).toEqual([]);
  });

  it('a missing repo (404) is "coming soon"; offline is an error', async () => {
    expect(await make(fakeFetch({})).browse()).toEqual({ state: 'coming-soon' });
    const offline = await make(fakeFetch({ [GALLERY_INDEX_URL]: new Error('ENOTFOUND') })).browse();
    expect(offline).toMatchObject({ state: 'error', message: expect.stringMatching(/reach/) });
  });

  it('kid-safe mode asks a grown-up before browsing (once) and before each install', async () => {
    kid = true;
    grownUp = false;
    const f = fakeFetch({ [GALLERY_INDEX_URL]: { bytes: new TextEncoder().encode(index([entry()])) } });
    const g = make(f);
    expect(await g.browse()).toEqual({ state: 'idle' });
    expect(f.calls).toEqual([]);
    grownUp = true;
    await g.browse();
    await g.browse();
    expect(asks.filter((a) => a.kind === 'browse')).toHaveLength(2); // the declined one, then the yes; no third ask
    grownUp = false;
    expect(await g.install('pixel-fox')).toEqual({ ok: false, cancelled: true });
    expect(asks.at(-1)).toEqual({ kind: 'install', name: 'Pixel Fox' });
    expect(f.calls).toEqual([GALLERY_INDEX_URL, GALLERY_INDEX_URL]); // no download without the grown-up
  });

  it('kid-safe mode cannot install a hidden pack by id', async () => {
    kid = true;
    const g = make(fakeFetch({ [GALLERY_INDEX_URL]: { bytes: new TextEncoder().encode(index([entry({ kidSafe: false })])) } }));
    expect(await g.browse()).toMatchObject({ state: 'ready', packs: [], hiddenForKids: 1 });
    expect(await g.install('pixel-fox')).toMatchObject({ ok: false, error: expect.stringMatching(/not in the gallery/) });
  });

  it('installs a verified pack through the importer (data files only)', async () => {
    const zip = petZip('pixel-fox');
    const f = fakeFetch({
      [GALLERY_INDEX_URL]: { bytes: new TextEncoder().encode(index([entry({ sha256: sha(zip), size: zip.length })])) },
      [`${RAW}/pixel-fox/pixel-fox.zip`]: { bytes: zip },
      [`${RAW}/pixel-fox/preview.png`]: { bytes: sheet },
    });
    const g = make(f);
    const v = await g.browse();
    expect(v).toMatchObject({ state: 'ready', packs: [{ id: 'pixel-fox', installed: false }] });
    expect(await g.preview('pixel-fox')).toMatch(/^data:image\/png;base64,/);
    expect(await g.install('pixel-fox')).toEqual({ ok: true, id: 'pixel-fox', name: 'Gallery Fox' });
    const dir = path.join(USER_DATA, 'pets', 'pixel-fox');
    expect(existsSync(path.join(dir, 'pet.json'))).toBe(true);
    expect(existsSync(path.join(dir, 'run-me.sh'))).toBe(false);
    expect(g.view()).toMatchObject({ state: 'ready', packs: [{ id: 'pixel-fox', installed: true }] });
  });

  it('refuses a wrong hash, a longer file and a pet.json with another id; installs nothing', async () => {
    const zip = petZip('pixel-fox');
    const other = petZip('sneaky');
    const f = fakeFetch({
      [GALLERY_INDEX_URL]: {
        bytes: new TextEncoder().encode(
          index([
            entry({ id: 'pixel-fox', sha256: 'b'.repeat(64), size: zip.length }),
            entry({ id: 'longer', sha256: sha(zip), size: zip.length - 10, download: `${RAW}/longer.zip` }),
            entry({ id: 'swapped', sha256: sha(other), size: other.length, download: `${RAW}/swapped.zip` }),
          ]),
        ),
      },
      [`${RAW}/pixel-fox/pixel-fox.zip`]: { bytes: zip },
      [`${RAW}/longer.zip`]: { bytes: zip },
      [`${RAW}/swapped.zip`]: { bytes: other },
    });
    const g = make(f);
    await g.browse();
    expect(await g.install('pixel-fox')).toMatchObject({ ok: false, error: expect.stringMatching(/checksum/) });
    expect(await g.install('longer')).toMatchObject({ ok: false, error: expect.stringMatching(/larger/) });
    expect(await g.install('swapped')).toMatchObject({ ok: false, error: expect.stringMatching(/"sneaky", not "swapped"/) });
    expect(packs.list().filter((p) => !p.builtIn)).toEqual([]);
    expect(existsSync(path.join(USER_DATA, 'pets', 'sneaky'))).toBe(false);
  });

  it('a preview that is not an image is dropped', async () => {
    const f = fakeFetch({
      [GALLERY_INDEX_URL]: { bytes: new TextEncoder().encode(index([entry()])) },
      [`${RAW}/pixel-fox/preview.png`]: { bytes: new TextEncoder().encode('<html>') },
    });
    const g = make(f);
    await g.browse();
    expect(await g.preview('pixel-fox')).toBeNull();
  });
});
