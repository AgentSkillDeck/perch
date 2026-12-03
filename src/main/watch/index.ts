/**
 * Watch: privacy alerts (mic / camera / screen share) and occasional "btw"
 * infos for the pet. Self-contained: it reads settings through `getSettings`,
 * runs shell probes through an injectable `exec` (execFile + args, timeouts)
 * and emits typed WatchEvents. The host (pet-controller) turns events into
 * bubbles, hides and the recording dot; see design/watch/WIRING.md.
 *
 * Everything is read locally. Nothing leaves the machine.
 */
import { homedir } from 'node:os';
import path from 'node:path';
import { classifyActivity, defaultActivity, type ActivityState } from '../../shared/behaviour/activity.js';
import { inQuietHours } from '../../shared/behaviour/budget.js';
import { localDay, localHour, localMinutes, parseHHMM } from '../../shared/behaviour/clock.js';
import { defaultRecap, stepRecap, type RecapState } from '../../shared/watch/agent-recap.js';
import { defaultBatteryTrack, stepBattery, type BatteryTrackState } from '../../shared/watch/battery.js';
import { defaultScheduler, enqueue, FACT_TTL_MS, markShown, next as nextBtw, requeue, type BtwCandidate, type SchedulerGates, type SchedulerState } from '../../shared/watch/btw-scheduler.js';
import { factsFor, perchTips, type Fact } from '../../shared/watch/facts-data.js';
import { pickWatchLine, type WatchSlots } from '../../shared/watch/lines.js';
import { screenShareLikely } from '../../shared/watch/meeting.js';
import { defaultEdgeState, diffPrivacy, type EdgeState } from '../../shared/watch/privacy-diff.js';
import type { DeviceUser } from '../../shared/watch/types.js';
import { defaultSession, formatDuration, stepSession, type SessionState } from '../../shared/watch/session.js';
import { sanitizeWatchSettings, type WatchHostSettings, type WatchSettings } from '../../shared/watch/settings.js';
import { KEEPWATCH_URL } from '../../shared/watch/settings-urls.js';
import { defaultShy, isShy, stepShy, type ShyState } from '../../shared/watch/shy.js';
import type { AgentSession, BatteryInfo, Exec, NotifyPayload, PrivacyAvailability, PrivacyState, WatchEvent, WatchEventType, WatchPlatform, WatchTrigger } from '../../shared/watch/types.js';
import { defaultExec } from './exec.js';
import { KeepwatchCli } from './keepwatch-cli.js';
import type { KeepwatchStatus } from '../../shared/watch/parsers/keepwatch.js';
import { buildNotifyPayload, electronNotify } from './notifications.js';
import { LinuxPrivacyProvider } from './providers/linux.js';
import { MacPrivacyProvider } from './providers/mac.js';
import type { PrivacyProvider, PrivacySample } from './providers/types.js';
import { WindowsPrivacyProvider } from './providers/win.js';
import { RecapStore } from './recap-store.js';

export type { WatchEvent, WatchEventType } from '../../shared/watch/types.js';
export type { WatchSettings, WatchHostSettings } from '../../shared/watch/settings.js';

