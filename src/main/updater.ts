/**
 * Auto-update through electron-updater and GitHub Releases (AgentSkillDeck/perch). docs/integration/autoupdate.md
 * describes the IPC surface; src/shared/updates.ts holds the pure policy and the typed state.
 *
 * - macOS: Squirrel.Mac via electron-updater, signed builds with Perch's Team ID only. Unsigned and dev builds log
 *   one line and stay off. When `codesign` gives no answer (a very busy Mac) the signature is unknown, not unsigned: the
 *   updater stays off, the check is tried again, and the updater starts in the same session once it succeeds.
 * - Windows: NSIS, unsigned. Linux: the AppImage replaces itself; .deb and anything else only notify (the UI's
 *   "Download" opens the release page).
 * - Steam builds (src/shared/distribution.ts) never load electron-updater: Steam updates them.
 * - Every request goes through the `electron-updater` session partition, where `webRequest` cancels anything not on
 *   github.com / *.githubusercontent.com (loopback only for the dev fake-server test). electron-updater checks the
 *   sha512 from latest*.yml before it hands a file to the installer.
 * - Automatic checks: 30 s after launch, then ~6 h with jitter; skipped (and looked at again in 30 min) while shy.
 *   In Quiet (manual or quiet hours), on battery under 20% or in Low Power Mode only the frequent checks are skipped:
 *   once the last successful check is 24 h old (at launch too) it runs anyway, silently, and a failed one waits 6 h
 *   before the next try. "Check for updates" from the UI ignores those rules. The automatic restart has no power rule.
 * - Quiet: no update notification or bubble while it is on (they wait, looking again every 15 min), and the automatic
 *   restart waits until Quiet ends or the user has been away for 60 s.
 */
import { app, Notification, powerMonitor, session, shell, type BrowserWindow, type IpcMainInvokeEvent, type IpcMainEvent, type WebContents } from 'electron';
import { execFile } from 'node:child_process';
import os from 'node:os';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import type { AppUpdater, ProgressInfo, UpdateInfo } from 'electron-updater';
import type { SettingsStore } from './settings-store.js';
import { distribution } from './distribution.js';
import { createUpdateLog, type UpdateLog } from './update-log.js';
import { AutoRestarter } from './auto-restart.js';
import type { Settings } from '../shared/settings.js';
import {
  allowPrereleaseFor,
  autoCheckPlan,
  checkSkipReason,
  classifyCodesign,
  CODESIGN_TIMEOUT_MS,
  FIRST_CHECK_DELAY_MS,
  downloadedLogLine,
  friendlyUpdateError,
  isQuiet,
  promptHeldBack,
  PROMPT_RETRY_MS,
  isAllowedUpdateUrl,
  menuUpdateFrom,
  nextCheckDelay,
  parsePmsetBatt,
  parsePmsetLowPower,
  releasePageUrl,
  roughDuration,
  sanitizeReleaseNotes,
  SIGNATURE_CHECKING_TEXT,
  SIGNATURE_RETRY_MS,
  SKIPPED_RETRY_MS,
  TEAM_UNKNOWN,
  UPDATE_BUBBLE_TEXT,
  updateMessage,
  updateModeFor,
  UPDATES_CH,
  type AutoCheckPlan,
  type MenuUpdate,
  type QuietContext,
  type RestartBlocker,
  type SkipContext,
  type UpdateMode,
  type UpdateState,
} from '../shared/updates.js';

/** Dev-only fake-server test: path to a dev-app-update.yml (generic provider on 127.0.0.1). Ignored when packaged. */
const TEST_FEED_ENV = 'PERCH_UPDATE_TEST_FEED';
const UPDATER_PARTITION = 'electron-updater'; // electron-updater's NET_SESSION_NAME

