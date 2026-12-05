import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => {
  const { mkdtempSync } = require('node:fs') as typeof import('node:fs');
  const p = require('node:path') as typeof import('node:path');
  const root = mkdtempSync(p.join((require('node:os') as typeof import('node:os')).tmpdir(), 'perch-vclip-'));
  const dirs: Record<string, string> = { userData: p.join(root, 'ud'), temp: p.join(root, 'tmp'), videos: p.join(root, 'Movies'), downloads: p.join(root, 'Downloads'), pictures: p.join(root, 'Pictures'), home: root };
  return { root, dirs, showSaveDialog: vi.fn(), showItemInFolder: vi.fn() };
});
vi.mock('electron', () => ({
  app: { getPath: (k: string) => h.dirs[k] ?? h.root, on: vi.fn(), isPackaged: false },
  BrowserWindow: class {},
  ipcMain: { handle: vi.fn(), on: vi.fn() },
  nativeImage: {},
  clipboard: { write: vi.fn() },
  ClipboardItem: class {},
  dialog: { showSaveDialog: (...a: unknown[]) => h.showSaveDialog(...a) },
  Notification: { isSupported: () => false },
  shell: { showItemInFolder: (...a: unknown[]) => h.showItemInFolder(...a) },
  screen: {},
  Menu: {},
}));
import { Share } from '../src/main/share/index';
const { root, dirs, showSaveDialog, showItemInFolder } = h;

const pet = (id: string, species: string, name: string) => ({ petId: id, species: () => species, petName: () => name });
const lead = pet('p_000000', 'cat', 'Biscuit');
const dog = pet('p_000001', 'dog', 'Rex');
const share = new Share({
  store: { get: () => ({ keepDiary: false }) } as never,
  packs: {} as never,
  overlays: {} as never,
  lead: () => lead as never,
  pets: () => [lead, dog] as never,
  demo: true,
  yieldDialog: <T,>(fn: () => T | Promise<T>) => Promise.resolve(fn()),
});
const GIF = 'perch-dog-2026-12-04-120000.gif';
const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 0xff, 0xd9]);

afterAll(() => rmSync(root, { recursive: true, force: true }));

beforeEach(() => {
  for (const d of Object.values(dirs)) mkdirSync(d, { recursive: true });
  mkdirSync(share.folder(), { recursive: true });
  writeFileSync(path.join(share.folder(), GIF), 'GIF89a…');
  mkdirSync(path.join(dirs.userData, 'my-pet'), { recursive: true });
  writeFileSync(path.join(dirs.userData, 'my-pet', 'p_000001.jpg'), jpeg);
  showSaveDialog.mockReset();
});

describe('main: the vertical clip source', () => {
  it('sends the clip, its pet (by species) and no photo unless asked', async () => {
    const r = await share.verticalSource(GIF, { includePhoto: false });
    expect(r && 'gif' in r && r.petName).toBe('Rex');
    expect(r && 'gif' in r && r.photo).toBeNull();
    expect(r && 'gif' in r && r.fileName).toMatch(/^perch-meet-rex-\d{4}-\d{2}-\d{2}-\d{6}\.mp4$/);
  });
  it('sends the kept photo when "Include the photo" is ticked', async () => {
    const r = await share.verticalSource(GIF, { includePhoto: true });
    expect(r && 'gif' in r && Array.from(r.photo ?? [])).toEqual(Array.from(jpeg));
  });
  it('a truthy-but-not-true flag is not a yes', async () => {
    for (const opts of [{ includePhoto: 'yes' }, { includePhoto: 1 }, null, 'includePhoto'])
      expect((await share.verticalSource(GIF, opts)) as { photo: unknown }).toMatchObject({ photo: null });
  });
  it('a missing clip is said plainly; no kept photo means none, even when ticked', async () => {
    expect(await share.verticalSource('perch-cat-2026-12-04-120000.gif', { includePhoto: true })).toEqual({ error: 'That clip has gone from its folder.' });
    writeFileSync(path.join(share.folder(), 'perch-cat-2026-12-04-120000.gif'), 'GIF89a…');
    expect(await share.verticalSource('perch-cat-2026-12-04-120000.gif', { includePhoto: true })).toMatchObject({ petName: 'Biscuit', photo: null });
  });
  it('refuses names that are not Perch clips', async () => {
    for (const n of ['../secret.gif', 'perch-cat-2026-12-04-120000.png', 'holiday.gif', 42]) expect(await share.verticalSource(n, {})).toBeNull();
  });
});

