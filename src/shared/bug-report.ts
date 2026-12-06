/**
 * "Report a bug" (Den › Report a bug, the panel's 🐞): a report the user reads before anything leaves the computer.
 * Pure: main collects the facts (src/main/bug-report.ts), this builds the text and the GitHub "new issue" link.
 *
 * What goes in: Perch's version, the OS, the display layout, the non-personal settings (switches and numbers only, never
 * names, paths or keys) and Perch's own recent log lines, cleaned. Never the screen, window titles or file contents.
 * Nothing is sent by Perch: the link opens GitHub in the browser with the text filled in, and the user submits it.
 */

export const REPORT_REPO_NEW_ISSUE = 'https://github.com/AgentSkillDeck/perch/issues/new';
/** GitHub refuses very long "new issue" links; stay well under its limit */
export const MAX_ISSUE_URL = 7500;
export const MAX_LOG_LINES = 300;
export const MAX_DESCRIPTION = 4000;
/** the issue link keeps at least this many overlay.log lines before it gives up and uses the clipboard */
export const MIN_OVERLAY_LINES = 8;

export interface ReportFacts {
  version: string;
  os: string;
  arch: string;
  electron: string;
  locale: string;
  displays: { width: number; height: number; scale: number }[];
  pets: string[];
  uptimeMin: number;
  /** already filtered with safeSettings */
  settings: Record<string, string | number | boolean>;
  /** newest last */
  log: string[];
  /** the overlay's pointer health in one line: accessibility, when the page last heard the pointer, deaf detections */
  clicks?: string;
  /** the newest lines of overlay.log, cleaned (it outlives a relaunch, unlike `log`) */
  overlayLog?: string[];
}

export interface BugReportApi {
  /** the report as it would be sent, without the description */
  preview(): Promise<string>;
  /** open the GitHub issue form with the description and the report; true when the log had to go to the clipboard */
  open(description: string): Promise<{ clipboard: boolean }>;
  /** copy the whole report (with the description) to the clipboard */
  copy(description: string): Promise<void>;
}

export const BUG_REPORT_CH = { preview: 'bugreport:preview', open: 'bugreport:open', copy: 'bugreport:copy' } as const;

/** settings strings that are plain choices (never names, paths, keys or free text) */
const SAFE_STRING_KEYS = new Set(['petId', 'reducedMotion', 'voiceMode', 'theme', 'updateChannel', 'hemisphere', 'tapAction', 'roughness', 'size', 'speed', 'quality']);

/** Switches and numbers from the settings, and a few plain choices. Anything else (names, paths, keys, lists) is left out. */
export function safeSettings(s: Record<string, unknown>): Record<string, string | number | boolean> {
  const out: Record<string, string | number | boolean> = {};
  for (const k of Object.keys(s).sort()) {
    const v = s[k];
    if (/key|token|secret|password|name|path|url|email/i.test(k)) continue;
    if (typeof v === 'boolean') out[k] = v;
    else if (typeof v === 'number' && Number.isFinite(v)) out[k] = Math.round(v * 1000) / 1000;
    else if (typeof v === 'string' && SAFE_STRING_KEYS.has(k) && v.length <= 24 && /^[\w.-]*$/.test(v)) out[k] = v;
  }
  return out;
}

/** Clean one log line: the home folder becomes ~, and emails, long tokens and URL queries are hidden. */
export function redact(line: string, home: string): string {
  let s = line;
  if (home && home.length > 1) s = s.split(home).join('~');
  s = s.replace(/\/(Users|home)\/[^/\s'"]+/g, '/$1/~');
  s = s.replace(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g, '<email>');
  s = s.replace(/\b(sk|pk|ghp|gho|xox[abp])[-_][\w-]{8,}/gi, '<key>');
  s = s.replace(/\b[A-Za-z0-9_-]{32,}\b/g, '<long-id>');
  s = s.replace(/(https?:\/\/[^\s?#'"]+)\?[^\s'"]*/g, '$1?…');
  return s.length > 400 ? `${s.slice(0, 400)}…` : s;
}

function systemBlock(f: ReportFacts): string {
  const d = f.displays.map((x) => `${x.width}×${x.height}@${x.scale}x`).join(', ') || 'unknown';
  const settings = Object.entries(f.settings)
    .map(([k, v]) => `${k}=${v}`)
    .join(', ');
  return [
    `- Perch: ${f.version}`,
    `- OS: ${f.os} (${f.arch}), Electron ${f.electron}, ${f.locale}`,
    `- Displays: ${d}`,
    `- Pets: ${f.pets.join(', ') || 'none'}`,
    `- Running for: ${f.uptimeMin} min`,
    ...(f.clicks ? [`- Clicks: ${f.clicks}`] : []),
    `- Settings: ${settings || 'none'}`,
  ].join('\n');
}

function logBlock(lines: string[]): string {
  return lines.length ? ['```', ...lines, '```'].join('\n') : '_(no log lines)_';
}

/** The full report as text: what the user sees before sending, and what "Copy" puts on the clipboard. */
export function buildReport(f: ReportFacts, description = ''): string {
  const desc = description.trim().slice(0, MAX_DESCRIPTION);
  return [
    '### What happened',
    desc || '_(describe what you saw and what you expected)_',
    '',
    '### System',
    systemBlock(f),
    '',
    `### Perch log (last ${f.log.length} lines)`,
    logBlock(f.log),
    ...(f.overlayLog?.length ? ['', `### Overlay log (last ${f.overlayLog.length} lines)`, logBlock(f.overlayLog)] : []),
  ].join('\n');
}

export function issueTitle(description: string): string {
  const first = description.trim().split('\n')[0]?.trim() ?? '';
  const t = first.length > 70 ? `${first.slice(0, 70)}…` : first;
  return `Bug: ${t || 'something went wrong'}`;
}

function linkFor(title: string, body: string): string {
  return `${REPORT_REPO_NEW_ISSUE}?labels=bug&title=${encodeURIComponent(title)}&body=${encodeURIComponent(body)}`;
}

/**
 * The GitHub link. The log is trimmed from the oldest line until the link fits; if even a short log does not fit, the
 * log is left out of the link and `clipboard` says it must go on the clipboard for the user to paste.
 */
export function issueLink(f: ReportFacts, description: string): { url: string; clipboard: boolean } {
  const title = issueTitle(description);
  let log = f.log.slice(-MAX_LOG_LINES);
  // the overlay log is trimmed too, down to its newest lines (the deaf-overlay history is what a click bug needs)
  let overlayLog = f.overlayLog;
  for (;;) {
    const url = linkFor(title, buildReport({ ...f, log, overlayLog }, description));
    if (url.length <= MAX_ISSUE_URL) return { url, clipboard: false };
    if (log.length <= 10 && (overlayLog?.length ?? 0) <= MIN_OVERLAY_LINES) break;
    if (log.length > 10) log = log.slice(Math.ceil(log.length / 4));
    if (overlayLog && overlayLog.length > MIN_OVERLAY_LINES) overlayLog = overlayLog.slice(Math.max(1, Math.ceil(overlayLog.length / 4)));
  }
  const desc = description.trim().slice(0, 1500);
  const body = [
    '### What happened',
    desc || '_(describe what you saw and what you expected)_',
    '',
    '### System',
    systemBlock(f),
    '',
    '### Perch log',
    '_The log was too long for the link. Perch copied the full report to your clipboard: paste it here._',
  ].join('\n');
  return { url: linkFor(title, body).slice(0, MAX_ISSUE_URL), clipboard: true };
}
