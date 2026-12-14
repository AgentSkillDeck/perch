/**
 * Auto-update: the typed state shared by main and the renderers (Den "About" pane, popover banner), plus the pure
 * policy pieces main uses (channel, skip conditions, schedule, release-note sanitizing, URL allow-list, platform
 * mode). No Electron imports, so all of it is unit-tested (tests/updates.test.ts).
 *
 * Integration notes: docs/integration/autoupdate.md.
 */

import { STEAM_UPDATES_REASON } from './distribution.js';

export const UPDATE_CHANNELS = ['stable', 'beta'] as const;
export type UpdateChannel = (typeof UPDATE_CHANNELS)[number];
export const UPDATE_CHANNEL_LABELS: Record<UpdateChannel, string> = { stable: 'Stable', beta: 'Beta' };

export const UPDATE_OWNER = 'AgentSkillDeck';
export const UPDATE_REPO = 'perch';
export const RELEASES_URL = `https://github.com/${UPDATE_OWNER}/${UPDATE_REPO}/releases`;

/** First automatic check this long after launch. */
export const FIRST_CHECK_DELAY_MS = 30_000;
/** Then every 6 h, plus or minus up to 30 min of jitter so many installs don't hit GitHub at the same second. */
export const CHECK_INTERVAL_MS = 6 * 60 * 60_000;
export const CHECK_JITTER_MS = 30 * 60_000;
/**
 * A skipped automatic check looks again this much later instead of waiting 6 h. Looking costs no network: it only
 * reads the power state and compares wall-clock times (a long timer would stall while the Mac sleeps).
 */
export const SKIPPED_RETRY_MS = 30 * 60_000;
/**
 * Low Power Mode or a low battery (Windows turns battery saver on at 20 %) skips the frequent checks, but never for
 * longer than this: once the last successful check is this old, the automatic check runs anyway. Many laptops stay in
 * Low Power Mode for weeks, and they still need fixes.
 */
export const POWER_SKIP_MAX_AGE_MS = 24 * 60 * 60_000;
/** A once-a-day check that failed (offline, GitHub down) is not tried again in a power-saving state for this long. */
export const POWER_FLOOR_RETRY_MS = 6 * 60 * 60_000;
/** Battery below this percentage (while on battery power) skips automatic checks. */
export const LOW_BATTERY_PERCENT = 20;

/** The one-time pet bubble when an update is ready. */
export const UPDATE_BUBBLE_TEXT = 'psst, I learned new tricks. restart me later? ✨';

/**
 * - auto: electron-updater downloads and installs (macOS signed builds, Windows NSIS, Linux AppImage).
 * - notify: check only; the UI offers "Download", which opens the release page (Linux .deb and other non-AppImage).
 * - disabled: dev builds, unsigned macOS builds, or a platform the updater does not support.
 */
export type UpdateMode = 'auto' | 'notify' | 'disabled';

export type UpdateStatus =
  | 'disabled' // the updater cannot run here (see `disabledReason`)
  | 'idle' // nothing checked yet in this session
  | 'checking'
  | 'up-to-date'
  | 'available' // a newer version exists; notify mode, or auto mode with auto-download off
  | 'downloading'
  | 'ready' // downloaded and verified; installs on quit or on "Restart now"
  | 'error';

/** Everything a renderer needs to draw the Den's update row and the popover banner. Sent over `updates:state`. */
export interface UpdateState {
  status: UpdateStatus;
  mode: UpdateMode;
  /** Why the updater is off, when mode is 'disabled' (plain text, safe to show). */
  disabledReason: string | null;
  currentVersion: string;
  channel: UpdateChannel;
  /** The newer version found, if any ('0.1.1'). */
  availableVersion: string | null;
  /** 0..100 while downloading, else null. */
  progress: number | null;
  /** Release notes as sanitized plain text (a few short lines), or null. Never HTML. */
  releaseNotes: string | null;
  /** The github.com release page for `availableVersion` ("What's new" link, and "Download" in notify mode). */
  releaseUrl: string | null;
  /** Error text for status 'error' (short, plain). */
  error: string | null;
  /** ms epoch of the last finished check, or null. */
  lastCheckedAt: number | null;
  /** One human-readable line for the About pane ("Checking…", "Perch 0.1.1 is ready.", …). */
  message: string;
  /** A ready update installs by itself at the next good moment ("Restart automatically after updates"). */
  autoRestart?: boolean;
}

