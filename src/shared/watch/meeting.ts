/**
 * screenShareLikely heuristic (pure). The camera or mic is in use by a meeting
 * app (Zoom, Teams, Slack huddle, Discord, FaceTime, Webex, Skype, or Meet /
 * Teams web in a browser) while a meeting-app window is running.
 *
 * `runningApps` are friendly names of running apps / window titles the host
 * can see cheaply (keepwatch status, `tasklist`, `wmctrl -l`…). When the host
 * cannot list windows, pass `null` and the device user alone decides.
 */
import { BROWSERS, MEETING_APPS } from './app-names.js';
import type { DeviceUser, PrivacyState } from './types.js';

/** Window titles: "Meet - abc-defg-hij", "Standup | Microsoft Teams", "teams.microsoft.com", "Zoom Meeting", Webex, Whereby… */
const MEETING_SITE_RE = /(^|\s)meet\s*[-–—]|\b(meet\.google|google meet|microsoft teams|teams\.microsoft|teams\.live|zoom\.us|zoom meeting|webex|whereby|around\.co|discord\.com|huddle)\b/i;

export interface MeetingVerdict {
  likely: boolean;
  app: string | null;
}

function meetingUser(users: DeviceUser[], windowTitles: string[] | null): string | null {
  for (const u of users) {
    if (MEETING_APPS.has(u.name)) return u.name;
    if (BROWSERS.has(u.name) && windowTitles && windowTitles.some((t) => MEETING_SITE_RE.test(t))) return `${u.name} (meeting)`;
  }
  return null;
}

/**
 * - A native meeting app holding the mic or camera: likely (if we can list
 *   running apps, it must still be running; a stale registry entry does not count).
 * - A browser holding a device: likely only when a meeting-site window is open.
 */
export function screenShareLikely(p: PrivacyState, runningApps: string[] | null, windowTitles: string[] | null = null): MeetingVerdict {
  if (!p.micInUse && !p.cameraInUse) return { likely: false, app: null };
  const users = [...p.cameraUsers, ...p.micUsers];
  const app = meetingUser(users, windowTitles);
  if (!app) return { likely: false, app: null };
  if (runningApps && !app.includes('(meeting)')) {
    const running = runningApps.some((r) => r === app || r.toLowerCase().includes(app.toLowerCase()));
    if (!running) return { likely: false, app: null };
  }
  return { likely: true, app };
}
