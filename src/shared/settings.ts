/**
 * Settings schema, defaults and versioned migration. Pure TS.
 */

export const SETTINGS_VERSION = 3;

export const SIZES = [0.75, 1, 1.5, 2] as const;
export type PetSize = (typeof SIZES)[number];
export const SIZE_LABELS: Record<PetSize, string> = { 0.75: 'Small', 1: 'Normal', 1.5: 'Large', 2: 'Huge' };

export const SPEEDS = ['lazy', 'normal', 'zoomy'] as const;
export type Speed = (typeof SPEEDS)[number];
export const SPEED_LABELS: Record<Speed, string> = { lazy: 'Lazy', normal: 'Normal', zoomy: 'Zoomy' };

export const BRAIN_PROVIDERS = ['auto', 'claude', 'codex', 'gemini', 'ollama', 'local'] as const;
export type BrainProviderChoice = (typeof BRAIN_PROVIDERS)[number];
export const VOICE_MODES = ['off', 'gibberish', 'speak'] as const;
export type VoiceMode = (typeof VOICE_MODES)[number];
export const WHISPER_MODELS = ['onnx-community/whisper-tiny.en', 'onnx-community/whisper-base.en'] as const;

export const QUALITIES = ['low', 'high'] as const;
export type Quality = (typeof QUALITIES)[number];

export interface Settings {
  version: typeof SETTINGS_VERSION;
  petId: string;
  /** "random" or a trick id. */
  tapDoes: string;
  /** Trick ids excluded from Random. New tricks are enabled by default. */
  disabledTricks: string[];
  size: PetSize;
  speed: Speed;
  walkAround: boolean;
  sleepWhenIdle: boolean;
  chaseCursor: boolean;
  speechBubbles: boolean;
  idleToSleepMinutes: number;
  /** User quips. Empty means "use the pet pack's quips". */
  quips: string[];
  paused: boolean;
  launchAtLogin: boolean;
  showOverFullscreen: boolean;
  /** Last known pet position (global DIP, feet point) so it comes back where it was. */
  petPosition: { x: number; y: number; displayId: number } | null;
  /** colour preset per pet id (3D pets) */
  petColors: Record<string, string>;
  /** Low: no antialias, no shadow, 24 fps cap. */
  quality: Quality;
  sounds: boolean;
  stretchReminders: boolean;
  stretchIntervalMinutes: number;
  /** Smart replies via an AI "brain". Off by default. */
  smartReplies: boolean;
  brainProvider: BrainProviderChoice;
  /** per provider model override, e.g. { claude: 'haiku', ollama: 'llama3.2' } */
  brainModels: Record<string, string>;
  brainMaxPerHour: number;
  /** 1 in N taps asks the brain; the rest use local quips */
  brainTapRatio: number;
  brainConsentShown: boolean;
  voiceMode: VoiceMode;
  /** push-to-talk mic (local Whisper). Off by default. */
  micEnabled: boolean;
  micShortcut: string;
  whisperModel: string;
}