/** Preload API (window.perchUpdates) for any window main allows: the Den and the popover. */
export interface UpdatesApi {
  state(): Promise<UpdateState | null>;
  /** User-initiated check: ignores the battery/quiet skip rules. Resolves with the state after the check. */
  check(): Promise<UpdateState | null>;
  /** "Restart now": quits and installs when status is 'ready'. */
  restart(): void;
  /** "What's new" / "Download": opens the release page in the browser (main owns the URL). */
  openRelease(): void;
  onChanged(cb: (state: UpdateState) => void): void;
}

export const UPDATES_CH = {
  state: 'updates:state',
  check: 'updates:check',
  restart: 'updates:restart',
  openRelease: 'updates:open-release',
  changed: 'updates:changed',
} as const;

/**
 * The popover banner's slice of the state (feat/menu-den's `MenuState.update`). The popover is push-only: main
 * fills this in buildMenuState and calls menu.refresh() from the updater's onState hook. undefined = no banner:
 * nothing new, or the user pressed "Later" for this version (`dismissedVersion`).
 */
export interface MenuUpdate {
  version: string;
  /** sanitized plain text, or null */
  notes: string | null;
  /** true: "Restart now"; false (notify mode, Linux .deb): "Download" */
  ready: boolean;
}

export function menuUpdateFrom(s: UpdateState, dismissedVersion: string | null): MenuUpdate | undefined {
  if (!s.availableVersion || s.availableVersion === dismissedVersion) return undefined;
  if (s.status === 'ready') return { version: s.availableVersion, notes: s.releaseNotes, ready: true };
  if (s.mode === 'notify' && s.status === 'available') return { version: s.availableVersion, notes: s.releaseNotes, ready: false };
  return undefined;
}

/** The stable channel only sees full releases; beta also takes pre-releases (0.1.0-beta.2). */
export function allowPrereleaseFor(channel: UpdateChannel): boolean {
  return channel === 'beta';
}

export interface SkipContext {
  /** Running on battery power (not charging). */
  onBattery: boolean;
  /** 0..100 or null when unknown (desktop, or the query failed). */
  batteryPercent: number | null;
  /** macOS Low Power Mode (Windows battery saver is not read; the low-battery rule covers its default 20 %). */
  lowPowerMode: boolean;
  /** Manual Quiet (DND, the tray's Quiet). */
  dnd: boolean;
  /** Inside the user's quiet hours. Optional: absent counts as not. */
  quietHours?: boolean;
  /** Shy mode (camera or screen share). */
  shy: boolean;
}

export type SkipReason = 'low-battery' | 'low-power-mode' | 'quiet' | 'shy';

/** Why an automatic check should not run right now, or null to go ahead. User-initiated checks never skip. */
export function checkSkipReason(c: SkipContext): SkipReason | null {
  if (c.shy) return 'shy';
  if (c.dnd || c.quietHours === true) return 'quiet';
  if (c.lowPowerMode) return 'low-power-mode';
  if (c.onBattery && c.batteryPercent !== null && c.batteryPercent < LOW_BATTERY_PERCENT) return 'low-battery';
  return null;
}

/**
 * Skip reasons that hold back only the frequent checks, not the once-a-day one: the power-saving states, and Quiet
 * (manual or quiet hours), where the daily check and its download run silently and every prompt waits for Quiet to
 * end. Shy (a camera or screen share) always skips: it never lasts a day.
 */
export const DAILY_FLOOR_REASONS: readonly SkipReason[] = ['quiet', 'low-power-mode', 'low-battery'];

export interface AutoCheckInput {
  /** checkSkipReason for the current context. */
  reason: SkipReason | null;
  /** Wall clock (ms epoch). */
  now: number;
  /** The last check that reached GitHub and got an answer (settings `lastUpdateCheckOkAt`), or null for never. */
  lastOkAt: number | null;
  /** When a once-a-day check last started in Quiet or a power-saving state (this session), or null. */
  lastFloorTryAt: number | null;
}

export type AutoCheckPlan =
  | { run: true; why: 'normal' }
  /** Quiet or a power-saving state is on, but the last successful check is POWER_SKIP_MAX_AGE_MS old (or none). */
  | { run: true; why: 'daily'; reason: SkipReason; ageMs: number | null }
  /** `dueInMs`: until the once-a-day check (DAILY_FLOOR_REASONS only); null for shy, which always skips. */
  | { run: false; reason: SkipReason; dueInMs: number | null };

