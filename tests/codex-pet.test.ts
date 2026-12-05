/**
 * Import a Codex pet (src/shared/codex-pet.ts, src/main/codex-import.ts).
 * The three real pets in tests/fixtures/codex-pets are MIT licensed (their LICENSE files sit next to them).
 */
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, mkdirSync, existsSync, writeFileSync, copyFileSync } from 'node:fs';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';

const USER_DATA = mkdtempSync(path.join(os.tmpdir(), 'perch-codex-test-'));
vi.mock('electron', () => ({
  app: { isPackaged: false, getAppPath: () => USER_DATA, getPath: () => USER_DATA },
  protocol: { handle: () => undefined },
}));

import {
  assessCodexLicence,
  checkCodexSheet,
  codexAnimations,
  codexSlugFromInput,
  CODEX_ROWS,
  licenceFromFile,
  licenceLabel,
  parseCodexPetJson,
  parseCodexSubmission,
  perchIdForCodex,
} from '../src/shared/codex-pet';
import { checkSheetFits, readWebpSize, resolveAnimation, validateManifest } from '../src/shared/pet-format';
import { authorFromLicence, importCodexFromLink, importCodexFromPath, type CodexImportDeps } from '../src/main/codex-import';
import { PackManager } from '../src/main/packs';
import type { FetchLike } from '../src/main/pet-gallery';
import { makeZip } from './helpers/make-zip';

afterAll(() => rmSync(USER_DATA, { recursive: true, force: true }));

const FIX = path.join(__dirname, 'fixtures', 'codex-pets');
const PETS = ['pixel-duck--flamurmaliqi', 'hajimi--zeyuwang1999', 'naiwa--sandytruant'] as const;
const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');
const fixture = (slug: string, file: string) => new Uint8Array(readFileSync(path.join(FIX, slug, file)));

/** A 30-byte WebP header: VP8X (with an optional animation flag), VP8L or VP8. */
function webpHeader(kind: 'VP8X' | 'VP8L' | 'VP8 ', w: number, h: number, animated = false): Uint8Array {
  const b = new Uint8Array(30);
  b.set([...'RIFF'].map((c) => c.charCodeAt(0)), 0);
  b.set([...'WEBP'].map((c) => c.charCodeAt(0)), 8);
  b.set([...kind].map((c) => c.charCodeAt(0)), 12);
  if (kind === 'VP8X') {
    b[20] = animated ? 0x02 : 0;
    b.set([(w - 1) & 0xff, ((w - 1) >> 8) & 0xff, ((w - 1) >> 16) & 0xff], 24);
    b.set([(h - 1) & 0xff, ((h - 1) >> 8) & 0xff, ((h - 1) >> 16) & 0xff], 27);
  } else if (kind === 'VP8L') {
    b[20] = 0x2f;
    const v = ((w - 1) & 0x3fff) | (((h - 1) & 0x3fff) << 14);
    b.set([v & 0xff, (v >>> 8) & 0xff, (v >>> 16) & 0xff, (v >>> 24) & 0xff], 21);
  } else {
    b.set([0x9d, 0x01, 0x2a], 23);
    b.set([w & 0xff, (w >> 8) & 0x3f, h & 0xff, (h >> 8) & 0x3f], 26);
  }
  return b;
}