export interface UpdaterDeps {
  store: SettingsStore;
  /** Manual Quiet (DND), quiet hours and shy state from the pet controller. */
  quiet(): QuietContext;
  /** May the pet show an unprompted bubble now (not shy, bubbles on, not in quiet hours)? */
  canBubble(): boolean;
  say(text: string): void;
  /** Notification click target (the Den's About pane). */
  openAbout(): void;
  /** Keep a notification referenced until it closes. */
  retainNotification(n: Notification): void;
  /** Called on every state change (the tray label, for example). */
  onState?(s: UpdateState): void;
  /** Automatic restart (src/main/auto-restart.ts): seconds since the last keyboard or mouse input. */
  idleSeconds?(): number;
  /** Automatic restart: what a restart would interrupt right now. */
  restartBlockers?(): Promise<RestartBlocker[]>;
  /** Automatic restart: the pet's short line before Perch quits. False when it can't talk now. */
  sayRestartLine?(): boolean;
  /** Automatic restart: save every pet's position and flush the settings before quitting. */
  prepareRestart?(): void;
}

function run(cmd: string, args: string[], timeoutMs = 4000): Promise<string> {
  return new Promise((resolve) => {
    execFile(cmd, args, { timeout: timeoutMs, windowsHide: true, maxBuffer: 256 * 1024 }, (err, stdout, stderr) => {
      resolve(err && !stdout && !stderr ? '' : `${stdout ?? ''}${stderr ?? ''}`);
    });
  });
}

/** The running .app bundle (…/Perch.app) on macOS. */
function macAppBundle(): string | null {
  const exe = app.getPath('exe');
  const i = exe.indexOf('.app/Contents/MacOS/');
  return i > 0 ? exe.slice(0, i + 4) : null;
}

/** The running app's team id, null when unsigned or ad-hoc, TEAM_UNKNOWN (and why) when codesign gave no answer. */
function macTeamId(): Promise<{ team: string | null; timedOut: boolean }> {
  const bundle = macAppBundle();
  if (!bundle) return Promise.resolve({ team: null, timedOut: false });
  return new Promise((resolve) => {
    const done = (err: unknown, text: string) => resolve({ team: classifyCodesign(err, text), timedOut: (err as { killed?: boolean } | null)?.killed === true });
    try {
      execFile('/usr/bin/codesign', ['-dv', '--verbose=2', bundle], { timeout: CODESIGN_TIMEOUT_MS, maxBuffer: 256 * 1024 }, (err, stdout, stderr) => done(err, `${stdout}${stderr}`));
    } catch (err) {
      done(err, ''); // some spawn errors (no memory) throw
    }
  });
}

/** Battery and Low Power Mode, read-only. Unknown values never block a check. */
export async function powerContext(onBatteryPower: boolean): Promise<Pick<SkipContext, 'onBattery' | 'batteryPercent' | 'lowPowerMode'>> {
  if (process.platform === 'darwin') {
    const [batt, g] = await Promise.all([run('/usr/bin/pmset', ['-g', 'batt']), run('/usr/bin/pmset', ['-g'])]);
    const b = parsePmsetBatt(batt);
    return { onBattery: b.onBattery || onBatteryPower, batteryPercent: b.percent, lowPowerMode: parsePmsetLowPower(g) };
  }
  if (!onBatteryPower) return { onBattery: false, batteryPercent: null, lowPowerMode: false };
  if (process.platform === 'linux') {
    try {
      const dir = '/sys/class/power_supply';
      const bat = (await fs.readdir(dir)).find((n) => /^BAT/.test(n));
      const pct = bat ? Number((await fs.readFile(path.join(dir, bat, 'capacity'), 'utf8')).trim()) : NaN;
      return { onBattery: true, batteryPercent: Number.isFinite(pct) ? pct : null, lowPowerMode: false };
    } catch {
      return { onBattery: true, batteryPercent: null, lowPowerMode: false };
    }
  }
  if (process.platform === 'win32') {
    const out = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', '(Get-CimInstance Win32_Battery | Select-Object -First 1).EstimatedChargeRemaining'], 8000);
    const pct = Number(out.trim());
    return { onBattery: true, batteryPercent: Number.isFinite(pct) && out.trim() !== '' ? pct : null, lowPowerMode: false };
  }
  return { onBattery: true, batteryPercent: null, lowPowerMode: false };
}

/** The on-disk updater log (packaged builds; src/main/update-log.ts). Null until start(). */
let diskLog: UpdateLog | null = null;

/** One updater log line: the console (and the bug report's memory copy) plus, when packaged, the logs folder. */
function ulog(level: 'info' | 'warn' | 'error', ...parts: unknown[]): void {
  const text = parts.map(String).join(' ');
  (level === 'info' ? console.log : level === 'warn' ? console.warn : console.error)('[perch updates]', text);
  diskLog?.write(level, text);
}

