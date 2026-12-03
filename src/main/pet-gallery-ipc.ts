/**
 * Electron wiring for Den › Gallery (src/main/pet-gallery.ts) and "Import Shimeji…" (src/main/shimeji-import.ts).
 *
 * Network: the gallery uses its own in-memory session whose every request (redirects included) must pass the gallery
 * host allowlist, like the updater does. Nothing is fetched until the user clicks "Browse pets".
 */
import { app, dialog, ipcMain, session, shell, type IpcMainInvokeEvent } from 'electron';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { GALLERY_INDEX_URL, GALLERY_REPO_URL, isAllowedGalleryUrl, type GalleryInstallResult, type GalleryStatus } from '../shared/pet-gallery.js';
import type { ImportResult } from '../shared/ipc.js';
import { isAllowedExternalUrl } from '../shared/watch/settings-urls.js';
import { pushSettingsChanged, type IpcDeps } from './ipc.js';
import { PackError } from './packs.js';
import { PetGallery, type FetchLike, type GrownUpAsk } from './pet-gallery.js';
import { settingsWindow } from './settings-window.js';
import { importShimeji } from './shimeji-import.js';

const GALLERY_PARTITION = 'perch-gallery';

/** Channel names (inlined again in the sandboxed preload; keep in step). */
export const GALLERY_CH = {
  view: 'gallery:view',
  browse: 'gallery:browse',
  preview: 'gallery:preview',
  install: 'gallery:install',
  openAuthor: 'gallery:open-author',
  openRepo: 'gallery:open-repo',
  importShimeji: 'packs:import-shimeji',
} as const;

/** The dev-only index override: PERCH_GALLERY_INDEX (a local test server) in an unpackaged build. */
function indexSource(): { url: string; allowLoopback: boolean } {
  const env = process.env.PERCH_GALLERY_INDEX;
  if (!app.isPackaged && env && isAllowedGalleryUrl(env, { allowLoopback: true })) return { url: env, allowLoopback: true };
  return { url: GALLERY_INDEX_URL, allowLoopback: false };
}

let guarded = false;
function gallerySession(allowLoopback: boolean): Electron.Session {
  const ses = session.fromPartition(GALLERY_PARTITION, { cache: false });
  if (!guarded) {
    guarded = true;
    ses.webRequest.onBeforeRequest((details, cb) => {
      const ok = isAllowedGalleryUrl(details.url, { allowLoopback });
      if (!ok) console.warn('[perch gallery] blocked host:', details.url.slice(0, 120));
      cb({ cancel: !ok });
    });
  }
  return ses;
}

function grownUpDialog(deps: IpcDeps, ask: GrownUpAsk): Promise<boolean> {
  const opts =
    ask.kind === 'browse'
      ? {
          message: 'Kid-safe mode is on. Is a grown-up opening the gallery?',
          detail: 'Browsing downloads a list of pets made by the Perch community from GitHub. Only pets marked kid-safe are shown.',
        }
      : {
          message: `Is a grown-up installing “${ask.name}”?`,
          detail: 'This downloads a pet made by someone in the Perch community from GitHub. Perch checks it before installing, and pets are pictures only, never programs.',
        };
  return deps.overlays
    .yieldForDialog(() =>
      dialog.showMessageBox({
        type: 'question',
        title: 'Grown-up check',
        ...opts,
        buttons: ['Yes, a grown-up agrees', 'Cancel'],
        defaultId: 1,
        cancelId: 1,
      }),
    )
    .then((r) => r.response === 0);
}

