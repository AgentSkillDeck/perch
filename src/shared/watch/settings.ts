/**
 * Watch settings: shape, defaults and a sanitizer, mirroring src/shared/settings.ts.
 * The host adds `watch: WatchSettings` to Settings (see design/watch/WIRING.md);
 * until then `sanitizeWatchSettings(undefined)` yields the defaults.
 */
import { isHHMM } from '../settings.js';
import { BTW_FREQUENCIES, BTW_KINDS, type BtwFrequency, type BtwKind } from './types.js';

export interface WatchSettings {
  /** Poll mic/camera every 4 s (local only; no OS permission). */
  privacy: boolean;
  /** Hide the pet while the camera is on or a screen share is likely. Privacy feature: default on. */
  shyInMeetings: boolean;
  /** Tiny red dot on the pet while the mic or camera stays on. */
  recordingLight: boolean;
  /** Also raise a system notification for micOn / cameraOn (the bubble is the default). */
  systemNotifications: boolean;
  btwFrequency: BtwFrequency;
  /** Per-type toggles. */
  btw: Record<BtwKind, boolean>;
  /** For the timeOfDay btw. 'HH:MM' local. */
  workdayStart: string;
  workdayEnd: string;
  /** The "Install Keepwatch" tip is shown once. */
  keepwatchTipShown: boolean;
  /** Security nudges: at most once a week. ms epoch of the last one, 0 if never. */
  lastSecurityNudgeAt: number;
}

export const BTW_FREQUENCY_LABELS: Record<BtwFrequency, string> = { off: 'Off', rare: 'Rare (every 2 h)', normal: 'Normal (every 45 min)' };
export const BTW_KIND_LABELS: Record<BtwKind, string> = {
  battery: 'Battery',
  longSession: 'Long session (stretch)',
  agentRecap: 'AI agent recap',
  security: 'Security nudges (mac)',
  facts: 'Did-you-know facts',
  timeOfDay: 'Morning hello and wrap-up',
};

/** Minimum gap between two btws per frequency setting. */
export const BTW_GAP_MS: Record<BtwFrequency, number> = { off: Number.POSITIVE_INFINITY, rare: 2 * 3_600_000, normal: 45 * 60_000 };

export function defaultWatchSettings(): WatchSettings {
  return {
    privacy: true,
    shyInMeetings: true,
    recordingLight: true,
    systemNotifications: false,
    btwFrequency: 'normal',
    btw: { battery: true, longSession: true, agentRecap: true, security: true, facts: true, timeOfDay: false },
    workdayStart: '09:00',
    workdayEnd: '17:30',
    keepwatchTipShown: false,
    lastSecurityNudgeAt: 0,
  };
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}
function bool(v: unknown, fallback: boolean): boolean {
  return typeof v === 'boolean' ? v : fallback;
}

/** Coerce any partial / untrusted object into WatchSettings. Unknown keys are dropped. */
export function sanitizeWatchSettings(raw: unknown, base: WatchSettings = defaultWatchSettings()): WatchSettings {
  const r = isRecord(raw) ? raw : {};
  const out: WatchSettings = { ...base, btw: { ...base.btw } };
  out.privacy = bool(r.privacy, out.privacy);
  out.shyInMeetings = bool(r.shyInMeetings, out.shyInMeetings);
  out.recordingLight = bool(r.recordingLight, out.recordingLight);
  out.systemNotifications = bool(r.systemNotifications, out.systemNotifications);
  if (typeof r.btwFrequency === 'string' && (BTW_FREQUENCIES as readonly string[]).includes(r.btwFrequency)) out.btwFrequency = r.btwFrequency as BtwFrequency;
  if (isRecord(r.btw)) for (const k of BTW_KINDS) out.btw[k] = bool(r.btw[k], out.btw[k]);
  if (isHHMM(r.workdayStart)) out.workdayStart = r.workdayStart;
  if (isHHMM(r.workdayEnd)) out.workdayEnd = r.workdayEnd;
  out.keepwatchTipShown = bool(r.keepwatchTipShown, out.keepwatchTipShown);
  if (typeof r.lastSecurityNudgeAt === 'number' && Number.isFinite(r.lastSecurityNudgeAt) && r.lastSecurityNudgeAt >= 0) out.lastSecurityNudgeAt = Math.round(r.lastSecurityNudgeAt);
  return out;
}

/**
 * The slice of the host Settings the watch reads. `Settings` from
 * src/shared/settings.ts is structurally assignable (with or without `watch`).
 */
export interface WatchHostSettings {
  petId: string;
  kidMode: boolean;
  speechBubbles: boolean;
  dndUntil: number | null;
  quietHours: { enabled: boolean; start: string; end: string };
  /** The existing stretch reminder; when on, the longSession btw stays quiet (no duplicate nudges). */
  stretchReminders: boolean;
  petNames?: Record<string, string>;
  watch?: unknown;
  /** Streamer mode overrides shy mode: the camera is on while streaming (docs/STREAMING.md). */
  streamerMode?: boolean;
}
