/**
 * Settings schema, defaults and versioned migration. Pure TS.
 */

import { sanitizeScreenChoice, type ScreenChoice } from './screens.js';
import { defaultWatchSettings, sanitizeWatchSettings, type WatchSettings } from './watch/settings.js';
import { DEFAULT_MENU_SECTIONS, menuSelection, type MenuSectionId } from './menu-sections.js';
import { sanitizeColorChoice, sanitizeSavedList, type CustomColor, type PetColorChoice } from './pet-palette.js';
import { UPDATE_CHANNELS, type UpdateChannel } from './updates.js';
import { isPetId, newPetId } from './household/ids.js';
import { hashString, seededRng } from './behaviour/clock.js';
import { defaultSupportCard, sanitizeFirstRunAt, sanitizeSupportCard, type SupportCardState } from './support.js';
import { sanitizeStreamBackground, type StreamBackground } from './stream/view.js';
import { sanitizeChannel } from './stream/irc.js';
import { HEMISPHERE_SETTINGS, type HemisphereSetting } from './seasons/events.js';
import { defaultWardrobe, sanitizeWardrobe, sanitizeWear, wearIsEmpty, type WardrobeState, type Wear } from './wardrobe.js';
import { sanitizePetProfile, type PetProfile } from './my-pet/profile.js';
import { sanitizePetDates, type PetDates } from './pet-dates.js';
import { sanitizeCoat, type PetCoat } from './coat.js';
import { sanitizePhraseList } from './lyrebird/phrases.js';
import { PHRASE_RATE_DEFAULT, isPhraseRate, type PhraseRate } from './lyrebird/mimic.js';
import { LYRE_BIRDINESS_DEFAULT } from './lyrebird/birdsong.js';

export const SETTINGS_VERSION = 11;
/** Sounds are on by default at a gentle level; the slider and the tray's Volume submenu change it. */
export const DEFAULT_SOUND_VOLUME = 0.6;
export const VOLUME_STEPS = [0.25, 0.5, 0.75, 1] as const;
/** Gain multiplier for a volume setting: the default (0.6) plays clips at their mastered level, 100% is 1.67 times that. */
export function volumeGain(volume: number): number {
  if (!Number.isFinite(volume)) return 1;
  return Math.min(1, Math.max(0, volume)) / DEFAULT_SOUND_VOLUME;
}

export const SIZES = [0.75, 1, 1.5, 2] as const;
export type PetSize = (typeof SIZES)[number];
export const SIZE_LABELS: Record<PetSize, string> = { 0.75: 'Small', 1: 'Normal', 1.5: 'Large', 2: 'Huge' };

export const SPEEDS = ['lazy', 'normal', 'zoomy'] as const;
export type Speed = (typeof SPEEDS)[number];
export const SPEED_LABELS: Record<Speed, string> = { lazy: 'Lazy', normal: 'Normal', zoomy: 'Zoomy' };

/** Species temperament (behaviour/temperament.ts): how often a pet does its signature things (fly, glide, zoom, knock). */
export const TEMPERS = ['lively', 'calm', 'off'] as const;
export type Temper = (typeof TEMPERS)[number];
export const TEMPER_LABELS: Record<Temper, string> = { lively: 'Lively', calm: 'Calm', off: 'Off' };

export const BRAIN_PROVIDERS = ['auto', 'claude', 'codex', 'gemini', 'ollama', 'local'] as const;
export type BrainProviderChoice = (typeof BRAIN_PROVIDERS)[number];
export const VOICE_MODES = ['off', 'gibberish', 'speak'] as const;
export type VoiceMode = (typeof VOICE_MODES)[number];
export const WHISPER_MODELS = ['onnx-community/whisper-tiny.en', 'onnx-community/whisper-base.en'] as const;

export const CHAT_OPENS_WITH = ['voice', 'keyboard'] as const;
export type ChatOpensWith = (typeof CHAT_OPENS_WITH)[number];

export const QUALITIES = ['low', 'high'] as const;
export type Quality = (typeof QUALITIES)[number];

export const REDUCED_MOTION = ['system', 'on', 'off'] as const;
export type ReducedMotion = (typeof REDUCED_MOTION)[number];

/** How hard a bored pet asks for attention (design/attention/SPEC.md §1.1). */
export const ATTENTION_LEVELS = ['chill', 'normal', 'clingy'] as const;
export type AttentionLevel = (typeof ATTENTION_LEVELS)[number];
export const ATTENTION_LABELS: Record<AttentionLevel, string> = { chill: 'Chill', normal: 'Normal', clingy: 'Clingy' };

/** The most pets this build allows, whatever `maxPets` says (design/multi-pet/SPEC.md A.3). Three since v0.1.9. */
export const MAX_PETS_NOW = 3;
export const MAX_PETS_CHOICES = [2, 3, 4, 5] as const;
export type MaxPets = (typeof MAX_PETS_CHOICES)[number];
/** Removed pets kept for "Bring back", newest first. */
export const PETS_AWAY_MAX = 6;

const SPECIES_ID_RE = /^[a-z0-9][a-z0-9_-]{0,63}$/;

/** One pet in the household (design/multi-pet/SPEC.md §1.2). */
export interface PetInstance {
  /** 'p_' + 6 base36 chars, stable for the life of the pet, never reused */
  id: string;
  /** pack id, same rule as petId */
  species: string;
  /** colour choice for this pet (preset id or custom), null = species default */
  color: PetColorChoice | null;
  /** sanitised name; '' = the species default name (or a default second name) */
  name: string;
  /** null = the global size */
  size: PetSize | null;
  position: { x: number; y: number; displayId: number } | null;
  /** ms epoch, for "friends for N days" */
  addedAt: number;
  /** wardrobe items this pet wears, one per slot (src/shared/wardrobe.ts); absent = bare */
  wear?: Wear;
  /**
   * "Make one like my pet" (src/shared/my-pet/profile.ts): memorial, personality dials and memories of the real pet
   * this one is modelled on; absent = an ordinary Perch pet. The photo is never here (main keeps it on disk).
   */
  profile?: PetProfile;
  /**
   * Real days (src/shared/pet-dates.ts): birthday, came-home day, and a remembrance day for a memorial pet. Kept on
   * this computer only: never in a pet card, link or `.perchpet` file. Absent = celebrate the day it joined Perch.
   */
  dates?: PetDates;
  /** Coat & markings (src/shared/coat.ts): a cat coat, long hair, painted patches; absent = the rig's own look */
  coat?: PetCoat;
}

