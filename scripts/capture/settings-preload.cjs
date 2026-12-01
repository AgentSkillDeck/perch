// Capture-harness stand-in for src/preload/settings.ts (window.perchSettings), backed by ipcMain handlers in shoot.cjs.
const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('perchSettings', {
  get: () => ipcRenderer.invoke('settings:get'),
  set: (p) => ipcRenderer.invoke('settings:set', p),
  importPack: () => Promise.resolve({ ok: false, cancelled: true }),
  removePack: () => ipcRenderer.invoke('settings:get'),
  openPetsFolder: () => Promise.resolve(),
  rescanBrains: () => ipcRenderer.invoke('settings:get'),
  onChanged: (cb) => ipcRenderer.on('settings:changed', (_e, s) => cb(s)),
  onShowPane: (cb) => ipcRenderer.on('settings:show-pane', (_e, p) => cb(p)),
  setPane: () => undefined,
  openDocs: () => undefined,
  home: () => ipcRenderer.invoke('den:home'),
  act: () => undefined,
});
