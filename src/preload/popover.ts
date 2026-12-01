// Preload for the menu-bar popover. Sandboxed; self-contained: exactly three channels (src/shared/popover.ts POPOVER_CH).
import { contextBridge, ipcRenderer } from 'electron';
import type { MenuAction, MenuState, PopoverApi } from '../shared/popover.js';

const api: PopoverApi = {
  onState(cb) {
    ipcRenderer.on('popover:state', (_e, s: MenuState) => cb(s));
  },
  act: (a: MenuAction) => ipcRenderer.send('popover:act', a),
  setHeight: (h: number) => ipcRenderer.send('popover:height', Number(h)),
};

contextBridge.exposeInMainWorld('perchMenu', api);