export interface WatchDeps {
  /** app names / ids of this process, dropped from mic and camera users (default: perch, electron) */
  selfNames?: readonly string[];
  getSettings: () => WatchHostSettings;
  now?: () => number;
  exec?: Exec;
  platform?: NodeJS.Platform;
  /** powerMonitor.getSystemIdleTime(). Without it, activity is assumed `present`. */
  idleSeconds?: () => number;
  /** Battery source (renderer navigator.getBattery via IPC, powerMonitor…). macOS falls back to keepwatch status. */
  battery?: () => Promise<BatteryInfo | null>;
  /** AI agent sessions. Default: `keepwatch agents --json` on macOS, none elsewhere. */
  agents?: () => Promise<AgentSession[] | null>;
  /** The host interruption budget (bubble bucket): may a btw show right now? The host spends in its handler. */
  gate?: () => boolean;
  /** Directory for watch-agents.json. Omit to keep the recap in memory only. */
  userDataDir?: string;
  notify?: (p: NotifyPayload) => void;
  /** Persist the watch-owned keys (keepwatchTipShown, lastSecurityNudgeAt). */
  patchWatchSettings?: (patch: Partial<WatchSettings>) => void;
  /** Window titles for the browser meeting heuristic (optional; null = unknown). */
  windowTitles?: () => Promise<string[] | null>;
  rng?: () => number;
  env?: Record<string, string | undefined>;
  home?: string;
  /** Test hook: executable check for the Keepwatch lookup. */
  exists?: (path: string) => Promise<boolean>;
  /** Test hook: replace the platform provider. */
  provider?: PrivacyProvider;
  /** Test hook: synchronous timers off (call `tick()` yourself). */
  manualTicks?: boolean;
}

/** Privacy poll while the mic or camera is in use, an edge is pending, or one fired in the last 2 min. */
export const PRIVACY_POLL_MS = 4000;
/** Nothing in use and nothing changed for PRIVACY_RECENT_EDGE_MS (perf REPORT fix 2). */
export const PRIVACY_POLL_QUIET_MS = 12_000;
/** The user is away (system idle >= AWAY_IDLE_S) and nothing is in use. */
export const PRIVACY_POLL_AWAY_MS = 30_000;
/** The quiet interval never exceeds this, whatever the power multiplier, so a meeting start is seen within 30 s. */
export const PRIVACY_POLL_QUIET_MAX_MS = 30_000;
export const PRIVACY_RECENT_EDGE_MS = 120_000;
export const AWAY_IDLE_S = 300;

export interface PrivacyIntervalInput {
  /** mic or camera committed on, or a raw change waiting out the debounce */
  active: boolean;
  lastEdgeAt: number | null;
  now: number;
  idleSeconds: number;
  /** power profile multiplier (1 normal, 2 battery, 3 low); never applied while active */
  multiplier?: number;
}

/** Delay before the next privacy probe (pure). Active or recently changed: 4 s; quiet: 12 s; away: 30 s. */
export function privacyPollInterval(i: PrivacyIntervalInput): number {
  if (i.active) return PRIVACY_POLL_MS;
  if (i.lastEdgeAt !== null && i.now - i.lastEdgeAt < PRIVACY_RECENT_EDGE_MS) return PRIVACY_POLL_MS;
  const m = Number.isFinite(i.multiplier) && (i.multiplier as number) > 1 ? (i.multiplier as number) : 1;
  if (i.idleSeconds >= AWAY_IDLE_S) return PRIVACY_POLL_AWAY_MS * m;
  return Math.min(PRIVACY_POLL_QUIET_MS * m, PRIVACY_POLL_QUIET_MAX_MS);
}
export const BTW_TICK_MS = 30_000;
export const AGENTS_POLL_MS = 60_000;
export const SECURITY_CHECK_MS = 6 * 3_600_000;
export const SECURITY_NUDGE_GAP_MS = 7 * 24 * 3_600_000;
export const RUNNING_APPS_TTL_MS = 30_000;
/** Drop this app's own entries from a privacy state (pure, review L25). */
export function withoutSelf(state: PrivacyState | null, selfNames: readonly string[]): PrivacyState | null {
  if (!state) return state;
  const names = selfNames.map((n) => n.toLowerCase());
  const mine = (u: DeviceUser) => names.some((n) => u.name.toLowerCase() === n || u.id.toLowerCase().includes(n));
  const micUsers = state.micUsers.filter((u) => !mine(u));
  const cameraUsers = state.cameraUsers.filter((u) => !mine(u));
  if (micUsers.length === state.micUsers.length && cameraUsers.length === state.cameraUsers.length) return state;
  return { ...state, micUsers, cameraUsers, micInUse: micUsers.length > 0, cameraInUse: cameraUsers.length > 0 };
}