/** How often pets start something together (the Den's "How often"). */
export const SOCIAL_FREQUENCIES = ['less', 'normal', 'more'] as const;
export type SocialFrequency = (typeof SOCIAL_FREQUENCIES)[number];
export const SOCIAL_FREQUENCY_LABELS: Record<SocialFrequency, string> = { less: 'Less', normal: 'Normal', more: 'More' };

export interface SocialSettings {
  enabled: boolean;
  /** how often they start a game, a nap or a groom together (the director's gap and weight) */
  frequency: SocialFrequency;
  banter: boolean;
  /** gates tag, wrestle, heist and hide-and-seek */
  roughPlay: boolean;
  jealousy: boolean;
}

export function defaultSocial(): SocialSettings {
  return { enabled: true, frequency: 'normal', banter: true, roughPlay: true, jealousy: true };
}

export interface QuietHours {
  enabled: boolean;
  /** 'HH:MM' 24 h local time; the window may cross midnight. */
  start: string;
  end: string;
}

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
export function isHHMM(v: unknown): v is string {
  return typeof v === 'string' && HHMM.test(v);
}

export interface Settings {
  version: typeof SETTINGS_VERSION;
  petId: string;
  /** "random" or a trick id. */
  tapDoes: string;
  /** Trick ids excluded from Random. New tricks are enabled by default. */
  disabledTricks: string[];
  size: PetSize;
  speed: Speed;
  /** Personality: lively (default), calm (rarer, smaller), off (no signature behaviours) */
  temperament: Temper;
  walkAround: boolean;
  sleepWhenIdle: boolean;
  chaseCursor: boolean;
  /** "Perch on windows" (opt-in): the pet hops onto other apps' window tops and rides along (src/main/window-watch.ts) */
  perchOnWindows: boolean;
  speechBubbles: boolean;
  idleToSleepMinutes: number;
  /** User quips. Empty means "use the pet pack's quips". */
  quips: string[];
  paused: boolean;
  launchAtLogin: boolean;
  showOverFullscreen: boolean;
  /** Den › On screen: which displays the pet lives on (src/shared/screens.ts) */
  screen: ScreenChoice;
  /** Last known pet position (global DIP, feet point) so it comes back where it was. */
  petPosition: { x: number; y: number; displayId: number } | null;
  /** colour per pet id (3D pets): a preset id, or { custom: { body, belly?, markings?, eyes? } } (src/shared/pet-palette.ts) */
  petColors: Record<string, PetColorChoice>;
  /** up to 6 saved custom swatches per pet id, newest first */
  savedColors: Record<string, CustomColor[]>;
  /** Low: no antialias, no shadow, 24 fps cap. */
  quality: Quality;
  sounds: boolean;
  /** Master volume for clips and synthesised effects, 0..1. Default 0.6 (gentle). */
  soundVolume: number;
  /** True once the user has switched Sounds on or off themselves; the v6 migration leaves such a choice alone. */
  soundsTouched: boolean;
  /** The one-time "shh, quiet hours" bubble (first tap while sounds are muted) has been shown. */
  soundHintShown: boolean;
  /** Legacy (pre beta.4) switch, kept mirrored to the effective break-reminders value for older builds. */
  stretchReminders: boolean;
  /** Minutes of continuous activity before a break is offered (design/attention/SPEC.md §3). */
  stretchIntervalMinutes: number;
  /** Break reminders (refresh moments). null = follow `attention` (on for Normal and Clingy, off for Chill). */
  breakReminders: boolean | null;
  /** Attention ladder level. */
  attention: AttentionLevel;
  /** The household, lead pet first (popover order). Always 1..MAX_PETS_NOW after migrate(). Main-owned. */
  pets: PetInstance[];
  /** Removed pets, newest first, for "Bring back". Main-owned. */
  petsAway: PetInstance[];
  /** The pet cap the user chose (clamped to MAX_PETS_NOW for now). */
  maxPets: MaxPets;
  social: SocialSettings;
  /** Smart replies via an AI "brain". Off by default. */
  smartReplies: boolean;
  brainProvider: BrainProviderChoice;
  /** per provider model override, e.g. { claude: 'haiku', ollama: 'llama3.2' } */
  brainModels: Record<string, string>;
  brainMaxPerHour: number;
  brainConsentShown: boolean;
  voiceMode: VoiceMode;
  /** push-to-talk mic (local Whisper). Off by default. */
  micEnabled: boolean;
  micShortcut: string;
  whisperModel: string;
  /** Manual "Quiet" (DND) until this ms epoch, or null. */
  dndUntil: number | null;
  quietHours: QuietHours;
  reducedMotion: ReducedMotion;
  /** Caps the bonk ladder at level 2; no dizzy or faint. */
  gentleMode: boolean;
  /** Unlocks behaviours gated `mischief` (knock-off, growls). */
  mischief: boolean;
  /** Kid-safe replies and copy. Default off. */
  kidMode: boolean;
  /** User-given pet names per species id. */
  petNames: Record<string, string>;
  /** After a voice reply, re-open the mic for a short follow-up window. Default on. */
  conversationMode: boolean;
  /** Opening the chat field starts listening ('voice') or focuses the keyboard. Defaults to 'voice' when the mic is on. */
  chatOpensWith: ChatOpensWith;
  /** React to AI coding agents (Claude Code, Codex, …) running on this machine: a read-only process poll. Default on. */
  agentsEnabled: boolean;
  /** Celebrate when the last agent finishes. */
  agentsCelebrate: boolean;
  /** Raise a system notification when an agent goes quiet (waiting on you). Default off. */
  agentsNotify: boolean;
  /**
   * Answer coding agents from the pet's bubble (opt-in, default off). On means the user agreed to Perch's hooks in
   * Claude Code's settings (src/main/agents/hooks-install.ts) and Perch listens on a private local socket.
   */
  agentHooks: boolean;
  /** Privacy watch (mic/camera alerts, shy in meetings, recording light) and btw infos. src/shared/watch/settings.ts */
  watch: WatchSettings;
  /** Popover sections the user chose (src/shared/menu-sections.ts): canonical order, may be empty. */
  menuSections: MenuSectionId[];
  /** Auto-update channel. 'beta' also takes pre-releases (allowPrerelease follows it). Default stable (since 0.1.2). */
  updateChannel: UpdateChannel;
  /** True once the user has picked a channel themselves (the store sets it); a later default change leaves such a choice alone. */
  updateChannelTouched: boolean;
  /** Check GitHub for a new version 30 s after launch and every ~6 h. Default on. */
  autoCheckUpdates: boolean;
  /** Download a found update in the background (installs on quit). Default on. */
  autoDownloadUpdates: boolean;
  /** Also raise a system notification when an update is ready. Default off. */
  updateNotify: boolean;
  /** The version the one-time "I learned new tricks" bubble was shown for, so it shows once per update. */
  updateBubbleShownFor: string | null;
  /** "Restart automatically after updates": a ready update installs and Perch restarts at a quiet moment. Default on. */
  autoRestartUpdates: boolean;
  /** The version an automatic restart was started for, so a failed install never restarts again. Main-owned. */
  autoRestartTriedFor: string | null;
  /** The version that last ran, for the one "Updated to vX" bubble. Main-owned. */
  lastRunVersion: string | null;
  /** The version whose "Updated to vX" bubble has not been shown yet (it waits for Quiet to end and the user). Main-owned. */
  updatedBubblePendingFor: string | null;
  /** When an update check last got an answer from GitHub (ms epoch), for the once-a-day check in Low Power Mode. Main-owned. */
  lastUpdateCheckOkAt: number | null;
  /** First launch (ms epoch), set once by main; null until then. "30 days together" counts from here. Main-owned. */
  firstRunAt: number | null;
  /** The one milestone thank-you card (src/shared/support.ts). Off turns every support prompt off; the Den's pane stays. */
  supportPrompts: boolean;
  /** The milestone card's bookkeeping (src/shared/support.ts). Main-owned: changed only through the card's buttons. */
  supportCard: SupportCardState;
  /** "Show support hints": the one-time "buy me a treat" bubble (src/shared/support.ts). Default on. */
  supportHints: boolean;
  /** The support hint has been said (it is said once, ever). Main-owned. */
  supportHintShown: boolean;
  /** Streamer mode (docs/STREAMING.md): a capturable "Perch for OBS" window; overrides shy, meeting and quiet hours. Default off. */
  streamerMode: boolean;
  /** The streamer window's background: chroma green (default) or transparent. */
  streamBackground: StreamBackground;
  /** Twitch chat commands (!treat, !pet, !trick, !dance): read-only anonymous IRC. Default off; kid-safe asks a grown-up. */
  twitchChat: boolean;
  /** The Twitch channel (login name) to read, '' = none. */
  twitchChannel: string;
  /** Only the broadcaster and moderators may use the commands. */
  twitchModsOnly: boolean;
  /** Guest pets (`!perch`, src/shared/stream/guests.ts): viewers' pets visit the Perch for OBS window. Default off. */
  twitchGuests: boolean;
  /** Seasonal events (winter snow, festive season, Christmas, New Year, Halloween, the pet's birthday): free, yearly, local. Default on. */
  seasonalEvents: boolean;
  /** Which seasons apply: 'auto' follows the time zone (src/shared/seasons/events.ts). */
  hemisphere: HemisphereSetting;
  /** Keep a small daily diary (counts only) for the Scrapbook and the yearly card. Local, default on. */
  keepDiary: boolean;
  /** Found accessories, days of use and the supporter tick (src/shared/wardrobe.ts). Main-owned. */
  wardrobe: WardrobeState;
  /**
   * The lyrebird copies your voice in a bird accent (opt-in, default off): hold it, or pick "Copy me" in its menu, to
   * record up to 5 s. The audio stays in memory, is never saved or sent, and the mic is open only while it listens.
   * Turning it on asks for microphone access (src/main/index.ts enableLyreMic); a refusal turns it back off.
   */
  lyreCopyVoice: boolean;
  /** Short phrases the lyrebird has learned from its menu (src/shared/lyrebird/phrases.ts). Local only. */
  lyrePhrases: string[];
  /** How often the lyrebird says a learned phrase on its own: rarely (45-90 min, the default), sometimes, often. */
  lyrePhraseRate: PhraseRate;
  /**
   * How much the lyrebird's copy is bird and how much your words (0..1, src/shared/lyrebird/birdsong.ts birdMix): at 1
   * nearly all whistle, at 0 the words come through clearly. No Den control yet; the default is LYRE_BIRDINESS_DEFAULT.
   */
  lyreBirdiness: number;
  /**
   * The cockatoo copies your voice in its own raspy parrot voice (opt-in, default off; src/shared/voice-profiles.ts).
   * The same privacy as the lyrebird's: push-to-talk, up to 5 s, in memory only, never saved or sent.
   */
  cockatooCopyVoice: boolean;
  /** Short phrases the cockatoo has learned from its menu (the same rules as the lyrebird's). Local only. */
  cockatooPhrases: string[];
  /** How often the cockatoo says a learned phrase on its own (its own choice; the same three rates). */
  cockatooPhraseRate: PhraseRate;
}

