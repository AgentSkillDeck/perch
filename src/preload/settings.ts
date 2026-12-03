// Preload for the Den (the window that replaced Settings). Sandboxed; self-contained.
import { contextBridge, ipcRenderer } from 'electron';
import type { SettingsApi, SettingsSnapshot } from '../shared/ipc.js';
import type { Settings } from '../shared/settings.js';
import type { UpdatesApi, UpdateState } from '../shared/updates.js';
import type { GalleryApi } from '../shared/pet-gallery.js';

const api: SettingsApi = {
  get: () => ipcRenderer.invoke('settings:get'),
  set: (partial: Partial<Settings>) => ipcRenderer.invoke('settings:set', partial),
  importPack: () => ipcRenderer.invoke('packs:import'),
  removePack: (id: string) => ipcRenderer.invoke('packs:remove', String(id)),
  openPetsFolder: () => ipcRenderer.invoke('packs:open-folder'),
  rescanBrains: () => ipcRenderer.invoke('settings:rescan-brains'),
  onChanged(cb) {
    ipcRenderer.on('settings:changed', (_e, snap: SettingsSnapshot) => cb(snap));
  },
  onShowPane(cb) {
    ipcRenderer.on('settings:show-pane', (_e, pane: string) => cb(String(pane)));
  },
  setPane: (pane: string) => ipcRenderer.send('settings:pane', String(pane).slice(0, 32)),
  openDocs: (doc) => ipcRenderer.send('settings:open-docs', String(doc).slice(0, 32)),
  home: () => ipcRenderer.invoke('den:home'),
  act: (a) => ipcRenderer.send('den:act', a),
  petsAction: (type, payload) => ipcRenderer.invoke('pets:action', String(type).slice(0, 20), payload),
};

contextBridge.exposeInMainWorld('perchSettings', api);

// Auto-update (docs/integration/autoupdate.md). Channel names are inlined: a sandboxed preload cannot require
// ../shared at runtime. Keep them in step with UPDATES_CH in src/shared/updates.ts (a test checks this).
const updates: UpdatesApi = {
  state: () => ipcRenderer.invoke('updates:state'),
  check: () => ipcRenderer.invoke('updates:check'),
  restart: () => ipcRenderer.send('updates:restart'),
  openRelease: () => ipcRenderer.send('updates:open-release'),
  onChanged(cb) {
    ipcRenderer.on('updates:changed', (_e, state: UpdateState) => cb(state));
  },
};

contextBridge.exposeInMainWorld('perchUpdates', updates);

// Den › Gallery and "Import Shimeji…" (src/main/pet-gallery-ipc.ts). Channel names inlined: keep in step with GALLERY_CH.
const gallery: GalleryApi = {
  view: () => ipcRenderer.invoke('gallery:view'),
  browse: () => ipcRenderer.invoke('gallery:browse'),
  preview: (id: string) => ipcRenderer.invoke('gallery:preview', String(id).slice(0, 64)),
  install: (id: string) => ipcRenderer.invoke('gallery:install', String(id).slice(0, 64)),
  openAuthor: (id: string) => ipcRenderer.invoke('gallery:open-author', String(id).slice(0, 64)),
  openRepo: () => ipcRenderer.invoke('gallery:open-repo'),
  importShimeji: () => ipcRenderer.invoke('packs:import-shimeji'),
};

contextBridge.exposeInMainWorld('perchGallery', gallery);