/** probes with no state before stale privacy state is reset (3 × 4 s) */
export const NO_STATE_RESET_AFTER = 3;
/** Facts wait this multiple of the btw gap after the last btw before one is queued. */
export const FACT_GAP_MUL = 1.5;
/** Per 30-s tick, once eligible. ~1 in 20 ticks → about 10 min on average. */
export const FACT_CHANCE = 0.05;
export const PERCH_TIP_RATIO = 0.25;
export const MORNING_WINDOW_MIN = 45;
export const WRAPUP_WINDOW_MIN = 60;

type Listener<T extends WatchEventType> = (e: Extract<WatchEvent, { type: T }>) => void;

export interface WatchSnapshot {
  platform: WatchPlatform;
  availability: PrivacyAvailability | null;
  privacy: PrivacyState | null;
  edges: EdgeState;
  screenShare: { likely: boolean; app: string | null };
  shy: ShyState;
  recordingLight: boolean;
  battery: BatteryInfo | null;
  scheduler: SchedulerState;
}

export class Watch {
  private readonly now: () => number;
  private readonly exec: Exec;
  private readonly platform: WatchPlatform;
  private readonly deps: WatchDeps;
  private readonly cli: KeepwatchCli | null;
  private readonly provider: PrivacyProvider | null;
  private readonly recapStore: RecapStore | null;
  private readonly rng: () => number;

  private listeners = new Map<string, Set<(e: WatchEvent) => void>>();
  private anyListeners = new Set<(e: WatchEvent) => void>();
  private privacyTimer: NodeJS.Timeout | null = null;
  /** bumped by start/stop so a probe in flight across a restart cannot keep a second loop alive */
  private privacyGen = 0;
  private lastEdgeAt: number | null = null;
  private intervalMultiplier = 1;
  private btwTimer: NodeJS.Timeout | null = null;
  private running = false;
  private polling = false;
  private ticking = false;

  private availability: PrivacyAvailability | null = null;
  private privacy: PrivacyState | null = null;
  private edges: EdgeState = defaultEdgeState();
  private share: { likely: boolean; app: string | null } = { likely: false, app: null };
  private shy: ShyState = defaultShy();
  private recordingLight = false;
  private runningApps: { at: number; apps: string[] | null } | null = null;
  /** names this process shows up as in the device lists (review L25) */
  private readonly selfNames: readonly string[];
  /** consecutive probes without a state (tool gone, timeouts): after a few, stale edges / shy / light are dropped (review M20) */
  private noStateStreak = 0;
  private lastStatusBattery: { at: number; battery: BatteryInfo | null } | null = null;

  private activity: ActivityState;
  private batteryTrack: BatteryTrackState = defaultBatteryTrack();
  private session: SessionState;
  private recap: RecapState;
  private scheduler: SchedulerState = defaultScheduler();
  private lastAgentsPollAt = 0;
  private lastSecurityCheckAt = 0;
  private lastMorningDay: string | null = null;
  private lastWrapDay: string | null = null;
  private seenFacts = new Set<string>();
  private recentLines: string[] = [];

  constructor(deps: WatchDeps) {
    this.selfNames = deps.selfNames ?? ['perch', 'electron'];
    this.deps = deps;
    this.now = deps.now ?? (() => Date.now());
    this.exec = deps.exec ?? defaultExec;
    const p = deps.platform ?? process.platform;
    this.platform = p === 'darwin' || p === 'win32' ? p : 'linux';
    this.rng = deps.rng ?? Math.random;
    this.cli = this.platform === 'darwin' ? new KeepwatchCli({ exec: this.exec, env: deps.env, home: deps.home ?? homedir(), exists: deps.exists, now: this.now }) : null;
    this.provider = deps.provider ?? this.makeProvider();
    this.recapStore = deps.userDataDir ? new RecapStore(path.join(deps.userDataDir, 'watch-agents.json')) : null;
    const t = this.now();
    this.activity = defaultActivity(t);
    this.session = defaultSession(t);
    this.recap = defaultRecap(t, this.recapStore?.load() ?? null);
  }

