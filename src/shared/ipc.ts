/**
 * Typed contract between main, preload and the renderers.
 */
import type { ScreenOption } from './screens.js';
import type { SeasonView } from './seasons/events.js';
import type { PetManifest } from './pet-format.js';
import type { Settings } from './settings.js';
import type { PetMode, Rect } from './state-machine.js';
import type { ProviderStatus } from './brain-types.js';
import type { PowerProfile } from './power.js';
import type { HomeState, MenuAction } from './popover.js';
import type { PetColorChoice } from './pet-palette.js';
import type { AskView } from './agent-hooks.js';
import type { Wear } from './wardrobe.js';
import type { StreamBackground } from './stream/view.js';
import type { TwitchStatus } from './stream/irc.js';
import type { GuestsMessage } from './stream/guests.js';

export type { Rect };

export interface PackInfo {
  manifest: PetManifest;
  /** perch-pet://<id>/<sheet> ('' for 3D pets) */
  sheetUrl: string;
  /** perch-pet://<id>/<model> ('' unless type is gltf) */
  modelUrl: string;
  builtIn: boolean;
  /** perch-pet://portrait/<species>.png (rendered gallery portrait) or '' */
  portraitUrl: string;
}

export interface TrickInfo {
  id: string;
  name: string;
  description: string;
  /** a pose asked for from the menu: never in the Random pool, so the Den hides its Random switch */
  menuOnly?: boolean;
}

export interface OverlayInit {
  displayId: number;
  bounds: Rect;
  workArea: Rect;
  scaleFactor: number;
  platform: string;
  demo: boolean;
  /** PERCH_DEBUG=1: the overlay exposes window.__perchDebug (snapshot and frame logs) for CDP probes */
  debug?: boolean;
  /** the window's rect, display-local (the window follows the pet; null/absent = hidden) */
  frame?: Rect;
  /** the streamer window (src/main/stream/window.ts): a view only, on a chroma green or transparent background */
  stream?: { background: StreamBackground };
}

