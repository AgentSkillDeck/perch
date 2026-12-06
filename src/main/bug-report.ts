/**
 * "Report a bug" (src/shared/bug-report.ts): keeps Perch's own recent log lines in memory, and answers the Den's
 * preview / open / copy. Nothing is written to disk and nothing is sent: "open" hands GitHub's new-issue link to the
 * browser, where the user reads it again and submits it themselves.
 */
import os from 'node:os';
import { app, clipboard, screen, shell, type IpcMain, type IpcMainInvokeEvent, type WebContents } from 'electron';
import { BUG_REPORT_CH, MAX_LOG_LINES, buildReport, issueLink, redact, safeSettings, type ReportFacts } from '../shared/bug-report.js';

const lines: string[] = [];
const startedAt = Date.now();
let installed = false;

function push(level: string, source: string, text: string): void {
  const d = new Date();
  const t = [d.getHours(), d.getMinutes(), d.getSeconds()].map((n) => String(n).padStart(2, '0')).join(':');
  lines.push(redact(`${t} ${level} ${source} ${text}`.replace(/\s+/g, ' ').trim(), os.homedir()));
  if (lines.length > MAX_LOG_LINES) lines.splice(0, lines.length - MAX_LOG_LINES);
}

function fmt(args: unknown[]): string {
  return args
    .map((a) => {
      if (a instanceof Error) return `${a.name}: ${a.message}`;
      if (typeof a === 'string') return a;
      try {
        return JSON.stringify(a);
      } catch {
        return String(a);
      }
    })
    .join(' ');
}

/** Keep a copy of main's console output and every window's warnings, errors and crashes (memory only). */
export function installLogCapture(): void {
  if (installed) return;
  installed = true;
  for (const level of ['log', 'info', 'warn', 'error'] as const) {
    const orig = console[level].bind(console);
    console[level] = (...args: unknown[]) => {
      try {
        push(level, 'main', fmt(args));
      } catch {
        /* never let the copy break logging */
      }
      orig(...args);
    };
  }
  process.on('uncaughtException', (e) => push('error', 'main', `uncaught ${fmt([e])}`));
  process.on('unhandledRejection', (e) => push('error', 'main', `unhandled rejection ${fmt([e])}`));
  app.on('web-contents-created', (_e, wc) => watchContents(wc));
}

function source(wc: WebContents): string {
  const url = wc.getURL();
  const m = /renderer\/(\w+)\//.exec(url);
  return m ? m[1] : 'window';
}

function watchContents(wc: WebContents): void {
  wc.on('console-message', (e) => {
    if (e.level !== 'warning' && e.level !== 'error') return;
    push(e.level === 'error' ? 'error' : 'warn', source(wc), String(e.message));
  });
  wc.on('render-process-gone', (_e, d) => push('error', source(wc), `renderer gone: ${d.reason} (exit ${d.exitCode})`));
  wc.on('unresponsive', () => push('warn', source(wc), 'window not responding'));
  wc.on('responsive', () => push('info', source(wc), 'window responding again'));
}

export interface BugReportDeps {
  settings(): Record<string, unknown>;
  pets(): string[];
  fromSettings(e: IpcMainInvokeEvent): boolean;
  /** the overlay's pointer health in one line (OverlayManager.clickHealth) */
  clicks?(): string;
  /** the newest lines of overlay.log */
  overlayLog?(): string[];
}

function osName(): string {
  const p = process.platform === 'darwin' ? 'macOS' : process.platform === 'win32' ? 'Windows' : 'Linux';
  const v = typeof process.getSystemVersion === 'function' ? process.getSystemVersion() : os.release();
  return `${p} ${v}`;
}

export function collectFacts(d: BugReportDeps): ReportFacts {
  let displays: ReportFacts['displays'] = [];
  try {
    displays = screen.getAllDisplays().map((x) => ({ width: x.size.width, height: x.size.height, scale: x.scaleFactor }));
  } catch {
    /* no screen yet */
  }
  return {
    version: app.getVersion(),
    os: osName(),
    arch: process.arch,
    electron: process.versions.electron ?? '?',
    locale: app.getLocale(),
    displays,
    pets: d.pets(),
    uptimeMin: Math.round((Date.now() - startedAt) / 60000),
    settings: safeSettings(d.settings()),
    log: [...lines],
    clicks: d.clicks?.(),
    overlayLog: d.overlayLog?.().map((l) => redact(l, os.homedir())),
  };
}

export function registerBugReportIpc(ipc: IpcMain, d: BugReportDeps): void {
  const desc = (v: unknown) => (typeof v === 'string' ? v.slice(0, 4000) : '');
  ipc.handle(BUG_REPORT_CH.preview, (e) => (d.fromSettings(e) ? buildReport(collectFacts(d)) : ''));
  ipc.handle(BUG_REPORT_CH.copy, (e, text: unknown) => {
    if (!d.fromSettings(e)) return;
    clipboard.writeText(buildReport(collectFacts(d), desc(text)));
  });
  ipc.handle(BUG_REPORT_CH.open, async (e, text: unknown) => {
    if (!d.fromSettings(e)) return { clipboard: false };
    const facts = collectFacts(d);
    const link = issueLink(facts, desc(text));
    if (link.clipboard) clipboard.writeText(buildReport(facts, desc(text)));
    await shell.openExternal(link.url);
    return { clipboard: link.clipboard };
  });
}