  private makeProvider(): PrivacyProvider | null {
    if (this.platform === 'darwin' && this.cli) return new MacPrivacyProvider(this.cli, this.exec);
    if (this.platform === 'win32') return new WindowsPrivacyProvider(this.exec);
    if (this.platform === 'linux') return new LinuxPrivacyProvider({ exec: this.exec });
    return null;
  }

  // ---- public API -----------------------------------------------------------

  start(): void {
    if (this.running) return;
    this.running = true;
    if (this.deps.manualTicks) return;
    this.btwTimer = setInterval(() => void this.tick(), BTW_TICK_MS);
    this.schedulePrivacy(0);
    void this.tick();
  }

  /** Adaptive privacy loop (setTimeout chain): the delay is chosen after each probe by `privacyPollInterval`. */
  private schedulePrivacy(delayMs: number): void {
    const gen = this.privacyGen;
    this.privacyTimer = setTimeout(() => {
      void (async () => {
        if (gen !== this.privacyGen || !this.running) return;
        await this.pollPrivacy();
        if (gen !== this.privacyGen || !this.running) return;
        this.schedulePrivacy(this.nextPrivacyDelay());
      })();
    }, delayMs);
  }

  /** The delay the privacy loop will use next (exposed for tests and the perf notes). */
  nextPrivacyDelay(): number {
    const e = this.edges;
    return privacyPollInterval({
      active: e.mic || e.camera || e.micPendingSince !== null || e.cameraPendingSince !== null,
      lastEdgeAt: this.lastEdgeAt,
      now: this.now(),
      idleSeconds: this.deps.idleSeconds ? this.deps.idleSeconds() : 0,
      multiplier: this.intervalMultiplier,
    });
  }

  /** Power profile multiplier for the quiet / away privacy intervals (1 normal, 2 battery, 3 low). */
  setIntervalMultiplier(m: number): void {
    this.intervalMultiplier = Number.isFinite(m) && m >= 1 ? m : 1;
  }

  /** The shared `keepwatch status --json` result if younger than `maxAgeMs` (never spawns); undefined otherwise or off macOS. */
  peekKeepwatchStatus(maxAgeMs: number): KeepwatchStatus | null | undefined {
    return this.cli?.statusCache.peek(maxAgeMs);
  }

  /** The shared status, fetched only when the cached one is older than `maxAgeMs`. Null off macOS. */
  async refreshKeepwatchStatus(maxAgeMs: number): Promise<KeepwatchStatus | null> {
    return this.cli ? this.cli.status(this.now(), maxAgeMs) : null;
  }

  /** Called after every `keepwatch status` fetch, whoever asked for it. */
  onKeepwatchStatus(cb: (s: KeepwatchStatus | null) => void): () => void {
    return this.cli ? this.cli.statusCache.onUpdate(cb) : () => undefined;
  }

  stop(): void {
    this.running = false;
    this.privacyGen++;
    if (this.privacyTimer) clearTimeout(this.privacyTimer);
    if (this.btwTimer) clearInterval(this.btwTimer);
    this.privacyTimer = this.btwTimer = null;
    if (this.recapStore) this.recapStore.save(this.recap.stats);
  }

  on<T extends WatchEventType>(type: T, cb: Listener<T>): () => void {
    let set = this.listeners.get(type);
    if (!set) this.listeners.set(type, (set = new Set()));
    const fn = cb as unknown as (e: WatchEvent) => void;
    set.add(fn);
    return () => set?.delete(fn);
  }

  onAny(cb: (e: WatchEvent) => void): () => void {
    this.anyListeners.add(cb);
    return () => this.anyListeners.delete(cb);
  }

  /** True while the pet must hide and stay silent (shy mode). */
  isShy(): boolean {
    return isShy(this.shy);
  }

  /** The Keepwatch CLI may have been installed since start. */
  rescan(): void {
    this.cli?.rescan();
    this.availability = null;
  }

