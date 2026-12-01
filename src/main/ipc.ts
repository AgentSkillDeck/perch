import { app, dialog, ipcMain, shell, type IpcMainEvent } from 'electron';
import { GESTURE_KINDS, type GestureMessage, type ImportResult, type SettingsSnapshot, type ShapeMessage } from '../shared/ipc.js';
import type { Settings } from '../shared/settings.js';
import { TRICKS } from '../shared/tricks/index.js';
import { launchAtLoginSupported, isLaunchAtLoginEnabled, setLaunchAtLogin } from './login-item.js';
import type { OverlayManager } from './overlay-manager.js';
import { PackError, type PackManager } from './packs.js';
import type { PetController } from './pet-controller.js';
import type { SettingsStore } from './settings-store.js';
import { settingsWindow } from './settings-window.js';
import type { Brain } from './brain/index.js';

export interface IpcDeps {
  store: SettingsStore;
  packs: PackManager;
  overlays: OverlayManager;
  pet: PetController;
  brain: Brain;
  enableSmartReplies(on: boolean): Promise<void>;
  enableMic(on: boolean): Promise<void>;
  /** e.g. rebuild the tray after a rescan */
  onBrainsChanged?: () => void;
  /** the overlay's "Enable" action on the mic-off note */
  openSettings?: () => void;
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null;
}

function isRect(v: unknown): v is { x: number; y: number; width: number; height: number } {
  return (
    isRecord(v) &&
    typeof v.x === 'number' &&
    typeof v.y === 'number' &&
    typeof v.width === 'number' &&
    typeof v.height === 'number' &&
    [v.x, v.y, v.width, v.height].every(Number.isFinite)
  );
}

export function snapshotFor(deps: IpcDeps): SettingsSnapshot {
  return {
    settings: deps.store.get(),
    packs: deps.packs.list().map((p) => deps.packs.info(p)),
    tricks: TRICKS.map((t) => ({ id: t.id, name: t.name, description: t.description })),
    platform: process.platform,
    version: app.getVersion(),
    userPetsDir: deps.packs.userDir,
    launchAtLoginSupported: launchAtLoginSupported() && (app.isPackaged || process.platform === 'linux'),
    brains: deps.brain.statuses(),
  };
}

export function pushSettingsChanged(deps: IpcDeps): void {
  const w = settingsWindow();
  if (w) w.webContents.send('settings:changed', snapshotFor(deps));
}

/** "Import pet…" from the tray or the settings window. */
export async function importPetInteractive(deps: IpcDeps): Promise<ImportResult> {
  const result = await dialog.showOpenDialog({
    title: 'Import a pet (folder or .zip containing pet.json)',
    properties: ['openFile', 'openDirectory'],
    filters: [{ name: 'Pet pack', extensions: ['zip', 'json'] }],
    buttonLabel: 'Import',
  });
  if (result.canceled || result.filePaths.length === 0) return { ok: false, cancelled: true };
  let source = result.filePaths[0];
  if (source.toLowerCase().endsWith('pet.json')) source = source.slice(0, -'pet.json'.length);
  try {
    const pack = await deps.packs.importFrom(source);
    deps.store.update({ petId: pack.manifest.id });
    deps.pet.refreshPack();
    pushSettingsChanged(deps);
    return { ok: true, id: pack.manifest.id, name: pack.manifest.name };
  } catch (err) {
    const message = err instanceof PackError ? err.message : `Import failed: ${(err as Error).message}`;
    dialog.showErrorBox('Could not import pet', message);
    return { ok: false, error: message };
  }
}