/**
 * Settings a renderer may write over IPC. Never: `version` (migration bookkeeping), `petPosition` (the controller
 * owns it), `brainConsentShown` (the consent dialog in main sets it; a page must not be able to skip it) and the
 * sound bookkeeping flags (`soundsTouched`, `soundHintShown`; the store and the controller set them) and the updater's
 * `updateBubbleShownFor` (main sets it when the bubble shows) and `updateChannelTouched` (the store sets it).
 * `kidMode: false` is accepted only after the main-process grown-up check (review M5). `agentHooks` changes only
 * through the agent-hooks consent flow in main (it edits Claude Code's settings file).
 */
export const IPC_READONLY_KEYS = ['agentHooks', 'version', 'petPosition', 'brainConsentShown', 'soundsTouched', 'soundHintShown', 'updateBubbleShownFor', 'autoRestartTriedFor', 'lastRunVersion', 'updatedBubblePendingFor', 'lastUpdateCheckOkAt', 'updateChannelTouched', 'pets', 'petsAway', 'firstRunAt', 'supportCard', 'supportHintShown', 'wardrobe'] as const satisfies readonly (keyof Settings)[];

/** The subset of `partial` a renderer is allowed to write: known keys only, read-only keys dropped. */
export function pickIpcWritable(partial: Record<string, unknown>): Partial<Settings> {
  const known = new Set(Object.keys(defaultSettings()));
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(partial)) {
    if (!known.has(k) || (IPC_READONLY_KEYS as readonly string[]).includes(k)) continue;
    out[k] = v;
  }
  return out as Partial<Settings>;
}

