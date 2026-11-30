// Preload for the Den (the window that replaced Settings). Sandboxed; self-contained.
import { contextBridge, ipcRenderer } from 'electron';
import type { SettingsApi, SettingsSnapshot } from '../shared/ipc.js';
import type { Settings } from '../shared/settings.js';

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
};

contextBridge.exposeInMainWorld('perchSettings', api);
