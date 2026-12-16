// Preload for a desk note window ("Deliver a note"). Sandboxed; self-contained: exactly three channels
// (src/shared/notes.ts NOTE_CH).
import { contextBridge, ipcRenderer } from 'electron';
import type { NoteApi, NoteShow } from '../shared/notes.js';

const api: NoteApi = {
  onShow(cb) {
    ipcRenderer.on('note:show', (_e, s: NoteShow) => cb(s));
  },
  dismiss: () => ipcRenderer.send('note:dismiss'),
  move: (x: number, y: number, done: boolean) => ipcRenderer.send('note:move', Number(x), Number(y), done === true),
};

contextBridge.exposeInMainWorld('perchNote', api);