export function defaultSettings(): Settings {
  return {
    version: SETTINGS_VERSION,
    petId: 'cat',
    tapDoes: 'random',
    disabledTricks: [],
    size: 1,
    speed: 'normal',
    temperament: 'lively',
    walkAround: true,
    sleepWhenIdle: true,
    chaseCursor: true,
    perchOnWindows: false,
    speechBubbles: true,
    idleToSleepMinutes: 5,
    quips: [],
    paused: false,
    launchAtLogin: false,
    showOverFullscreen: true,
    screen: 'all',
    petPosition: null,
    petColors: {},
    savedColors: {},
    quality: 'high',
    sounds: true,
    soundVolume: DEFAULT_SOUND_VOLUME,
    soundsTouched: false,
    soundHintShown: false,
    stretchReminders: false,
    stretchIntervalMinutes: 50,
    breakReminders: null,
    attention: 'normal',
    pets: [defaultPetInstance('cat')],
    petsAway: [],
    maxPets: MAX_PETS_NOW,
    social: defaultSocial(),
    smartReplies: false,
    brainProvider: 'auto',
    brainModels: {},
    brainMaxPerHour: 30,
    brainConsentShown: false,
    voiceMode: 'off',
    micEnabled: false,
    micShortcut: 'Control+Alt+Space',
    whisperModel: WHISPER_MODELS[0],
    dndUntil: null,
    quietHours: { enabled: true, start: '22:00', end: '08:00' },
    reducedMotion: 'system',
    gentleMode: false,
    mischief: false,
    kidMode: false,
    petNames: {},
    conversationMode: true,
    agentsEnabled: true,
    agentsCelebrate: true,
    agentsNotify: false,
    agentHooks: false,
    watch: defaultWatchSettings(),
    chatOpensWith: 'keyboard',
    menuSections: [...DEFAULT_MENU_SECTIONS],
    updateChannel: 'stable',
    updateChannelTouched: false,
    autoCheckUpdates: true,
    autoDownloadUpdates: true,
    updateNotify: false,
    updateBubbleShownFor: null,
    autoRestartUpdates: true,
    autoRestartTriedFor: null,
    lastRunVersion: null,
    updatedBubblePendingFor: null,
    lastUpdateCheckOkAt: null,
    firstRunAt: null,
    supportPrompts: true,
    supportCard: defaultSupportCard(),
    supportHints: true,
    supportHintShown: false,
    streamerMode: false,
    streamBackground: 'green',
    twitchChat: false,
    twitchChannel: '',
    twitchModsOnly: false,
    twitchGuests: false,
    seasonalEvents: true,
    hemisphere: 'auto',
    keepDiary: true,
    wardrobe: defaultWardrobe(),
    lyreCopyVoice: false,
    lyrePhrases: [],
    lyrePhraseRate: PHRASE_RATE_DEFAULT,
    lyreBirdiness: LYRE_BIRDINESS_DEFAULT,
    cockatooCopyVoice: false,
    cockatooPhrases: [],
    cockatooPhraseRate: PHRASE_RATE_DEFAULT,
  };
}

/** The id of the household's first pet when it was migrated from a single-pet file (or a fresh install). */
export const LEAD_PET_ID = 'p_000000';

/** The first pet of a fresh install. Deterministic, so defaults compare equal. */
export function defaultPetInstance(species: string): PetInstance {
  return { id: LEAD_PET_ID, species, color: null, name: '', size: null, position: null, addedAt: 0 };
}