export function registerIpc(deps: IpcDeps): void {
  const { overlays, pet, store, packs } = deps;

  const displayOf = (e: IpcMainEvent): number | null => overlays.displayIdFor(e.sender.id);

  // ---- overlay → main ----
  ipcMain.on('overlay:set-interactive', (e, interactive: unknown) => {
    const id = displayOf(e);
    if (id !== null) overlays.setInteractive(id, interactive === true);
  });

  ipcMain.on('overlay:shape', (e, shape: unknown) => {
    const id = displayOf(e);
    if (id === null || !isRecord(shape)) return;
    let msg: ShapeMessage;
    if (shape.full === true) msg = { full: true };
    else if (Array.isArray(shape.rects)) msg = { full: false, rects: shape.rects.filter(isRect).slice(0, 64) };
    else return;
    overlays.setShape(id, msg);
  });

  ipcMain.on('overlay:effects-active', (e, active: unknown) => {
    const id = displayOf(e);
    if (id !== null) overlays.setEffectsActive(id, active === true);
  });

  ipcMain.on('overlay:gesture', (e, g: unknown) => {
    if (displayOf(e) === null || !isRecord(g)) return;
    if (typeof g.type !== 'string' || !(GESTURE_KINDS as readonly string[]).includes(g.type)) return;
    if (typeof g.x !== 'number' || typeof g.y !== 'number' || !Number.isFinite(g.x) || !Number.isFinite(g.y)) return;
    const msg: GestureMessage = { type: g.type as GestureMessage['type'], x: g.x, y: g.y };
    if (typeof g.vx === 'number' && Number.isFinite(g.vx)) msg.vx = g.vx;
    if (typeof g.vy === 'number' && Number.isFinite(g.vy)) msg.vy = g.vy;
    if (typeof g.value === 'number' && Number.isFinite(g.value)) msg.value = g.value;
    pet.handleGesture(msg);
  });

  ipcMain.on('overlay:chat', (e, text: unknown) => {
    if (displayOf(e) !== null && typeof text === 'string') void pet.chat(text, 'message');
  });

  ipcMain.on('overlay:voice-text', (e, text: unknown) => {
    if (displayOf(e) !== null && typeof text === 'string') void pet.chat(text, 'voice');
  });

  ipcMain.on('overlay:stt-progress', (e, p: unknown) => {
    if (displayOf(e) === null || !isRecord(p)) return;
    if (typeof p.status === 'string' && (p.status === 'progress' || p.status === 'download' || p.status === 'done')) {
      const pct = typeof p.progress === 'number' ? ` ${Math.round(p.progress)}%` : '';
      console.log(`[perch stt] ${p.status}${pct} ${typeof p.file === 'string' ? p.file : ''}`);
    }
  });

  ipcMain.on('overlay:fetch-target', (e, x: unknown) => {
    if (displayOf(e) !== null && typeof x === 'number') pet.fetchTarget(x);
  });

  ipcMain.on('overlay:trick-done', (e, id: unknown) => {
    if (displayOf(e) !== null && typeof id === 'string') pet.trickDone(id);
  });

  ipcMain.on('overlay:open-help', (e) => {
    if (displayOf(e) === null) return;
    void pet.openHelp();
  });
  ipcMain.on('overlay:open-settings', (e) => {
    if (displayOf(e) === null) return;
    deps.openSettings?.();
  });

  ipcMain.on('overlay:log', (_e, message: unknown) => {
    if (typeof message === 'string') console.log('[overlay]', message);
  });

  // ---- settings window ↔ main ----
  ipcMain.handle('settings:get', () => snapshotFor(deps));

  ipcMain.handle('settings:set', async (_e, partial: unknown) => {
    if (isRecord(partial)) {
      const p = partial as Partial<Settings>;
      if (typeof p.smartReplies === 'boolean' && p.smartReplies !== store.get().smartReplies) {
        await deps.enableSmartReplies(p.smartReplies);
        delete p.smartReplies;
      }
      if (typeof p.micEnabled === 'boolean' && p.micEnabled !== store.get().micEnabled) {
        await deps.enableMic(p.micEnabled);
        delete p.micEnabled;
      }
      if (typeof p.launchAtLogin === 'boolean' && p.launchAtLogin !== store.get().launchAtLogin) {
        try {
          await setLaunchAtLogin(p.launchAtLogin);
          p.launchAtLogin = app.isPackaged || process.platform === 'linux' ? isLaunchAtLoginEnabled() : p.launchAtLogin;
        } catch (err) {
          dialog.showErrorBox('Launch at login', String((err as Error).message ?? err));
          delete p.launchAtLogin;
        }
      }
      store.update(p);
    }
    const snap = snapshotFor(deps);
    pushSettingsChanged(deps);
    return snap;
  });

  ipcMain.handle('settings:rescan-brains', async () => {
    await deps.brain.rescan();
    deps.onBrainsChanged?.();
    const snap = snapshotFor(deps);
    pushSettingsChanged(deps);
    return snap;
  });

  ipcMain.handle('packs:import', () => importPetInteractive(deps));

  ipcMain.handle('packs:remove', async (_e, id: unknown) => {
    if (typeof id === 'string') {
      try {
        await packs.remove(id);
        if (store.get().petId === id) store.update({ petId: 'cat' });
        pet.refreshPack();
      } catch (err) {
        dialog.showErrorBox('Could not remove pet', String((err as Error).message ?? err));
      }
    }
    const snap = snapshotFor(deps);
    pushSettingsChanged(deps);
    return snap;
  });

  ipcMain.handle('packs:open-folder', async () => {
    await packs.ensureUserDir();
    await shell.openPath(packs.userDir);
  });
}