/** A time from the past (ms ago), or null when unknown or in the future (the clock moved back: treat it as stale). */
function ageOf(at: number | null, now: number): number | null {
  if (at === null || !Number.isFinite(at) || !Number.isFinite(now) || at > now) return null;
  return now - at;
}

/**
 * Run an automatic check now? Shy always skips. Quiet, Low Power Mode and a low battery skip only the frequent checks: the check runs once the last successful one is a day old (at launch too), and a failed daily
 * check waits POWER_FLOOR_RETRY_MS before the next try, so an offline laptop never retries in a loop.
 */
export function autoCheckPlan(i: AutoCheckInput): AutoCheckPlan {
  if (i.reason === null) return { run: true, why: 'normal' };
  if (!DAILY_FLOOR_REASONS.includes(i.reason)) return { run: false, reason: i.reason, dueInMs: null };
  const okAge = ageOf(i.lastOkAt, i.now);
  const tryAge = ageOf(i.lastFloorTryAt, i.now);
  const dueByOk = okAge === null ? 0 : Math.max(0, POWER_SKIP_MAX_AGE_MS - okAge);
  const dueByTry = tryAge === null ? 0 : Math.max(0, POWER_FLOOR_RETRY_MS - tryAge);
  const dueInMs = Math.max(dueByOk, dueByTry);
  if (dueInMs === 0) return { run: true, why: 'daily', reason: i.reason, ageMs: okAge };
  return { run: false, reason: i.reason, dueInMs };
}

/** "26 h" / "45 min" for the log. */
export function roughDuration(ms: number): string {
  const min = Math.max(0, Math.round(ms / 60_000));
  return min < 90 ? `${min} min` : `${Math.round(min / 60)} h`;
}

/** What main's `quiet()` reports for the updater: manual Quiet, quiet hours and shy (camera or screen share). */
export interface QuietContext {
  dnd: boolean;
  quietHours?: boolean;
  shy: boolean;
}

/** Quiet for the automatic restart and the check rules: manual Quiet or quiet hours. */
export function isQuiet(q: QuietContext): boolean {
  return q.dnd === true || q.quietHours === true;
}

/** An unprompted update prompt (the notification, the pet's bubble) waits while this is non-null; retried every 15 min. */
export function promptHeldBack(q: QuietContext): 'quiet' | 'shy' | null {
  if (q.shy === true) return 'shy';
  return isQuiet(q) ? 'quiet' : null;
}
/** How often a held-back update prompt looks again. */
export const PROMPT_RETRY_MS = 15 * 60_000;

/** Delay until the next periodic check: 6 h ± 30 min. `rand` is in [0, 1). */
export function nextCheckDelay(rand: number): number {
  const r = Number.isFinite(rand) ? Math.min(1, Math.max(0, rand)) : 0.5;
  return Math.round(CHECK_INTERVAL_MS + (r * 2 - 1) * CHECK_JITTER_MS);
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', '#39': "'" };

function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]{1,6}|#\d{1,7}|[a-z]{2,8}|#39);/gi, (m, e: string) => {
    const k = e.toLowerCase();
    if (k in ENTITIES) return ENTITIES[k];
    let code = NaN;
    if (k.startsWith('#x')) code = parseInt(k.slice(2), 16);
    else if (k.startsWith('#')) code = parseInt(k.slice(1), 10);
    if (Number.isFinite(code) && code > 31 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff)) return String.fromCodePoint(code);
    return m;
  });
}

export interface NotesOptions {
  maxLines?: number;
  maxChars?: number;
}

/**
 * GitHub release notes (electron-updater gives the release body as HTML from the Atom feed, a markdown string, or
 * a list of `{version, note}`) → a few lines of plain text. Tags, scripts, styles, links' URLs, markdown markup,
 * control and bidi characters are removed; the result is meant for `textContent`, never `innerHTML`.
 */
