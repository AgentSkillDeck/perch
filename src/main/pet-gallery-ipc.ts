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
import { PetGallery, type FetchLike } from './pet-gallery.js';
import { settingsWindow } from './settings-window.js';
import { importShimeji } from './shimeji-import.js';
import { importCodexFromLink, importCodexFromPath, type CodexImportDeps } from './codex-import.js';
import type { CodexImportReply } from '../shared/pet-gallery.js';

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
  codexFile: 'codex:import-file',
  codexLink: 'codex:import-link',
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

/** "Import Shimeji…" from the Den: pick a folder or .zip, convert, install, switch to it. */
export async function importShimejiInteractive(deps: IpcDeps): Promise<ImportResult> {
  let properties: ('openFile' | 'openDirectory')[] = ['openFile', 'openDirectory'];
  if (process.platform !== 'darwin') {
    const q = await deps.overlays.yieldForDialog((signal) =>
      dialog.showMessageBox({
      signal,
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
    void deps.overlays.yieldForDialog((signal) => dialog.showMessageBox({ signal, type: 'error', message: 'Could not import Shimeji', detail: message }));
    return { ok: false, error: message };
  }
}

/** "Import a Codex pet" → "Choose file…": a Codex pet folder, its pet.json, or a .zip. Errors go back to the Den. */
async function importCodexFileInteractive(deps: IpcDeps, codex: CodexImportDeps): Promise<CodexImportReply> {
  let properties: ('openFile' | 'openDirectory')[] = ['openFile', 'openDirectory'];
  if (process.platform !== 'darwin') {
    const q = await deps.overlays.yieldForDialog((signal) =>
      dialog.showMessageBox({
        signal,
        type: 'question',
        title: 'Import a Codex pet',
        message: 'Import a Codex pet from a .zip or pet.json, or from its folder?',
        detail: 'A Codex pet is a pet.json and a spritesheet.webp.',
        buttons: ['File…', 'Folder…', 'Cancel'],
        defaultId: 1,
        cancelId: 2,
      }),
    );
    if (q.response === 2) return { ok: false, cancelled: true };
    properties = q.response === 0 ? ['openFile'] : ['openDirectory'];
  }
  const result = await dialog.showOpenDialog({
    title: 'Import a Codex pet (its folder, pet.json or .zip)',
    properties,
    filters: properties[0] === 'openFile' ? [{ name: 'Codex pet', extensions: ['zip', 'json'] }] : [],
    buttonLabel: 'Import',
  });
  if (result.canceled || result.filePaths.length === 0) return { ok: false, cancelled: true };
  return finishCodex(deps, () => importCodexFromPath(result.filePaths[0], codex));
}

async function finishCodex(deps: IpcDeps, run: () => Promise<{ id: string; name: string; author: string; licence: string }>): Promise<CodexImportReply> {
  try {
    const r = await run();
    deps.store.update({ petId: r.id });
    deps.pet.refreshPack();
    pushSettingsChanged(deps);
    return { ok: true, ...r };
  } catch (err) {
    return { ok: false, error: err instanceof PackError ? err.message : `Import failed: ${(err as Error).message}` };
  }
}

export function registerPetGalleryIpc(deps: IpcDeps): PetGallery {
  const src = indexSource();
  const fetchFn: FetchLike = (url, init) => gallerySession(src.allowLoopback).fetch(url, { signal: init.signal, redirect: 'follow', credentials: 'omit' });
  const gallery = new PetGallery({
    fetch: fetchFn,
    indexUrl: src.url,
    allowLoopback: src.allowLoopback,
    kidMode: () => deps.store.get().kidMode,
    installedIds: () => new Set(deps.packs.list().filter((p) => !p.builtIn).map((p) => p.manifest.id)),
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

  // Codex pets: links fetch only raw.githubusercontent.com through the gallery session (its allowlist holds)
  const codex: CodexImportDeps = {
    fetch: fetchFn,
    installFolder: async (dir) => {
      const pack = await deps.packs.importFrom(dir);
      return { id: pack.manifest.id, name: pack.manifest.name };
    },
    makeTempDir: () => fs.mkdtemp(path.join(os.tmpdir(), 'perch-codex-')),
  };
  let codexBusy = false;
  const once = async (run: () => Promise<CodexImportReply>): Promise<CodexImportReply> => {
    if (codexBusy) return { ok: false, cancelled: true };
    codexBusy = true;
    try {
      return await run();
    } finally {
      codexBusy = false;
    }
  };
  ipcMain.handle(GALLERY_CH.codexFile, (e): Promise<CodexImportReply> | CodexImportReply =>
    fromSettings(e) ? once(() => importCodexFileInteractive(deps, codex)) : { ok: false, error: 'not allowed' },
  );
  ipcMain.handle(GALLERY_CH.codexLink, (e, link: unknown): Promise<CodexImportReply> | CodexImportReply =>
    fromSettings(e) && typeof link === 'string' && link.length <= 500
      ? once(() => finishCodex(deps, () => importCodexFromLink(link, codex)))
      : { ok: false, error: 'not allowed' },
  );
  return gallery;
}
