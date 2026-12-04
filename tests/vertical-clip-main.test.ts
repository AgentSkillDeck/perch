import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => {
  const { mkdtempSync } = require('node:fs') as typeof import('node:fs');
  const p = require('node:path') as typeof import('node:path');
  const root = mkdtempSync(p.join((require('node:os') as typeof import('node:os')).tmpdir(), 'perch-vclip-'));
  const dirs: Record<string, string> = { userData: p.join(root, 'ud'), temp: p.join(root, 'tmp'), videos: p.join(root, 'Movies'), pictures: p.join(root, 'Pictures'), home: root };
  return { root, dirs, showSaveDialog: vi.fn() };
});
vi.mock('electron', () => ({
  app: { getPath: (k: string) => h.dirs[k] ?? h.root, on: vi.fn() },
  BrowserWindow: class {},
  ipcMain: { handle: vi.fn(), on: vi.fn() },
  nativeImage: {},
  clipboard: { write: vi.fn() },
  ClipboardItem: class {},
  dialog: { showSaveDialog: (...a: unknown[]) => h.showSaveDialog(...a) },
  Notification: { isSupported: () => false },
  shell: {},
  screen: {},
  Menu: {},
}));
import { Share } from '../src/main/share/index';
const { root, dirs, showSaveDialog } = h;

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

describe('main: saving the MP4', () => {
  const mp4 = new Uint8Array([0, 0, 0, 16, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d, 0, 0, 2, 0]);
  const name = 'perch-meet-rex-2026-12-04-120000.mp4';
  it('starts the dialog in Movies with the suggested name and writes the bytes', async () => {
    const out = path.join(dirs.videos, 'mine');
    showSaveDialog.mockResolvedValue({ canceled: false, filePath: out });
    expect(await share.saveVideo(mp4, name)).toBe('mine.mp4');
    expect(showSaveDialog.mock.calls[0][0].defaultPath).toBe(path.join(dirs.videos, name));
    expect(Array.from(readFileSync(`${out}.mp4`))).toEqual(Array.from(mp4));
  });
  it('cancel saves nothing', async () => {
    showSaveDialog.mockResolvedValue({ canceled: true, filePath: '' });
    expect(await share.saveVideo(mp4, name)).toBeNull();
  });
  it('refuses bytes that are not an MP4, and odd names, before any dialog', async () => {
    expect(await share.saveVideo(new Uint8Array([1, 2, 3]), name)).toBeNull();
    expect(await share.saveVideo(mp4, '../../evil.mp4')).toBeNull();
    expect(await share.saveVideo('not bytes', name)).toBeNull();
    expect(showSaveDialog).not.toHaveBeenCalled();
    expect(existsSync(path.join(dirs.videos, 'evil.mp4'))).toBe(false);
  });
});