  snapshot(): WatchSnapshot {
    return {
      platform: this.platform,
      availability: this.availability,
      privacy: this.privacy,
      edges: this.edges,
      screenShare: this.share,
      shy: this.shy,
      recordingLight: this.recordingLight,
      battery: this.lastStatusBattery?.battery ?? null,
      scheduler: this.scheduler,
    };
  }

  /** One privacy probe without side effects on the state machine (smoke tests). */
  async probeOnce(): Promise<PrivacySample | null> {
    if (!this.provider) return null;
    return this.provider.probe(this.now());
  }

  // ---- settings ---------------------------------------------------------------

  private host(): WatchHostSettings {
    return this.deps.getSettings();
  }
  private ws(): WatchSettings {
    return sanitizeWatchSettings(this.host().watch);
  }

  private emit(e: WatchEvent): void {
    for (const cb of this.listeners.get(e.type) ?? []) {
      try {
        cb(e);
      } catch (err) {
        console.warn('[perch:watch] listener failed:', (err as Error).message);
      }
    }
    for (const cb of this.anyListeners) {
      try {
        cb(e);
      } catch (err) {
        console.warn('[perch:watch] listener failed:', (err as Error).message);
      }
    }
  }

  private line(trigger: WatchTrigger, slots: WatchSlots): { text: string; action?: string; emoji?: string[] } {
    const s = this.host();
    const name = s.petNames?.[s.petId] ?? s.petId;
    const picked = pickWatchLine(trigger, s.petId, this.recentLines, { name, ...slots }, this.rng);
    if (!picked) return { text: '' };
    this.recentLines = [...this.recentLines, picked.id].slice(-12);
    const { id: _id, ...msg } = picked;
    return msg;
  }

  // ---- privacy poll (adaptive: 4 s active, 12 s quiet, 30 s away) ------------

  async pollPrivacy(): Promise<void> {
    if (!this.running || this.polling || !this.provider) return;
    const settings = this.ws();
    const now = this.now();
    if (!settings.privacy) {
      // Setting off: drop state so turning it back on starts clean, and un-hide.
      if (this.edges.mic || this.edges.camera || isShy(this.shy) || this.recordingLight) this.resetPrivacy(now);
      return;
    }
    this.polling = true;
    try {
      const sample = await this.provider.probe(now);
      this.applySample(sample, settings, now);
    } catch (err) {
      this.emit({ type: 'error', scope: 'privacy', message: (err as Error).message });
    } finally {
      this.polling = false;
    }
  }

  private resetPrivacy(now: number): void {
    this.edges = defaultEdgeState();
    this.privacy = null;
    this.setShare(false, null);
    this.setRecordingLight(false);
    const r = stepShy(this.shy, { enabled: false, cameraOn: false, screenShareLikely: false }, now);
    this.shy = r.state;
    if (r.transition && 'show' in r.transition) this.emit({ type: 'shy', on: false, reason: null });
  }

