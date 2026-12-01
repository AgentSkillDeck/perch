/**
 * Linux parsers: `pactl list source-outputs` (PipeWire-Pulse / PulseAudio) for
 * the mic, and a /proc/<pid>/fd listing for the camera. Pure; the main side
 * does the file system walk and passes a plain list in.
 */
import { dedupeUsers } from '../app-names.js';
import type { DeviceUser } from '../types.js';

export const PACTL_ARGS = ['list', 'source-outputs'] as const;
export const PACTL_SOURCES_ARGS = ['list', 'short', 'sources'] as const;
/** pactl output labels are gettext-translated: always run it with this environment (review M21). */
export const PACTL_ENV = { LC_ALL: 'C', LANG: 'C' } as const;

/** `pactl list short sources`: "<index>\t<name>\t<driver>\t<format>\t<state>" → index → name. */
export function parseShortSources(stdout: string): Map<number, string> {
  const map = new Map<number, string>();
  for (const raw of stdout.split(/\r?\n/)) {
    const m = /^(\d+)\t(\S+)/.exec(raw);
    if (m) map.set(Number(m[1]), m[2]);
  }
  return map;
}

/** Streams that are level meters, not recordings: pavucontrol / the GNOME input level use media.name "Peak detect". */
const METER_MEDIA_RE = /^peak detect$/i;
const METER_APPS = new Set(['pavucontrol', 'pulseaudio volume control', 'gnome-control-center', 'gnome settings']);

export interface SourceOutput {
  index: number;
  corked: boolean;
  appName: string | null;
  binary: string | null;
  /** index of the source it records from (monitors are not microphones) */
  source: string | null;
  mediaName: string | null;
}

export function parseSourceOutputs(stdout: string): SourceOutput[] {
  const out: SourceOutput[] = [];
  let cur: SourceOutput | null = null;
  for (const raw of stdout.split(/\r?\n/)) {
    const head = /^Source Output #(\d+)/.exec(raw);
    if (head) {
      cur = { index: Number(head[1]), corked: false, appName: null, binary: null, source: null, mediaName: null };
      out.push(cur);
      continue;
    }
    if (!cur) continue;
    const line = raw.trim();
    let m = /^Corked:\s*(yes|no)/i.exec(line);
    if (m) {
      cur.corked = m[1].toLowerCase() === 'yes';
      continue;
    }
    m = /^Source:\s*(.+)$/.exec(line);
    if (m) {
      cur.source = m[1].trim();
      continue;
    }
    m = /^([a-z0-9_.-]+)\s*=\s*"(.*)"$/i.exec(line);
    if (m) {
      const key = m[1].toLowerCase();
      if (key === 'application.name') cur.appName = m[2];
      else if (key === 'application.process.binary') cur.binary = m[2];
      else if (key === 'media.name') cur.mediaName = m[2];
    }
  }
  return out;
}

/**
 * Monitor streams (recording the speakers: visualisers, desktop-audio capture) do not count as mic use. Real pactl
 * prints `Source: <index>`, so the index is resolved through `sources` (pactl list short sources) when given.
 */
function isMonitor(o: SourceOutput, sources: ReadonlyMap<number, string>): boolean {
  const src = o.source ?? '';
  const name = /^\d+$/.test(src) ? (sources.get(Number(src)) ?? '') : src;
  return /\.monitor\b/i.test(name) || (/monitor/i.test(o.mediaName ?? '') && !o.appName);
}

function isMeter(o: SourceOutput): boolean {
  return METER_MEDIA_RE.test(o.mediaName ?? '') || METER_APPS.has((o.appName ?? '').toLowerCase());
}

/** Apps recording from a microphone right now (uncorked, not a monitor stream, not a level meter). */
export function micUsersFromPactl(stdout: string, sources: ReadonlyMap<number, string> = new Map()): DeviceUser[] {
  const ids: string[] = [];
  for (const o of parseSourceOutputs(stdout)) {
    if (o.corked || isMonitor(o, sources) || isMeter(o)) continue;
    const id = o.appName ?? o.binary;
    if (id) ids.push(id);
  }
  return dedupeUsers(ids);
}

/** One process from the /proc walk: its comm name and where its fds point. */
export interface ProcFdEntry {
  pid: number;
  comm: string;
  links: string[];
}

export const VIDEO_DEV_RE = /^\/dev\/video\d+$/;

export function cameraUsersFromProc(entries: ProcFdEntry[]): DeviceUser[] {
  const ids: string[] = [];
  for (const e of entries) {
    if (e.links.some((l) => VIDEO_DEV_RE.test(l))) ids.push(e.comm || `pid ${e.pid}`);
  }
  return dedupeUsers(ids);
}
