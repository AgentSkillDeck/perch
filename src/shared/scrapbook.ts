/**
 * The Scrapbook in the Den: saved captures (Pictures/Perch) and milestone moments from the diary. File names are
 * made here, by main, never taken from a page. Pure.
 */
import { localDayKey } from './day-stats.js';
import type { HistoryFile } from './history.js';
import type { ClipPreset, MeetOptions, MeetSource, VerticalOptions, VerticalSource } from './vertical-clip.js';
import { plainDay, type YearCardData } from './year-card.js';

export type CaptureKind = 'png' | 'gif';

/** Clip length (ms), frame rate and size cap for 📸 clips. The research note asks for ≤ 5 s and ≤ 480 px. */
export const CLIP_MS = 4000;
export const CLIP_FPS = 12;
export const CAPTURE_MAX_PX = 480;
/** The neutral backdrop GIF frames are flattened onto (GIF has only on/off transparency, which fringes soft edges). */
export const CLIP_BACKDROP = { r: 0xf4, g: 0xef, b: 0xe6 } as const;

/** "perch-cat-2026-12-03-153012.png": species id and local time only. */
export function captureFileName(kind: CaptureKind, species: string, now: number): string {
  const d = new Date(now);
  const p = (n: number) => String(n).padStart(2, '0');
  const sp = species.replace(/[^a-z0-9-]/g, '').slice(0, 24) || 'pet';
  return `perch-${sp}-${localDayKey(now)}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}.${kind}`;
}

/** Files the scrapbook shows: Perch's own captures and year cards, nothing else from the folder. */
export const CAPTURE_FILE = /^perch-[a-z0-9-]{1,40}-\d{4}-\d{2}-\d{2}(-\d{6})?(-\d+)?\.(png|gif)$/;

export function isCaptureFile(name: string): boolean {
  return CAPTURE_FILE.test(name);
}

/** Pick a free name: "x.png", then "x-2.png", "x-3.png"… */
export function uniqueName(name: string, taken: (n: string) => boolean): string {
  if (!taken(name)) return name;
  const dot = name.lastIndexOf('.');
  for (let i = 2; i < 1000; i++) {
    const n = `${name.slice(0, dot)}-${i}${name.slice(dot)}`;
    if (!taken(n)) return n;
  }
  return `${name.slice(0, dot)}-${Date.now()}${name.slice(dot)}`;
}

export interface Moment {
  id: 'firstDay' | 'firstTrick' | 'firstComa' | 'firstGame';
  emoji: string;
  title: string;
  /** "3 December 2026" */
  when: string;
  day: string;
}

/** Milestone moments from the diary, oldest first. */
export function milestoneMoments(h: HistoryFile, trickName: (id: string) => string, formatDay: (day: string) => string = plainDay): Moment[] {
  const m = h.milestones;
  const out: Moment[] = [];
  const first = m.firstDay && m.firstDay > h.since ? h.since : (m.firstDay ?? h.since);
  out.push({ id: 'firstDay', emoji: '🏡', title: 'Moved in', when: formatDay(first), day: first });
  if (m.firstTrick) out.push({ id: 'firstTrick', emoji: '✨', title: `First trick: ${trickName(m.firstTrick.id)}`, when: formatDay(m.firstTrick.day), day: m.firstTrick.day });
  if (m.firstGame) out.push({ id: 'firstGame', emoji: '🎾', title: 'First game together', when: formatDay(m.firstGame), day: m.firstGame });
  if (m.firstComa) out.push({ id: 'firstComa', emoji: '😴', title: 'First food coma', when: formatDay(m.firstComa), day: m.firstComa });
  return out.sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : 0));
}

/** One saved capture as the Den sees it: a name and a thumbnail data URL (main reads the folder). */
export interface ScrapbookItem {
  name: string;
  kind: CaptureKind;
  /** ms epoch (file time) */
  at: number;
  /** data:image/png;base64 thumbnail, or '' when none could be made */
  thumb: string;
}