/** An updater.log line from elsewhere in main (the "Updated" bubble, src/main/updated-bubble.ts). */
export function updateLogLine(text: string): void {
  ulog('info', text);
}

let current: Updater | null = null;

/** The tray's "Check for updates…": opens the Den's About pane and starts a user check. No-op before startup. */
export function checkForUpdatesFromMenu(): void {
  if (!current) return;
  current.openAboutPane();
  void current.checkNow();
}

export class Updater {
  private updater: AppUpdater | null = null;
  private mode: UpdateMode = 'disabled';
  private timer: NodeJS.Timeout | null = null;
  private bubbleTimer: NodeJS.Timeout | null = null;
  private notifyTimer: NodeJS.Timeout | null = null;
  private signatureTimer: NodeJS.Timeout | null = null;
  private stopped = false;
  private checking: Promise<void> | null = null;
  private userAsked = false;
  private testFeed: string | null = null;
  private readonly windows = new Set<WebContents>();
  private state: UpdateState;
  /** "Later" on the popover banner hides it for this version, for this session (installs on quit anyway). */
  private dismissedVersion: string | null = null;
  private readonly auto: AutoRestarter;
  /** When a once-a-day check last started in Low Power Mode or on a low battery (autoCheckPlan's backoff). */
  private lastFloorTryAt: number | null = null;
  /** The last skip line written, so a 30 min look in the same state doesn't log again (only every 6 h). */
  private lastSkipLog: { reason: string; at: number } | null = null;

  constructor(private readonly deps: UpdaterDeps) {
    current = this;
    this.auto = new AutoRestarter({
      settings: () => {
        const st = deps.store.get();
        return { enabled: st.autoRestartUpdates, triedFor: st.autoRestartTriedFor };
      },
      markTried: (version) => {
        deps.store.update({ autoRestartTriedFor: version });
        deps.store.flushSync();
      },
      state: () => ({ mode: this.mode, status: this.state.status, version: this.state.availableVersion }),
      idleSeconds: () => deps.idleSeconds?.() ?? 0,
      blockers: () => deps.restartBlockers?.() ?? Promise.resolve([]),
      quiet: () => isQuiet(deps.quiet()),
      sayLine: () => deps.sayRestartLine?.() ?? false,
      prepare: () => deps.prepareRestart?.(),
      install: () => {
        this.install('automatic');
        this.set({}); // the About pane drops "restarts when you take a break" (already tried for this version)
      },
      log: (level, text) => ulog(level, text),
      watchdog: !this.testFeedOn(),
    });
    const s = deps.store.get();
    this.state = {
      status: 'disabled',
      mode: 'disabled',
      disabledReason: null,
      currentVersion: app.getVersion(),
      channel: s.updateChannel,
      availableVersion: null,
      progress: null,
      releaseNotes: null,
      releaseUrl: null,
      error: null,
      lastCheckedAt: null,
      message: '',
    };
  }

  snapshot(): UpdateState {
    return { ...this.state };
  }

  /** Open the log, then decide the mode (which starts electron-updater if it can run here). */
  async start(): Promise<void> {
    if (app.isPackaged && !diskLog) {
      try {
        diskLog = createUpdateLog(app.getPath('logs'), { home: os.homedir() });
        diskLog.write('info', `Perch ${app.getVersion()} (${process.platform} ${process.arch}) starting the updater`);
      } catch {
        diskLog = null;
      }
    }
    const feed = process.env[TEST_FEED_ENV];
    this.testFeed = !app.isPackaged && feed ? path.resolve(feed) : null;
    const dist = distribution();
    if (dist.signal) ulog('info', `Steam build (${dist.signal}); electron-updater stays off`);
    await this.decideMode(dist.distribution === 'steam', 0);
  }