describe('Codex sheets (header only)', () => {
  it('reads the size of the real sheets', () => {
    expect(readWebpSize(fixture('pixel-duck--flamurmaliqi', 'spritesheet.webp'))).toEqual({ width: 1536, height: 1872, animated: false });
    expect(readWebpSize(fixture('naiwa--sandytruant', 'spritesheet.webp'))).toEqual({ width: 1536, height: 2288, animated: false });
  });

  it('reads VP8X and lossy VP8 headers, and refuses non-WebP bytes', () => {
    expect(readWebpSize(webpHeader('VP8X', 1536, 2288))).toEqual({ width: 1536, height: 2288, animated: false });
    expect(readWebpSize(webpHeader('VP8 ', 1536, 1872))).toEqual({ width: 1536, height: 1872, animated: false });
    expect(readWebpSize(new TextEncoder().encode('<script>alert(1)</script> padding padding'))).toBeNull();
    expect(readWebpSize(new Uint8Array(10))).toBeNull();
  });

  it('wants exactly the size the version says, still images only', () => {
    expect(checkCodexSheet(webpHeader('VP8L', 1536, 1872), 1)).toEqual({ ext: '.webp' });
    expect(checkCodexSheet(webpHeader('VP8L', 1536, 2288), 2)).toEqual({ ext: '.webp' });
    expect(checkCodexSheet(webpHeader('VP8L', 1536, 2288), 1)).toMatchObject({ error: expect.stringMatching(/version 2 sheet/) });
    expect(checkCodexSheet(webpHeader('VP8L', 1024, 1024), 1)).toMatchObject({ error: expect.stringMatching(/1024×1024/) });
    expect(checkCodexSheet(webpHeader('VP8X', 1536, 1872, true), 1)).toMatchObject({ error: expect.stringMatching(/animated/) });
    expect(checkCodexSheet(new Uint8Array(64), 1)).toMatchObject({ error: expect.stringMatching(/not a PNG or WebP/) });
    const huge = new Uint8Array(16 * 1024 * 1024 + 1);
    huge.set(webpHeader('VP8L', 1536, 1872));
    expect(checkCodexSheet(huge, 1)).toMatchObject({ error: expect.stringMatching(/too large/) });
  });

  it('Perch now checks WebP sheets against pet.json too', () => {
    const v = validateManifest({ format: 1, id: 'w', name: 'W', sheet: 's.webp', frameWidth: 192, frameHeight: 208, animations: { idle: { row: 9, frames: 6, fps: 6 }, walk: { row: 1, frames: 8, fps: 8 } } });
    expect(v.ok).toBe(true);
    if (v.ok) expect(checkSheetFits(v.manifest, 1536, 1872)).toEqual(['animations.idle: row 9 is past the last row (8) of the sheet']);
  });
});

describe('pet.json credit keys', () => {
  const base = { format: 1, id: 'p', name: 'P', sheet: 's.png', frameWidth: 32, frameHeight: 32, animations: { idle: { row: 0, frames: 1, fps: 1 }, walk: { row: 0, frames: 1, fps: 1 } } };
  it('keeps licence, source, origin and smooth', () => {
    const v = validateManifest({ ...base, licence: 'CC BY 4.0', source: 'https://github.com/a/b', origin: { kind: 'codex', id: 'a--b', version: 2 }, smooth: true });
    expect(v.ok && v.manifest).toMatchObject({ licence: 'CC BY 4.0', source: 'https://github.com/a/b', origin: { kind: 'codex', id: 'a--b', version: 2 }, smooth: true });
  });
  it('refuses bad values', () => {
    for (const bad of [{ licence: '' }, { licence: 'x'.repeat(601) }, { licence: 3 }, { source: 'http://example.com' }, { source: 'javascript:alert(1)' }, { origin: { kind: 'shimeji', id: 'x', version: 1 } }, { origin: { kind: 'codex', id: '../x', version: 1 } }, { smooth: 'yes' }]) {
      expect(validateManifest({ ...base, ...bad }).ok, JSON.stringify(bad)).toBe(false);
    }
  });
});