export function sanitizeReleaseNotes(raw: unknown, opts: NotesOptions = {}): string | null {
  const maxLines = opts.maxLines ?? 6;
  const maxChars = opts.maxChars ?? 600;
  let text: string;
  if (typeof raw === 'string') text = raw;
  else if (Array.isArray(raw)) {
    text = raw
      .map((n) => (n && typeof n === 'object' && typeof (n as { note?: unknown }).note === 'string' ? (n as { note: string }).note : ''))
      .filter(Boolean)
      .join('\n');
  } else return null;
  if (text.length > 200_000) text = text.slice(0, 200_000);

  text = text
    .replace(/<(script|style|iframe|object|svg)[\s\S]*?<\/\1\s*>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    // block-level tags become line breaks, list items become bullets
    .replace(/<li[^>]*>/gi, '\n• ')
    .replace(/<\/?(p|div|br|h[1-6]|ul|ol|li|tr|table|blockquote|pre|hr)\b[^>]*>/gi, '\n')
    .replace(/<[^>]*>/g, '');
  text = decodeEntities(text);
  // a second pass: decoded "&lt;script&gt;" must not survive as markup either
  text = text.replace(/<[^>]*>/g, '');
  text = text
    // markdown: images and links keep their text only, never the URL
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/^\s{0,3}#{1,6}\s+/gm, '')
    .replace(/^\s*[-*+]\s+/gm, '• ')
    .replace(/(\*\*|__|`+)/g, '')
    // bare URLs are dropped; the banner has its own "What's new" link to the release page
    .replace(/\b(?:https?|ftp|file|javascript|data):\/?\/?[^\s)]*/gi, '')
    // control characters (keeping \n) and bidi overrides
    .replace(/[\u0000-\u0009\u000b-\u001f\u007f-\u009f​-‏‪-‮⁦-⁩﻿]/g, '');

  const lines = text
    .split('\n')
    .map((l) => l.replace(/\s+/g, ' ').trim())
    .filter((l) => l.length > 0 && l !== '•');
  if (lines.length === 0) return null;
  const kept = lines.slice(0, maxLines);
  let out = kept.join('\n');
  if (out.length > maxChars) out = out.slice(0, maxChars - 1).trimEnd() + '…';
  else if (lines.length > maxLines) out += '\n…';
  return out;
}

/**
 * Hosts the updater may contact. github.com serves the Atom feed, `releases/latest` and the asset redirects;
 * objects.githubusercontent.com and release-assets.githubusercontent.com serve the files (GitHub moved release
 * downloads to release-assets in 2025; Keepwatch's updater allows it too). Loopback only for the local fake-server
 * test in a dev build.
 */
export const UPDATE_HOSTS = ['github.com', 'objects.githubusercontent.com', 'release-assets.githubusercontent.com'] as const;

export function isAllowedUpdateUrl(url: string, opts: { allowLoopback?: boolean } = {}): boolean {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return false;
  }
  if (u.username || u.password) return false;
  if (u.protocol === 'https:' && (UPDATE_HOSTS as readonly string[]).includes(u.hostname) && (u.port === '' || u.port === '443')) return true;
  if (opts.allowLoopback && u.protocol === 'http:' && (u.hostname === '127.0.0.1' || u.hostname === 'localhost')) return true;
  return false;
}

/** github.com release page for a version. Only semver-ish versions, so a tampered feed can't build another URL. */
export function releasePageUrl(version: string | null): string {
  if (version && /^\d+\.\d+\.\d+(-[0-9A-Za-z.]+)?$/.test(version)) return `${RELEASES_URL}/tag/v${version}`;
  return RELEASES_URL;
}

/** `codesign -dv` output (stderr) → the TeamIdentifier, or null for ad-hoc / unsigned / "not set". */
export function parseCodesignTeam(text: string): string | null {
  const m = /^TeamIdentifier=(\S+)\s*$/m.exec(text);
  if (!m || m[1] === 'not' || /not set/i.test(m[0])) return null;
  return /^[A-Z0-9]{10}$/.test(m[1]) ? m[1] : null;
}

/** `ModeInput.macTeamId` when the signature check gave no answer. Not a possible team id, so it never matches one. */
export const TEAM_UNKNOWN = 'unknown';
/** Longest wait for `codesign`: it normally answers in under 0.1 s, but a Mac busy at login took over 4 s. */
export const CODESIGN_TIMEOUT_MS = 20_000;
/** After an unknown signature, try again after these waits, then every SKIPPED_RETRY_MS until there is an answer. */
export const SIGNATURE_RETRY_MS = [15_000, 60_000, 5 * 60_000] as const;
export const SIGNATURE_CHECKING_TEXT = 'Perch is checking its own signature before it looks for updates.';
export const SIGNATURE_UNKNOWN_TEXT = 'Perch could not finish checking its own signature, so updates are paused. It tries again by itself.';

/**
 * A `codesign -dv` run → the team id, null for really unsigned or ad-hoc, or TEAM_UNKNOWN when it gave no clear
 * answer. Output of a failed run (a timeout, a spawn error) never counts, except codesign's own "not signed at all",
 * which it reports with exit code 1.
 */
export function classifyCodesign(err: unknown, text: string): string | null {
  if (err) return (err as { code?: unknown }).code === 1 && /: code object is not signed at all\s*$/m.test(text) ? null : TEAM_UNKNOWN;
  if (/^(?:TeamIdentifier=not set|Signature=adhoc)\s*$/m.test(text)) return null;
  return parseCodesignTeam(text) ?? TEAM_UNKNOWN;
}

/** `pmset -g batt` → percent and whether it runs on battery. Desktops (no battery line) give percent null. */
export function parsePmsetBatt(text: string): { onBattery: boolean; percent: number | null } {
  const onBattery = /drawing from 'Battery Power'/.test(text);
  const m = /\t(\d{1,3})%;/.exec(text) ?? /\s(\d{1,3})%;/.exec(text);
  const percent = m ? Math.min(100, Number(m[1])) : null;
  return { onBattery, percent };
}

/**
 * `pmset -g` → Low Power Mode on? Most Macs print "lowpowermode 1"; some Apple-silicon laptops print "powermode 1"
 * (0 automatic, 1 low power, 2 high power). Older macOS prints neither.
 */
export function parsePmsetLowPower(text: string): boolean {
  return /^\s*(?:lowpowermode|powermode)\s+1\s*$/m.test(text);
}

export interface ModeInput {
  platform: string;
  packaged: boolean;
  /** process.env.APPIMAGE is set (running from an AppImage). */
  appImage: boolean;
  /** macOS: the running app's TeamIdentifier (null when unsigned or ad-hoc, TEAM_UNKNOWN when the check gave no answer). */
  macTeamId: string | null;
  /** The local fake-server test (dev builds only). */
  testFeed: boolean;
  /** A Steam copy (src/shared/distribution.ts): Steam updates it, so electron-updater must never run. */
  steam?: boolean;
}

export const PERCH_TEAM_ID = 'S99G3X6RPM';

/** How the updater runs on this install, and why not when it doesn't. */
export function updateModeFor(i: ModeInput): { mode: UpdateMode; reason: string | null } {
  if (i.steam) return { mode: 'disabled', reason: STEAM_UPDATES_REASON };
  if (!i.packaged && !i.testFeed) return { mode: 'disabled', reason: 'Updates are off in development builds.' };
  if (i.platform === 'darwin') {
    if (i.testFeed) return { mode: 'auto', reason: null };
    if (i.macTeamId === TEAM_UNKNOWN) return { mode: 'disabled', reason: SIGNATURE_UNKNOWN_TEXT };
    if (i.macTeamId !== PERCH_TEAM_ID) return { mode: 'disabled', reason: 'This copy of Perch is not signed by its developer, so it cannot update itself. Download new versions from GitHub.' };
    return { mode: 'auto', reason: null };
  }
  if (i.platform === 'win32') return { mode: 'auto', reason: null };
  if (i.platform === 'linux') return i.appImage ? { mode: 'auto', reason: null } : { mode: 'notify', reason: null };
  return { mode: 'disabled', reason: 'Updates are not supported on this system.' };
}

/**
 * updater.log's line when an update is downloaded and verified: only what will happen next. With the automatic
 * restart on it restarts at a quiet moment (src/main/auto-restart.ts logs the wait), so "installs on quit" would be wrong.
 */
export function downloadedLogLine(version: string, autoRestart: boolean): string {
  return autoRestart
    ? `${version} downloaded and verified; restarts to install it at a quiet moment`
    : `${version} downloaded and verified; installs on quit`;
}

/** The About pane's status line for a state. */
export function updateMessage(s: Pick<UpdateState, 'status' | 'availableVersion' | 'progress' | 'error' | 'disabledReason' | 'currentVersion' | 'mode' | 'autoRestart'>): string {
  const v = s.availableVersion ?? '';
  switch (s.status) {
    case 'disabled':
      return s.disabledReason ?? 'Updates are off.';
    case 'idle':
      return `Perch ${s.currentVersion}`;
    case 'checking':
      return 'Checking for updates…';
    case 'up-to-date':
      return `You have the latest version (${s.currentVersion}).`;
    case 'available':
      return s.mode === 'notify' ? `Perch ${v} is available.` : `Perch ${v} is available. Check for updates to download it.`;
    case 'downloading':
      return `Downloading Perch ${v}… ${s.progress === null ? '' : `${Math.round(s.progress)}%`}`.trim();
    case 'ready':
      return s.autoRestart ? `Perch ${v} is ready. Perch restarts to install it when you take a break.` : `Perch ${v} is ready. It installs when Perch quits.`;
    case 'error':
      return s.error ? `Couldn't update: ${s.error}` : "Couldn't reach GitHub. Try again later.";
  }
}

/** Library errors → one short line. Raw messages can hold URLs, stack traces and feed XML. */
export function friendlyUpdateError(err: unknown): string {
  const code = typeof err === 'object' && err !== null ? String((err as { code?: unknown }).code ?? '') : '';
  const msg = err instanceof Error ? err.message : String(err ?? '');
  if (code === 'ERR_UPDATER_LATEST_VERSION_NOT_FOUND' || /No published versions/i.test(msg)) return 'No release on this channel yet.';
  if (code === 'ERR_UPDATER_ZIP_FILE_NOT_FOUND') return 'This release has no download for this Mac.';
  if (/sha512 checksum mismatch/i.test(msg)) return "The download doesn't match the release's checksum.";
  if (/blocked host|ERR_BLOCKED_BY_CLIENT/i.test(msg)) return 'The update server is not on the allow-list.';
  if (/net::ERR_INTERNET_DISCONNECTED|ENOTFOUND|ERR_NAME_NOT_RESOLVED|ETIMEDOUT|ECONNREFUSED|ERR_CONNECTION/i.test(msg)) return "Couldn't reach GitHub. Try again later.";
  if (/code signature|not signed|signature/i.test(msg)) return 'The new version is not signed by Perch\'s developer.';
  return "Couldn't reach GitHub. Try again later.";
}

// ---------------------------------------------------------------------------------------------------------------------
// Restart automatically after updates (setting `autoRestartUpdates`, default on). The decision is pure: main gathers
// the inputs every AUTO_RESTART_POLL_MS while an update is ready and acts on the answer (src/main/updater.ts).
// ---------------------------------------------------------------------------------------------------------------------

/** How often main looks for a good moment while an update is ready. */
export const AUTO_RESTART_POLL_MS = 30_000;
/** The user has been away from the keyboard and mouse this long: a good moment. */
export const AUTO_RESTART_IDLE_SEC = 60;
/** After this much awake waiting, idle is no longer required (the blockers still are). */
export const AUTO_RESTART_SOFT_DEADLINE_MS = 3 * 60 * 60_000;
/**
 * After this much awake waiting, blockers that can get stuck (a full-screen guess, a meeting light, a Den left open
 * with text, an unanswered agent ask, an open chat) no longer hold the restart back once you have been away for
 * AUTO_RESTART_IDLE_SEC, so a stuck flag never keeps it pending for ever while a real presentation with you at the
 * keyboard still does. A hand on a pet and Perch's own mic always do: neither can last long.
 */
export const AUTO_RESTART_HARD_DEADLINE_MS = 8 * 60 * 60_000;
/** A poll gap longer than this was system sleep: it counts as this much waiting, not the wall-clock gap. */
export const AUTO_RESTART_MAX_STEP_MS = 2 * AUTO_RESTART_POLL_MS;
/** The pet's line before the restart, and how long it shows before Perch quits. */
export const AUTO_RESTART_LINE = "Back in a tick, I'm getting an upgrade! ✨";
export const AUTO_RESTART_LINE_MS = 3000;
/** quitAndInstall did not quit Perch within this long: log it and leave the update to "Restart now" or the next quit. */
export const AUTO_RESTART_QUIT_WATCHDOG_MS = 60_000;

/**
 * Why now is not a good moment.
 * - hold: a pet is being dragged, held, squished or thrown.
 * - mic: Perch's own mic is open (the lyrebird or cockatoo copying, voice chat).
 * - chat: the chat is open or a reply is on its way.
 * - den: the Den is open with something typed and not yet sent (a bug report, a link, a focused field, a sheet).
 * - fullscreen: a full-screen app or presentation.
 * - meeting: camera, screen share or another app's mic (the pet is shy).
 * - agent: a coding-agent Allow / Deny bubble is showing.
 */
export const RESTART_BLOCKERS = ['hold', 'mic', 'chat', 'den', 'fullscreen', 'meeting', 'agent'] as const;
export type RestartBlocker = (typeof RESTART_BLOCKERS)[number];
/** Blockers that hold the restart back even after the hard deadline. */
export const LIVE_BLOCKERS: readonly RestartBlocker[] = ['hold', 'mic'];

export interface AutoRestartInput {
  /** The setting. */
  enabled: boolean;
  mode: UpdateMode;
  status: UpdateStatus;
  /** The downloaded version (state.availableVersion). */
  version: string | null;
  /** The version an automatic restart was already started for (persisted, so a failed install never loops). */
  triedFor: string | null;
  /** Awake time spent waiting since the update became ready. */
  waitedMs: number;
  /** Seconds since the last keyboard or mouse input (powerMonitor.getSystemIdleTime). */
  idleSec: number;
  blockers: readonly RestartBlocker[];
  /** Quiet is on (manual or quiet hours): the restart waits until it ends or the user is away. Absent counts as off. */
  quiet?: boolean;
}

export type AutoRestartDecision =
  | { action: 'off'; reason: 'setting' | 'mode' | 'not-ready' | 'tried' }
  | { action: 'wait'; reason: RestartBlocker | 'active' | 'quiet' }
  | { action: 'restart'; why: 'idle' | 'deadline' | 'overdue' };

/** Is now a good moment to install a ready update and restart? */
export function autoRestartDecision(i: AutoRestartInput): AutoRestartDecision {
  if (!i.enabled) return { action: 'off', reason: 'setting' };
  if (i.mode !== 'auto') return { action: 'off', reason: 'mode' };
  if (i.status !== 'ready' || !i.version) return { action: 'off', reason: 'not-ready' };
  if (i.triedFor === i.version) return { action: 'off', reason: 'tried' };
  const waited = Number.isFinite(i.waitedMs) ? Math.max(0, i.waitedMs) : 0;
  const overdue = waited >= AUTO_RESTART_HARD_DEADLINE_MS;
  const idle = Number.isFinite(i.idleSec) ? i.idleSec : 0;
  const away = idle >= AUTO_RESTART_IDLE_SEC;
  const blocking = i.blockers.find((b) => !overdue || LIVE_BLOCKERS.includes(b));
  if (blocking) return { action: 'wait', reason: blocking };
  // Quiet: never restart under the user's hands, at any deadline; once they are away it is a good moment
  if (i.quiet === true && !away) return { action: 'wait', reason: 'quiet' };
  // overdue with a blocker still on: only while you are away (a stuck flag), never in the middle of a real presentation
  if (overdue && i.blockers.length > 0) return away ? { action: 'restart', why: 'overdue' } : { action: 'wait', reason: i.blockers[0] };
  if (waited >= AUTO_RESTART_SOFT_DEADLINE_MS) return { action: 'restart', why: 'deadline' };
  if (away) return { action: 'restart', why: 'idle' };
  return { action: 'wait', reason: 'active' };
}

/** Awake waiting after one poll: a gap longer than AUTO_RESTART_MAX_STEP_MS (system sleep, a stalled timer) is capped. */
export function addWaited(waitedMs: number, lastAt: number, now: number): number {
  const step = Math.max(0, Math.min(AUTO_RESTART_MAX_STEP_MS, now - lastAt));
  return waitedMs + (Number.isFinite(step) ? step : 0);
}

/** "1.2.3" / "1.2.3-beta.4" → comparable parts, or null for anything else. */
function parseVersion(v: string): { nums: [number, number, number]; pre: string | null } | null {
  const m = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.]+))?$/.exec(v);
  return m ? { nums: [Number(m[1]), Number(m[2]), Number(m[3])], pre: m[4] ?? null } : null;
}