  /** Decide the mode and start the updater if it may run. An unknown mac signature keeps it off and tries again later. */
  private async decideMode(steam: boolean, unknownBefore: number): Promise<void> {
    let macTeam: string | null = null;
    let timedOut = false;
    if (process.platform === 'darwin' && app.isPackaged && !steam) {
      if (unknownBefore === 0) this.set({ disabledReason: SIGNATURE_CHECKING_TEXT });
      ({ team: macTeam, timedOut } = await macTeamId());
      if (this.stopped) return;
    }
    const { mode, reason } = updateModeFor({
      steam,
      platform: process.platform,
      packaged: app.isPackaged,
      appImage: !!process.env.APPIMAGE,
      macTeamId: macTeam,
      testFeed: !!this.testFeed,
    });
    this.mode = mode;
    if (mode === 'disabled') {
      this.set({ status: 'disabled', mode, disabledReason: reason });
      if (macTeam !== TEAM_UNKNOWN) {
        ulog('info', `disabled: ${reason}`);
        return;
      }
      const delay = SIGNATURE_RETRY_MS[unknownBefore] ?? SKIPPED_RETRY_MS;
      // the 30 min tries repeat in silence, so a Mac that never answers doesn't fill the log
      if (unknownBefore <= SIGNATURE_RETRY_MS.length) {
        const what = timedOut ? `timed out after ${CODESIGN_TIMEOUT_MS / 1000} s` : 'gave no answer';
        const next = unknownBefore < SIGNATURE_RETRY_MS.length ? `in ${delay / 1000} s` : `every ${delay / 60_000} min`;
        ulog('warn', `signature check ${what}; updates stay off, trying again ${next}`);
      }
      this.signatureTimer = setTimeout(() => {
        this.decideMode(steam, unknownBefore + 1).catch((err) => ulog('error', 'could not start:', err));
      }, delay);
      this.signatureTimer.unref?.();
      return;
    }
    if (unknownBefore > 0) ulog('info', `signature confirmed on try ${unknownBefore + 1}; starting the updater`);
    this.begin(mode);
  }

  /** Load electron-updater and schedule the first check. Once per session: its autoUpdater is a singleton. */
  private begin(mode: UpdateMode): void {
    if (this.updater) return;
    this.guardNetwork();
    // Loaded lazily so dev and unsigned builds never touch it. (require: the package defines its exports with getters,
    // which a dynamic import() of CommonJS does not always see.)
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { autoUpdater } = require('electron-updater') as typeof import('electron-updater');
    const u = autoUpdater;
    this.updater = u;
    u.logger = {
      info: (m?: unknown) => ulog('info', String(m).slice(0, 300)),
      warn: (m?: unknown) => ulog('warn', String(m).slice(0, 300)),
      error: (m?: unknown) => ulog('error', String(m).slice(0, 300)),
      debug: () => undefined,
    };
    // Never set `channel`: it would look for beta*.yml (never uploaded) and silently allow downgrades.
    u.allowDowngrade = false;
    u.autoInstallOnAppQuit = !this.testFeed; // the fake-server test stops before Squirrel installs anything
    u.autoRunAppAfterInstall = true;
    u.disableWebInstaller = true;
    u.fullChangelog = false;
    if (this.testFeed) {
      u.forceDevUpdateConfig = true;
      u.updateConfigPath = this.testFeed;
      ulog('info', 'dev fake-server test feed:', this.testFeed);
    }
    this.applySettings(this.deps.store.get());
    u.on('checking-for-update', () => this.set({ status: 'checking', error: null, progress: null }));
    u.on('update-available', (info: UpdateInfo) => this.onAvailable(info));
    u.on('update-not-available', () => {
      this.noteCheckOk();
      this.set({ status: 'up-to-date', availableVersion: null, releaseNotes: null, releaseUrl: null, lastCheckedAt: Date.now() });
    });
    u.on('download-progress', (p: ProgressInfo) => this.set({ status: 'downloading', progress: Math.max(0, Math.min(100, p.percent)) }));
    u.on('update-downloaded', (info: UpdateInfo) => this.onDownloaded(info));
    u.on('error', (err: Error) => {
      ulog('warn', 'error:', String(err?.message ?? err).split('\n')[0].slice(0, 200));
      // A failed re-check while an update is already downloaded keeps "ready". Any other error after "ready" comes
      // from the install side (Squirrel.Mac rejecting the zip, for example): then "Restart now" could never work, so
      // the UI must show the error instead of a dead "ready".
      if (this.state.status === 'ready' && this.checking !== null) return;
      this.set({ status: 'error', error: friendlyUpdateError(err), progress: null, lastCheckedAt: Date.now() });
    });
    this.set({ status: 'idle', mode, disabledReason: null });
    this.deps.store.onChange((s, changed) => {
      if (changed.some((k) => k === 'updateChannel' || k === 'autoDownloadUpdates')) this.applySettings(s);
      if (changed.includes('autoCheckUpdates')) this.schedule(s.autoCheckUpdates ? FIRST_CHECK_DELAY_MS : null);
      if (changed.includes('autoRestartUpdates')) {
        ulog('info', `restart automatically after updates: ${s.autoRestartUpdates ? 'on' : 'off'}`);
        this.set({});
      }
    });
    this.schedule(this.deps.store.get().autoCheckUpdates ? FIRST_CHECK_DELAY_MS : null);
  }

