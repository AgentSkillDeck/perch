// Preload for the Den (the window that replaced Settings). Sandboxed; self-contained.
import { contextBridge, ipcRenderer } from 'electron';
import type { SettingsApi, SettingsSnapshot } from '../shared/ipc.js';
import type { Settings } from '../shared/settings.js';
import type { UpdatesApi, UpdateState } from '../shared/updates.js';
import type { ScrapbookApi } from '../shared/scrapbook.js';
import type { GalleryApi } from '../shared/pet-gallery.js';
import type { WardrobeApi } from '../shared/wardrobe.js';
import type { BugReportApi } from '../shared/bug-report.js';
import type { MyPetApi, PhotoMode } from '../shared/my-pet/api.js';
import type { AgentHooksApi } from '../shared/agent-hooks.js';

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
  showStreamWindow: () => ipcRenderer.send('stream:show-window'),
  clearStreamGuests: () => ipcRenderer.send('stream:clear-guests'),
  exportCard: (petId: string, bio: string, includePhoto?: boolean) => ipcRenderer.invoke('friends:export', String(petId).slice(0, 16), String(bio).slice(0, 400), includePhoto === true),
  copyCardLink: (petId: string, bio: string) => ipcRenderer.invoke('friends:copy-link', String(petId).slice(0, 16), String(bio).slice(0, 400)),
  openCard: () => ipcRenderer.invoke('friends:open'),
  importCardText: (text: string) => ipcRenderer.invoke('friends:import-text', String(text)),
  sendVisitorHome: () => ipcRenderer.invoke('friends:send-home'),
};

contextBridge.exposeInMainWorld('perchSettings', api);

// Den › Wardrobe (src/main/wardrobe.ts): the honour-system supporter tick and the Ko-fi link.
const wardrobe: WardrobeApi = {
  setSupporter: (on: boolean) => ipcRenderer.invoke('wardrobe:supporter', on === true),
  openKofi: () => ipcRenderer.invoke('wardrobe:kofi'),
};
contextBridge.exposeInMainWorld('perchWardrobe', wardrobe);

// Den › Report a bug (src/main/bug-report.ts). Channel names inlined: keep in step with BUG_REPORT_CH.
const bugReport: BugReportApi = {
  preview: () => ipcRenderer.invoke('bugreport:preview'),
  open: (description: string) => ipcRenderer.invoke('bugreport:open', String(description).slice(0, 4000)),
  copy: (description: string) => ipcRenderer.invoke('bugreport:copy', String(description).slice(0, 4000)),
};
contextBridge.exposeInMainWorld('perchBugReport', bugReport);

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

// The Scrapbook pane (src/main/share). Channel names inlined like the updates ones; keep them in step with
// SCRAPBOOK_CH in src/shared/scrapbook.ts (a test checks this).
const scrapbook: ScrapbookApi = {
  state: () => ipcRenderer.invoke('scrapbook:state'),
  reveal: (name: string) => ipcRenderer.send('scrapbook:reveal', String(name).slice(0, 120)),
  openFolder: () => ipcRenderer.send('scrapbook:open-folder'),
  card: () => ipcRenderer.invoke('scrapbook:card'),
  saveCard: (png: Uint8Array) => ipcRenderer.invoke('scrapbook:save-card', png instanceof Uint8Array ? png : new Uint8Array(0)),
  copyCard: (png: Uint8Array) => ipcRenderer.invoke('scrapbook:copy-card', png instanceof Uint8Array ? png : new Uint8Array(0)),
  supportGate: () => ipcRenderer.invoke('scrapbook:support-gate'),
  capture: (kind: 'photo' | 'clip') => ipcRenderer.send('scrapbook:capture', kind === 'clip' ? 'clip' : 'photo'),
  verticalSource: (name: string, opts: { includePhoto: boolean }) => ipcRenderer.invoke('scrapbook:vertical-source', String(name).slice(0, 120), { includePhoto: opts?.includePhoto === true }),
  meetSource: (opts: { includePhoto: boolean; preset: 'vertical' | 'square' }) =>
    ipcRenderer.invoke('scrapbook:meet-source', { includePhoto: opts?.includePhoto === true, preset: opts?.preset === 'square' ? 'square' : 'vertical' }),
  takeMeet: () => ipcRenderer.invoke('scrapbook:take-meet'),
  onMeetNow: (cb: () => void) => {
    ipcRenderer.on('scrapbook:meet-now', () => cb());
  },
  revealVideo: () => ipcRenderer.send('scrapbook:reveal-video'),
  saveVideo: (mp4: Uint8Array, name: string) => ipcRenderer.invoke('scrapbook:save-video', mp4 instanceof Uint8Array ? mp4 : new Uint8Array(0), String(name).slice(0, 120)),
  copyVideo: (mp4: Uint8Array, name: string) => ipcRenderer.invoke('scrapbook:copy-video', mp4 instanceof Uint8Array ? mp4 : new Uint8Array(0), String(name).slice(0, 120)),
};

contextBridge.exposeInMainWorld('perchScrapbook', scrapbook);
// Den › Gallery and "Import Shimeji…" (src/main/pet-gallery-ipc.ts). Channel names inlined: keep in step with GALLERY_CH.
const gallery: GalleryApi = {
  view: () => ipcRenderer.invoke('gallery:view'),
  browse: () => ipcRenderer.invoke('gallery:browse'),
  preview: (id: string) => ipcRenderer.invoke('gallery:preview', String(id).slice(0, 64)),
  install: (id: string) => ipcRenderer.invoke('gallery:install', String(id).slice(0, 64)),
  openAuthor: (id: string) => ipcRenderer.invoke('gallery:open-author', String(id).slice(0, 64)),
  openRepo: () => ipcRenderer.invoke('gallery:open-repo'),
  importShimeji: () => ipcRenderer.invoke('packs:import-shimeji'),
  importCodexFile: () => ipcRenderer.invoke('codex:import-file'),
  importCodexLink: (link: string) => ipcRenderer.invoke('codex:import-link', String(link).slice(0, 500)),
};

contextBridge.exposeInMainWorld('perchGallery', gallery);

// Den › Pets › Make one like my pet (src/main/my-pet.ts). Channel names inlined: keep in step with MY_PET_CH.
const myPet: MyPetApi = {
  choosePhoto: () => ipcRenderer.invoke('mypet:choose-photo'),
  photo: (petId: string) => ipcRenderer.invoke('mypet:photo', String(petId).slice(0, 16)),
  forgetPhoto: (petId: string) => ipcRenderer.invoke('mypet:forget-photo', String(petId).slice(0, 16)),
  apply: (request: unknown, photo: Uint8Array | null, mode: PhotoMode) =>
    ipcRenderer.invoke('mypet:apply', request, photo instanceof Uint8Array ? photo : null, mode === 'replace' || mode === 'forget' ? mode : 'keep'),
};
contextBridge.exposeInMainWorld('perchMyPet', myPet);

// Den › Coding agents › Answer from Perch (src/main/agents/hooks-feature.ts). Channel names inlined: keep in step
// with AGENT_HOOKS_CH. Turning it on goes through a consent dialog in main; a page can't skip it.
const agentHooks: AgentHooksApi = {
  status: () => ipcRenderer.invoke('agenthooks:status'),
  enable: () => ipcRenderer.invoke('agenthooks:enable'),
  disable: () => ipcRenderer.invoke('agenthooks:disable'),
};
contextBridge.exposeInMainWorld('perchAgentHooks', agentHooks);
