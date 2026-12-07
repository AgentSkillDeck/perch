import { app, dialog, ipcMain, shell, type IpcMainEvent, type IpcMainInvokeEvent } from 'electron';
import { micProblemFor } from '../shared/lyrebird/mic.js';
import { UPDATED_BUBBLE_TAP } from '../shared/updates.js';
import { phraseAudio } from './lyre-tts.js';
import { copyVoiceOn, voiceProfile } from '../shared/voice-profiles.js';
import { GESTURE_KINDS, type GestureMessage, type ImportResult, type SettingsSnapshot, type ShapeMessage } from '../shared/ipc.js';
import { pickIpcWritable } from '../shared/settings.js';
import { tricksFor } from '../shared/tricks/index.js';
import { isAllowedExternalUrl } from '../shared/watch/settings-urls.js';
import { launchAtLoginSupported, isLaunchAtLoginEnabled, setLaunchAtLogin } from './login-item.js';
import type { OverlayManager } from './overlay-manager.js';
import { sanitizeExtents } from './overlay-frame.js';
import { PackError, type PackManager } from './packs.js';
import type { PetController } from './pet-controller.js';
import type { SettingsStore } from './settings-store.js';
import { lastPane, rememberPane, settingsWindow } from './settings-window.js';
import { isSettingsPane } from '../shared/settings-panes.js';
import type { Brain } from './brain/index.js';
import type { Household } from './household.js';
import { isPetId } from '../shared/household/ids.js';
import { parsePetsAction } from '../shared/household/pets-actions.js';
import { windowWatch } from './window-watch.js';

export interface IpcDeps {
  store: SettingsStore;
  packs: PackManager;
  overlays: OverlayManager;
  pet: PetController;
  /** the household (multi-pet): gestures route to the pet they name; pets:* actions */
  household?: Household;
  brain: Brain;
  enableSmartReplies(on: boolean): Promise<void>;
  enableMic(on: boolean): Promise<void>;
  /** "Let the lyrebird copy your voice" was switched on: ask for the mic (macOS), then check there is one */
  enableLyreMic?(species?: 'lyrebird' | 'cockatoo'): Promise<void>;
  /** kid-safe off goes through the grown-up dialog in main (review M5) */
  setKidMode(on: boolean): Promise<void>;
  /** e.g. rebuild the tray after a rescan */
  onBrainsChanged?: () => void;
  /** the overlay's "Enable" action on the mic-off note */
  openSettings?: (pane?: string) => void;
  /** Twitch chat on goes through the grown-up dialog while kid-safe is on (src/main/stream) */
  enableTwitchChat?(on: boolean): Promise<void>;
  /** streamer mode and the chat link, for the Den's indicator */
  streamStatus?(): NonNullable<SettingsSnapshot['stream']>;
  showStreamWindow?(): void;
  /** guest pets: the Den's "Clear guests" button */
  clearStreamGuests?(): void;
  /** Allow / Deny on the agent permission bubble (src/main/agents/hooks-feature.ts); only a click gets here */
  answerAsk?(id: string, decision: 'allow' | 'deny'): void;
  /** the support hint's bubble was tapped (src/main/support.ts) */
  tapSupportHint?(): void;
  /** The "Updated to vX" bubble was tapped: open what's new. */
  tapUpdatedBubble?(): void;
}