describe('main: saving the clip (no dialog: straight to Movies, else Downloads)', () => {
  const mp4 = new Uint8Array([0, 0, 0, 16, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d, 0, 0, 2, 0]);
  const webm = new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 0x9f, 0x42, 0x86, 0x81, 1, 0x42, 0xf7, 0x81, 1, 0x42]);
  const name = 'perch-meet-rex-2026-12-04-120000.mp4';
  const real = new Share({ store: { get: () => ({ keepDiary: false }) } as never, packs: {} as never, overlays: {} as never, lead: () => lead as never, demo: false });
  it('writes the bytes into Movies under the suggested name, never over another clip, and asks nothing', async () => {
    expect(await real.saveVideo(mp4, name)).toEqual({ name, folder: path.join(dirs.videos) });
    expect(Array.from(readFileSync(path.join(dirs.videos, name)))).toEqual(Array.from(mp4));
    expect(await real.saveVideo(mp4, name)).toMatchObject({ name: 'perch-meet-rex-2026-12-04-120000-2.mp4' });
    expect(showSaveDialog).not.toHaveBeenCalled();
  });
  it('a WebM is saved as .webm; the bytes must be what the name says', async () => {
    const w = 'perch-meet-rex-square-2026-12-04-120000.webm';
    expect(await real.saveVideo(webm, w)).toMatchObject({ name: w });
    expect(await real.saveVideo(webm, name)).toBeNull();
    expect(await real.saveVideo(mp4, w.replace('rex', 'fido'))).toBeNull();
  });
  it('Downloads when there is no Movies folder', async () => {
    rmSync(dirs.videos, { recursive: true, force: true });
    expect(real.videoFolder()).toBe(dirs.downloads);
    expect(await real.saveVideo(mp4, 'perch-meet-rex-2026-12-04-130000.mp4')).toMatchObject({ folder: dirs.downloads });
  });
  it('an unpackaged test copy can point clips at its own folder (absolute paths only)', () => {
    process.env.PERCH_CLIP_DIR = path.join(root, 'clip-demo');
    expect(real.videoFolder()).toBe(path.join(root, 'clip-demo'));
    process.env.PERCH_CLIP_DIR = 'relative/dir';
    expect(real.videoFolder()).toBe(dirs.videos);
    delete process.env.PERCH_CLIP_DIR;
  });
  it('Reveal shows only the clip just saved', async () => {
    showItemInFolder.mockReset();
    const fresh = new Share({ store: { get: () => ({ keepDiary: false }) } as never, packs: {} as never, overlays: {} as never, lead: () => lead as never, demo: false });
    fresh.revealVideo();
    expect(showItemInFolder).not.toHaveBeenCalled();
    await fresh.saveVideo(mp4, 'perch-meet-rex-2026-12-04-140000.mp4');
    fresh.revealVideo();
    expect(showItemInFolder).toHaveBeenCalledWith(path.join(dirs.videos, 'perch-meet-rex-2026-12-04-140000.mp4'));
  });
  it('refuses bytes that are not a video, and odd names', async () => {
    expect(await share.saveVideo(new Uint8Array([1, 2, 3]), name)).toBeNull();
    expect(await share.saveVideo(mp4, '../../evil.mp4')).toBeNull();
    expect(await share.saveVideo(mp4, 'perch-meet-rex-2026-12-04-120000.mov')).toBeNull();
    expect(await share.saveVideo('not bytes', name)).toBeNull();
    expect(existsSync(path.join(dirs.videos, 'evil.mp4'))).toBe(false);
  });
});

describe('main: the 3D "Meet my Perch" source and the popover request', () => {
  const pack = (type: string) => ({ manifest: { id: 'cat', type } });
  const pc = { ...lead, currentPack: {}, inst: () => ({ color: 'ginger', wear: { head: 'party-hat' } }) };
  const make = (type = 'procedural', paused = false, history?: object) => {
    const s = new Share({
      store: { get: () => ({ keepDiary: true, paused, disabledTricks: ['dance'] }) } as never,
      packs: { info: () => pack(type) } as never,
      overlays: {} as never,
      lead: () => pc as never,
      demo: true,
    });
    if (history) (s as unknown as { history: object }).history = history;
    return s;
  };
  it("sends the pet's pack, colour, wear, tricks and names, and no photo unless asked", async () => {
    const r = await make().meetSource({ preset: 'square' });
    expect(r).toMatchObject({ packId: 'cat', three: true, color: 'ginger', wear: { head: 'party-hat' }, petName: 'Biscuit', species: 'cat', disabled: ['dance'], photo: null });
    if ('error' in r) throw new Error('no source');
    expect(r.fileNames.mp4).toMatch(/^perch-meet-biscuit-square-\d{4}-\d{2}-\d{2}-\d{6}\.mp4$/);
    expect(r.fileNames.webm).toMatch(/\.webm$/);
    expect(Number.isInteger(r.seed)).toBe(true);
  });
  it('the favourite trick comes from the diary', async () => {
    const day = { day: '2026-12-01', taps: 0, pets: 0, treats: 0, tricks: 5, games: 0, naps: 0, comas: 0, species: [], trickIds: { spin: 4, backflip: 1 } };
    const r = await make('procedural', false, { version: 1, days: [day] }).meetSource({});
    expect(r).toMatchObject({ favourite: 'spin' });
  });
  it('a sprite pet is not drawn in 3D; a paused Perch says so', async () => {
    expect(await make('sprite').meetSource({})).toMatchObject({ three: false });
    expect(await make('procedural', true).meetSource({})).toEqual({ error: 'Perch is paused. Wake it up first, then try again.' });
  });
  it('the popover request is taken once, and goes stale', () => {
    const s = make();
    expect(s.takeMeet()).toBeNull();
    s.requestMeet('vertical');
    expect(s.takeMeet()).toBe('vertical');
    expect(s.takeMeet()).toBeNull();
    vi.useFakeTimers();
    s.requestMeet('square');
    vi.advanceTimersByTime(31_000);
    expect(s.takeMeet()).toBeNull();
    vi.useRealTimers();
  });
});
