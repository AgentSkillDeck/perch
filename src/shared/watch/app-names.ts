/**
 * Friendly names for bundle ids (macOS), registry keys (Windows) and process /
 * application names (Linux), plus the meeting-app list used by the
 * screenShareLikely heuristic. Pure.
 */
import type { DeviceUser } from './types.js';

/** Lower-cased substring → friendly name. Order matters: first match wins. */
const NAME_RULES: ReadonlyArray<[pattern: string, name: string]> = [
  ['com.google.chrome', 'Chrome'],
  ['google chrome', 'Chrome'],
  ['chrome.exe', 'Chrome'],
  ['chromium', 'Chromium'],
  ['com.microsoft.edgemac', 'Edge'],
  ['msedge', 'Edge'],
  ['com.brave.browser', 'Brave'],
  ['brave', 'Brave'],
  ['com.vivaldi', 'Vivaldi'],
  ['company.thebrowser.browser', 'Arc'],
  ['org.mozilla.firefox', 'Firefox'],
  ['firefox', 'Firefox'],
  ['com.apple.safari', 'Safari'],
  ['safari', 'Safari'],
  ['us.zoom', 'Zoom'],
  ['zoom', 'Zoom'],
  ['com.microsoft.teams', 'Teams'],
  ['msteams', 'Teams'],
  ['teams', 'Teams'],
  ['com.tinyspeck.slackmacgap', 'Slack'],
  ['slack', 'Slack'],
  ['com.hnc.discord', 'Discord'],
  ['discord', 'Discord'],
  ['com.apple.facetime', 'FaceTime'],
  ['facetime', 'FaceTime'],
  ['com.cisco.webex', 'Webex'],
  ['cisco-systems.spark', 'Webex'],
  ['webex', 'Webex'],
  ['com.skype', 'Skype'],
  ['skype', 'Skype'],
  ['com.apple.corespeech', 'Siri dictation'],
  ['com.apple.siri', 'Siri'],
  ['com.apple.photobooth', 'Photo Booth'],
  ['com.apple.quicktimeplayerx', 'QuickTime'],
  ['com.obsproject.obs-studio', 'OBS'],
  ['obs', 'OBS'],
  ['com.loom.desktop', 'Loom'],
  ['loom', 'Loom'],
  ['com.spotify.client', 'Spotify'],
  ['com.electron.perch', 'Perch'],
  ['perch', 'Perch'],
  ['com.apple.audio.coreaudiod', 'macOS audio'],
  ['com.apple.controlcenter', 'Control Centre'],
  ['whatsapp', 'WhatsApp'],
  ['telegram', 'Telegram'],
  ['signal', 'Signal'],
  ['com.apple.', 'macOS'],
  ['microsoft.windowscommunicationsapps', 'Mail & Calendar'],
  ['microsoft.windows.photos', 'Photos'],
  ['microsoft.windowscamera', 'Camera'],
  ['microsoft.skypeapp', 'Skype'],
];

/** Meeting apps for the screen-share heuristic (friendly names from `friendlyName`). */
export const MEETING_APPS: ReadonlySet<string> = new Set(['Zoom', 'Teams', 'Slack', 'Discord', 'FaceTime', 'Webex', 'Skype']);
/** Browsers count as meeting apps only when a meeting-site window is open (Meet, Teams web, Zoom web…). */
export const BROWSERS: ReadonlySet<string> = new Set(['Chrome', 'Chromium', 'Edge', 'Brave', 'Vivaldi', 'Arc', 'Firefox', 'Safari']);

/** Clean up an id that matched nothing: last dotted segment, no `.exe`, no `#`-encoded path, title-cased. */
export function fallbackName(id: string): string {
  let s = id.trim();
  // Windows NonPackaged keys look like C:#Program Files#Foo#foo.exe
  if (s.includes('#')) s = s.split('#').pop() ?? s;
  s = s.replace(/\\/g, '/');
  if (s.includes('/')) s = s.split('/').pop() ?? s;
  s = s.replace(/\.(exe|app|helper)$/i, '');
  // Packaged ids: Publisher.AppName_hash → AppName
  if (/_[a-z0-9]{8,}$/i.test(s)) s = s.replace(/_[a-z0-9]{8,}$/i, '');
  if (s.includes('.')) {
    const parts = s.split('.').filter(Boolean);
    s = parts[parts.length - 1] ?? s;
  }
  s = s.replace(/[-_]+/g, ' ').trim();
  if (!s) return 'an app';
  return s.length <= 3 ? s.toUpperCase() : s.charAt(0).toUpperCase() + s.slice(1);
}

export function friendlyName(id: string): string {
  const low = id.toLowerCase();
  for (const [pattern, name] of NAME_RULES) if (low.includes(pattern)) return name;
  return fallbackName(id);
}

export function toDeviceUser(id: string): DeviceUser {
  return { id, name: friendlyName(id) };
}

/** De-duplicate by friendly name (Chrome's helpers count as Chrome). Hidden system daemons come last. */
export function dedupeUsers(ids: string[]): DeviceUser[] {
  const seen = new Set<string>();
  const out: DeviceUser[] = [];
  for (const id of ids) {
    const u = toDeviceUser(id);
    if (seen.has(u.name)) continue;
    seen.add(u.name);
    out.push(u);
  }
  const system = new Set(['macOS', 'macOS audio', 'Control Centre', 'Siri dictation', 'Siri', 'Perch']);
  return out.sort((a, b) => Number(system.has(a.name)) - Number(system.has(b.name)));
}

/** The app to name in a bubble: the first non-system one, else the first, else null. */
export function headlineApp(users: DeviceUser[]): string | null {
  return users[0]?.name ?? null;
}