  stop(): void {
    this.stopped = true;
    this.auto.stop();
    if (this.signatureTimer) clearTimeout(this.signatureTimer);
    if (this.timer) clearTimeout(this.timer);
    if (this.bubbleTimer) clearTimeout(this.bubbleTimer);
    if (this.notifyTimer) clearTimeout(this.notifyTimer);
    this.timer = this.bubbleTimer = this.notifyTimer = this.signatureTimer = null;
  }

  /** Windows that receive `updates:changed` and may call the updates:* handlers (the Den, the popover). */
  addWindow(win: BrowserWindow | WebContents): void {
    const wc = 'webContents' in win ? win.webContents : win;
    if (this.windows.has(wc)) return;
    this.windows.add(wc);
    wc.once('destroyed', () => this.windows.delete(wc));
  }

  /** Is this IPC sender the top frame of an allowed window? */
  allowed(e: IpcMainInvokeEvent | IpcMainEvent): boolean {
    return !!e.senderFrame && e.senderFrame === e.sender.mainFrame && !e.sender.isDestroyed() && this.windows.has(e.sender);
  }

  /** "Check for updates" from the UI or the tray: no skip rules; in auto mode it also downloads. */
  async checkNow(): Promise<UpdateState> {
    if (!this.updater) return this.snapshot();
    this.userAsked = true;
    try {
      await this.runCheck();
    } finally {
      this.userAsked = false;
    }
    return this.snapshot();
  }

  /** feat/menu-den: MenuState.update for the popover banner (push-only popover; no updates:* IPC there). */
  menuUpdate(): MenuUpdate | undefined {
    return menuUpdateFrom(this.state, this.dismissedVersion);
  }

  /** Popover "Later": hide the banner for this version. The update still installs on quit. */
  later(): void {
    this.dismissedVersion = this.state.availableVersion;
    this.deps.onState?.(this.snapshot());
  }

  openAboutPane(): void {
    this.deps.openAbout();
  }

  /** "Restart now". */
  restart(): void {
    this.install('Restart now');
  }

  /** The dev fake-server test (decided in start(); read before it from the environment). */
  private testFeedOn(): boolean {
    return this.testFeed !== null || (!app.isPackaged && !!process.env[TEST_FEED_ENV]);
  }

  private install(source: 'Restart now' | 'automatic'): void {
    if (!this.updater || this.state.status !== 'ready') return;
    if (this.testFeed) {
      ulog('info', `fake-server test: restart requested (${source}); stopping before the install step`);
      return;
    }
    ulog('info', `restarting to install (${source})`, this.state.availableVersion);
    // isSilent (NSIS without UI), isForceRunAfter (start Perch again). The before-quit handlers still run.
    setImmediate(() => this.updater?.quitAndInstall(true, true));
  }

  openRelease(): void {
    const url = this.state.releaseUrl ?? releasePageUrl(null);
    if (/^https:\/\/github\.com\/AgentSkillDeck\/perch\/releases(\/tag\/v[0-9A-Za-z.-]+)?$/.test(url)) void shell.openExternal(url);
  }

  // ---- internals ----

  private applySettings(s: Settings): void {
    const u = this.updater;
    if (!u) return;
    u.allowPrerelease = allowPrereleaseFor(s.updateChannel);
    u.allowDowngrade = false;
    u.autoDownload = this.mode === 'auto' && s.autoDownloadUpdates;
    if (s.updateChannel !== this.state.channel) this.set({ channel: s.updateChannel });
  }

