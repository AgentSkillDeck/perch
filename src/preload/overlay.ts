// Preload for the overlay window. Runs sandboxed: only `electron` may be required,
// so keep this file self-contained (type-only imports are erased).
import { contextBridge, ipcRenderer } from 'electron';
import type { GestureMessage, OverlayApi, OverlayInit, PetSnapshot, RuntimeConfig, ShapeMessage, TrickMessage } from '../shared/ipc.js';

const api: OverlayApi = {
  onInit(cb) {
    ipcRenderer.on('overlay:init', (_e, init: OverlayInit, config: RuntimeConfig, pet: PetSnapshot) => cb(init, config, pet));
  },
  onConfig(cb) {
    ipcRenderer.on('overlay:config', (_e, config: RuntimeConfig) => cb(config));
  },
  onPet(cb) {
    ipcRenderer.on('overlay:pet', (_e, pet: PetSnapshot) => cb(pet));
  },
  onTrick(cb) {
    ipcRenderer.on('overlay:trick', (_e, msg: TrickMessage) => cb(msg));
  },
  onClearEffects(cb) {
    ipcRenderer.on('overlay:clear-effects', () => cb());
  },
  setInteractive(interactive: boolean) {
    ipcRenderer.send('overlay:set-interactive', Boolean(interactive));
  },
  setShape(shape: ShapeMessage) {
    ipcRenderer.send('overlay:shape', shape);
  },
  gesture(g: GestureMessage) {
    ipcRenderer.send('overlay:gesture', g);
  },
  fetchTarget(x: number) {
    ipcRenderer.send('overlay:fetch-target', Number(x));
  },
  effectsActive(active: boolean) {
    ipcRenderer.send('overlay:effects-active', Boolean(active));
  },
  trickDone(id: string) {
    ipcRenderer.send('overlay:trick-done', String(id));
  },
  log(message: string) {
    ipcRenderer.send('overlay:log', String(message).slice(0, 2000));
  },
};

contextBridge.exposeInMainWorld('perch', api);