  /** Apply a provider sample. Public for tests (feed fixtures without a provider). */
  applySample(sampleIn: PrivacySample, settings: WatchSettings, now: number): void {
    let sample = sampleIn;
    if (sample.battery !== undefined) this.lastStatusBattery = { at: now, battery: sample.battery };

    const prevAvail = this.availability;
    if (!prevAvail || prevAvail.kind !== sample.availability.kind || (prevAvail.kind === 'unavailable' && sample.availability.kind === 'unavailable' && prevAvail.reason !== sample.availability.reason)) {
      this.availability = sample.availability;
      this.emit({ type: 'privacyStatus', availability: sample.availability, platform: this.platform });
      if (sample.availability.kind === 'unavailable' && sample.availability.reason === 'no-keepwatch' && !settings.keepwatchTipShown) {
        this.emit({ type: 'tip', id: 'installKeepwatch', message: this.line('keepwatchTip', {}), url: KEEPWATCH_URL });
        this.deps.patchWatchSettings?.({ keepwatchTipShown: true });
      }
    }
    // Perch's own voice feature must not read as "Perch is using your mic" (review L25)
    sample = { ...sample, state: withoutSelf(sample.state, this.selfNames) };
    if (!sample.state) {
      if (++this.noStateStreak >= NO_STATE_RESET_AFTER && (this.edges.mic || this.edges.camera || isShy(this.shy) || this.recordingLight)) this.resetPrivacy(now);
      return;
    }
    this.noStateStreak = 0;
    this.privacy = sample.state;

    const { state, edges } = diffPrivacy(this.edges, sample.state, now);
    this.edges = state;
    if (edges.length) this.lastEdgeAt = now;
    const kid = this.host().kidMode;
    for (const e of edges) {
      switch (e.kind) {
        case 'micOn': {
          const notify = settings.systemNotifications ? buildNotifyPayload(this.platform, 'microphone', e.app) : null;
          if (notify) this.deps.notify ? this.deps.notify(notify) : electronNotify(notify);
          this.emit({ type: 'micOn', app: e.app, apps: e.apps, message: this.line('micOn', { app: e.app }), notify });
          break;
        }
        case 'cameraOn': {
          const notify = settings.systemNotifications ? buildNotifyPayload(this.platform, 'camera', e.app) : null;
          if (notify) this.deps.notify ? this.deps.notify(notify) : electronNotify(notify);
          this.emit({ type: 'cameraOn', app: e.app, apps: e.apps, message: this.line(kid ? 'cameraOnKid' : 'cameraOn', { app: e.app }), notify });
          break;
        }
        case 'micOff':
          this.emit({ type: 'micOff' });
          break;
        case 'cameraOff':
          this.emit({ type: 'cameraOff' });
          break;
      }
    }

    // Screen-share heuristic, only while something is in use (needs the running-app list).
    if (state.mic || state.camera) void this.updateShare(sample.state, now);
    else this.setShare(false, null);

    this.setRecordingLight(settings.recordingLight && (state.mic || state.camera));
    this.updateShy(settings, now);
  }

  private async updateShare(p: PrivacyState, now: number): Promise<void> {
    let apps: string[] | null = null;
    if (this.runningApps && now - this.runningApps.at < RUNNING_APPS_TTL_MS) apps = this.runningApps.apps;
    else {
      apps = this.provider ? await this.provider.runningApps().catch(() => null) : null;
      this.runningApps = { at: now, apps };
    }
    const titles = this.deps.windowTitles ? await this.deps.windowTitles().catch(() => null) : null;
    const v = screenShareLikely(p, apps, titles);
    this.setShare(v.likely, v.app);
    this.updateShy(this.ws(), this.now());
  }

  private setShare(likely: boolean, app: string | null): void {
    if (likely === this.share.likely && app === this.share.app) return;
    const was = this.share.likely;
    this.share = { likely, app };
    if (likely !== was) this.emit({ type: 'screenShareLikely', on: likely, app });
  }

  private setRecordingLight(on: boolean): void {
    if (on === this.recordingLight) return;
    this.recordingLight = on;
    this.emit({ type: 'recordingLight', on });
  }

  /** Re-run the shy state machine now (streamer mode switched): no wait for the next poll or tick. */
  reevaluateShy(): void {
    this.updateShy(this.ws(), this.now());
  }

  private updateShy(settings: WatchSettings, now: number): void {
    const r = stepShy(this.shy, { enabled: settings.shyInMeetings && settings.privacy && !this.host().streamerMode, cameraOn: this.edges.camera, screenShareLikely: this.share.likely }, now);
    this.shy = r.state;
    if (!r.transition) return;
    if ('hide' in r.transition) this.emit({ type: 'shy', on: true, reason: r.transition.reason });
    else this.emit({ type: 'shy', on: false, reason: null });
  }

  // ---- btw tick (every 30 s) -------------------------------------------------