  private schedule(delayMs: number | null): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    if (delayMs === null || !this.updater) return;
    this.timer = setTimeout(() => void this.autoCheck(), delayMs);
    this.timer.unref?.();
  }

  private async autoCheck(): Promise<void> {
    const s = this.deps.store.get();
    if (!s.autoCheckUpdates) return;
    if (this.state.status === 'ready') return this.schedule(nextCheckDelay(Math.random()));
    const power = await powerContext(powerMonitor.isOnBatteryPower());
    const reason = checkSkipReason({ ...power, ...this.deps.quiet() });
    const now = Date.now();
    const lastOkAt = this.deps.store.get().lastUpdateCheckOkAt;
    const plan = autoCheckPlan({ reason, now, lastOkAt, lastFloorTryAt: this.lastFloorTryAt });
    if (!plan.run) {
      this.logSkip(plan, lastOkAt, now);
      return this.schedule(SKIPPED_RETRY_MS);
    }
    this.lastSkipLog = null;
    if (plan.why === 'daily') {
      this.lastFloorTryAt = now;
      const age = plan.ageMs === null ? 'no successful check on record' : `last successful check ${roughDuration(plan.ageMs)} ago`;
      const quietNote = plan.reason === 'quiet' ? '; silent: any prompt waits for Quiet to end' : '';
      ulog('info', `automatic check runs in spite of ${plan.reason} (${age}): the once-a-day check; a failure waits 6 h${quietNote}`);
    }
    await this.runCheck();
    // after a daily check the next look is a 30 min power read again: timers count awake time only, so a 6 h timer
    // on a laptop that mostly sleeps would come days later; autoCheckPlan's wall-clock gates keep it to once a day
    this.schedule(plan.why === 'daily' ? SKIPPED_RETRY_MS : nextCheckDelay(Math.random()));
  }

  /** One line per skip state, repeated at most every 6 h while it lasts. */
  private logSkip(plan: Extract<AutoCheckPlan, { run: false }>, lastOkAt: number | null, now: number): void {
    const prev = this.lastSkipLog;
    if (prev && prev.reason === plan.reason && now - prev.at >= 0 && now - prev.at < 6 * 60 * 60_000) return;
    this.lastSkipLog = { reason: plan.reason, at: now };
    if (plan.dueInMs === null) {
      ulog('info', `automatic check skipped (${plan.reason}); looking again every 30 min`);
      return;
    }
    const last = lastOkAt !== null && lastOkAt <= now ? `last successful check ${roughDuration(now - lastOkAt)} ago` : 'no successful check on record';
    ulog('info', `automatic check skipped (${plan.reason}; ${last}); only the once-a-day check runs, due in about ${roughDuration(plan.dueInMs)}`);
  }

  /** The check reached GitHub and got an answer (an update or none): the once-a-day clock restarts. */
  private noteCheckOk(): void {
    this.deps.store.update({ lastUpdateCheckOkAt: Date.now() });
  }

  private runCheck(): Promise<void> {
    if (this.checking) return this.checking;
    const u = this.updater!;
    this.checking = (async () => {
      try {
        const r = await u.checkForUpdates();
        // auto-download off, but the user pressed "Check for updates": download now (auto mode only)
        if (r?.isUpdateAvailable && this.userAsked && this.mode === 'auto' && !u.autoDownload && this.state.status === 'available') {
          await u.downloadUpdate();
        }
      } catch (err) {
        // a failed re-check never hides an update that is ready to install
        if (this.state.status !== 'ready') this.set({ status: 'error', error: friendlyUpdateError(err), progress: null, lastCheckedAt: Date.now() });
      } finally {
        this.checking = null;
      }
    })();
    return this.checking;
  }

  private onAvailable(info: UpdateInfo): void {
    const version = String(info.version);
    this.noteCheckOk();
    this.set({
      status: this.mode === 'auto' && this.updater?.autoDownload ? 'downloading' : 'available',
      availableVersion: version,
      progress: this.mode === 'auto' && this.updater?.autoDownload ? 0 : null,
      releaseNotes: sanitizeReleaseNotes(info.releaseNotes),
      releaseUrl: releasePageUrl(version),
      error: null,
      lastCheckedAt: Date.now(),
    });
    if (this.mode === 'notify') this.announce(version, false);
  }

  private onDownloaded(info: UpdateInfo): void {
    const version = String(info.version);
    this.set({
      status: 'ready',
      availableVersion: version,
      progress: null,
      releaseNotes: sanitizeReleaseNotes(info.releaseNotes) ?? this.state.releaseNotes,
      releaseUrl: releasePageUrl(version),
      error: null,
    });
    ulog('info', downloadedLogLine(version, !!this.state.autoRestart));
    this.announce(version, true);
  }

  /** The one-time bubble (retried every 15 min until the pet may talk) and the optional notification. */
  private announce(version: string, ready: boolean): void {
    const s = this.deps.store.get();
    // with the automatic restart the pet says its own line just before; the "restart me later?" bubble would contradict it
    const auto = ready && this.auto.willRestart();
    // the version this prompt is about is still the one on offer (a newer one or an install replaces it)
    const current = () => this.state.availableVersion === version && (ready ? this.state.status === 'ready' : this.state.status === 'available');
    const tryNotify = (first: boolean) => {
      this.notifyTimer = null;
      if (!current()) return;
      const held = promptHeldBack(this.deps.quiet());
      if (held) {
        if (first) ulog('info', `update notification for ${version} held back (${held}); shown when it ends`);
        this.notifyTimer = setTimeout(() => tryNotify(false), PROMPT_RETRY_MS);
        this.notifyTimer.unref?.();
        return;
      }
      if (!first) ulog('info', `update notification for ${version} shown (no longer held back)`);
      const n = new Notification({
        title: ready ? `Perch ${version} is ready` : `Perch ${version} is available`,
        body: !ready ? 'Download it from the release page.' : auto ? 'Perch restarts to install it when you take a break.' : 'It installs when Perch quits, or restart now from the menu.',
        silent: true,
      });
      n.on('click', () => this.deps.openAbout());
      this.deps.retainNotification(n);
      n.show();
    };
    if (this.notifyTimer) clearTimeout(this.notifyTimer);
    this.notifyTimer = null;
    if (s.updateNotify && Notification.isSupported()) tryNotify(true);
    const tryBubble = () => {
      this.bubbleTimer = null;
      if (this.deps.store.get().updateBubbleShownFor === version) return;
      if (!this.deps.canBubble() || promptHeldBack(this.deps.quiet())) {
        this.bubbleTimer = setTimeout(tryBubble, PROMPT_RETRY_MS);
        this.bubbleTimer.unref?.();
        return;
      }
      this.deps.store.update({ updateBubbleShownFor: version });
      this.deps.say(UPDATE_BUBBLE_TEXT);
    };
    if (this.bubbleTimer) clearTimeout(this.bubbleTimer);
    if (auto) return;
    tryBubble();
  }

  private set(patch: Partial<UpdateState>): void {
    const next = { ...this.state, ...patch };
    this.state = next;
    next.autoRestart = next.status === 'ready' && this.auto.willRestart();
    next.message = updateMessage(next);
    for (const wc of this.windows) if (!wc.isDestroyed()) wc.send(UPDATES_CH.changed, this.snapshot());
    this.deps.onState?.(this.snapshot());
    this.auto.sync();
  }

  /** Cancel every updater request that is not to GitHub (or loopback in the dev test). Redirects pass here too. */
  private guardNetwork(): void {
    const allowLoopback = !!this.testFeed;
    session.fromPartition(UPDATER_PARTITION, { cache: false }).webRequest.onBeforeRequest((details, cb) => {
      const ok = isAllowedUpdateUrl(details.url, { allowLoopback });
      if (!ok) ulog('warn', 'blocked host:', details.url.slice(0, 120));
      cb({ cancel: !ok });
    });
  }
}

/** updates:* IPC. Only windows registered with `updater.addWindow()` (top frame) are answered. */
export function registerUpdatesIpc(updater: Updater, ipcMain: Electron.IpcMain): void {
  ipcMain.handle(UPDATES_CH.state, (e) => (updater.allowed(e) ? updater.snapshot() : null));
  ipcMain.handle(UPDATES_CH.check, async (e) => (updater.allowed(e) ? updater.checkNow() : null));
  ipcMain.on(UPDATES_CH.restart, (e) => {
    if (updater.allowed(e)) updater.restart();
  });
  ipcMain.on(UPDATES_CH.openRelease, (e) => {
    if (updater.allowed(e)) updater.openRelease();
  });
}
