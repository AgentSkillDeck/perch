/**
 * Typed contract between main, preload and the renderers.
 */
import type { PetManifest } from './pet-format.js';
import type { Settings } from './settings.js';
import type { PetMode, Rect } from './state-machine.js';
import type { ProviderStatus } from './brain-types.js';

export type { Rect };

export interface PackInfo {
  manifest: PetManifest;
  /** perch-pet://<id>/<sheet> ('' for 3D pets) */
  sheetUrl: string;
  /** perch-pet://<id>/<model> ('' unless type is gltf) */
  modelUrl: string;
  builtIn: boolean;
}

export interface TrickInfo {
  id: string;
  name: string;
  description: string;
}

export interface OverlayInit {
  displayId: number;
  bounds: Rect;
  workArea: Rect;
  scaleFactor: number;
  platform: string;
  demo: boolean;
}

/** Everything the overlay needs besides the live pet position. */
export interface RuntimeConfig {
  settings: Settings;
  pack: PackInfo;
  /** resolved quips: user list if non-empty, else the pack's */
  quips: string[];
}

export interface PetSnapshot {
  /** feet point, global DIP */
  x: number;
  y: number;
  facing: 1 | -1;
  anim: string;
  mode: PetMode;
  displayId: number;
  /** on-screen size in DIP */
  width: number;
  height: number;
  /** pack scale × size setting */
  scale: number;
  visible: boolean;
  paused: boolean;
}

export type GestureKind = 'tap' | 'doubleTap' | 'longPress' | 'dragStart' | 'dragMove' | 'dragEnd' | 'squishStart' | 'squishEnd' | 'pet' | 'chatOpen';

export interface GestureMessage {
  type: GestureKind;
  /** global DIP of the pet's feet point (for drag) or the pointer (for taps) */
  x: number;
  y: number;
  vx?: number;
  vy?: number;
  /** squishEnd: seconds held; pet: intensity 0..1 */
  value?: number;
}

export interface TrickMessage {
  id: string;
  seed: number;
}

export type ShapeMessage = { full: true } | { full: false; rects: Rect[] };

/** main → overlay: the pet says something (from the brain or a local line) and acts. */
export interface SayMessage {
  text: string;
  action?: string;
  mood?: string;
  sound?: string;
  /** show the "thinking…" state instead (text ignored) */
  thinking?: boolean;
}

export interface ListenMessage {
  /** start | stop | cancel */
  op: 'start' | 'stop' | 'cancel';
}

export interface SttProgress {
  status: string;
  file?: string;
  progress?: number;
}

/** Preload API exposed to the overlay renderer as window.perch */
export interface OverlayApi {
  onInit(cb: (init: OverlayInit, config: RuntimeConfig, pet: PetSnapshot) => void): void;
  onConfig(cb: (config: RuntimeConfig) => void): void;
  onPet(cb: (pet: PetSnapshot) => void): void;
  onTrick(cb: (msg: TrickMessage) => void): void;
  onClearEffects(cb: () => void): void;
  setInteractive(interactive: boolean): void;
  setShape(shape: ShapeMessage): void;
  gesture(g: GestureMessage): void;
  fetchTarget(x: number): void;
  effectsActive(active: boolean): void;
  trickDone(id: string): void;
  log(message: string): void;
  /** typed chat text from the in-overlay input */
  chat(text: string): void;
  /** recognised speech (after local STT) */
  voiceText(text: string): void;
  sttProgress(p: SttProgress): void;
  onSay(cb: (msg: SayMessage) => void): void;
  onChatOpen(cb: () => void): void;
  onListen(cb: (msg: ListenMessage) => void): void;
  onSfx(cb: (id: string) => void): void;
}

export interface SettingsSnapshot {
  settings: Settings;
  packs: PackInfo[];
  tricks: TrickInfo[];
  platform: string;
  version: string;
  userPetsDir: string;
  launchAtLoginSupported: boolean;
  brains: ProviderStatus[];
}

export type ImportResult = { ok: true; id: string; name: string } | { ok: false; error: string } | { ok: false; cancelled: true };

/** Preload API exposed to the settings renderer as window.perchSettings */
export interface SettingsApi {
  get(): Promise<SettingsSnapshot>;
  set(partial: Partial<Settings>): Promise<SettingsSnapshot>;
  importPack(): Promise<ImportResult>;
  removePack(id: string): Promise<SettingsSnapshot>;
  openPetsFolder(): Promise<void>;
  onChanged(cb: (snap: SettingsSnapshot) => void): void;
}

export const CH = {
  overlayInit: 'overlay:init',
  overlayConfig: 'overlay:config',
  overlayPet: 'overlay:pet',
  overlayTrick: 'overlay:trick',
  overlayClear: 'overlay:clear-effects',
  overlayInteractive: 'overlay:set-interactive',
  overlayShape: 'overlay:shape',
  overlayGesture: 'overlay:gesture',
  overlayFetchTarget: 'overlay:fetch-target',
  overlayEffectsActive: 'overlay:effects-active',
  overlayTrickDone: 'overlay:trick-done',
  overlayLog: 'overlay:log',
  overlayChat: 'overlay:chat',
  overlayVoiceText: 'overlay:voice-text',
  overlaySttProgress: 'overlay:stt-progress',
  overlaySay: 'overlay:say',
  overlayChatOpen: 'overlay:chat-open',
  overlayListen: 'overlay:listen',
  overlaySfx: 'overlay:sfx',
  settingsGet: 'settings:get',
  settingsSet: 'settings:set',
  settingsChanged: 'settings:changed',
  packsImport: 'packs:import',
  packsRemove: 'packs:remove',
  packsOpenFolder: 'packs:open-folder',
} as const;

export const PET_SCHEME = 'perch-pet';