/** Pet names are limited to letters, digits, space, apostrophe and hyphen, 1..24 chars (prompt-safe). */
export function sanitizePetName(v: string): string {
  const cleaned = v.normalize('NFKC').replace(/[^\p{L}\p{N} '-]/gu, '').replace(/\s+/g, ' ').trim().slice(0, 24).trim();
  return cleaned;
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
  if (typeof r.temperament === 'string' && (TEMPERS as readonly string[]).includes(r.temperament)) out.temperament = r.temperament as Temper;
  out.walkAround = bool(r.walkAround, out.walkAround);
  out.sleepWhenIdle = bool(r.sleepWhenIdle, out.sleepWhenIdle);
  out.chaseCursor = bool(r.chaseCursor, out.chaseCursor);
  out.perchOnWindows = bool(r.perchOnWindows, out.perchOnWindows);
  out.speechBubbles = bool(r.speechBubbles, out.speechBubbles);
  if (typeof r.idleToSleepMinutes === 'number' && Number.isFinite(r.idleToSleepMinutes)) {
    out.idleToSleepMinutes = Math.min(240, Math.max(1, Math.round(r.idleToSleepMinutes)));
  }
  if (Array.isArray(r.quips)) out.quips = stringList(r.quips, 64).map((q) => q.slice(0, 120));
  out.paused = bool(r.paused, out.paused);
  out.launchAtLogin = bool(r.launchAtLogin, out.launchAtLogin);
  out.showOverFullscreen = bool(r.showOverFullscreen, out.showOverFullscreen);
  out.screen = sanitizeScreenChoice(r.screen) ?? out.screen;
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
    const colors: Record<string, PetColorChoice> = {};
    for (const [k, v] of Object.entries(r.petColors)) {
      const c = /^[a-z0-9][a-z0-9_-]{0,63}$/.test(k) ? sanitizeColorChoice(v) : null;
      if (c !== null) colors[k] = c;
    }
    out.petColors = colors;
  }
  if (isRecord(r.savedColors)) {
    const saved: Record<string, CustomColor[]> = {};
    for (const [k, v] of Object.entries(r.savedColors).slice(0, 64)) {
      const list = /^[a-z0-9][a-z0-9_-]{0,63}$/.test(k) ? sanitizeSavedList(v) : [];
      if (list.length) saved[k] = list;
    }
    out.savedColors = saved;
  }
  if (typeof r.quality === 'string' && (QUALITIES as readonly string[]).includes(r.quality)) out.quality = r.quality as Quality;
  out.sounds = bool(r.sounds, out.sounds);
  if (typeof r.soundVolume === 'number' && Number.isFinite(r.soundVolume)) out.soundVolume = Math.round(Math.min(1, Math.max(0, r.soundVolume)) * 100) / 100;
  out.soundsTouched = bool(r.soundsTouched, out.soundsTouched);
  out.soundHintShown = bool(r.soundHintShown, out.soundHintShown);
  out.stretchReminders = bool(r.stretchReminders, out.stretchReminders);
  if (typeof r.stretchIntervalMinutes === 'number' && Number.isFinite(r.stretchIntervalMinutes)) {
    out.stretchIntervalMinutes = Math.min(480, Math.max(5, Math.round(r.stretchIntervalMinutes)));
  }
  if (r.breakReminders === null) out.breakReminders = null;
  else if (typeof r.breakReminders === 'boolean') out.breakReminders = r.breakReminders;
  if (typeof r.attention === 'string' && (ATTENTION_LEVELS as readonly string[]).includes(r.attention)) out.attention = r.attention as AttentionLevel;
  if (typeof r.maxPets === 'number' && (MAX_PETS_CHOICES as readonly number[]).includes(r.maxPets)) out.maxPets = r.maxPets as MaxPets;
  // no control sets maxPets: every file saved the cap of the build that wrote it (2 up to v0.1.8), so a saved value
  // below this build's cap lifts to it (a later build that raises the cap only changes MAX_PETS_NOW)
  if (out.maxPets < MAX_PETS_NOW) out.maxPets = MAX_PETS_NOW as MaxPets;
  if (Array.isArray(r.pets)) {
    const pets = sanitizePets(r.pets, petCap(out.maxPets));
    if (pets.length) out.pets = pets;
  }
  if (Array.isArray(r.petsAway)) {
    const live = new Set(out.pets.map((p) => p.id));
    // a live pet is never also "away" (ensurePets repeats this once the household is final)
    out.petsAway = sanitizePets(r.petsAway, PETS_AWAY_MAX + MAX_PETS_CHOICES[MAX_PETS_CHOICES.length - 1])
      .filter((p) => !Array.isArray(r.pets) || !live.has(p.id))
      .slice(0, PETS_AWAY_MAX);
  }
  if (isRecord(r.social)) {
    const so = r.social;
    out.social = {
      enabled: bool(so.enabled, out.social.enabled),
      frequency: typeof so.frequency === 'string' && (SOCIAL_FREQUENCIES as readonly string[]).includes(so.frequency) ? (so.frequency as SocialFrequency) : out.social.frequency,
      banter: bool(so.banter, out.social.banter),
      roughPlay: bool(so.roughPlay, out.social.roughPlay),
      jealousy: bool(so.jealousy, out.social.jealousy),
    };
  }
  out.smartReplies = bool(r.smartReplies, out.smartReplies);
  if (typeof r.brainProvider === 'string' && (BRAIN_PROVIDERS as readonly string[]).includes(r.brainProvider)) {
    out.brainProvider = r.brainProvider as BrainProviderChoice;
  }
  if (isRecord(r.brainModels)) {
    const models: Record<string, string> = {};
    for (const [k, v] of Object.entries(r.brainModels)) {
      if (/^[a-z]{1,16}$/.test(k) && typeof v === 'string' && /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,79}$/.test(v)) models[k] = v;
    }
    out.brainModels = models;
  }
  if (typeof r.brainMaxPerHour === 'number' && Number.isFinite(r.brainMaxPerHour)) {
    out.brainMaxPerHour = Math.min(600, Math.max(1, Math.round(r.brainMaxPerHour)));
  }
  out.brainConsentShown = bool(r.brainConsentShown, out.brainConsentShown);
  if (typeof r.voiceMode === 'string' && (VOICE_MODES as readonly string[]).includes(r.voiceMode)) out.voiceMode = r.voiceMode as VoiceMode;
  out.micEnabled = bool(r.micEnabled, out.micEnabled);
  if (typeof r.micShortcut === 'string' && /^[A-Za-z0-9+]{1,64}$/.test(r.micShortcut)) out.micShortcut = r.micShortcut;
  if (typeof r.whisperModel === 'string' && (WHISPER_MODELS as readonly string[]).includes(r.whisperModel)) out.whisperModel = r.whisperModel;
  if (r.dndUntil === null) out.dndUntil = null;
  else if (typeof r.dndUntil === 'number' && Number.isFinite(r.dndUntil) && r.dndUntil > 0) out.dndUntil = Math.round(r.dndUntil);
  if (isRecord(r.quietHours)) {
    const q = r.quietHours;
    out.quietHours = {
      enabled: bool(q.enabled, out.quietHours.enabled),
      start: isHHMM(q.start) ? q.start : out.quietHours.start,
      end: isHHMM(q.end) ? q.end : out.quietHours.end,
    };
  }
  if (typeof r.reducedMotion === 'string' && (REDUCED_MOTION as readonly string[]).includes(r.reducedMotion)) {
    out.reducedMotion = r.reducedMotion as ReducedMotion;
  }
  out.gentleMode = bool(r.gentleMode, out.gentleMode);
  out.mischief = bool(r.mischief, out.mischief);
  out.kidMode = bool(r.kidMode, out.kidMode);
  out.keepDiary = bool(r.keepDiary, out.keepDiary);
  out.lyreCopyVoice = bool(r.lyreCopyVoice, out.lyreCopyVoice);
  if (r.lyrePhrases !== undefined) out.lyrePhrases = sanitizePhraseList(r.lyrePhrases);
  if (typeof r.lyreBirdiness === 'number' && Number.isFinite(r.lyreBirdiness)) out.lyreBirdiness = Math.round(Math.min(1, Math.max(0, r.lyreBirdiness)) * 100) / 100;
  out.cockatooCopyVoice = bool(r.cockatooCopyVoice, out.cockatooCopyVoice);
  if (r.cockatooPhrases !== undefined) out.cockatooPhrases = sanitizePhraseList(r.cockatooPhrases);
  if (isPhraseRate(r.lyrePhraseRate)) out.lyrePhraseRate = r.lyrePhraseRate;
  if (isPhraseRate(r.cockatooPhraseRate)) out.cockatooPhraseRate = r.cockatooPhraseRate;
  if (isRecord(r.petNames)) {
    const names: Record<string, string> = {};
    for (const [k, v] of Object.entries(r.petNames)) {
      if (/^[a-z0-9][a-z0-9_-]{0,63}$/.test(k) && typeof v === 'string') {
        const n = sanitizePetName(v);
        if (n) names[k] = n;
      }
    }
    out.petNames = names;
  }
  out.conversationMode = bool(r.conversationMode, out.conversationMode);
  out.agentsEnabled = bool(r.agentsEnabled, out.agentsEnabled);
  out.agentsCelebrate = bool(r.agentsCelebrate, out.agentsCelebrate);
  out.agentsNotify = bool(r.agentsNotify, out.agentsNotify);
  out.agentHooks = bool(r.agentHooks, out.agentHooks);
  out.watch = sanitizeWatchSettings(r.watch, base.watch);
  if (typeof r.chatOpensWith === 'string' && (CHAT_OPENS_WITH as readonly string[]).includes(r.chatOpensWith)) out.chatOpensWith = r.chatOpensWith as ChatOpensWith;
  else if (r.chatOpensWith === undefined) out.chatOpensWith = out.micEnabled ? 'voice' : 'keyboard';
  if (Array.isArray(r.menuSections)) out.menuSections = menuSelection(r.menuSections);
  if (typeof r.updateChannel === 'string' && (UPDATE_CHANNELS as readonly string[]).includes(r.updateChannel)) out.updateChannel = r.updateChannel as UpdateChannel;
  out.updateChannelTouched = bool(r.updateChannelTouched, out.updateChannelTouched);
  out.autoCheckUpdates = bool(r.autoCheckUpdates, out.autoCheckUpdates);
  out.autoDownloadUpdates = bool(r.autoDownloadUpdates, out.autoDownloadUpdates);
  out.updateNotify = bool(r.updateNotify, out.updateNotify);
  if (r.updateBubbleShownFor === null) out.updateBubbleShownFor = null;
  else if (typeof r.updateBubbleShownFor === 'string' && /^\d+\.\d+\.\d+(-[0-9A-Za-z.]{1,32})?$/.test(r.updateBubbleShownFor)) out.updateBubbleShownFor = r.updateBubbleShownFor;
  out.autoRestartUpdates = bool(r.autoRestartUpdates, out.autoRestartUpdates);
  for (const k of ['autoRestartTriedFor', 'lastRunVersion', 'updatedBubblePendingFor'] as const) {
    const v = r[k];
    if (v === null) out[k] = null;
    else if (typeof v === 'string' && /^\d+\.\d+\.\d+(-[0-9A-Za-z.]{1,32})?$/.test(v)) out[k] = v;
  }
  if (r.lastUpdateCheckOkAt !== undefined) out.lastUpdateCheckOkAt = sanitizeFirstRunAt(r.lastUpdateCheckOkAt, out.lastUpdateCheckOkAt);
  if (r.firstRunAt !== undefined) out.firstRunAt = sanitizeFirstRunAt(r.firstRunAt, out.firstRunAt);
  out.supportPrompts = bool(r.supportPrompts, out.supportPrompts);
  if (r.supportCard !== undefined) out.supportCard = sanitizeSupportCard(r.supportCard, out.supportCard);
  out.supportHints = bool(r.supportHints, out.supportHints);
  out.supportHintShown = bool(r.supportHintShown, out.supportHintShown);
  out.streamerMode = bool(r.streamerMode, out.streamerMode);
  out.streamBackground = sanitizeStreamBackground(r.streamBackground, out.streamBackground);
  out.twitchChat = bool(r.twitchChat, out.twitchChat);
  if (typeof r.twitchChannel === 'string') out.twitchChannel = r.twitchChannel.trim() === '' ? '' : sanitizeChannel(r.twitchChannel) || out.twitchChannel;
  out.twitchModsOnly = bool(r.twitchModsOnly, out.twitchModsOnly);
  out.twitchGuests = bool(r.twitchGuests, out.twitchGuests);
  out.seasonalEvents = bool(r.seasonalEvents, out.seasonalEvents);
  if (typeof r.hemisphere === 'string' && (HEMISPHERE_SETTINGS as readonly string[]).includes(r.hemisphere)) out.hemisphere = r.hemisphere as HemisphereSetting;
  if (r.wardrobe !== undefined) out.wardrobe = sanitizeWardrobe(r.wardrobe);
  return out;
}

