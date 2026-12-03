/**
 * Den › Gallery: browse and install community pet packs (docs/GALLERY_INDEX.md).
 *
 * No electron import here, so the whole flow is unit-tested with a fake fetch (tests/pet-gallery.test.ts). The
 * electron wiring (an isolated session with a host allowlist, the grown-up dialog, IPC) is in pet-gallery-ipc.ts.
 *
 * - Nothing happens until the user clicks "Browse pets": the constructor does no I/O and nothing runs at startup.
 * - Kid-safe mode: browsing and every install ask a grown-up first (main decides; the page cannot skip it), and only
 *   packs marked kidSafe are listed (the Den says how many are hidden).
 * - A download must match the index's size and sha256 before it is written to disk, and then goes through the normal
 *   pack importer (data files only, validated pet.json). Nothing from a pack is ever run.
 */
import { createHash } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import {
  checkGalleryDownload,
  isAllowedGalleryUrl,
  MAX_GALLERY_PACK_BYTES,
  MAX_INDEX_BYTES,
  MAX_PREVIEW_BYTES,
  packView,
  parseGalleryIndex,
  sniffImageType,
  statusForHttp,
  visibleGalleryPacks,
  type GalleryInstallResult,
  type GalleryPack,
  type GalleryStatus,
} from '../shared/pet-gallery.js';

export interface ResponseLike {
  ok: boolean;
  status: number;
  body?: ReadableStream<Uint8Array> | null;
  arrayBuffer(): Promise<ArrayBuffer>;
}

export type FetchLike = (url: string, init: { signal: AbortSignal }) => Promise<ResponseLike>;

export class TooLargeError extends Error {}

/** Read a response body, aborting as soon as it passes `max` bytes. Content-Length is not trusted. */
export async function readCapped(res: ResponseLike, max: number): Promise<Uint8Array> {
  if (res.body && typeof res.body.getReader === 'function') {
    const reader = res.body.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > max) {
        void reader.cancel().catch(() => undefined);
        throw new TooLargeError(`more than ${max} bytes`);
      }
      chunks.push(value);
    }
    const out = new Uint8Array(total);
    let o = 0;
    for (const c of chunks) {
      out.set(c, o);
      o += c.byteLength;
    }
    return out;
  }
  const buf = new Uint8Array(await res.arrayBuffer());
  if (buf.byteLength > max) throw new TooLargeError(`more than ${max} bytes`);
  return buf;
}

