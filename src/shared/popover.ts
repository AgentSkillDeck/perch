/**
 * The menu-bar popover: placement, the status header text, the pushed state shape and the action allow-list.
 * Pure (no Electron), shared by main, the popover renderer and the Den's Home pane.
 */
import { PHRASE_MAX_CHARS, PHRASES_MAX } from './lyrebird/phrases.js';
import { isPhraseRate, type PhraseRate } from './lyrebird/mimic.js';
import { copyVoiceOn, phraseRateOf, phrasesOf, voiceProfile } from './voice-profiles.js';
import type { Settings } from './settings.js';
import type { MenuUpdate } from './updates.js';
import type { MenuSectionId } from './menu-sections.js';
import { MAX_SAVED_COLORS, sanitizeCustomColor, type CustomColor } from './pet-palette.js';
import { isSupportLink, type SupportCardView, type SupportLink } from './support.js';
import { clampMinutes, cleanTodoText, focusStatus, TODO_MAX, type FocusView } from './focus.js';
import { cleanNoteText, DEFAULT_NOTE_COLOR, isNoteColor, type NotesView } from './notes.js';

export const POPOVER_WIDTH = 340;
export const POPOVER_MIN_HEIGHT = 160;
export const POPOVER_MAX_HEIGHT = 900;
/** gap between the tray icon / screen edge and the popover */
export const POPOVER_GAP = 6;
/** Keepwatch's website button equivalent; main opens it, the page only names the action. */
export const WEBSITE_URL = 'https://agentskilldeck.github.io/perch/';

export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

export type TrayEdge = 'top' | 'bottom' | 'left' | 'right';

/**
 * Which screen edge the tray sits on, from where the tray icon is relative to the display's work area: the menu bar
 * on macOS (top), the taskbar on Windows (usually bottom, but it can be on any edge). Falls back to the nearer of
 * top and bottom.
 */
export function trayEdge(tray: Box, display: Box, workArea: Box): TrayEdge {
  const cx = tray.x + tray.width / 2;
  const cy = tray.y + tray.height / 2;
  if (cy < workArea.y) return 'top';
  if (cy > workArea.y + workArea.height) return 'bottom';
  if (cx < workArea.x) return 'left';
  if (cx > workArea.x + workArea.width) return 'right';
  return cy - display.y < display.y + display.height - cy ? 'top' : 'bottom';
}

/**
 * Where the popover goes: centred under the tray icon when the tray is on the top edge (macOS menu bar), above it on
 * a bottom taskbar (Windows), beside it on a side taskbar. Always clamped inside the work area, and the height is cut
 * to fit (the popover scrolls inside). A tray with no bounds (Linux, or 0x0) anchors at the top-right corner.
 */
export function popoverBounds(tray: Box | null, size: { width: number; height: number }, display: Box, workArea: Box): Box {
  const width = Math.min(size.width, workArea.width - 2 * POPOVER_GAP);
  const height = Math.max(Math.min(size.height, workArea.height - 2 * POPOVER_GAP), Math.min(POPOVER_MIN_HEIGHT, workArea.height));
  const valid = tray && tray.width > 0 && tray.height > 0;
  let x: number;
  let y: number;
  if (!valid) {
    x = workArea.x + workArea.width - width - POPOVER_GAP;
    y = workArea.y + POPOVER_GAP;
  } else {
    const t = tray!;
    const edge = trayEdge(t, display, workArea);
    const cx = t.x + t.width / 2;
    const cy = t.y + t.height / 2;
    if (edge === 'top') {
      x = cx - width / 2;
      y = Math.max(t.y + t.height, workArea.y) + POPOVER_GAP;
    } else if (edge === 'bottom') {
      x = cx - width / 2;
      y = Math.min(t.y, workArea.y + workArea.height) - height - POPOVER_GAP;
    } else if (edge === 'left') {
      x = Math.max(t.x + t.width, workArea.x) + POPOVER_GAP;
      y = cy - height / 2;
    } else {
      x = Math.min(t.x, workArea.x + workArea.width) - width - POPOVER_GAP;
      y = cy - height / 2;
    }
  }
  const minX = workArea.x + POPOVER_GAP;
  const maxX = workArea.x + workArea.width - width - POPOVER_GAP;
  const minY = workArea.y + POPOVER_GAP;
  const maxY = workArea.y + workArea.height - height - POPOVER_GAP;
  x = Math.round(Math.min(Math.max(x, minX), Math.max(minX, maxX)));
  y = Math.round(Math.min(Math.max(y, minY), Math.max(minY, maxY)));
  return { x, y, width: Math.round(width), height: Math.round(height) };
}