/** Semver order for the shapes Perch releases (no build metadata). NaN when either side is not a version. */
export function compareVersions(a: string, b: string): number {
  const x = parseVersion(a);
  const y = parseVersion(b);
  if (!x || !y) return NaN;
  for (let k = 0; k < 3; k++) if (x.nums[k] !== y.nums[k]) return x.nums[k] < y.nums[k] ? -1 : 1;
  if (x.pre === y.pre) return 0;
  if (x.pre === null) return 1;
  if (y.pre === null) return -1;
  const xp = x.pre.split('.');
  const yp = y.pre.split('.');
  for (let k = 0; k < Math.max(xp.length, yp.length); k++) {
    if (xp[k] === undefined) return -1;
    if (yp[k] === undefined) return 1;
    const xn = /^\d+$/.test(xp[k]) ? Number(xp[k]) : NaN;
    const yn = /^\d+$/.test(yp[k]) ? Number(yp[k]) : NaN;
    if (xp[k] === yp[k]) continue;
    if (Number.isFinite(xn) && Number.isFinite(yn)) return xn < yn ? -1 : 1;
    if (Number.isFinite(xn)) return -1;
    if (Number.isFinite(yn)) return 1;
    return xp[k] < yp[k] ? -1 : 1;
  }
  return 0;
}

