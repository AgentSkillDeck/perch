// Preload for the settings window. Sandboxed; self-contained.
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
};

contextBridge.exposeInMainWorld('perchSettings', api);