export function sha256Hex(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

/** Fetch `url` with a timeout and a byte cap. The URL must pass the gallery allowlist (redirects are checked by the session). */
async function fetchBytes(fetchFn: FetchLike, url: string, max: number, timeoutMs: number, allowLoopback: boolean): Promise<{ status: number; bytes?: Uint8Array }> {
  if (!isAllowedGalleryUrl(url, { allowLoopback })) throw new Error('blocked host');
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

export type GrownUpAsk = { kind: 'browse' } | { kind: 'install'; name: string };

export interface PetGalleryDeps {
  fetch: FetchLike;
  indexUrl: string;
  /** dev builds only (PERCH_GALLERY_INDEX on a local server) */
  allowLoopback?: boolean;
  kidMode(): boolean;
  /** ids of packs the user already installed (built-ins never collide: gallery ids are refused if they clash) */
  installedIds(): ReadonlySet<string>;
  /** the main-process grown-up dialog; true = a grown-up agreed */
  confirmGrownUp(ask: GrownUpAsk): Promise<boolean>;
  /** the existing importer: install the verified zip, refusing a pet.json whose id is not `expectId` */
  installZip(zipPath: string, expectId: string): Promise<{ id: string; name: string }>;
  /** a fresh temp directory for one download */
  makeTempDir(): Promise<string>;
  indexTimeoutMs?: number;
  downloadTimeoutMs?: number;
}

export class PetGallery {
  private index: GalleryPack[] | null = null;
  private skipped = 0;
  private status: GalleryStatus = { state: 'idle' };
  private browseApproved = false;
  private previews = new Map<string, string | null>();
  private installing = new Set<string>();

  constructor(private readonly deps: PetGalleryDeps) {}

  /** What the Den shows now. Never fetches. Re-filters for kid mode on every call. */
  view(): GalleryStatus {
    if (this.status.state !== 'ready' || !this.index) return this.status;
    const installed = this.deps.installedIds();
    const { shown, hiddenForKids } = visibleGalleryPacks(this.index, this.deps.kidMode());
    return { state: 'ready', packs: shown.map((p) => packView(p, installed.has(p.id))), hiddenForKids, skipped: this.skipped };
  }

  /** The user clicked "Browse pets" (or "Try again"): fetch the index. Kid-safe mode asks a grown-up once per run. */
  async browse(): Promise<GalleryStatus> {
    if (this.status.state === 'loading') return this.view();
    if (this.deps.kidMode() && !this.browseApproved) {
      if (!(await this.deps.confirmGrownUp({ kind: 'browse' }))) return this.view();
      this.browseApproved = true;
    }
    this.status = { state: 'loading' };
    try {
      const r = await fetchBytes(this.deps.fetch, this.deps.indexUrl, MAX_INDEX_BYTES, this.deps.indexTimeoutMs ?? 15_000, !!this.deps.allowLoopback);
      const httpStatus = statusForHttp(r.status);
      if (httpStatus || !r.bytes) {
        this.status = httpStatus ?? { state: 'error', message: 'The gallery sent an empty list.' };
        return this.view();
      }
      const parsed = parseGalleryIndex(new TextDecoder('utf-8').decode(r.bytes), { allowLoopback: this.deps.allowLoopback });
      if (!parsed.ok) {
        this.status = { state: 'error', message: parsed.error };
        return this.view();
      }
      if (parsed.index.skipped.length) console.warn('[perch gallery] skipped entries:\n ', parsed.index.skipped.join('\n  '));
      this.index = parsed.index.packs;
      this.skipped = parsed.index.skipped.length;
      this.previews.clear();
      this.status = { state: 'ready', packs: [], hiddenForKids: 0, skipped: this.skipped };
    } catch (err) {
      this.status =
        err instanceof TooLargeError
          ? { state: 'error', message: 'The gallery list is too large.' }
          : { state: 'error', message: "Couldn't reach the gallery. Check your connection and try again." };
    }
    return this.view();
  }

  private entry(id: unknown): GalleryPack | null {
    if (typeof id !== 'string' || !this.index) return null;
    const p = this.index.find((x) => x.id === id);
    if (!p) return null;
    // kid-safe mode: a hidden pack cannot be fetched or installed by id either
    if (this.deps.kidMode() && !p.kidSafe) return null;
    return p;
  }

  /** A data: URL for a listed pack's preview (fetched in main: the Den's CSP allows no remote images), or null. */
  async preview(id: unknown): Promise<string | null> {
    const p = this.entry(id);
    if (!p) return null;
    if (this.previews.has(p.id)) return this.previews.get(p.id) ?? null;
    let url: string | null = null;
    try {
      const r = await fetchBytes(this.deps.fetch, p.preview, MAX_PREVIEW_BYTES, this.deps.indexTimeoutMs ?? 15_000, !!this.deps.allowLoopback);
      const type = r.bytes ? sniffImageType(r.bytes) : null;
      if (r.bytes && type) url = `data:${type};base64,${Buffer.from(r.bytes).toString('base64')}`;
    } catch {
      url = null;
    }
    this.previews.set(p.id, url);
    return url;
  }

  /** The author link for a listed pack (github.com only), for shell.openExternal. */
  authorUrl(id: unknown): string | null {
    return this.entry(id)?.authorUrl ?? null;
  }

  /** Download, verify (size + sha256), then install through the normal importer. Kid-safe mode asks a grown-up first. */
  async install(id: unknown): Promise<GalleryInstallResult> {
    const p = this.entry(id);
    if (!p) return { ok: false, error: 'That pet is not in the gallery list.' };
    if (this.installing.has(p.id)) return { ok: false, cancelled: true };
    if (this.deps.kidMode() && !(await this.deps.confirmGrownUp({ kind: 'install', name: p.name }))) return { ok: false, cancelled: true };
    this.installing.add(p.id);
    let dir: string | null = null;
    try {
      let r: { status: number; bytes?: Uint8Array };
      try {
        // read one byte past the promised size, so a longer file is caught as a size mismatch
        r = await fetchBytes(this.deps.fetch, p.download, Math.min(p.size + 1, MAX_GALLERY_PACK_BYTES), this.deps.downloadTimeoutMs ?? 120_000, !!this.deps.allowLoopback);
      } catch (err) {
        if (err instanceof TooLargeError) return { ok: false, error: `${p.name} is larger than the gallery says, so it was not installed.` };
        return { ok: false, error: `Couldn't download ${p.name}. Check your connection and try again.` };
      }
      if (!r.bytes) return { ok: false, error: `Couldn't download ${p.name} (HTTP ${r.status}).` };
      const problem = checkGalleryDownload(p, r.bytes.byteLength, sha256Hex(r.bytes));
      if (problem) return { ok: false, error: problem };
      dir = await this.deps.makeTempDir();
      const zip = path.join(dir, `${p.id}.zip`);
      await fs.writeFile(zip, r.bytes);
      const installed = await this.deps.installZip(zip, p.id);
      return { ok: true, id: installed.id, name: installed.name };
    } catch (err) {
      return { ok: false, error: (err as Error).message || 'Install failed.' };
    } finally {
      this.installing.delete(p.id);
      if (dir) await fs.rm(dir, { recursive: true, force: true }).catch(() => undefined);
    }
  }
}
