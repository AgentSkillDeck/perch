/**
 * The Scrapbook in the Den: saved captures (Pictures/Perch) and milestone moments from the diary. File names are
 * made here, by main, never taken from a page. Pure.
 */
import { localDayKey } from './day-stats.js';
import type { HistoryFile } from './history.js';
import { plainDay } from './year-card.js';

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
}