describe('Codex pet.json', () => {
  it('parses the real ones', () => {
    for (const slug of PETS) {
      const r = parseCodexPetJson(new TextDecoder().decode(fixture(slug, 'pet.json')));
      expect(r.ok, slug).toBe(true);
      if (r.ok) expect(r.value.id).toBe(slug);
    }
    const n = parseCodexPetJson(new TextDecoder().decode(fixture('naiwa--sandytruant', 'pet.json')));
    expect(n.ok && n.value).toMatchObject({ displayName: '奶蛙', version: 2, spritesheetPath: 'spritesheet.webp' });
  });

  it('defaults to version 1 and spritesheet.webp, like Codex', () => {
    const r = parseCodexPetJson('{"id":"blob","displayName":"Blob"}');
    expect(r.ok && r.value).toMatchObject({ version: 1, spritesheetPath: 'spritesheet.webp' });
  });

  it('refuses paths, odd versions, Perch packs and junk', () => {
    expect(parseCodexPetJson('{"id":"x","spritesheetPath":"../../etc/passwd.webp"}')).toMatchObject({ ok: false });
    expect(parseCodexPetJson('{"id":"x","spritesheetPath":"sub/sheet.webp"}')).toMatchObject({ ok: false });
    expect(parseCodexPetJson('{"id":"x","spritesheetPath":"sheet.svg"}')).toMatchObject({ ok: false });
    expect(parseCodexPetJson('{"id":"x","spriteVersionNumber":3}')).toMatchObject({ ok: false, error: expect.stringMatching(/versions 1 and 2/) });
    expect(parseCodexPetJson('{"format":1,"id":"cat","name":"Cat"}')).toMatchObject({ ok: false, error: expect.stringMatching(/already a Perch pet/) });
    expect(parseCodexPetJson('{"id":""}')).toMatchObject({ ok: false });
    expect(parseCodexPetJson('[1,2]')).toMatchObject({ ok: false });
    expect(parseCodexPetJson('nope')).toMatchObject({ ok: false });
  });

  it('turns the Codex id into a Perch id that cannot clash with a built-in pet', () => {
    expect(perchIdForCodex('pixel-duck--flamurmaliqi')).toBe('codex-pixel-duck--flamurmaliqi');
    expect(perchIdForCodex('Mochi.Cat')).toBe('codex-mochi-cat');
    expect(perchIdForCodex('x'.repeat(200))).toHaveLength(64);
    for (const id of ['pixel-duck--flamurmaliqi', 'A.B', '9lives', 'a'.repeat(128)]) expect(perchIdForCodex(id)).toMatch(/^[a-z][a-z0-9_-]{0,63}$/);
  });
});

describe('licences', () => {
  it('allows permissive and non-commercial licences, with a short label', () => {
    expect(assessCodexLicence('MIT License')).toMatchObject({ ok: true, label: 'MIT', nonCommercial: false });
    expect(assessCodexLicence('CC BY 4.0')).toMatchObject({ ok: true, label: 'CC BY 4.0', nonCommercial: false });
    expect(assessCodexLicence('CC0 1.0')).toMatchObject({ ok: true, label: 'CC0' });
    expect(assessCodexLicence('CC BY-NC 4.0')).toMatchObject({ ok: true, label: 'CC BY-NC 4.0', nonCommercial: true });
    expect(assessCodexLicence('Non-commercial use only. Commercial use is prohibited. Character rights remain with their respective owners.')).toMatchObject({ ok: true, label: 'Non-commercial', nonCommercial: true });
    expect(assessCodexLicence('仅限非商业使用，禁止商用。')).toMatchObject({ ok: true, nonCommercial: true });
    // names an MIT software repo but keeps the art non-commercial: the flag follows the art
    expect(assessCodexLicence("Non-commercial use only. The source repository's MIT software license does not cover the character artwork.")).toMatchObject({ ok: true, nonCommercial: true });
  });

  it('refuses no licence, an unknown licence, and terms that forbid copies', () => {
    expect(assessCodexLicence('')).toMatchObject({ ok: false, reason: 'missing' });
    expect(assessCodexLicence(undefined)).toMatchObject({ ok: false, reason: 'missing' });
    expect(assessCodexLicence('Unknown license; public Codex Pets upload; no explicit repository redistribution license was provided.')).toMatchObject({ ok: false, reason: 'unknown' });
    expect(assessCodexLicence('Non-commercial personal use only; redistribution and derivatives require permission.')).toMatchObject({ ok: false, reason: 'no-redistribution' });
    expect(assessCodexLicence('© 2026 Someone. All rights reserved.')).toMatchObject({ ok: false, reason: 'no-redistribution' });
    expect(assessCodexLicence('Do not redistribute.')).toMatchObject({ ok: false, reason: 'no-redistribution' });
    expect(assessCodexLicence('仅限非商业使用，禁止转载。')).toMatchObject({ ok: false, reason: 'no-redistribution' });
    // permission for one gallery only is not a licence Perch can read
    expect(assessCodexLicence('Original; permission granted for inclusion in the awesome-codex-pet gallery')).toMatchObject({ ok: false, reason: 'unclear' });
  });

  it('reads a LICENSE file only from a clear heading, and finds the copyright holder', () => {
    const mit = new TextDecoder().decode(fixture('pixel-duck--flamurmaliqi', 'LICENSE'));
    expect(licenceFromFile(mit)).toBe('MIT License');
    expect(authorFromLicence(mit)).toBe('Flamur Maliqi');
    expect(licenceFromFile('Creative Commons Attribution-NonCommercial 4.0 International Public License')).toBe('CC BY-NC 4.0');
    expect(licenceFromFile('Some words about how you may use this, maybe.')).toBe('');
    expect(authorFromLicence('Copyright (c) <year> <copyright holders>')).toBe('');
  });

  it('shortens long licences for a card', () => {
    expect(licenceLabel('CC BY-NC 4.0；仅限非商业使用。')).toBe('CC BY-NC 4.0');
    expect(licenceLabel('Personal and repository use only; non-commercial use only.')).toBe('Non-commercial');
    expect(licenceLabel('Some very long custom licence text here')).toHaveLength(28);
  });

  it('reads author and licence from submission.json', () => {
    const c = parseCodexSubmission(new TextDecoder().decode(fixture('pixel-duck--flamurmaliqi', 'submission.json')));
    expect(c).toEqual({ author: 'Flamur Maliqi', licence: 'CC BY 4.0', authorUrl: 'https://github.com/FlamurMaliqi', source: 'https://github.com/FlamurMaliqi/codex-pixel-duck' });
    expect(parseCodexSubmission('{"author":"x","license":"MIT","author_url":"javascript:alert(1)","source_url":"http://example.com"}')).toEqual({ author: 'x', licence: 'MIT' });
    expect(parseCodexSubmission('oops')).toEqual({ author: '', licence: '' });
  });
});