/**
 * Migrate a settings file of any (older) version to the current one.
 *
 * - no version / version 0: the pre-release shape (`pet`, `tricks: {id: bool}`, `size: 'small'|...`).
 * - version 1: `enabledTricks: string[]` (allow-list) instead of `disabledTricks`; no `showOverFullscreen`.
 * - version 2: no 3D fields (petColors, quality, sounds, stretch reminders).
 * - version 3: no behaviour fields (quiet hours, DND, reduced motion, gentle, mischief, kid mode, pet names); has brainTapRatio.
 * - version 4: agents / watch sections added.
 * - version 5: sounds off by default, no volume.
 * - version 6: sounds on by default at soundVolume 0.6.
 * - version 7: `menuSections` (the popover's sections; missing means the defaults), custom pet colours
 *   (`petColors` values may be `{ custom }`) and `savedColors`. Old preset ids stay valid as they are.
 * - version 8: auto-update settings (channel, auto check, auto download, notification, bubble bookkeeping).
 * - version 9: the popover's Coding agents section is off by default (it listed every session and its
 *   folder); v8 choices lose it once. Users can turn it back on in the Den's Menu bar pane.
 * - version 10: records whether the update channel was picked (`updateChannelTouched`).
 * - version 11: current. How often the talking pets say their learned phrases (`lyrePhraseRate`,
 *   `cockatooPhraseRate`); older files get Rarely, the rate they had.
 * - newer than current: keep what we understand, reset the version (downgrade-safe).
 *
 * Optional additions that need no step (absent = the old behaviour, so no version bump): `wardrobe`, a pet's `wear`,
 * the lyrebird's `lyreCopyVoice` (off), `lyrePhrases` (none) and `lyreBirdiness` (the default balance), the
 * cockatoo's `cockatooCopyVoice` and `cockatooPhrases`, the updater's `autoRestartUpdates` (on: the new default
 * applies to existing installs too), `autoRestartTriedFor`, `lastRunVersion`, `updatedBubblePendingFor` and `lastUpdateCheckOkAt` (none),
 * and a pet's `profile` ("Make one like my pet", src/shared/my-pet/profile.ts; sanitised in sanitizePetInstance).
 * The wardrobe migrates by shape instead: a v0.1.1 save (no album fields) gets its schedule and pity timer rebuilt in
 * sanitizeWardrobe (migrateLegacyWardrobe, src/shared/wardrobe.ts), keeping every found id.
 */