/** A reported content height, validated and clamped; null for junk. */
export function clampPopoverHeight(h: unknown): number | null {
  if (typeof h !== 'number' || !Number.isFinite(h)) return null;
  return Math.round(Math.min(POPOVER_MAX_HEIGHT, Math.max(POPOVER_MIN_HEIGHT, h)));
}

// ---------------------------------------------------------------------------------------------------------------
// Status header
// ---------------------------------------------------------------------------------------------------------------

export interface StatusInput {
  name: string;
  mode: string;
  mood: string;
  paused: boolean;
  shy: boolean;
  /** manual Quiet until (ms epoch), or null */
  quietUntil: number | null;
  quietHours: boolean;
  sounds: boolean;
  volume: number;
  /** working agents, first one named */
  workingAgent: { agent: string; where?: string } | null;
  agentCount: number;
  /** a running focus session (src/shared/focus.ts), or absent */
  focus?: FocusView['session'];
  now: number;
  /** formats a time of day (injected so tests do not depend on the locale) */
  time?: (ms: number) => string;
}

export interface StatusText {
  title: string;
  caption: string;
  chip: string;
  /** what the orb's ring glows for */
  tone: 'awake' | 'asleep' | 'quiet' | 'busy' | 'paused';
}

const MOOD_WORDS: Record<string, [string, string]> = {
  content: ['is content', 'Pottering about. Tap it to say hi.'],
  playful: ['wants to play', 'Try a trick or a treat.'],
  sleepy: ['is getting sleepy', 'A nap is coming soon.'],
  affectionate: ['wants a pat', 'Rub it back and forth to pet it.'],
  curious: ['is curious', 'Watching what you do.'],
  ruffled: ['is a bit ruffled', 'Give it a minute, or a treat.'],
};

const hhmm = (ms: number) => new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

/**
 * Whether the popover header shows the status chip. The plain volume ("🔊 60%") only repeats the Sound & quiet
 * slider, so it shows only when that section is hidden; muted (🔇) and quiet (🤫) always show, they are worth a glance.
 */
export function showStatusChip(chip: string, sections: readonly MenuSectionId[]): boolean {
  if (!chip) return false;
  return !chip.startsWith('🔊') || !sections.includes('sound');
}

export function statusText(i: StatusInput): StatusText {
  const fmt = i.time ?? hhmm;
  const quietManual = i.quietUntil !== null && i.quietUntil > i.now;
  const chip = quietManual ? `🤫 until ${fmt(i.quietUntil!)}` : i.quietHours ? '🤫 quiet hours' : !i.sounds ? '🔇 off' : `🔊 ${Math.round(i.volume * 100)}%`;
  if (i.paused) return { title: `${i.name} is paused ⏸️`, caption: 'Frozen where it is until you resume.', chip, tone: 'paused' };
  if (i.shy) return { title: `${i.name} is hiding 🙈`, caption: 'Back when the camera or screen share stops.', chip, tone: 'quiet' };
  const focus = focusStatus(i.name, i.focus ?? null, fmt);
  if (focus) return { ...focus, chip, tone: i.focus?.phase === 'focus' && !i.focus.away ? 'busy' : 'awake' };
  if (i.mode === 'sleep') return { title: `${i.name} is napping 💤`, caption: 'Tap it to wake it up.', chip, tone: 'asleep' };
  if (i.workingAgent) {
    // never the working folder: the header is glanced at in screen shares, and the path says little anyway
    const others = i.agentCount - 1;
    const caption = others > 0 ? `And ${others} more ${others === 1 ? 'agent' : 'agents'} at work.` : 'Keeping you company.';
    return { title: `${i.name} is watching ${i.workingAgent.agent} 👀`, caption, chip, tone: 'busy' };
  }
  if (quietManual) return { title: `${i.name} is keeping quiet 🤫`, caption: `Still and silent until ${fmt(i.quietUntil!)}.`, chip, tone: 'quiet' };
  if (i.quietHours) return { title: `${i.name} is keeping quiet 🤫`, caption: 'Quiet hours: still and silent.', chip, tone: 'quiet' };
  const [verb, caption] = MOOD_WORDS[i.mood] ?? MOOD_WORDS.content;
  return { title: `${i.name} ${verb}`, caption, chip, tone: 'awake' };
}

// ---------------------------------------------------------------------------------------------------------------
// Pushed state
// ---------------------------------------------------------------------------------------------------------------