describe('gallery links', () => {
  const slug = 'pixel-duck--flamurmaliqi';
  it('accepts the site, GitHub and raw links, and the bare slug', () => {
    for (const s of [
      slug,
      `https://codexpet.top/pets/${slug}`,
      `codexpet.top/pets/${slug}?ref=share#top`,
      `https://www.codexpet.top/pets/${slug}/`,
      `https://github.com/legeling/awesome-codex-pet/tree/main/pets/${slug}`,
      `https://github.com/legeling/awesome-codex-pet/blob/main/pets/${slug}/pet.json`,
      `https://raw.githubusercontent.com/legeling/awesome-codex-pet/main/pets/${slug}/spritesheet.webp`,
    ]) {
      expect(codexSlugFromInput(s), s).toBe(slug);
    }
  });

  it('refuses other repos, other hosts and odd paths', () => {
    for (const s of [
      '',
      'hello',
      'https://example.com/pets/pixel-duck--flamurmaliqi',
      'https://github.com/someone/awesome-codex-pet/tree/main/pets/pixel-duck--flamurmaliqi',
      'https://codexpet.top/pets/..%2F..%2Fetc',
      'https://codexpet.top/pets/pixel-duck',
      'file:///etc/passwd',
      'javascript:alert(1)',
      42,
    ]) {
      expect(codexSlugFromInput(s), String(s)).toBeNull();
    }
  });
});

describe('animation mapping', () => {
  it('only uses the nine standard rows, at Codex speed', () => {
    const a = codexAnimations();
    for (const [name, def] of Object.entries(a)) {
      expect(def.row, name).toBeLessThanOrEqual(8);
      expect(def.frames, name).toBeLessThanOrEqual(8);
      expect(def.fps, name).toBeGreaterThanOrEqual(0.5);
    }
    expect(a.walk).toEqual({ row: CODEX_ROWS.runningRight.row, frames: 8, fps: 7.5 });
    expect(a.idle.row).toBe(0);
    expect(resolveAnimation({ animations: a }, 'tailchase')).toBe('idle');
  });
});

// ---------- installing ----------