export function migrate(raw: unknown): Settings {
  if (!isRecord(raw)) return ensurePets(defaultSettings(), {});
  let data: Record<string, unknown> = { ...raw };
  const version = typeof data.version === 'number' ? data.version : 0;

  if (version <= 0) data = migrateV0toV1(data);
  if (version <= 1) data = migrateV1toV2(data);
  if (version <= 2) data = migrateV2toV3(data);
  if (version <= 3) data = migrateV3toV4(data);
  if (version <= 4) data = migrateV4toV5(data);
  if (version <= 5) data = migrateV5toV6(data);
  if (version <= 6) data = migrateV6toV7(data);
  if (version <= 7) data = migrateV7toV8(data);
  if (version <= 8) data = migrateV8toV9(data);
  if (version <= 9) data = migrateV9toV10(data);
  if (version <= 10) data = migrateV10toV11(data);

  // Shape-keyed steps (any version, idempotent): beta.4's household and break reminders.
  data = foldStretchReminders(data);
  return ensurePets(sanitizeSettings(data), data);
}

/** The pet cap in force: the user's choice, never above what this build supports. */
export function petCap(maxPets: number): number {
  return Math.max(1, Math.min(MAX_PETS_NOW, Math.round(maxPets) || 1));
}

function sanitizePos(v: unknown): PetInstance['position'] {
  if (!isRecord(v)) return null;
  const { x, y, displayId } = v;
  if (typeof x === 'number' && typeof y === 'number' && typeof displayId === 'number' && Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(displayId)) {
    return { x, y, displayId };
  }
  return null;
}

/** One instance, or null when it can't be repaired (bad id or species). */
export function sanitizePetInstance(v: unknown): PetInstance | null {
  if (!isRecord(v)) return null;
  if (!isPetId(v.id)) return null;
  if (typeof v.species !== 'string' || !SPECIES_ID_RE.test(v.species)) return null;
  const color = v.color === null || v.color === undefined ? null : sanitizeColorChoice(v.color);
  const name = typeof v.name === 'string' ? sanitizePetName(v.name) : '';
  const size = typeof v.size === 'number' && (SIZES as readonly number[]).includes(v.size) ? (v.size as PetSize) : null;
  const addedAt = typeof v.addedAt === 'number' && Number.isFinite(v.addedAt) && v.addedAt >= 0 ? Math.round(v.addedAt) : 0;
  const out: PetInstance = { id: v.id, species: v.species, color, name, size, position: sanitizePos(v.position), addedAt };
  const wear = sanitizeWear(v.wear);
  if (!wearIsEmpty(wear)) out.wear = wear;
  const profile = sanitizePetProfile(v.profile);
  if (profile) out.profile = profile;
  const dates = sanitizePetDates(v.dates);
  if (dates) out.dates = dates;
  const coat = sanitizeCoat(v.coat);
  if (coat) out.coat = coat;
  return out;
}

/** Drops bad entries, dedupes ids (first wins), clamps to `cap`. */
export function sanitizePets(list: unknown, cap: number): PetInstance[] {
  if (!Array.isArray(list)) return [];
  const out: PetInstance[] = [];
  const seen = new Set<string>();
  for (const item of list) {
    if (out.length >= cap) break;
    const p = sanitizePetInstance(item);
    if (!p || seen.has(p.id)) continue;
    seen.add(p.id);
    out.push(p);
  }
  return out;
}

/**
 * The household migration (design/multi-pet/SPEC.md §1.5, keyed on presence, not version). A valid `pets` in the raw
 * file wins; otherwise the single pet of an older file becomes pets[0] with its colour, name and position. Either way
 * the legacy fields mirror pets[0] so an older build opens with the lead pet. Idempotent.
 */
export function ensurePets(s: Settings, raw: Record<string, unknown>): Settings {
  const valid = sanitizePets(raw.pets, petCap(s.maxPets));
  if (valid.length) {
    // A legacy writer (an older build, a hand edit) changed the single-pet fields: the lead follows them.
    const lead = valid[0];
    const species = typeof raw.petId === 'string' ? s.petId : lead.species;
    const position = raw.petPosition !== undefined ? s.petPosition : lead.position;
    if (species !== lead.species) {
      valid[0] = { ...lead, species, color: s.petColors[species] ?? null, name: s.petNames[species] ?? '', position };
    } else if (JSON.stringify(position) !== JSON.stringify(lead.position)) {
      valid[0] = { ...lead, position };
    }
    const live = new Set(valid.map((p) => p.id));
    return mirrorLead({ ...s, pets: valid, petsAway: s.petsAway.filter((p) => !live.has(p.id)) });
  }
  // The single pet of an older file. Its id is fixed (ids are per household), unless "Bring back" still holds it.
  const taken = s.petsAway.map((p) => p.id);
  const id = taken.includes(LEAD_PET_ID) ? newPetId(seededRng(hashString(taken.join(','))), taken) : LEAD_PET_ID;
  const species = s.petId;
  const lead: PetInstance = {
    id,
    species,
    color: s.petColors[species] ?? null,
    name: s.petNames[species] ?? '',
    size: null,
    position: s.petPosition,
    addedAt: 0,
  };
  return mirrorLead({ ...s, pets: [lead] });
}

/** petId / petPosition follow pets[0]; its colour and name become the per-species "last used" defaults. */
export function mirrorLead(s: Settings): Settings {
  const lead = s.pets[0];
  if (!lead) return s;
  const out: Settings = { ...s, petId: lead.species, petPosition: lead.position };
  if (lead.color !== null) out.petColors = { ...s.petColors, [lead.species]: lead.color };
  if (lead.name) out.petNames = { ...s.petNames, [lead.species]: lead.name };
  return out;
}