export interface MenuPet {
  id: string;
  name: string;
  portraitUrl: string;
  current: boolean;
}

export interface MenuColor {
  id: string;
  name: string;
  swatch: string;
  current: boolean;
}

export interface MenuAgentRow {
  agent: string;
  /** starting | working | waiting | done */
  state: string;
  where: string;
  /** "4 min" in this state ('' when unknown) */
  for?: string;
}

/** Soft need bars, 0..1 where 1 is full (not the controller's urgency values). */
export interface NeedBars {
  energy: number;
  affection: number;
  curiosity: number;
}

export interface DayStats {
  /** local day, YYYY-MM-DD */
  day: string;
  taps: number;
  treats: number;
  tricks: number;
  breaths: number;
  /** ms the pet spent watching a working coding agent */
  agentMs: number;
}

/** Everything the popover shows. Built in main, pushed before show and on changes while visible. */
export interface MenuState {
  platform: string;
  name: string;
  species: string;
  portraitUrl: string;
  status: StatusText;
  /** 0..1 for the orb's ring (energy) */
  ring: number;
  sections: MenuSectionId[];
  paused: boolean;
  play: {
    favourite: { id: string; emoji: string; name: string };
    foods: { id: string; emoji: string; name: string; kind: string }[];
    tricks: { id: string; name: string }[];
  };
  pets: MenuPet[];
  colors: MenuColor[];
  /** custom colours (3D pets only): the current one if custom, and the saved swatches */
  customAllowed: boolean;
  custom: CustomColor | null;
  saved: CustomColor[];
  sound: { on: boolean; volume: number; shy: boolean; shyAvailable: boolean; quietUntil: number | null; quietLabel: string };
  replies: { on: boolean; provider: string };
  agents: { enabled: boolean; rows: MenuAgentRow[]; more: number };
  /** note: why mic / camera state is unavailable ('' when fine); keepwatch: offer "Install Keepwatch…" (macOS) */
  privacy: { alerts: boolean; mic: boolean; camera: boolean; note: string; keepwatch: boolean };
  /** the update banner (src/shared/updates.ts menuUpdateFrom); absent = no banner */
  update?: MenuUpdate;
  /** the household row (multi-pet): every pet, the focus ring, the "+" (disabled at the cap with its reason) */
  household?: {
    pets: { id: string; name: string; species: string; portraitUrl: string; focus: boolean }[];
    canAdd: boolean;
    addTip: string;
    canRemove: boolean;
  };
  /** games the Play section offers for the focus pet / household */
  games?: { fetch: boolean; hide: boolean; laser: boolean; tug: boolean; together: boolean; feedAll: boolean };
  /** the one milestone thank-you card (src/shared/support.ts); absent = no card */
  support?: SupportCardView;
  /** the quiet "A year with <pet>" card near the anniversary (src/main/share); absent = none */
  yearCard?: { title: string; text: string };
  /** Focus with your pet (src/shared/focus.ts): the session, the to-do card, treats and the gentle streak */
  focus?: FocusView;
  /** a talking pet's own block (the lyrebird, the cockatoo: src/shared/voice-profiles.ts): voice copy and learned phrases */
  lyre?: LyreView;
  /** "Deliver a note" (src/shared/notes.ts): how many are on screen, the cap, the paper colours */
  notes?: NotesView;
}

/** The lyrebird's menu block (src/shared/lyrebird). */
export interface LyreView {
  /** "Let the lyrebird copy your voice" is on (the Den): "Copy me" can listen */
  copyVoice: boolean;
  phrases: string[];
  /** how often it says them on its own (the Phrases sheet's "How often"; per species) */
  rate: PhraseRate;
  max: number;
  maxChars: number;
  /** the pet's own Den switch label and "Copy me" hint (src/shared/voice-profiles.ts); the lyrebird's when absent */
  denLabel?: string;
  copyHint?: string;
}

/** The menu's block for a talking pet (voice copy, the Phrases sheet and its "How often"); null for other pets. */
export function lyreMenuView(species: string | null | undefined, s: Pick<Settings, 'lyreCopyVoice' | 'cockatooCopyVoice' | 'lyrePhrases' | 'cockatooPhrases' | 'lyrePhraseRate' | 'cockatooPhraseRate'>): LyreView | null {
  const vp = voiceProfile(species);
  if (!vp) return null;
  return {
    copyVoice: copyVoiceOn(species, s),
    phrases: phrasesOf(species, s),
    rate: phraseRateOf(species, s),
    max: PHRASES_MAX,
    maxChars: PHRASE_MAX_CHARS,
    denLabel: vp.denLabel,
    copyHint: vp.copyHint,
  };
}