/** How far the overlay's visible UI (bubble, chat field) reaches past the pet box, CSS px (src/main/overlay-frame.ts). */
export interface OverlayExtents {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** Everything the overlay needs besides the live pet position. */
export interface RuntimeConfig {
  settings: Settings;
  pack: PackInfo;
  /** resolved quips: user list if non-empty, else the pack's */
  quips: string[];
  /** effective reduced-motion flag resolved by main (settings + OS); the renderer ORs it with prefers-reduced-motion */
  reducedMotion?: boolean;
  /** OS appearance (nativeTheme.shouldUseDarkColors) so the chat bubble follows the system theme */
  darkTheme?: boolean;
  /**
   * Power profile resolved by main (perf fix 7): 'battery' caps the overlay at 20 fps and renders as Low quality,
   * 'low' (Low Power Mode, serious thermal) at 12 fps and Low quality. Undefined = 'normal'. See
   * src/shared/power.ts (POWER_LIMITS, capFps, effectiveQuality) and docs/integration/perf-main.md.
   */
  powerProfile?: PowerProfile;
  /** the other pets in the household (design/multi-pet/SPEC.md A.1): drawn in the same overlay as the lead */
  companions?: CompanionInfo[];
  /** the lead pet's instance id (snapshots without a petId are the lead's) */
  leadId?: string;
  /** today's seasonal event (src/shared/seasons/events.ts), null = none or events off; drives the edge decoration */
  season?: SeasonView | null;
}

/** A non-lead pet the overlay draws next to the lead (its own rig, bubble and hit area). */
export interface CompanionInfo {
  petId: string;
  pack: PackInfo;
  /** colour choice id or custom colour, null = species default */
  color: PetColorChoice | null;
  name: string;
  /** a visitor's own accessories (its pet card); a resident's come from settings.pets and the wardrobe */
  wear?: Wear;
}

/** What the overlay draws for a game or an attention step: the toy and the laser dot, only while one is live. */
export interface PlayView {
  /** carriedBy: the pet holding it in its mouth (fetch); the overlay then draws it at that pet's mouth */
  toy: { x: number; y: number; kind: string; displayId: number; size: number; held: boolean; carriedBy?: string | null } | null;
  laser: { x: number; y: number; displayId: number } | null;
  /** tug: the pet holding the other end (the overlay draws the rope to its mouth) */
  tugPetId?: string | null;
  /** "Deliver a note": the sticky note in a pet's mouth (src/shared/notes.ts); `color` is a note colour id, `x` the pet's feet */
  note?: { petId: string; color: string; displayId: number; x: number; size: number } | null;
}

/** overlay → main: the user handled the toy (display-local px are converted to global by the overlay). */
export interface ToyMessage {
  type: 'grab' | 'move' | 'release';
  x: number;
  y: number;
  vx?: number;
  vy?: number;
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
  /** body mood (BEHAVIOUR_SPEC §4) */
  mood?: string;
  /** animation-speed multiplier 0.6..1.4 */
  tempo?: number;
  /** committed behaviour id, if any */
  behaviourId?: string;
  /** reaction key currently playing (species.reactions), if any */
  reaction?: string;
  bonkLevel?: number;
  /** manual quiet / quiet hours: the renderer shows a small badge */
  quiet?: boolean;
  /** a focus session runs (src/main/focus.ts): the renderer shows a small static book by the pet's feet */
  focus?: boolean;
  /** hamster cheek fill 0..3 (design/species-additions §4.1); drives the cheek morph */
  cheeks?: number;
  /** privacy watch: the mic or camera is on → a small red dot near the head */
  recording?: boolean;
  /** household instance id (multi-pet); absent = the lead */
  petId?: string;
  /** draw order among the pets on a display: higher is in front */
  z?: number;
  /** falling: the y (global DIP) of the ground it will land on (the floor or a window top), for its shadow */
  groundY?: number;
}

/**
 * Gestures the overlay reports to main (BEHAVIOUR_SPEC §6).
 * - press: pointerdown on the pet (the renderer already squashed 6%; main may hit-stop/ack)
 * - tap / doubleTap: value = tap streak
 * - longPress / squishStart: the hold crossed 500 ms (squish begins)
 * - squishEnd: release after a squish, value = heldMs
 * - longPressEnd: same release, value = heldMs (sent alongside squishEnd for the §6 router)
 * - rub: hover-rub petting sample, value = intensity 0..1 (sent on start and when intensity changes)
 * - rubEnd: the rub stopped
 * - headpat: a slow stroke over the head (src/shared/behaviour/touch.ts)
 * - bellyRub: a rub over the lower body
 * - pet: legacy alias of rub start (value = intensity), kept for older main handlers
 */
export type GestureKind =
  | 'press'
  | 'tap'
  | 'doubleTap'
  | 'longPress'
  | 'longPressEnd'
  | 'dragStart'
  | 'dragMove'
  | 'dragEnd'
  | 'squishStart'
  | 'squishEnd'
  | 'rub'
  | 'rubEnd'
  | 'headpat'
  | 'bellyRub'
  | 'pet'
  | 'chatOpen'
  /** the lyrebird is listening, thinking or singing your voice back: hold still for `value` ms (an anim, no sound) */
  | 'lyreHold';

export const GESTURE_KINDS: readonly GestureKind[] = [
  'press', 'tap', 'doubleTap', 'longPress', 'longPressEnd', 'dragStart', 'dragMove', 'dragEnd', 'squishStart', 'squishEnd', 'rub', 'rubEnd', 'headpat', 'bellyRub', 'pet', 'chatOpen', 'lyreHold',
];

export interface GestureMessage {
  type: GestureKind;
  /** global DIP of the pet's feet point (for drag) or the pointer (for taps) */
  x: number;
  y: number;
  vx?: number;
  vy?: number;
  /** tap/doubleTap: streak; squishEnd/longPressEnd: ms held; rub/pet: intensity 0..1 */
  value?: number;
  /** which pet (multi-pet); absent = the lead */
  petId?: string;
}

export interface TrickMessage {
  id: string;
  seed: number;
  /** treat trick: what to drop (src/shared/food.ts) */
  food?: { id: string; emoji: string };
  /** treat trick: overlay x to drop from; defaults to just ahead of the pet */
  dropX?: number;
  /** id 'consume': remove the treat puck this way (the pet reached it; src/shared/food.ts) */
  consume?: 'eat' | 'absorb' | 'push' | 'bury';
  /** which pet (multi-pet); absent = the lead */
  petId?: string;
}

/** rects: generous hit regions (watchdog / Linux shape); hits: the tight core of each pet, bubble and toy (macOS pointer rescue) */
export type ShapeMessage = { full: true } | { full: false; rects: Rect[]; hits?: Rect[] };

/** main → overlay: the pet says something (from the brain or a local line) and acts. */
export interface SayMessage {
  text: string;
  action?: string;
  mood?: string;
  sound?: string;
  /** show the "thinking…" state instead (text ignored) */
  thinking?: boolean;
  /** 0–2 allowlisted emoji: shown in the bubble and floated above the pet */
  emoji?: string[];
  /** distress path: fixed copy plus the Resources panel (stays until dismissed) */
  help?: HelpMessage;
  /** which pet speaks (multi-pet); absent = the lead */
  petId?: string;
  /** one-tap choices under the line (a break offer: "Stretch with me" / "Not now"); the overlay reports the pick */
  choices?: { id: string; label: string }[];
  /** a tap on this bubble is reported (overlay:bubble-tap) instead of opening the chat: the support hint */
  tap?: string;
}

/**
 * Main → overlay, the lyrebird (src/shared/lyrebird): `listen` = "Copy me" from its menu (record up to 5 s, stop on a
 * pause or a tap, then sing it back); `say` = speak a learned phrase in its bird voice; `checkMic` = the setting was
 * just turned on: make sure there is a microphone at all.
 */
export type LyreCommand = { type: 'listen' } | { type: 'say'; text: string } | { type: 'checkMic' };

/** Resources shown on the distress path. Only verified entries from resources/helplines.json. */
export interface HelpMessage {
  lines: { name: string; call?: string; text?: string; url?: string }[];
  /** e.g. findahelpline.com */
  fallback: { name: string; url: string } | null;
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
  /** `frame`: the window's rect (display-local) after main moved it for this snapshot; null = hidden */
  onPet(cb: (pet: PetSnapshot, frame?: Rect | null) => void): void;
  /** the window moved or resized without a new snapshot (effects started or ended, UI grew) */
  onFrame(cb: (frame: Rect | null) => void): void;
  /** the visible UI reaches this far past the pet box (null = no UI): main grows the window to fit */
  setExtents(ext: OverlayExtents | null): void;
  onTrick(cb: (msg: TrickMessage) => void): void;
  onClearEffects(cb: () => void): void;
  /** the stream window only: the viewers' guest pets now in it (src/shared/stream/guests.ts) */
  onGuests(cb: (msg: GuestsMessage) => void): void;
  setInteractive(interactive: boolean): void;
  /** the overlay heard a pointer move (sent at most once per shared/pointer-seen.ts POINTER_SEEN_MS): forwarding works */
  pointerSeen(): void;
  /** main forced the window back to click-through (watchdog, display change, compose closed away from the pet) */
  onForceIgnore(cb: () => void): void;
  /**
   * main saw the pointer on a pet while macOS had stopped reporting it, and took the clicks (overlay-manager rescue).
   * `at` is the cursor, global DIP: the renderer re-runs its hit test there and always reports the answer.
   */
  onForceInteractive(cb: (at: { x: number; y: number } | null) => void): void;
  /**
   * Self-heal: the cursor has rested on a pet for a while and the window is still click-through. Re-run the hit test
   * at `at` (global DIP) and always report it, so main and the renderer agree again (click-through.ts healStep).
   */
  onRehit(cb: (at: { x: number; y: number }) => void): void;
  /** the chat compose opened (focus = keyboard mode: the window may take key focus) or closed */
  setCompose(open: boolean, focus: boolean): void;
  /** clickable rects, window-local: Linux window shape, mac/win click-through watchdog */
  setShape(shape: ShapeMessage): void;
  gesture(g: GestureMessage): void;
  /** a ball or treat landed at global x; petId = which pet runs for it (multi-pet; absent = the lead) */
  fetchTarget(x: number, petId?: string): void;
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
  /** a native dialog opened (true) or closed (false): close the compose, re-run the hit test after */
  onDialog(cb: (open: boolean) => void): void;
  /** slime tint after a treat (hex) or null to clear */
  onTint(cb: (hex: string | null) => void): void;
  /** distress path "Find help": main opens the helpline site from its own data (never a renderer URL) */
  openHelp(): void;
  /** "Enable" on the mic-off note: asks main to open the Settings window */
  openSettings(): void;
  /** "Turn on mic" on the mic-off note: main runs the mic opt-in (permission, consent dialog, shortcut) */
  enableMic(): void;
  /** WebGL could not start (blocklisted GPU, broken driver): main switches to a 2D pack (review M13) */
  webglFailed(detail: string): void;
  /** a non-lead pet's snapshot (multi-pet) */
  onCompanion(cb: (pet: PetSnapshot) => void): void;
  /** the toy / laser to draw (null: nothing) */
  onPlay(cb: (play: PlayView | null) => void): void;
  /** the user grabbed, moved or let go of the toy */
  toy(msg: ToyMessage): void;
  /** the user picked a choice under a line (break offer) */
  choice(id: string): void;
  /** the user tapped a bubble that asked for it (SayMessage.tap: the support hint) */
  bubbleTap(id: string): void;
  /** an agent permission request to show over the pet (opt-in hooks), or null to clear it */
  onAsk(cb: (view: AskView | null) => void): void;
  /** the user clicked Allow or Deny on it (the only way a request is ever answered) */
  askAnswer(id: string, decision: 'allow' | 'deny'): void;
  /** the lyrebird: listen, say a phrase, check for a mic */
  onLyre(cb: (cmd: LyreCommand) => void): void;
  /** the lyrebird could not use the microphone (shared/lyrebird/mic.ts MicProblem): main says so and may turn it off */
  lyreMic(problem: string): void;
  /** a learned phrase spoken by the system voice, as samples (main/lyre-tts.ts); null where that is not possible */
  lyrePhraseAudio(text: string): Promise<{ samples: Float32Array; sampleRate: number } | null>;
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
  /** the pane to show first (the tray's deep link, else the last used one) */
  pane: string;
  /** "Perch on windows" can read window positions here (false: Linux, or the helper failed) */
  windowPerchAvailable?: boolean;
  /** streamer mode and the Twitch chat link, for the Den's indicator (absent before main wires it) */
  stream?: { twitch: TwitchStatus; window: boolean; /** guest pets in the window now */ guests?: number; /** a moderator typed `!perch off` */ guestsOff?: boolean };
  /** a pet card's visitor on the desk now (design/desk-friends.md), else null */
  visitor?: { name: string; species: string; bio: string; leaving: boolean } | null;
  /** every connected display, main first, for Den › On screen › Screen */
  screens?: ScreenOption[];
}

/** A desk-friends action (pet card save, open, goodbye): a short line for the Den, or cancelled. */
export type FriendResult = { ok: boolean; message: string } | { ok: false; cancelled: true };

export type ImportResult = { ok: true; id: string; name: string } | { ok: false; error: string } | { ok: false; cancelled: true };

/** Preload API exposed to the settings renderer as window.perchSettings */
export interface SettingsApi {
  get(): Promise<SettingsSnapshot>;
  set(partial: Partial<Settings>): Promise<SettingsSnapshot>;
  importPack(): Promise<ImportResult>;
  removePack(id: string): Promise<SettingsSnapshot>;
  openPetsFolder(): Promise<void>;
  /** Re-detect AI CLIs / Ollama (same as the tray's "Rescan brains"). */
  rescanBrains(): Promise<SettingsSnapshot>;
  onChanged(cb: (snap: SettingsSnapshot) => void): void;
  /** the tray asked for a pane while the window was already open */
  onShowPane(cb: (pane: string) => void): void;
  /** remember the pane the user is on (reopened there next time) */
  setPane(pane: string): void;
  /** open a bundled doc on GitHub (main holds the URL table; the page only names the doc) */
  openDocs(doc: 'pet-format' | 'streaming'): void;
  /** the Den's Home pane: needs, today's numbers, recent lines (null if refused) */
  home(): Promise<HomeState | null>;
  /** a Home quick action (play subset of MenuAction only; main validates) */
  act(a: MenuAction): void;
  /** the Pets pane: an allow-listed pets:* action (src/shared/household/pets-actions.ts) */
  petsAction(type: string, payload: Record<string, unknown>): Promise<{ ok: boolean; reason?: string } | null>;
  /** streamer mode: bring the "Perch for OBS" window to the front */
  showStreamWindow(): void;
  /** guest pets: send every guest in the stream window away now */
  clearStreamGuests(): void;
  /** desk friends: save a pet card (grown-up check in kid-safe mode), open one, a dropped card's text, goodbye */
  exportCard(petId: string, bio: string, includePhoto?: boolean): Promise<FriendResult | null>;
  /** "Copy link": the pet card as a web link (no photo, no portrait) on the clipboard */
  copyCardLink(petId: string, bio: string): Promise<FriendResult | null>;
  openCard(): Promise<FriendResult | null>;
  importCardText(text: string): Promise<FriendResult | null>;
  sendVisitorHome(): Promise<FriendResult | null>;
}

export const CH = {
  overlayInit: 'overlay:init',
  overlayConfig: 'overlay:config',
  overlayPet: 'overlay:pet',
  overlayTrick: 'overlay:trick',
  overlayClear: 'overlay:clear-effects',
  overlayInteractive: 'overlay:set-interactive',
  overlayShape: 'overlay:shape',
  overlayForceIgnore: 'overlay:force-ignore',
  overlayCompose: 'overlay:compose',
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
  overlayTint: 'overlay:tint',
  overlayOpenHelp: 'overlay:open-help',
  overlayOpenSettings: 'overlay:open-settings',
  overlayFrame: 'overlay:frame',
  overlayExtents: 'overlay:extents',
  overlayEnableMic: 'overlay:enable-mic',
  overlayCompanion: 'overlay:companion',
  overlayPlay: 'overlay:play',
  overlayToy: 'overlay:toy',
  overlayChoice: 'overlay:choice',
  overlayBubbleTap: 'overlay:bubble-tap',
  overlayAsk: 'overlay:ask',
  overlayAskAnswer: 'overlay:ask-answer',
  overlayLyre: 'overlay:lyre',
  overlayLyreMic: 'overlay:lyre-mic',
  settingsGet: 'settings:get',
  settingsSet: 'settings:set',
  settingsChanged: 'settings:changed',
  settingsRescanBrains: 'settings:rescan-brains',
  packsImport: 'packs:import',
  packsRemove: 'packs:remove',
  packsOpenFolder: 'packs:open-folder',
} as const;

export const PET_SCHEME = 'perch-pet';
/** perch-sound://clips/<species>/<file> serves resources/sounds (read-only, path-traversal safe). */
export const SOUND_SCHEME = 'perch-sound';