export interface ScrapbookState {
  items: ScrapbookItem[];
  moments: Moment[];
  /** the folder's display path with the home folder as "~" */
  folder: string;
  /** the diary is switched off in the Den */
  diaryOff: boolean;
  /** the lead pet's name when it was made with "Make one like my pet" and its photo is kept, else null */
  photoOf: string | null;
  /** the OS can put a file on the clipboard (macOS) */
  canCopyFile: boolean;
}

/** The year card as the Den receives it: the words and numbers, plus the portrait as a data URL (no canvas taint). */
export interface YearCardPayload {
  data: YearCardData;
  petName: string;
  species: string;
  /** data:image/png;base64 portrait, or '' (the Den draws an emoji instead) */
  portrait: string;
  /** the anniversary this card is for (1, 2, …), or null when made on demand */
  anniversary: number | null;
}

/** IPC channels of the Den's Scrapbook pane. The sandboxed preload inlines these; a test checks they match. */
export const SCRAPBOOK_CH = {
  state: 'scrapbook:state',
  reveal: 'scrapbook:reveal',
  openFolder: 'scrapbook:open-folder',
  card: 'scrapbook:card',
  saveCard: 'scrapbook:save-card',
  copyCard: 'scrapbook:copy-card',
  supportGate: 'scrapbook:support-gate',
  capture: 'scrapbook:capture',
  verticalSource: 'scrapbook:vertical-source',
  saveVideo: 'scrapbook:save-video',
  copyVideo: 'scrapbook:copy-video',
  meetSource: 'scrapbook:meet-source',
  takeMeet: 'scrapbook:take-meet',
  revealVideo: 'scrapbook:reveal-video',
  /** main → Den: the popover asked for a "Meet my Perch" clip (the Den then calls takeMeet) */
  meetNow: 'scrapbook:meet-now',
} as const;

/** Biggest year-card PNG main accepts from the Den. */
export const MAX_CARD_BYTES = 12 * 1024 * 1024;

/** True for bytes that start with the PNG signature. */
export function isPng(b: Uint8Array): boolean {
  const sig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  return b.length > 8 && sig.every((v, i) => b[i] === v);
}

/** Preload API exposed to the Den as window.perchScrapbook. */
export interface ScrapbookApi {
  state(): Promise<ScrapbookState | null>;
  /** show a saved capture in Finder / Explorer (by file name; main checks it) */
  reveal(name: string): void;
  openFolder(): void;
  card(): Promise<YearCardPayload | null>;
  /** save the drawn card (PNG bytes); resolves to the saved file name, or null */
  saveCard(png: Uint8Array): Promise<string | null>;
  /** put the drawn card (PNG bytes) on the clipboard as an image; resolves to whether it worked */
  copyCard(png: Uint8Array): Promise<boolean>;
  /** Kid-safe: ask a grown-up before the Ko-fi line goes on the card; resolves to the new card */
  supportGate(): Promise<YearCardPayload | null>;
  capture(kind: 'photo' | 'clip'): void;
  /** the GIF (a saved clip by name, or 'meet': record a fresh one of the lead pet) and what goes with it */
  verticalSource(name: string, opts: VerticalOptions): Promise<VerticalSource | { error: string } | null>;
  /** what the Den needs to draw a "Meet my Perch" clip of the lead pet in 3D */
  meetSource(opts: MeetOptions): Promise<MeetSource | { error: string } | null>;
  /** the popover's waiting "Meet my Perch" request (used up by asking), or null */
  takeMeet(): Promise<ClipPreset | null>;
  /** the popover asked for a clip while the Den was open */
  onMeetNow(cb: () => void): void;
  /** save the made clip (MP4 or WebM) to Movies, else Downloads; resolves to its name and folder, or null */
  saveVideo(video: Uint8Array, name: string): Promise<{ name: string; folder: string } | null>;
  /** show the clip just saved in Finder / Explorer */
  revealVideo(): void;
  /** put the made clip on the clipboard as a file (macOS); resolves to whether it worked */
  copyVideo(video: Uint8Array, name: string): Promise<boolean>;
}