  async tick(): Promise<void> {
    if (!this.running || this.ticking) return;
    this.ticking = true;
    const now = this.now();
    const settings = this.ws();
    const host = this.host();
    try {
      // activity + long session
      const idle = this.deps.idleSeconds ? this.deps.idleSeconds() : 30;
      this.activity = classifyActivity(this.activity, idle, now);
      if (settings.btw.longSession && !host.stretchReminders) {
        const r = stepSession(this.session, idle, now);
        this.session = r.state;
        if (r.nudge) this.queue('longSession', 'longSession', { duration: formatDuration(r.lengthMs) }, now);
      } else {
        this.session = defaultSession(now);
      }
      // Shy mode comeback timer lives here too (no privacy poll while nothing changes).
      this.updateShy(settings, now);

      if (settings.btw.battery) await this.checkBattery(now);
      if (settings.btw.agentRecap && now - this.lastAgentsPollAt >= AGENTS_POLL_MS) {
        this.lastAgentsPollAt = now;
        await this.checkAgents(now);
      }
      if (settings.btw.security && this.platform === 'darwin' && now - this.lastSecurityCheckAt >= SECURITY_CHECK_MS) {
        this.lastSecurityCheckAt = now;
        await this.checkSecurity(settings, now);
      }
      if (settings.btw.timeOfDay) this.checkTimeOfDay(settings, now);
      if (settings.btw.facts) this.maybeQueueFact(settings, now);

      this.drain(settings, host, now);
    } catch (err) {
      this.emit({ type: 'error', scope: 'btw', message: (err as Error).message });
    } finally {
      this.ticking = false;
    }
  }

  private queue(kind: BtwCandidate['kind'], trigger: WatchTrigger, slots: WatchSlots, now: number, opts: { urgent?: boolean; url?: string; key?: string; ttlMs?: number } = {}): void {
    const message = this.line(trigger, slots);
    if (!message.text) return;
    const c: BtwCandidate = { kind, trigger, message, key: opts.key ?? trigger, queuedAt: now };
    if (opts.urgent) c.urgent = true;
    if (opts.url) c.url = opts.url;
    if (opts.ttlMs !== undefined) c.ttlMs = opts.ttlMs;
    this.scheduler = enqueue(this.scheduler, c, this.ws());
  }

  private async currentBattery(now: number): Promise<BatteryInfo | null> {
    if (this.deps.battery) {
      const b = await this.deps.battery().catch(() => null);
      if (b) return b;
    }
    if (this.platform === 'darwin' && this.cli) {
      if (this.lastStatusBattery && now - this.lastStatusBattery.at < AGENTS_POLL_MS) return this.lastStatusBattery.battery;
      const st = await this.cli.status(now, AGENTS_POLL_MS);
      this.lastStatusBattery = { at: now, battery: st?.battery ?? null };
      return st?.battery ?? null;
    }
    return null;
  }

  private async checkBattery(now: number): Promise<void> {
    const b = await this.currentBattery(now);
    if (!b) return;
    const r = stepBattery(this.batteryTrack, b);
    this.batteryTrack = r.state;
    for (const a of r.alerts) {
      const slots: WatchSlots = { percent: a.percent ?? '' };
      if (a.alert === 'battery20') this.queue('battery', 'battery20', slots, now);
      else if (a.alert === 'battery10') this.queue('battery', 'battery10', slots, now, { urgent: true });
      else if (a.alert === 'batteryFull') this.queue('battery', 'batteryFull', slots, now);
      else this.queue('battery', 'thermal', slots, now, { urgent: a.thermal === 'critical' });
    }
  }

  private async checkAgents(now: number): Promise<void> {
    let sessions: AgentSession[] | null = null;
    if (this.deps.agents) sessions = await this.deps.agents().catch(() => null);
    else if (this.cli) sessions = await this.cli.agents();
    if (!sessions) return;
    const r = stepRecap(this.recap, sessions, now, localHour(now));
    this.recap = r.state;
    this.recapStore?.save(this.recap.stats);
    if (r.recap) this.queue('agentRecap', 'agentRecap', { recap: r.recap.text }, now);
  }