/**
 * stretchReminders folds into breakReminders: a file that had stretch reminders on and has never seen the new key
 * keeps them on. Otherwise breakReminders stays absent (null = follow the attention level).
 */
function foldStretchReminders(d: Record<string, unknown>): Record<string, unknown> {
  if (d.breakReminders !== undefined) return d;
  if (d.stretchReminders === true) return { ...d, breakReminders: true };
  return d;
}

/** Break reminders in force: an explicit choice, else on for Normal and Clingy, off for Chill. */
export function effectiveBreakReminders(s: Pick<Settings, 'breakReminders' | 'attention'>): boolean {
  return s.breakReminders ?? s.attention !== 'chill';
}

/**
 * A legacy single-pet write (the tray's Pet menu, "switch to the dog", Bring here's position save, an older Den
 * pane) reaches the lead pet: `petId`, `petColors`/`petNames` for the lead's species and `petPosition` update
 * pets[0]. A write that sets `pets` itself wins. Pure; `next` is the sanitised result of `{...prev, ...partial}`.
 */
export function legacyToLead(prev: Settings, partial: Partial<Settings>, next: Settings): Settings {
  if (partial.pets !== undefined) return next;
  const lead = next.pets[0];
  if (!lead) return next;
  let l = lead;
  if (partial.petId !== undefined && next.petId !== lead.species) {
    l = { ...l, species: next.petId, color: next.petColors[next.petId] ?? null, name: next.petNames[next.petId] ?? '' };
  } else {
    if (partial.petColors !== undefined) {
      const c = next.petColors[l.species] ?? null;
      if (JSON.stringify(c) !== JSON.stringify(l.color)) l = { ...l, color: c };
    }
    if (partial.petNames !== undefined) {
      const n = next.petNames[l.species] ?? '';
      if (n !== l.name) l = { ...l, name: n };
    }
  }
  if (partial.petPosition !== undefined && JSON.stringify(next.petPosition) !== JSON.stringify(l.position)) l = { ...l, position: next.petPosition };
  if (l === lead) return next;
  void prev;
  return { ...next, pets: [l, ...next.pets.slice(1)] };
}

/** True when the only change between two pet lists is where the pets stand (saved every few seconds: no UI push). */
export function onlyPositionsChanged(a: readonly PetInstance[], b: readonly PetInstance[]): boolean {
  if (a.length !== b.length) return false;
  return a.every((p, i) => JSON.stringify({ ...p, position: null }) === JSON.stringify({ ...b[i], position: null }));
}

/** What main writes for older builds and for the watch module's long-session suppression. */
export function withLegacyMirrors(s: Settings): Settings {
  return mirrorLead({ ...s, stretchReminders: effectiveBreakReminders(s) });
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

function migrateV3toV4(d: Record<string, unknown>): Record<string, unknown> {
  // Taps never call a model any more (BRAIN_CALLS §5.1): brainTapRatio is dropped.
  // The new behaviour fields take their defaults via sanitizeSettings.
  const out: Record<string, unknown> = { ...d, version: 4 };
  delete out.brainTapRatio;
  return out;
}

function migrateV4toV5(d: Record<string, unknown>): Record<string, unknown> {
  // version 5 adds the nested `watch` block and the agents toggles; all take defaults via sanitizeSettings.
  return { ...d, version: 5 };
}

/**
 * Version 6 turns sounds on by default (they were off, so a tap was silent and looked broken) and adds the volume.
 * Earlier versions never recorded whether the user chose `sounds: false` or just kept the default, so the flag is
 * flipped to true once here; from now on `soundsTouched` records an explicit choice and nothing overrides it.
 */
function migrateV5toV6(d: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = { ...d, version: 6 };
  if (d.soundsTouched !== true) out.sounds = true;
  return out;
}

/** Version 7 adds the popover's section choice. Older files never chose one, so they get the defaults. */
function migrateV6toV7(d: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = { ...d, version: 7 };
  if (!Array.isArray(d.menuSections)) out.menuSections = [...DEFAULT_MENU_SECTIONS];
  if (!isRecord(d.savedColors)) out.savedColors = {};
  return out;
}

/**
 * Version 8 adds the updater settings. Nobody had them before, so every install starts on the defaults: the stable
 * channel (it was beta while only pre-releases existed; a file still below v8 never saw a channel, so it gets
 * today's default), automatic checks and downloads on, the notification off. A stray value from a hand-edited file
 * is still read (sanitizeSettings validates it).
 */
function migrateV7toV8(d: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = { ...d, version: 8 };
  if (out.updateChannel === undefined) {
    out.updateChannel = 'stable';
    out.updateChannelTouched = false; // the default, not a choice (v10 reads an untagged stable as picked)
  }
  if (out.autoCheckUpdates === undefined) out.autoCheckUpdates = true;
  if (out.autoDownloadUpdates === undefined) out.autoDownloadUpdates = true;
  if (out.updateNotify === undefined) out.updateNotify = false;
  out.updateBubbleShownFor = null;
  return out;
}

function migrateV8toV9(d: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = { ...d, version: 9 };
  if (Array.isArray(out.menuSections)) out.menuSections = out.menuSections.filter((id) => id !== 'agents');
  return out;
}

/**
 * Version 10 records whether the user picked the update channel (`updateChannelTouched`). v8 and v9 defaulted to
 * beta and never recorded a choice, so a beta there may be the default or a pick: it stays beta. Stable was never
 * the default before, so a v8/v9 file on stable chose it.
 */
function migrateV9toV10(d: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = { ...d, version: 10 };
  if (typeof out.updateChannelTouched !== 'boolean') out.updateChannelTouched = out.updateChannel === 'stable';
  return out;
}

/**
 * Version 11 adds how often the lyrebird and the cockatoo say their learned phrases unprompted. Before, both said one
 * every 45-90 minutes, which is Rarely, so that is what an older file gets (a stray valid value is kept).
 */
function migrateV10toV11(d: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = { ...d, version: 11 };
  if (!isPhraseRate(out.lyrePhraseRate)) out.lyrePhraseRate = PHRASE_RATE_DEFAULT;
  if (!isPhraseRate(out.cockatooPhraseRate)) out.cockatooPhraseRate = PHRASE_RATE_DEFAULT;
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