/**
 * Show the one "Updated to vX" bubble on this launch? Yes when the last version that ran is older than this one. A
 * copy from before `lastRunVersion` existed has none: it counts as an update when Perch had run before (`firstRunAt`
 * was already set), and as a fresh install otherwise.
 */
export function updatedSinceLastRun(lastRunVersion: string | null, current: string, ranBefore: boolean): boolean {
  if (lastRunVersion === null) return ranBefore && parseVersion(current) !== null;
  return compareVersions(lastRunVersion, current) < 0;
}

export function updatedLine(version: string): string {
  return `Updated to v${version}! Tap me to see what's new.`;
}
/** The bubble's tap id (overlay:bubble-tap): main opens this version's release page. */
export const UPDATED_BUBBLE_TAP = 'whatsnew';
/**
 * The "Updated" bubble waits for the launch lines, then looks every UPDATED_BUBBLE_POLL_MS for a good moment. It has
 * no try limit: after an overnight restart it waits (across relaunches, `updatedBubblePendingFor`) for Quiet and quiet
 * hours to end and for the user to be at the computer.
 */
export const UPDATED_BUBBLE_DELAY_MS = 20_000;
export const UPDATED_BUBBLE_POLL_MS = 10_000;
/** Keyboard or mouse input within this many seconds: the user is at the computer (one poll catches the first touch). */
export const UPDATED_BUBBLE_ACTIVE_SEC = 10;