/** "Import Shimeji…" from the Den: pick a folder or .zip, convert, install, switch to it. */
export async function importShimejiInteractive(deps: IpcDeps): Promise<ImportResult> {
  let properties: ('openFile' | 'openDirectory')[] = ['openFile', 'openDirectory'];
  if (process.platform !== 'darwin') {
    const q = await deps.overlays.yieldForDialog(() =>
      dialog.showMessageBox({
        type: 'question',
        title: 'Import a Shimeji',
        message: 'Import a Shimeji from a .zip file or from a folder?',
        detail: 'Either way it needs the shime1.png … shime46.png images.',
        buttons: ['Zip file…', 'Folder…', 'Cancel'],
        defaultId: 1,
        cancelId: 2,
      }),
    );
    if (q.response === 2) return { ok: false, cancelled: true };
    properties = q.response === 0 ? ['openFile'] : ['openDirectory'];
  }
  const result = await dialog.showOpenDialog({
    title: 'Import a Shimeji (the folder or .zip with shime1.png … shime46.png)',
    properties,
    filters: properties[0] === 'openFile' ? [{ name: 'Shimeji images', extensions: ['zip'] }] : [],
    buttonLabel: 'Import',
  });
  if (result.canceled || result.filePaths.length === 0) return { ok: false, cancelled: true };
  try {
    const pack = await importShimeji(deps.packs, result.filePaths[0]);
    deps.store.update({ petId: pack.manifest.id });
    deps.pet.refreshPack();
    pushSettingsChanged(deps);
    return { ok: true, id: pack.manifest.id, name: pack.manifest.name };
  } catch (err) {
    const message = err instanceof PackError ? err.message : `Import failed: ${(err as Error).message}`;
    void deps.overlays.yieldForDialog(() => dialog.showErrorBox('Could not import Shimeji', message));
    return { ok: false, error: message };
  }
}

export function registerPetGalleryIpc(deps: IpcDeps): PetGallery {
  const src = indexSource();
  const fetchFn: FetchLike = (url, init) => gallerySession(src.allowLoopback).fetch(url, { signal: init.signal, redirect: 'follow', cache: 'no-store', credentials: 'omit' });
  const gallery = new PetGallery({
    fetch: fetchFn,
    indexUrl: src.url,
    allowLoopback: src.allowLoopback,
    kidMode: () => deps.store.get().kidMode,
    installedIds: () => new Set(deps.packs.list().filter((p) => !p.builtIn).map((p) => p.manifest.id)),
    confirmGrownUp: (ask) => grownUpDialog(deps, ask),
    installZip: async (zip, expectId) => {
      const pack = await deps.packs.importFrom(zip, { expectId });
      return { id: pack.manifest.id, name: pack.manifest.name };
    },
    makeTempDir: () => fs.mkdtemp(path.join(os.tmpdir(), 'perch-gallery-')),
  });

  const fromSettings = (e: IpcMainInvokeEvent): boolean =>
    !!e.senderFrame && e.senderFrame === e.sender.mainFrame && !e.sender.isDestroyed() && settingsWindow()?.webContents === e.sender;

  ipcMain.handle(GALLERY_CH.view, (e): GalleryStatus | null => (fromSettings(e) ? gallery.view() : null));
  ipcMain.handle(GALLERY_CH.browse, (e) => (fromSettings(e) ? gallery.browse() : null));
  ipcMain.handle(GALLERY_CH.preview, (e, id: unknown) => (fromSettings(e) ? gallery.preview(id) : null));
  ipcMain.handle(GALLERY_CH.install, async (e, id: unknown): Promise<GalleryInstallResult> => {
    if (!fromSettings(e)) return { ok: false, error: 'not allowed' };
    const r = await gallery.install(id);
    if (r.ok) {
      deps.store.update({ petId: r.id });
      deps.pet.refreshPack();
      pushSettingsChanged(deps);
    }
    return r;
  });
  ipcMain.handle(GALLERY_CH.openAuthor, (e, id: unknown) => {
    if (!fromSettings(e)) return;
    const url = gallery.authorUrl(id);
    if (url && isAllowedExternalUrl(url)) void shell.openExternal(url);
  });
  ipcMain.handle(GALLERY_CH.openRepo, (e) => {
    if (fromSettings(e) && isAllowedExternalUrl(GALLERY_REPO_URL)) void shell.openExternal(GALLERY_REPO_URL);
  });
  ipcMain.handle(GALLERY_CH.importShimeji, (e) => (fromSettings(e) ? importShimejiInteractive(deps) : { ok: false, error: 'not allowed' }));
  return gallery;
}