export function defaultSettings(): Settings {
  return {
    version: SETTINGS_VERSION,
    petId: 'cat',
    tapDoes: 'random',
    disabledTricks: [],
    size: 1,
    speed: 'normal',
    walkAround: true,
    sleepWhenIdle: true,
    chaseCursor: true,
    speechBubbles: true,
    idleToSleepMinutes: 5,
    quips: [],
    paused: false,
    launchAtLogin: false,
    showOverFullscreen: true,
    petPosition: null,
    petColors: {},
    quality: 'high',
    sounds: false,
    stretchReminders: false,
    stretchIntervalMinutes: 45,
    smartReplies: false,
    brainProvider: 'auto',
    brainModels: {},
    brainMaxPerHour: 30,
    brainTapRatio: 3,
    brainConsentShown: false,
    voiceMode: 'off',
    micEnabled: false,
    micShortcut: 'Control+Alt+Space',
    whisperModel: WHISPER_MODELS[0],
  };
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function bool(v: unknown, fallback: boolean): boolean {
  return typeof v === 'boolean' ? v : fallback;
}

function stringList(v: unknown, maxLen = 200): string[] {
  if (!Array.isArray(v)) return [];
  return v
    .filter((s): s is string => typeof s === 'string')
    .map((s) => s.trim())
    .filter((s) => s.length > 0)
    .slice(0, maxLen);
}

/**
 * Coerce any partial / untrusted object into a valid Settings, field by field.
 * Unknown keys are dropped. Invalid values fall back to `base` (defaults unless given).
 */
export function sanitizeSettings(raw: unknown, base: Settings = defaultSettings()): Settings {
  const r = isRecord(raw) ? raw : {};
  const out: Settings = { ...base, version: SETTINGS_VERSION };

  if (typeof r.petId === 'string' && /^[a-z0-9][a-z0-9_-]{0,63}$/.test(r.petId)) out.petId = r.petId;
  if (typeof r.tapDoes === 'string' && /^[a-z0-9_-]{1,32}$/.test(r.tapDoes)) out.tapDoes = r.tapDoes;
  if (Array.isArray(r.disabledTricks)) out.disabledTricks = [...new Set(stringList(r.disabledTricks, 64))];
  if (typeof r.size === 'number' && (SIZES as readonly number[]).includes(r.size)) out.size = r.size as PetSize;
  if (typeof r.speed === 'string' && (SPEEDS as readonly string[]).includes(r.speed)) out.speed = r.speed as Speed;
  out.walkAround = bool(r.walkAround, out.walkAround);
  out.sleepWhenIdle = bool(r.sleepWhenIdle, out.sleepWhenIdle);
  out.chaseCursor = bool(r.chaseCursor, out.chaseCursor);
  out.speechBubbles = bool(r.speechBubbles, out.speechBubbles);
  if (typeof r.idleToSleepMinutes === 'number' && Number.isFinite(r.idleToSleepMinutes)) {
    out.idleToSleepMinutes = Math.min(240, Math.max(1, Math.round(r.idleToSleepMinutes)));
  }
  if (Array.isArray(r.quips)) out.quips = stringList(r.quips, 64).map((q) => q.slice(0, 120));
  out.paused = bool(r.paused, out.paused);
  out.launchAtLogin = bool(r.launchAtLogin, out.launchAtLogin);
  out.showOverFullscreen = bool(r.showOverFullscreen, out.showOverFullscreen);
  if (r.petPosition === null) {
    out.petPosition = null;
  } else if (isRecord(r.petPosition)) {
    const p = r.petPosition;
    if (
      typeof p.x === 'number' &&
      typeof p.y === 'number' &&
      typeof p.displayId === 'number' &&
      Number.isFinite(p.x) &&
      Number.isFinite(p.y)
    ) {
      out.petPosition = { x: p.x, y: p.y, displayId: p.displayId };
    }
  }
  if (isRecord(r.petColors)) {
    const colors: Record<string, string> = {};
    for (const [k, v] of Object.entries(r.petColors)) {
      if (/^[a-z0-9][a-z0-9_-]{0,63}$/.test(k) && typeof v === 'string' && /^[a-z0-9_-]{1,32}$/.test(v)) colors[k] = v;
    }
    out.petColors = colors;
  }
  if (typeof r.quality === 'string' && (QUALITIES as readonly string[]).includes(r.quality)) out.quality = r.quality as Quality;
  out.sounds = bool(r.sounds, out.sounds);
  out.stretchReminders = bool(r.stretchReminders, out.stretchReminders);
  if (typeof r.stretchIntervalMinutes === 'number' && Number.isFinite(r.stretchIntervalMinutes)) {
    out.stretchIntervalMinutes = Math.min(480, Math.max(5, Math.round(r.stretchIntervalMinutes)));
  }
  out.smartReplies = bool(r.smartReplies, out.smartReplies);
  if (typeof r.brainProvider === 'string' && (BRAIN_PROVIDERS as readonly string[]).includes(r.brainProvider)) {
    out.brainProvider = r.brainProvider as BrainProviderChoice;
  }
  if (isRecord(r.brainModels)) {
    const models: Record<string, string> = {};
    for (const [k, v] of Object.entries(r.brainModels)) {
      if (/^[a-z]{1,16}$/.test(k) && typeof v === 'string' && /^[A-Za-z0-9._:/-]{1,80}$/.test(v)) models[k] = v;
    }
    out.brainModels = models;
  }
  if (typeof r.brainMaxPerHour === 'number' && Number.isFinite(r.brainMaxPerHour)) {
    out.brainMaxPerHour = Math.min(600, Math.max(1, Math.round(r.brainMaxPerHour)));
  }
  if (typeof r.brainTapRatio === 'number' && Number.isFinite(r.brainTapRatio)) {
    out.brainTapRatio = Math.min(20, Math.max(1, Math.round(r.brainTapRatio)));
  }
  out.brainConsentShown = bool(r.brainConsentShown, out.brainConsentShown);
  if (typeof r.voiceMode === 'string' && (VOICE_MODES as readonly string[]).includes(r.voiceMode)) out.voiceMode = r.voiceMode as VoiceMode;
  out.micEnabled = bool(r.micEnabled, out.micEnabled);
  if (typeof r.micShortcut === 'string' && /^[A-Za-z0-9+]{1,64}$/.test(r.micShortcut)) out.micShortcut = r.micShortcut;
  if (typeof r.whisperModel === 'string' && (WHISPER_MODELS as readonly string[]).includes(r.whisperModel)) out.whisperModel = r.whisperModel;
  return out;
}

/**
 * Migrate a settings file of any (older) version to the current one.
 *
 * - no version / version 0: the pre-release shape (`pet`, `tricks: {id: bool}`, `size: 'small'|...`).
 * - version 1: `enabledTricks: string[]` (allow-list) instead of `disabledTricks`; no `showOverFullscreen`.
 * - version 2: no 3D fields (petColors, quality, sounds, stretch reminders).
 * - version 3: current.
 * - newer than current: keep what we understand, reset the version (downgrade-safe).
 */
export function migrate(raw: unknown): Settings {
  if (!isRecord(raw)) return defaultSettings();
  let data: Record<string, unknown> = { ...raw };
  const version = typeof data.version === 'number' ? data.version : 0;

  if (version <= 0) data = migrateV0toV1(data);
  if (version <= 1) data = migrateV1toV2(data);
  if (version <= 2) data = migrateV2toV3(data);

  return sanitizeSettings(data);
}

const V0_SIZES: Record<string, PetSize> = { small: 0.75, normal: 1, large: 1.5, huge: 2 };

function migrateV0toV1(d: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = { ...d, version: 1 };
  if (typeof d.pet === 'string' && d.petId === undefined) out.petId = d.pet;
  if (typeof d.size === 'string') out.size = V0_SIZES[d.size] ?? 1;
  if (isRecord(d.tricks) && d.enabledTricks === undefined) {
    out.enabledTricks = Object.entries(d.tricks)
      .filter(([, on]) => on === true)
      .map(([id]) => id);
  }
  delete out.pet;
  delete out.tricks;
  return out;
}

function migrateV1toV2(d: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = { ...d, version: 2 };
  if (Array.isArray(d.enabledTricks) && d.disabledTricks === undefined) {
    // v1 stored an allow-list; v2 stores a deny-list so newly added tricks are on by default.
    // We only know the ids that existed in v1.
    const V1_TRICKS = ['hearts', 'confetti', 'backflip', 'bubble', 'fireworks', 'zoomies', 'fetch', 'petrain', 'stickers', 'shake'];
    const enabled = new Set(d.enabledTricks.filter((s): s is string => typeof s === 'string'));
    out.disabledTricks = V1_TRICKS.filter((id) => !enabled.has(id));
  }
  delete out.enabledTricks;
  if (out.showOverFullscreen === undefined) out.showOverFullscreen = true;
  return out;
}

function migrateV2toV3(d: Record<string, unknown>): Record<string, unknown> {
  // New fields take their defaults via sanitizeSettings; an old "petColor" string (never shipped) is folded in.
  const out: Record<string, unknown> = { ...d, version: 3 };
  if (typeof d.petColor === 'string' && typeof d.petId === 'string' && out.petColors === undefined) {
    out.petColors = { [d.petId]: d.petColor };
  }
  delete out.petColor;
  return out;
}

/** Parse the on-disk file text. Corrupt JSON yields defaults. */
export function parseSettingsFile(text: string): Settings {
  try {
    return migrate(JSON.parse(text));
  } catch {
    return defaultSettings();
  }
}