/**
 * The pending "Updated" bubble at launch: this version after an update; kept if it is still this version's and was
 * never shown; dropped (null) when a newer version has installed since, after a downgrade, or with nothing pending.
 */
export function updatedBubblePendingAtLaunch(stored: string | null, lastRunVersion: string | null, current: string, ranBefore: boolean): string | null {
  if (updatedSinceLastRun(lastRunVersion, current, ranBefore)) return current;
  return stored !== null && stored === current ? current : null;
}

export interface UpdatedBubbleInput {
  /** The pending version (settings `updatedBubblePendingFor`), or null. */
  pending: string | null;
  /** The running version. */
  current: string;
  /** Manual Quiet (the tray's Quiet, a focus session). */
  dnd: boolean;
  quietHours: boolean;
  shy: boolean;
  /** The pet may talk now (bubbles on, not paused, not introducing itself, not asleep). */
  canTalk: boolean;
  /** Seconds since the last keyboard or mouse input. */
  idleSec: number;
}

export type UpdatedBubbleDecision =
  | { action: 'none' }
  | { action: 'drop' }
  | { action: 'wait'; reason: 'quiet' | 'quiet-hours' | 'shy' | 'cannot-talk' | 'away' }
  | { action: 'show' };

/** Show the pending "Updated to vX" bubble now? Only once Quiet and quiet hours are over and the user is active. */
export function updatedBubbleDecision(i: UpdatedBubbleInput): UpdatedBubbleDecision {
  if (i.pending === null) return { action: 'none' };
  if (i.pending !== i.current) return { action: 'drop' };
  if (i.shy) return { action: 'wait', reason: 'shy' };
  if (i.dnd) return { action: 'wait', reason: 'quiet' };
  if (i.quietHours) return { action: 'wait', reason: 'quiet-hours' };
  if (!i.canTalk) return { action: 'wait', reason: 'cannot-talk' };
  const idle = Number.isFinite(i.idleSec) ? i.idleSec : Infinity;
  if (idle > UPDATED_BUBBLE_ACTIVE_SEC) return { action: 'wait', reason: 'away' };
  return { action: 'show' };
}