  private async checkSecurity(settings: WatchSettings, now: number): Promise<void> {
    if (!this.cli || now - settings.lastSecurityNudgeAt < SECURITY_NUDGE_GAP_MS) return;
    const checks = await this.cli.security();
    if (!checks) return;
    const off = (name: string) => checks.some((c) => c.check === name && !c.ok);
    if (off('firewall')) this.queue('security', 'securityFirewall', {}, now, { key: 'security', url: 'x-apple.systempreferences:com.apple.preference.security?Firewall' });
    else if (off('fileVault')) this.queue('security', 'securityFileVault', {}, now, { key: 'security', url: 'x-apple.systempreferences:com.apple.preference.security?FDE' });
  }

  private checkTimeOfDay(settings: WatchSettings, now: number): void {
    const day = localDay(now);
    const mins = localMinutes(now);
    const start = parseHHMM(settings.workdayStart);
    const end = parseHHMM(settings.workdayEnd);
    if (start !== null && this.lastMorningDay !== day && mins >= start && mins < start + MORNING_WINDOW_MIN) {
      this.lastMorningDay = day;
      this.queue('timeOfDay', 'morning', {}, now, { ttlMs: FACT_TTL_MS });
    }
    if (end !== null && this.lastWrapDay !== day && mins >= end && mins < end + WRAPUP_WINDOW_MIN) {
      this.lastWrapDay = day;
      this.queue('timeOfDay', 'wrapUp', { time: settings.workdayEnd }, now, { ttlMs: FACT_TTL_MS });
    }
  }

  private maybeQueueFact(settings: WatchSettings, now: number): void {
    if (this.scheduler.queue.length > 0) return;
    const gap = settings.btwFrequency === 'rare' ? 2 * 3_600_000 : 45 * 60_000;
    if (now - this.scheduler.lastBtwAt < gap * FACT_GAP_MUL) return;
    if (this.rng() >= FACT_CHANCE) return;
    const species = this.host().petId;
    const tip = this.rng() < PERCH_TIP_RATIO;
    const pool: Fact[] = tip ? perchTips() : factsFor(species);
    if (pool.length === 0) return;
    let fresh = pool.filter((f) => !this.seenFacts.has(f.id));
    if (fresh.length === 0) {
      for (const f of pool) this.seenFacts.delete(f.id);
      fresh = pool;
    }
    const f = fresh[Math.min(fresh.length - 1, Math.floor(this.rng() * fresh.length))];
    this.seenFacts.add(f.id);
    this.queue('facts', tip ? 'perchTip' : 'fact', { fact: f.text }, now, { url: f.source, key: 'facts', ttlMs: FACT_TTL_MS });
  }

  private gates(host: WatchHostSettings, now: number): SchedulerGates {
    return {
      dnd: host.dndUntil !== null && host.dndUntil > now,
      quietHours: inQuietHours(host.quietHours, localMinutes(now)),
      shy: isShy(this.shy),
      activity: this.activity.activity,
      speechBubbles: host.speechBubbles,
    };
  }

  private drain(settings: WatchSettings, host: WatchHostSettings, now: number): void {
    const r = nextBtw(this.scheduler, settings, this.gates(host, now), now);
    this.scheduler = r.state;
    const c = r.candidate;
    if (!c) return;
    const allowed = this.deps.gate ? this.deps.gate() : true;
    if (!allowed) {
      this.scheduler = requeue(this.scheduler, c);
      return;
    }
    this.scheduler = markShown(this.scheduler, now);
    if (c.kind === 'security') this.deps.patchWatchSettings?.({ lastSecurityNudgeAt: now });
    const e: WatchEvent = { type: 'btw', kind: c.kind, trigger: c.trigger, message: c.message, dismissible: true };
    if (c.url) e.url = c.url;
    this.emit(e);
  }
}