function topFrame(e: IpcMainEvent | IpcMainInvokeEvent): boolean {
  return !!e.senderFrame && e.senderFrame === e.sender.mainFrame && !e.sender.isDestroyed();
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

/** Every pet's species in the household (just the one pet without one). */
function householdSpecies(deps: IpcDeps): string[] {
  const all = deps.household?.all() ?? [];
  return all.length > 0 ? all.map((p) => p.species()) : [deps.pet.species()];
}

export function snapshotFor(deps: IpcDeps): SettingsSnapshot {
  return {
    settings: deps.store.get(),
    packs: deps.packs.list().map((p) => deps.packs.info(p)),
    // the household's tricks: a bird's Fly is listed while a bird lives here
    tricks: tricksFor(householdSpecies(deps)).map((t) => ({ id: t.id, name: t.name, description: t.description, ...(t.menuOnly ? { menuOnly: true } : {}) })),
    platform: process.platform,
    version: app.getVersion(),
    userPetsDir: deps.packs.userDir,
    launchAtLoginSupported: launchAtLoginSupported() && (app.isPackaged || process.platform === 'linux'),
    brains: deps.brain.statuses(),
    pane: lastPane(),
    windowPerchAvailable: windowWatch.available(),
    stream: deps.streamStatus?.(),
    visitor: deps.household?.visitor() ?? null,
    screens: deps.overlays.screenOptions?.() ?? [],
  };
}

/** Bundled docs the Settings page may ask to open (GitHub, allow-listed host). */
const DOC_URLS: Record<string, string> = {
  'pet-format': 'https://github.com/AgentSkillDeck/perch/blob/main/docs/PET_FORMAT.md',
  streaming: 'https://github.com/AgentSkillDeck/perch/blob/main/docs/STREAMING.md',
};

export function pushSettingsChanged(deps: IpcDeps): void {
  const w = settingsWindow();
  if (w) w.webContents.send('settings:changed', snapshotFor(deps));
}

/** "Import pet…" from the tray or the settings window. */
export async function importPetInteractive(deps: IpcDeps): Promise<ImportResult> {
  // Only macOS can show one dialog for both files and folders; Windows and Linux would show a folder picker and
  // make .zip import unreachable (review M1), so they ask first.
  let properties: ('openFile' | 'openDirectory')[] = ['openFile', 'openDirectory'];
  if (process.platform !== 'darwin') {
    const q = await deps.overlays.yieldForDialog((signal) => dialog.showMessageBox({
      signal,
      type: 'question',
      title: 'Import a pet',
      message: 'Import a pet from a .zip file or from a folder?',
      detail: 'Either way it must contain a pet.json.',
      buttons: ['Zip file…', 'Folder…', 'Cancel'],
      defaultId: 0,
      cancelId: 2,
    }));
    if (q.response === 2) return { ok: false, cancelled: true };
    properties = q.response === 0 ? ['openFile'] : ['openDirectory'];
  }
  const result = await dialog.showOpenDialog({
    title: 'Import a pet (folder or .zip containing pet.json)',
    properties,
    filters: properties[0] === 'openFile' ? [{ name: 'Pet pack', extensions: ['zip', 'json'] }] : [],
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
    void deps.overlays.yieldForDialog((signal) => dialog.showMessageBox({ signal, type: 'error', message: 'Could not import pet', detail: message }));
    return { ok: false, error: message };
  }
}

export function registerIpc(deps: IpcDeps): void {
  const { overlays, pet, store, packs } = deps;

  // every overlay channel checks that the sender is one of our overlay windows' top frames
  const displayOf = (e: IpcMainEvent): number | null => (topFrame(e) ? overlays.displayIdFor(e.sender.id) : null);
  // settings:* and packs:* answer only the settings window's top frame (review M5)
  const fromSettings = (e: IpcMainInvokeEvent | IpcMainEvent): boolean => topFrame(e) && settingsWindow()?.webContents === e.sender;

  // ---- overlay → main ----
  ipcMain.on('overlay:set-interactive', (e, interactive: unknown) => {
    const id = displayOf(e);
    if (id !== null) overlays.setInteractive(id, interactive === true);
  });

  // the renderer heard a pointer move (throttled to one per shared/pointer-seen.ts POINTER_SEEN_MS): the rescue relaxes
  ipcMain.on('overlay:pointer-seen', (e) => {
    const id = displayOf(e);
    if (id !== null) overlays.pointerSeen(id);
  });

  ipcMain.on('overlay:compose', (e, open: unknown, focus: unknown) => {
    const id = displayOf(e);
    if (id !== null) overlays.setCompose(id, open === true, focus === true);
  });

  ipcMain.on('overlay:shape', (e, shape: unknown) => {
    const id = displayOf(e);
    if (id === null || !isRecord(shape)) return;
    let msg: ShapeMessage;
    if (shape.full === true) msg = { full: true };
    else if (Array.isArray(shape.rects)) {
      msg = { full: false, rects: shape.rects.filter(isRect).slice(0, 64) };
      if (Array.isArray(shape.hits)) msg.hits = shape.hits.filter(isRect).slice(0, 64);
    }
    else return;
    overlays.setShape(id, msg);
  });

  ipcMain.on('overlay:extents', (e, ext: unknown) => {
    const id = displayOf(e);
    if (id !== null) overlays.setExtents(id, sanitizeExtents(ext));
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
    // multi-pet: the overlay names the pet it routed the pointer to (in-window hit routing, SPEC A.1)
    const target = isPetId(g.petId) ? deps.household?.pet(g.petId) ?? null : pet;
    target?.handleGesture(msg);
  });

  ipcMain.on('overlay:toy', (e, m: unknown) => {
    if (displayOf(e) === null || !isRecord(m) || !deps.household) return;
    if (m.type !== 'grab' && m.type !== 'move' && m.type !== 'release') return;
    const n = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
    deps.household.onToy({ type: m.type, x: n(m.x), y: n(m.y), vx: Math.max(-4000, Math.min(4000, n(m.vx))), vy: Math.max(-4000, Math.min(4000, n(m.vy))) });
  });

  ipcMain.on('overlay:choice', (e, id: unknown) => {
    if (displayOf(e) === null || typeof id !== 'string') return;
    deps.household?.onChoice(id);
  });

  // the support hint's bubble (src/main/support.ts): main checks it was said a moment ago, then opens the fixed page
  ipcMain.on('overlay:bubble-tap', (e, id: unknown) => {
    if (displayOf(e) === null) return;
    if (id === 'support') deps.tapSupportHint?.();
    else if (id === UPDATED_BUBBLE_TAP) deps.tapUpdatedBubble?.();
  });

  ipcMain.on('overlay:ask-answer', (e, id: unknown, decision: unknown) => {
    if (displayOf(e) === null || typeof id !== 'string' || !/^[0-9a-f]{1,32}$/.test(id)) return;
    if (decision !== 'allow' && decision !== 'deny') return;
    deps.answerAsk?.(id, decision);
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

  ipcMain.on('overlay:fetch-target', (e, x: unknown, petId: unknown) => {
    if (displayOf(e) === null || typeof x !== 'number') return;
    // multi-pet: the treat or ball belongs to the pet whose trick dropped it, not always the lead
    const target = isPetId(petId) ? deps.household?.pet(petId) ?? null : pet;
    target?.fetchTarget(x);
  });

  ipcMain.on('overlay:trick-done', (e, id: unknown) => {
    if (displayOf(e) !== null && typeof id === 'string') pet.trickDone(id);
  });

  ipcMain.on('overlay:open-help', (e) => {
    if (displayOf(e) === null) return;
    void pet.openHelp();
  });
  ipcMain.on('overlay:enable-mic', (e) => {
    if (displayOf(e) === null) return;
    void deps.enableMic(true).catch((err) => console.warn('[perch] enable mic failed:', (err as Error).message));
  });

  // the lyrebird could not use the mic: the lyrebird says so (and the setting goes off when it would only fail again)
  ipcMain.on('overlay:lyre-mic', (e, problem: unknown) => {
    if (displayOf(e) === null || typeof problem !== 'string') return;
    const p = micProblemFor(problem);
    // the talking pet whose voice copy is on (the lyrebird or the cockatoo), else any talking pet
    const talkers = deps.household?.all().filter((x) => voiceProfile(x.species())) ?? [];
    const bird = talkers.find((x) => copyVoiceOn(x.species(), store.get())) ?? talkers[0] ?? pet;
    bird.lyreMicProblem(p);
    pushSettingsChanged(deps);
  });

  // a learned phrase's audio from the system voice, for the lyrebird to sing through its bird voice (null: not here)
  ipcMain.handle('overlay:lyre-phrase-audio', async (e, text: unknown) => {
    if (!topFrame(e) || overlays.displayIdFor(e.sender.id) === null || typeof text !== 'string') return null;
    return phraseAudio(text.slice(0, 80));
  });

  ipcMain.on('overlay:open-settings', (e) => {
    if (displayOf(e) === null) return;
    deps.openSettings?.();
  });

  ipcMain.on('overlay:webgl-failed', (e, detail: unknown) => {
    if (displayOf(e) === null) return;
    console.error('[perch] WebGL unavailable in the overlay:', typeof detail === 'string' ? detail : '');
    const cur = store.get().petId;
    const sprite = packs.list().find((p) => p.manifest.id === 'pixel-cat') ?? packs.list().find((p) => p.manifest.type === 'sprite');
    if (!sprite || cur === sprite.manifest.id) return;
    console.error(`[perch] switching from ${cur} to the 2D pet ${sprite.manifest.id}`);
    store.update({ petId: sprite.manifest.id });
    pet.refreshPack();
  });

  ipcMain.on('overlay:log', (_e, message: unknown) => {
    if (typeof message === 'string') console.log('[overlay]', message);
  });

  // ---- settings window ↔ main ----
  ipcMain.handle('settings:get', (e) => (fromSettings(e) ? snapshotFor(deps) : null));

  ipcMain.handle('settings:set', async (e, partial: unknown) => {
    if (!fromSettings(e)) return null;
    if (isRecord(partial)) {
      // known, writable keys only: version / petPosition / brainConsentShown never come from a page (review M5)
      const p = pickIpcWritable(partial);
      if (p.kidMode === false && store.get().kidMode) {
        await deps.setKidMode(false);
        delete p.kidMode;
      }
      if (typeof p.smartReplies === 'boolean' && p.smartReplies !== store.get().smartReplies) {
        await deps.enableSmartReplies(p.smartReplies);
        delete p.smartReplies;
      }
      if (p.twitchChat === true && !store.get().twitchChat && deps.enableTwitchChat) {
        await deps.enableTwitchChat(true);
        delete p.twitchChat;
      }
      if (p.lyreCopyVoice === true && !store.get().lyreCopyVoice && deps.enableLyreMic) {
        // turning voice copy on is the only thing that asks for the microphone (macOS permission prompt)
        await deps.enableLyreMic();
        delete p.lyreCopyVoice;
      }
      if (p.cockatooCopyVoice === true && !store.get().cockatooCopyVoice && deps.enableLyreMic) {
        // the cockatoo's own switch: the same one-time mic question, the same privacy
        await deps.enableLyreMic('cockatoo');
        delete p.cockatooCopyVoice;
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
          void deps.overlays.yieldForDialog((signal) => dialog.showMessageBox({ signal, type: 'error', message: 'Launch at login', detail: String((err as Error).message ?? err) }));
          delete p.launchAtLogin;
        }
      }
      store.update(p);
    }
    const snap = snapshotFor(deps);
    pushSettingsChanged(deps);
    return snap;
  });

  ipcMain.on('stream:clear-guests', (e) => {
    if (fromSettings(e)) deps.clearStreamGuests?.();
  });
  ipcMain.on('stream:show-window', (e) => {
    if (fromSettings(e)) deps.showStreamWindow?.();
  });

  ipcMain.on('settings:pane', (e, pane: unknown) => {
    if (fromSettings(e) && isSettingsPane(pane)) rememberPane(pane);
  });

  ipcMain.on('settings:open-docs', (e, doc: unknown) => {
    if (!fromSettings(e) || typeof doc !== 'string') return;
    const url = DOC_URLS[doc];
    if (url && isAllowedExternalUrl(url)) void shell.openExternal(url);
  });

  ipcMain.handle('settings:rescan-brains', async (e) => {
    if (!fromSettings(e)) return null;
    await deps.brain.rescan();
    deps.onBrainsChanged?.();
    const snap = snapshotFor(deps);
    pushSettingsChanged(deps);
    return snap;
  });

  // the Den's Pets pane: the allow-listed pets:* actions (pets and petsAway are read-only through settings:set)
  ipcMain.handle('pets:action', (e, type: unknown, payload: unknown) => {
    if (!fromSettings(e) || !deps.household) return null;
    const a = parsePetsAction(type, payload);
    const r = a ? deps.household.petsAction(a) : { ok: false as const, reason: 'invalid' as const };
    pushSettingsChanged(deps);
    return r.ok ? { ok: true } : { ok: false, reason: r.reason };
  });

  ipcMain.handle('packs:import', (e) => (fromSettings(e) ? importPetInteractive(deps) : { ok: false, error: 'not allowed' }));

  ipcMain.handle('packs:remove', async (e, id: unknown) => {
    if (!fromSettings(e)) return null;
    if (typeof id === 'string') {
      try {
        await packs.remove(id);
        if (store.get().petId === id) store.update({ petId: 'cat' });
        pet.refreshPack();
      } catch (err) {
        void deps.overlays.yieldForDialog((signal) => dialog.showMessageBox({ signal, type: 'error', message: 'Could not remove pet', detail: String((err as Error).message ?? err) }));
      }
    }
    const snap = snapshotFor(deps);
    pushSettingsChanged(deps);
    return snap;
  });

  ipcMain.handle('packs:open-folder', async (e) => {
    if (!fromSettings(e)) return;
    await packs.ensureUserDir();
    await shell.openPath(packs.userDir);
  });
}
