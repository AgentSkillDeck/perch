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
// window.perchUpdates stand-in: an up-to-date install on the beta channel (src/shared/updates.ts UpdateState)
const updateState = {
  status: 'up-to-date', mode: 'auto', disabledReason: null, currentVersion: '0.1.0', channel: 'beta', availableVersion: null,
  progress: null, releaseNotes: null, releaseUrl: null, error: null, lastCheckedAt: Date.now(), message: 'Perch 0.1.0 is up to date.',
};
contextBridge.exposeInMainWorld('perchUpdates', {
  state: () => Promise.resolve(updateState),
  check: () => Promise.resolve(updateState),
  restart: () => undefined,
  openRelease: () => undefined,
  onChanged: () => undefined,
});