describe('importing Codex pets', () => {
  let packs: PackManager;
  let deps: CodexImportDeps;
  beforeEach(async () => {
    rmSync(path.join(USER_DATA, 'pets'), { recursive: true, force: true });
    mkdirSync(path.join(USER_DATA, 'pets'), { recursive: true });
    packs = new PackManager();
    await packs.scan();
    deps = {
      installFolder: async (dir) => {
        const p = await packs.importFrom(dir);
        return { id: p.manifest.id, name: p.manifest.name };
      },
      makeTempDir: () => fs.mkdtemp(path.join(os.tmpdir(), 'perch-codex-conv-')),
    };
  });

  const installed = (id: string) => JSON.parse(readFileSync(path.join(USER_DATA, 'pets', id, 'pet.json'), 'utf8'));

  it.each(PETS)('installs %s from its folder, sheet unchanged, credit kept', async (slug) => {
    const r = await importCodexFromPath(path.join(FIX, slug), deps);
    const sub = JSON.parse(readFileSync(path.join(FIX, slug, 'submission.json'), 'utf8'));
    expect(r).toMatchObject({ id: `codex-${slug}`, author: sub.author });
    const m = installed(r.id);
    expect(m).toMatchObject({ format: 1, type: 'sprite', author: sub.author, licence: sub.license, source: sub.source_url, smooth: true, frameWidth: 192, frameHeight: 208, scale: 0.5 });
    expect(m.origin).toEqual({ kind: 'codex', id: slug, version: slug.startsWith('naiwa') ? 2 : 1 });
    // copied byte for byte: no pixels change
    expect(sha(readFileSync(path.join(USER_DATA, 'pets', r.id, m.sheet)))).toBe(sha(fixture(slug, 'spritesheet.webp')));
    // only pet.json and the sheet are written (no submission.json, no LICENSE copied into the pack)
    expect((await fs.readdir(path.join(USER_DATA, 'pets', r.id))).sort()).toEqual(['pet.json', 'spritesheet.webp']);
    // survives a restart: scan re-validates and keeps the credit
    const again = new PackManager();
    await again.scan();
    expect(again.get(r.id)?.manifest).toMatchObject({ author: sub.author, licence: sub.license, smooth: true, origin: { kind: 'codex', id: slug } });
  });

  it('accepts pet.json itself and a zip with a single top-level folder', async () => {
    const slug = 'hajimi--zeyuwang1999';
    expect((await importCodexFromPath(path.join(FIX, slug, 'pet.json'), deps)).id).toBe(`codex-${slug}`);
    const dir = mkdtempSync(path.join(os.tmpdir(), 'perch-codex-zip-'));
    try {
      const zip = path.join(dir, 'pet.zip');
      writeFileSync(
        zip,
        makeZip(['pet.json', 'submission.json', 'spritesheet.webp'].map((f) => ({ name: `${slug}/${f}`, data: readFileSync(path.join(FIX, slug, f)), deflate: f.endsWith('.json') }))),
      );
      expect((await importCodexFromPath(zip, deps)).licence).toBe('MIT');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("refuses Codex's own folder (pet.json and sheet only): no licence", async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'perch-codex-bare-'));
    try {
      for (const f of ['pet.json', 'spritesheet.webp']) copyFileSync(path.join(FIX, 'naiwa--sandytruant', f), path.join(dir, f));
      await expect(importCodexFromPath(dir, deps)).rejects.toThrow(/doesn't say what licence/);
      expect(existsSync(path.join(USER_DATA, 'pets', 'codex-naiwa--sandytruant'))).toBe(false);
      // with the maker's LICENSE next to it, it's fine, and the copyright line is the credit
      copyFileSync(path.join(FIX, 'naiwa--sandytruant', 'LICENSE'), path.join(dir, 'LICENSE'));
      const r = await importCodexFromPath(dir, deps);
      expect(r).toMatchObject({ author: 'sandytruant', licence: 'MIT' });
      expect(installed(r.id)).toMatchObject({ licence: 'MIT License', author: 'sandytruant' });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('refuses a licence that forbids copies, and a sheet of the wrong size', async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'perch-codex-bad-'));
    try {
      copyFileSync(path.join(FIX, 'pixel-duck--flamurmaliqi', 'pet.json'), path.join(dir, 'pet.json'));
      copyFileSync(path.join(FIX, 'pixel-duck--flamurmaliqi', 'spritesheet.webp'), path.join(dir, 'spritesheet.webp'));
      writeFileSync(path.join(dir, 'submission.json'), JSON.stringify({ author: 'x', license: 'Personal use only; redistribution requires permission.' }));
      await expect(importCodexFromPath(dir, deps)).rejects.toThrow(/doesn't allow copies/);
      writeFileSync(path.join(dir, 'submission.json'), JSON.stringify({ author: 'x', license: 'MIT' }));
      writeFileSync(path.join(dir, 'pet.json'), JSON.stringify({ id: 'pixel-duck--flamurmaliqi', spriteVersionNumber: 2, spritesheetPath: 'spritesheet.webp' }));
      await expect(importCodexFromPath(dir, deps)).rejects.toThrow(/version 1 sheet/);
      writeFileSync(path.join(dir, 'spritesheet.webp'), '<html>not an image</html>');
      await expect(importCodexFromPath(dir, deps)).rejects.toThrow(/not a PNG or WebP/);
      expect(packs.list().filter((p) => !p.builtIn)).toEqual([]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  // ---------- links ----------

  function fakeGitHub(files: Record<string, Uint8Array | number>): FetchLike & { calls: string[] } {
    const calls: string[] = [];
    const fn = (async (url: string) => {
      calls.push(url);
      const v = files[url];
      if (v === undefined || typeof v === 'number') return { ok: false, status: typeof v === 'number' ? v : 404, arrayBuffer: async () => new ArrayBuffer(0) };
      return { ok: true, status: 200, arrayBuffer: async () => new Uint8Array(v).buffer };
    }) as unknown as FetchLike & { calls: string[] };
    fn.calls = calls;
    return fn;
  }
  const RAW = 'https://raw.githubusercontent.com/legeling/awesome-codex-pet/main/pets';
  const served = (slug: string) => Object.fromEntries(['pet.json', 'submission.json', 'spritesheet.webp'].map((f) => [`${RAW}/${slug}/${f}`, fixture(slug, f)]));

  it('installs from a codexpet.top link, fetching only raw.githubusercontent.com', async () => {
    const f = fakeGitHub(served('naiwa--sandytruant'));
    const r = await importCodexFromLink('https://codexpet.top/pets/naiwa--sandytruant', { ...deps, fetch: f });
    expect(r).toEqual({ id: 'codex-naiwa--sandytruant', name: '奶蛙', author: 'Yitian Sun', licence: 'MIT' });
    expect(f.calls.every((u) => u.startsWith(`${RAW}/naiwa--sandytruant/`))).toBe(true);
    expect(f.calls).toHaveLength(3);
  });

  it('refuses an unlicensed pet before downloading its sheet', async () => {
    const slug = 'pixel-duck--flamurmaliqi';
    const files = served(slug);
    files[`${RAW}/${slug}/submission.json`] = new TextEncoder().encode(JSON.stringify({ author: 'x', license: 'Unknown license; public Codex Pets upload; no explicit repository redistribution license was provided.' }));
    const f = fakeGitHub(files);
    await expect(importCodexFromLink(slug, { ...deps, fetch: f })).rejects.toThrow(/gallery doesn't say what licence/);
    expect(f.calls.some((u) => u.endsWith('spritesheet.webp'))).toBe(false);
    // no submission.json at all: also refused, no fallback to a repository-wide default
    delete files[`${RAW}/${slug}/submission.json`];
    await expect(importCodexFromLink(slug, { ...deps, fetch: fakeGitHub(files) })).rejects.toThrow(/gallery doesn't say what licence/);
  });

  it('says so when the pet is not there, GitHub is down, or the link is wrong', async () => {
    await expect(importCodexFromLink('nobody--here', { ...deps, fetch: fakeGitHub({}) })).rejects.toThrow(/no pet called "nobody--here"/);
    await expect(importCodexFromLink('nobody--here', { ...deps, fetch: fakeGitHub({ [`${RAW}/nobody--here/pet.json`]: 503 }) })).rejects.toThrow(/HTTP 503/);
    const offline = (async () => {
      throw new TypeError('fetch failed');
    }) as unknown as FetchLike;
    await expect(importCodexFromLink('nobody--here', { ...deps, fetch: offline })).rejects.toThrow(/Couldn't reach GitHub/);
    await expect(importCodexFromLink('https://example.com/x', { ...deps, fetch: fakeGitHub({}) })).rejects.toThrow(/doesn't look like a pet/);
  });

  it('stops reading a sheet that is too large', async () => {
    const slug = 'pixel-duck--flamurmaliqi';
    const files = served(slug);
    files[`${RAW}/${slug}/spritesheet.webp`] = new Uint8Array(16 * 1024 * 1024 + 10);
    await expect(importCodexFromLink(slug, { ...deps, fetch: fakeGitHub(files) })).rejects.toThrow(/too large/);
  });
});