export const GAME_IDS = ['fetch', 'hide', 'laser', 'tug'] as const;
export type GameId = (typeof GAME_IDS)[number];

/** The Den's Home pane: the popover state plus needs, today's numbers and the last lines. */
export interface HomeState {
  menu: MenuState;
  needs: NeedBars;
  stats: DayStats;
  recent: string[];
}

/** One line for the popover's Privacy section when the watch cannot see the mic or camera. */
export function privacyNote(reason: string | null | undefined): string {
  if (!reason) return '';
  const m: Record<string, string> = {
    'no-keepwatch': 'Mic and camera state needs Keepwatch on macOS.',
    'no-pactl': 'Mic state needs PulseAudio or PipeWire (pactl).',
    'no-reg': 'Mic and camera state is not readable on this system.',
    unsupported: 'Not available on this system.',
    error: 'Could not read the mic and camera state.',
  };
  return m[reason] ?? 'Not available right now.';
}

/** Controller urgency (1 = urgent) to a soft "full" bar (1 = full), clamped. */
export function needBars(n: { tiredness: number; affection: number; curiosity: number }): NeedBars {
  const full = (urgency: number) => Math.round((1 - Math.min(1, Math.max(0, Number.isFinite(urgency) ? urgency : 0))) * 100) / 100;
  return { energy: full(n.tiredness), affection: full(n.affection), curiosity: full(n.curiosity) };
}

// ---------------------------------------------------------------------------------------------------------------
// Actions: the only things the popover (and the Den's quick actions) may ask main to do
// ---------------------------------------------------------------------------------------------------------------

export const QUIET_CHOICES = ['30m', '1h', 'tomorrow', 'off'] as const;
/** OS privacy settings pages, or the Keepwatch download (main holds the URLs; a page only names the target) */
export const PRIVACY_TARGETS = ['microphone', 'camera', 'keepwatch'] as const;
export type PrivacyTarget = (typeof PRIVACY_TARGETS)[number];
export type QuietChoice = (typeof QUIET_CHOICES)[number];

export type MenuAction =
  | { type: 'talk' }
  | { type: 'feed'; food?: string }
  | { type: 'trick'; id?: string }
  | { type: 'breathe' }
  | { type: 'party' }
  | { type: 'bringHere' }
  | { type: 'pet'; id: string }
  | { type: 'color'; id: string }
  | { type: 'customColor'; custom: CustomColor }
  | { type: 'saveColor'; custom: CustomColor }
  | { type: 'removeSaved'; index: number }
  | { type: 'openPrivacy'; target: PrivacyTarget }
  | { type: 'sounds'; on: boolean }
  | { type: 'volume'; value: number }
  | { type: 'shy'; on: boolean }
  | { type: 'quiet'; choice: QuietChoice }
  | { type: 'replies'; on: boolean }
  | { type: 'alerts'; on: boolean }
  | { type: 'pause'; on: boolean }
  | { type: 'openDen'; pane?: string }
  | { type: 'website' }
  | { type: 'quit' }
  | { type: 'close' }
  | { type: 'updateRestart' }
  | { type: 'updateLater' }
  | { type: 'updateNotes' }
  /** footer "Check for updates": same as the tray item (opens the Den's About pane and checks now) */
  | { type: 'checkUpdates' }
  /** multi-pet: which pet the popover's actions are for */
  | { type: 'focusPet'; id: string }
  | { type: 'addPet'; species: string }
  | { type: 'removePet'; id: string }
  | { type: 'playTogether' }
  | { type: 'feedAll' }
  | { type: 'game'; game: GameId }
  /** support: open a fixed link (main holds the URLs; donation links ask a grown-up in kid-safe mode) */
  | { type: 'supportLink'; link: SupportLink }
  /** support: copy the website link to the clipboard */
  | { type: 'supportCopy' }
  /** the milestone card's buttons */
  | { type: 'supportCard'; answer: 'thanks' | 'notnow' }
  /** 📸 a photo / 🎬 a short clip of the focus pet, saved to Pictures/Perch (src/main/share) */
  | { type: 'snap' }
  | { type: 'clip' }
  /** 🎞️ a one-tap "Meet my Perch" video (9:16), made in the Den from the 3D pet and saved to Movies */
  | { type: 'meetClip' }
  /** the quiet anniversary card: open the Scrapbook's year card, or put it away until next year */
  | { type: 'yearCardOpen' }
  | { type: 'yearCardDismiss' }
  /** Focus with your pet (src/shared/focus.ts): start (minutes, clamped 5..120), stop, give a focus treat */
  | { type: 'focusStart'; minutes: number }
  | { type: 'focusStop' }
  | { type: 'focusTreat' }
  /** the to-do card: write line `index` (0..2), tick it, clear the ticked lines */
  | { type: 'todoSet'; index: number; text: string }
  | { type: 'todoToggle'; index: number }
  | { type: 'todoClear' }
  /** the lyrebird: listen and copy (mic), learn / forget / say a typed phrase */
  | { type: 'lyreListen' }
  | { type: 'lyreTeach'; text: string }
  | { type: 'lyreForget'; index: number }
  | { type: 'lyreSay'; index: number }
  /** "How often" in the Phrases sheet: how often this pet's species says its phrases unprompted */
  | { type: 'lyreRate'; rate: PhraseRate }
  /** "Deliver a note": the pet fetches a sticky note from the edge of its screen and drops it on the desktop */
  | { type: 'deliverNote'; text: string; color: string };

