/**
 * "Restart automatically after updates" (setting `autoRestartUpdates`, default on). Once an update is downloaded and
 * verified, this waits for a good moment (src/shared/updates.ts autoRestartDecision), lets the pet say a short line,
 * checks again, saves where every pet is and installs.
 *
 * - Polls every AUTO_RESTART_POLL_MS while an update is ready; the wait counts awake time only (a poll gap from system
 *   sleep counts as one step), so a laptop opened after a night does not restart the moment it wakes.
 * - Never loops: the version is written to `autoRestartTriedFor` before the install starts, so if the install fails
 *   (Perch comes back on the old version and downloads the same update again) it is not restarted a second time.
 *   "Restart now" and install-on-quit still work for it.
 * - If Perch has not quit AUTO_RESTART_QUIT_WATCHDOG_MS after the install was asked for, that is logged and the
 *   update is left to "Restart now" or the next quit.
 *
 * No Electron imports: the updater (src/main/updater.ts) supplies everything, and tests/auto-restart.test.ts drives it
 * with fake timers.
 */
import {
  addWaited,
  AUTO_RESTART_HARD_DEADLINE_MS,
  AUTO_RESTART_LINE_MS,
  AUTO_RESTART_POLL_MS,
  AUTO_RESTART_QUIT_WATCHDOG_MS,
  AUTO_RESTART_SOFT_DEADLINE_MS,
  autoRestartDecision,
  type AutoRestartDecision,
  type RestartBlocker,
  type UpdateMode,
  type UpdateStatus,
} from '../shared/updates.js';

export interface AutoRestartDeps {
  /** The setting and the persisted "already tried" version. */
  settings(): { enabled: boolean; triedFor: string | null };
  /** Persist `autoRestartTriedFor` (before the install starts). */
  markTried(version: string): void;
  state(): { mode: UpdateMode; status: UpdateStatus; version: string | null };
  /** Seconds since the last keyboard or mouse input. */
  idleSeconds(): number;
  /** What is going on right now that a restart would interrupt. */
  blockers(): Promise<RestartBlocker[]>;
  /** Quiet is on (manual or quiet hours): the restart waits until it ends or the user is away. */
  quiet?(): boolean;
  /** The pet's line before the restart. False when it can't talk now (bubbles off, hidden, paused). */
  sayLine(): boolean;
  /** Save every pet's position and flush the settings and behaviour files. */
  prepare(): void;
  /** quitAndInstall (the updater's restart). */
  install(): void;
  log(level: 'info' | 'warn', text: string): void;
  /** Tests. */
  now?(): number;
  /** Tests: no watchdog in the fake-server run, which stops before installing. */
  watchdog?: boolean;
}

export class AutoRestarter {
  private timer: ReturnType<typeof setInterval> | null = null;
  private watchdog: ReturnType<typeof setTimeout> | null = null;
  private version: string | null = null;
  private waitedMs = 0;
  private lastAt = 0;
  private lastReason = '';
  private running = false;
  /** In-session guard as well as the persisted one (the store write could fail). */
  private triedThisSession: string | null = null;

  constructor(private readonly d: AutoRestartDeps) {}

  private now(): number {
    return this.d.now ? this.d.now() : Date.now();
  }

  /** Is an automatic restart going to happen for the ready update (the UI's copy)? */
  willRestart(): boolean {
    const s = this.d.settings();
    const st = this.d.state();
    if (!s.enabled || st.mode !== 'auto' || !st.version) return false;
    return s.triedFor !== st.version && this.triedThisSession !== st.version;
  }

  /** Call on every updater state change and setting change: starts or stops the poll. */
  sync(): void {
    const st = this.d.state();
    const want = st.status === 'ready' && this.willRestart();
    if (!want) {
      if (this.timer) {
        clearInterval(this.timer);
        this.timer = null;
        if (!this.running) this.d.log('info', `automatic restart: not waiting any more (${this.offReason()})`);
      }
      return;
    }
    if (this.version !== st.version) {
      this.version = st.version;
      this.waitedMs = 0;
      this.lastReason = '';
    }
    if (this.timer) return;
    this.lastAt = this.now();
    this.d.log('info', `automatic restart: ${st.version} is ready; waiting for a quiet moment`);
    this.timer = setInterval(() => void this.tick(), AUTO_RESTART_POLL_MS);
    (this.timer as { unref?: () => void }).unref?.();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    if (this.watchdog) clearTimeout(this.watchdog);
    this.timer = this.watchdog = null;
  }

