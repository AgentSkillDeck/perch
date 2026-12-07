// Preload for the overlay window. Runs sandboxed: only `electron` may be required,
// so keep this file self-contained (type-only imports are erased).
import { contextBridge, ipcRenderer } from 'electron';
import type { AskView } from '../shared/agent-hooks.js';
import type { GuestsMessage } from '../shared/stream/guests.js';
import type { GestureMessage, ListenMessage, LyreCommand, OverlayApi, OverlayExtents, OverlayInit, PetSnapshot, PlayView, Rect, RuntimeConfig, SayMessage, ShapeMessage, SttProgress, ToyMessage, TrickMessage } from '../shared/ipc.js';

const api: OverlayApi = {
  onInit(cb) {
    ipcRenderer.on('overlay:init', (_e, init: OverlayInit, config: RuntimeConfig, pet: PetSnapshot) => cb(init, config, pet));
  },
  onConfig(cb) {
    ipcRenderer.on('overlay:config', (_e, config: RuntimeConfig) => cb(config));
  },
  onPet(cb) {
    ipcRenderer.on('overlay:pet', (_e, pet: PetSnapshot, frame?: Rect | null) => cb(pet, frame));
  },
  onFrame(cb) {
    ipcRenderer.on('overlay:frame', (_e, frame: Rect | null) => cb(frame));
  },
  setExtents(ext: OverlayExtents | null) {
    ipcRenderer.send('overlay:extents', ext ? { left: Number(ext.left), top: Number(ext.top), right: Number(ext.right), bottom: Number(ext.bottom) } : null);
  },
  onTrick(cb) {
    ipcRenderer.on('overlay:trick', (_e, msg: TrickMessage) => cb(msg));
  },
  onGuests(cb) {
    ipcRenderer.on('overlay:guests', (_e, msg: GuestsMessage) => cb(msg));
  },
  onClearEffects(cb) {
    ipcRenderer.on('overlay:clear-effects', () => cb());
  },
  setInteractive(interactive: boolean) {
    ipcRenderer.send('overlay:set-interactive', Boolean(interactive));
  },
  pointerSeen() {
    ipcRenderer.send('overlay:pointer-seen');
  },
  onForceIgnore(cb) {
    ipcRenderer.on('overlay:force-ignore', () => cb());
  },
  onForceInteractive(cb) {
    ipcRenderer.on('overlay:force-interactive', (_e, at?: { x: number; y: number }) => cb(at && Number.isFinite(at.x) && Number.isFinite(at.y) ? { x: at.x, y: at.y } : null));
  },
  onRehit(cb) {
    ipcRenderer.on('overlay:rehit', (_e, at: { x: number; y: number }) => {
      if (at && Number.isFinite(at.x) && Number.isFinite(at.y)) cb({ x: at.x, y: at.y });
    });
  },
  setCompose(open: boolean, focus: boolean) {
    ipcRenderer.send('overlay:compose', Boolean(open), Boolean(focus));
  },
  setShape(shape: ShapeMessage) {
    ipcRenderer.send('overlay:shape', shape);
  },
  gesture(g: GestureMessage) {
    ipcRenderer.send('overlay:gesture', g);
  },
  fetchTarget(x: number, petId?: string) {
    ipcRenderer.send('overlay:fetch-target', Number(x), typeof petId === 'string' ? petId : undefined);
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
  chat(text: string) {
    ipcRenderer.send('overlay:chat', String(text).slice(0, 500));
  },
  voiceText(text: string) {
    ipcRenderer.send('overlay:voice-text', String(text).slice(0, 500));
  },
  sttProgress(p: SttProgress) {
    ipcRenderer.send('overlay:stt-progress', { status: String(p.status), file: p.file ? String(p.file) : undefined, progress: typeof p.progress === 'number' ? p.progress : undefined });
  },
  onSay(cb) {
    ipcRenderer.on('overlay:say', (_e, msg: SayMessage) => cb(msg));
  },
  onChatOpen(cb) {
    ipcRenderer.on('overlay:chat-open', () => cb());
  },
  onListen(cb) {
    ipcRenderer.on('overlay:listen', (_e, msg: ListenMessage) => cb(msg));
  },
  onSfx(cb) {
    ipcRenderer.on('overlay:sfx', (_e, id: string) => cb(id));
  },
  onDialog(cb) {
    ipcRenderer.on('overlay:dialog', (_e, open: unknown) => cb(open === true));
  },
  onTint(cb) {
    ipcRenderer.on('overlay:tint', (_e, hex: string | null) => cb(typeof hex === 'string' ? hex : null));
  },
  openHelp() {
    ipcRenderer.send('overlay:open-help');
  },
  openSettings() {
    ipcRenderer.send('overlay:open-settings');
  },
  enableMic() {
    ipcRenderer.send('overlay:enable-mic');
  },
  webglFailed(detail) {
    ipcRenderer.send('overlay:webgl-failed', String(detail).slice(0, 500));
  },
  onCompanion(cb) {
    ipcRenderer.on('overlay:companion', (_e, pet: PetSnapshot) => cb(pet));
  },
  onPlay(cb) {
    ipcRenderer.on('overlay:play', (_e, play: PlayView | null) => cb(play ?? null));
  },
  toy(msg: ToyMessage) {
    const n = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
    ipcRenderer.send('overlay:toy', { type: String(msg.type), x: n(msg.x), y: n(msg.y), vx: n(msg.vx), vy: n(msg.vy) });
  },
  choice(id: string) {
    ipcRenderer.send('overlay:choice', String(id).slice(0, 40));
  },
  bubbleTap(id: string) {
    ipcRenderer.send('overlay:bubble-tap', String(id).slice(0, 40));
  },
  onAsk(cb) {
    ipcRenderer.on('overlay:ask', (_e, view: AskView | null) => cb(view ?? null));
  },
  askAnswer(id: string, decision: 'allow' | 'deny') {
    ipcRenderer.send('overlay:ask-answer', String(id).slice(0, 32), decision === 'allow' ? 'allow' : 'deny');
  },
  onLyre(cb) {
    ipcRenderer.on('overlay:lyre', (_e, cmd: LyreCommand) => cb(cmd));
  },
  lyreMic(problem: string) {
    ipcRenderer.send('overlay:lyre-mic', String(problem).slice(0, 20));
  },
  async lyrePhraseAudio(text: string) {
    const r: unknown = await ipcRenderer.invoke('overlay:lyre-phrase-audio', String(text).slice(0, 80)).catch(() => null);
    const a = r as { samples?: unknown; sampleRate?: unknown } | null;
    if (!a || !(a.samples instanceof Float32Array) || typeof a.sampleRate !== 'number' || a.sampleRate < 8000 || a.sampleRate > 96000) return null;
    return { samples: a.samples, sampleRate: a.sampleRate };
  },
};

contextBridge.exposeInMainWorld('perch', api);