export const MENU_ACTION_TYPES = [
  'talk', 'feed', 'trick', 'breathe', 'party', 'bringHere', 'pet', 'color', 'customColor', 'saveColor', 'removeSaved', 'openPrivacy', 'sounds', 'volume', 'shy', 'quiet', 'replies', 'alerts', 'pause',
  'openDen', 'website', 'quit', 'close', 'updateRestart', 'updateLater', 'updateNotes', 'checkUpdates',
  'focusPet', 'addPet', 'removePet', 'playTogether', 'feedAll', 'game',
  'supportLink', 'supportCopy', 'supportCard',
  'snap', 'clip', 'meetClip', 'yearCardOpen', 'yearCardDismiss',
  'focusStart', 'focusStop', 'focusTreat', 'todoSet', 'todoToggle', 'todoClear',
  'lyreListen', 'lyreTeach', 'lyreForget', 'lyreSay', 'lyreRate',
  'deliverNote',
] as const satisfies readonly MenuAction['type'][];

/** Den actions: the play subset, the privacy links, the Support pane and captures (no quit, no settings writes). */
export const HOME_ACTION_TYPES = ['talk', 'feed', 'trick', 'breathe', 'party', 'bringHere', 'openPrivacy', 'playTogether', 'feedAll', 'game',
  'supportLink', 'supportCopy', 'supportCard', 'snap', 'clip'] as const satisfies readonly MenuAction['type'][];

const ID = /^[a-z0-9][a-z0-9_-]{0,63}$/;