  private offReason(): string {
    const s = this.d.settings();
    const st = this.d.state();
    if (!s.enabled) return 'turned off';
    if (st.status !== 'ready') return `status ${st.status}`;
    return 'already tried for this version';
  }

  private async decide(): Promise<AutoRestartDecision> {
    const s = this.d.settings();
    const st = this.d.state();
    let blockers: RestartBlocker[] = [];
    try {
      blockers = await this.d.blockers();
    } catch (err) {
      this.d.log('warn', `automatic restart: could not read what's going on (${String((err as Error)?.message ?? err).slice(0, 120)})`);
    }
    return autoRestartDecision({
      enabled: s.enabled,
      mode: st.mode,
      status: st.status,
      version: st.version,
      triedFor: this.triedThisSession === st.version ? st.version : s.triedFor,
      waitedMs: this.waitedMs,
      idleSec: this.d.idleSeconds(),
      blockers,
      quiet: this.readQuiet(),
    });
  }

  private readQuiet(): boolean {
    try {
      return this.d.quiet?.() === true;
    } catch {
      return false;
    }
  }

  /** One poll. Public for tests. */
  async tick(): Promise<void> {
    if (this.running) return;
    const now = this.now();
    this.waitedMs = addWaited(this.waitedMs, this.lastAt, now);
    this.lastAt = now;
    this.running = true;
    try {
      const d = await this.decide();
      if (d.action === 'off') {
        this.running = false;
        this.sync();
        return;
      }
      if (d.action === 'wait') {
        // one line per change of reason, not one per poll
        if (d.reason !== this.lastReason) {
          this.lastReason = d.reason;
          this.d.log('info', `automatic restart: waiting (${d.reason === 'active' ? 'you are using the computer' : d.reason === 'quiet' ? 'Quiet is on and you are at the computer; it restarts when Quiet ends or you step away' : d.reason})`);
        }
        return;
      }
      const version = this.d.state().version!;
      const mins = Math.round(this.waitedMs / 60_000);
      this.d.log('info', `automatic restart: a good moment for ${version} (${d.why}, after ${mins} min)`);
      if (this.d.sayLine()) await new Promise((r) => setTimeout(r, AUTO_RESTART_LINE_MS));
      // something may have started while the pet was talking (a grab, the chat): then wait again
      const again = await this.decide();
      if (again.action !== 'restart') {
        this.lastReason = again.action === 'wait' ? again.reason : '';
        this.d.log('info', `automatic restart: held back at the last moment (${again.action === 'wait' ? again.reason : again.reason})`);
        if (again.action === 'off') {
          this.running = false;
          this.sync();
        }
        return;
      }
      this.triedThisSession = version;
      try {
        this.d.markTried(version);
      } catch {
        /* the in-session guard still stops a loop in this run */
      }
      this.stop();
      try {
        this.d.prepare();
      } catch (err) {
        this.d.log('warn', `automatic restart: saving before the restart failed (${String((err as Error)?.message ?? err).slice(0, 120)})`);
      }
      this.d.log('info', `automatic restart: installing ${version} and restarting`);
      if (this.d.watchdog !== false) {
        this.watchdog = setTimeout(() => {
          this.watchdog = null;
          this.d.log('warn', `automatic restart: Perch did not quit to install ${version}; it installs on the next quit or with Restart now`);
        }, AUTO_RESTART_QUIT_WATCHDOG_MS);
        (this.watchdog as { unref?: () => void }).unref?.();
      }
      this.d.install();
    } finally {
      this.running = false;
    }
  }

  /** Tests and logs. */
  debug(): { waitedMs: number; polling: boolean; soft: number; hard: number } {
    return { waitedMs: this.waitedMs, polling: !!this.timer, soft: AUTO_RESTART_SOFT_DEADLINE_MS, hard: AUTO_RESTART_HARD_DEADLINE_MS };
  }
}