/** Validate an untrusted action from a renderer. Unknown types, extra junk and bad values give null. */
export function parseMenuAction(raw: unknown, allowed: readonly string[] = MENU_ACTION_TYPES): MenuAction | null {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  const t = r.type;
  if (typeof t !== 'string' || !allowed.includes(t)) return null;
  const id = (v: unknown) => (typeof v === 'string' && ID.test(v) ? v : null);
  const bool = (v: unknown) => (typeof v === 'boolean' ? v : null);
  switch (t) {
    case 'talk':
    case 'breathe':
    case 'party':
    case 'bringHere':
    case 'website':
    case 'quit':
    case 'close':
    case 'updateRestart':
    case 'updateLater':
    case 'updateNotes':
    case 'checkUpdates':
    case 'playTogether':
    case 'feedAll':
    case 'supportCopy':
    case 'snap':
    case 'clip':
    case 'meetClip':
    case 'yearCardOpen':
    case 'yearCardDismiss':
    case 'focusStop':
    case 'focusTreat':
    case 'todoClear':
    case 'lyreListen':
      return { type: t };
    case 'lyreTeach': {
      // one line, sensible length; the store sanitises again and runs the safety filter (shared/lyrebird/phrases.ts)
      if (typeof r.text !== 'string') return null;
      const text = r.text.replace(/\s+/g, ' ').trim().slice(0, PHRASE_MAX_CHARS);
      return text ? { type: 'lyreTeach', text } : null;
    }
    case 'deliverNote': {
      // a few short lines; main cleans it again (src/shared/notes.ts)
      const text = cleanNoteText(r.text);
      return text ? { type: 'deliverNote', text, color: isNoteColor(r.color) ? r.color : DEFAULT_NOTE_COLOR } : null;
    }
    case 'lyreRate':
      return isPhraseRate(r.rate) ? { type: 'lyreRate', rate: r.rate } : null;
    case 'lyreForget':
    case 'lyreSay': {
      const i = r.index;
      if (typeof i !== 'number' || !Number.isInteger(i) || i < 0 || i >= PHRASES_MAX) return null;
      return { type: t, index: i };
    }
    case 'focusStart': {
      const m = clampMinutes(r.minutes);
      return m === null ? null : { type: 'focusStart', minutes: m };
    }
    case 'todoSet':
    case 'todoToggle': {
      const i = r.index;
      if (typeof i !== 'number' || !Number.isInteger(i) || i < 0 || i >= TODO_MAX) return null;
      if (t === 'todoToggle') return { type: 'todoToggle', index: i };
      const text = cleanTodoText(r.text);
      return text === null ? null : { type: 'todoSet', index: i, text };
    }
    case 'supportLink':
      return isSupportLink(r.link) ? { type: 'supportLink', link: r.link } : null;
    case 'supportCard':
      return r.answer === 'thanks' || r.answer === 'notnow' ? { type: 'supportCard', answer: r.answer } : null;
    case 'focusPet':
    case 'removePet':
      return typeof r.id === 'string' && /^p_[a-z0-9]{6}$/.test(r.id) ? { type: t, id: r.id } : null;
    case 'addPet': {
      const v = id(r.species);
      return v ? { type: 'addPet', species: v } : null;
    }
    case 'game':
      return typeof r.game === 'string' && (GAME_IDS as readonly string[]).includes(r.game) ? { type: 'game', game: r.game as GameId } : null;
    case 'feed': {
      if (r.food === undefined) return { type: 'feed' };
      const f = id(r.food);
      return f ? { type: 'feed', food: f } : null;
    }
    case 'trick': {
      if (r.id === undefined) return { type: 'trick' };
      const v = id(r.id);
      return v ? { type: 'trick', id: v } : null;
    }
    case 'pet':
    case 'color': {
      const v = id(r.id);
      return v ? { type: t, id: v } : null;
    }
    case 'customColor':
    case 'saveColor': {
      const c = sanitizeCustomColor(r.custom);
      return c ? { type: t, custom: c } : null;
    }
    case 'openPrivacy':
      return typeof r.target === 'string' && (PRIVACY_TARGETS as readonly string[]).includes(r.target) ? { type: 'openPrivacy', target: r.target as PrivacyTarget } : null;
    case 'removeSaved': {
      const i = r.index;
      return typeof i === 'number' && Number.isInteger(i) && i >= 0 && i < MAX_SAVED_COLORS ? { type: 'removeSaved', index: i } : null;
    }
    case 'sounds':
    case 'shy':
    case 'replies':
    case 'alerts':
    case 'pause': {
      const v = bool(r.on);
      return v === null ? null : { type: t, on: v };
    }
    case 'volume': {
      const v = r.value;
      return typeof v === 'number' && Number.isFinite(v) ? { type: 'volume', value: Math.min(1, Math.max(0, Math.round(v * 100) / 100)) } : null;
    }
    case 'quiet':
      return typeof r.choice === 'string' && (QUIET_CHOICES as readonly string[]).includes(r.choice) ? { type: 'quiet', choice: r.choice as QuietChoice } : null;
    case 'openDen': {
      if (r.pane === undefined) return { type: 'openDen' };
      const p = id(r.pane);
      return p ? { type: 'openDen', pane: p } : null;
    }
  }
  return null;
}

/** ms epoch for a Quiet chip, or null for "off". "tomorrow" is 08:00 the next day. */
export function quietUntilFor(choice: QuietChoice, now: number): number | null {
  if (choice === 'off') return null;
  if (choice === '30m') return now + 30 * 60_000;
  if (choice === '1h') return now + 60 * 60_000;
  const d = new Date(now);
  d.setDate(d.getDate() + 1);
  d.setHours(8, 0, 0, 0);
  return d.getTime();
}

/** IPC channels of the popover (preload ↔ main). Main registers exactly these; tests check both sides. */
export const POPOVER_CH = {
  state: 'popover:state',
  act: 'popover:act',
  height: 'popover:height',
} as const;

/** Preload API exposed to the popover renderer as window.perchMenu */
export interface PopoverApi {
  onState(cb: (s: MenuState) => void): void;
  act(a: MenuAction): void;
  /** the rendered content height, so main can size and place the window */
  setHeight(h: number): void;
}
