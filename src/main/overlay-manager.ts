import { cancelOpenDialogs, dialogActive, yieldForDialog, OVERLAY_LEVEL } from './dialog-yield.js';
import { allPetsAsleep, axWatchStrikes, deafStep, quietStep, distanceToRegions, healStep, holdStep, missedMove, petCores, pointInRegions, regionsToGlobal, rescueDelayMs, rescueStep, visitStep, watchdogStep, DEAF_RECUR_MS, DEAF_REBUILD_COOLDOWN_MS, MOVE_EPS_PX, NEW_VISIT, QUIET_PROBE_GAP_MS, RESCUE_INTERVAL_MS, RESCUE_MAX_MS, WATCHDOG_INTERVAL_MS, type VisitState } from './click-through.js';
import { gridDelay } from '../shared/tick-grid.js';
import { app, BrowserWindow, nativeTheme, screen, type Display } from 'electron';
import { appendFileSync, mkdirSync, readFileSync, renameSync, statSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/** how often a non-interactive overlay's mouse-move forwarding is re-armed (mac/win) */
export const REARM_FORWARDING_MS = 2000;
/** a health line in overlay.log this often */
export const HEALTH_MS = 30 * 60_000;
/** how long the deaf diagnosis waits for the page to hear the move main injected */
export const DEAF_PROBE_MS = 400;
/** a quiet probe that the page heard (only macOS's forwarding was lost) is logged at most this often */
export const QUIET_HEARD_LOG_MS = 10 * 60_000;
/** how long a quiet probe waits for the page to hear its move (nobody is waiting on it, so longer than DEAF_PROBE_MS:
 * a healthy page that is only busy, throttled or in Low Power Mode must not look deaf) */
export const QUIET_PROBE_MS = 1000;
/** at most one window rebuild started by the quiet check this often (across all displays): a Mac where the probe keeps
 * missing for some other reason must never see its pets reloaded every 30 s; the visit checks still cover it meanwhile */
export const QUIET_REBUILD_GAP_MS = 10 * 60_000;
/** why no app is getting pointer events right now (OverlayManager.setSystemAway) */
export type SystemAway = 'locked' | 'asleep' | 'session';
/** Windows / Linux: the deaf check's cursor sample while no overlay is shown */
export const IDLE_SAMPLE_MS = 1000;
/** a repeated "lost its level" line at most this often */
export const LEVEL_LOG_MS = 60_000;
import type { OverlayInit, PetSnapshot, PlayView, Rect, RuntimeConfig, ShapeMessage, TrickMessage } from '../shared/ipc.js';
import type { DisplayInfo } from '../shared/state-machine.js';
import { overlayFrame, type Extents } from './overlay-frame.js';
import { allowedDisplays, screenOptions, type ScreenChoice, type ScreenOption } from '../shared/screens.js';

interface Overlay {
  win: BrowserWindow;
  display: Display;
  ready: boolean;
  /** mac/win: are we currently receiving mouse events? */
  interactive: boolean;
  /** linux: last shape sent by the renderer */
  shape: ShapeMessage;
  /** effects / bubble wrap / help alive → the window covers the whole display (linux: and the shape too) */
  effectsActive: boolean;
  /** how far the renderer's visible UI (bubble, chat) reaches past the pet box; null = none */
  extents: Extents | null;
  /** current window rect, display-local; null while hidden */
  frame: Rect | null;
  shown: boolean;
  /** mac/win: what the renderer can be clicked on (pet, bubble, compose, effect objects), window-local; the watchdog's map */
  regions: Rect[];
  /** macOS pointer rescue: the tight cores of the pets, bubbles and toy (window-local), and its once-per-visit latch */
  hits: Rect[];
  rescueLatched: boolean;
  /** self-heal (click-through.ts healStep): when the cursor came to rest on a core while click-through, and whether this visit was healed */
  healSince: number | null;
  healed: boolean;
  /** when this overlay's renderer last said it heard a pointer move (Date.now(); -Infinity: never) */
  heardAt: number;
  /** watchdog: when the cursor was first seen outside every region while interactive */
  outsideSince: number | null;
  /** the compose field is open in keyboard mode: the window may take key focus */
  composeFocus: boolean;
  /** deaf-page check (click-through.ts deafStep): the current unheard run */
  deafSince: number | null;
  deafMoves: number;
  deafLast: number | null;
  /** when this display's overlay window was last rebuilt because its page went deaf (Date.now(); -Infinity: never) */
  rebuiltAt: number;
  /** deaf check v2 (click-through.ts visitStep): the cursor's current visit to a pet and the strikes so far */
  visit: VisitState;
  /** deaf check v3 (click-through.ts quietStep): the cursor's unheard moves over this overlay, and the last quiet probe */
  quietSince: number | null;
  quietMoves: number;
  quietProbeAt: number;
  /** a quiet probe is in flight: a pointer-seen now answers it, and is not the cursor (heardAt stays) */
  quietProbing: boolean;
  quietHeard: boolean;
  /** a deaf page is being diagnosed before its window is rebuilt */
  diagnosing: boolean;
}

/**
 * Packaged builds have no console: the rare recoveries go to ~/Library/Logs/Perch/overlay.log (a few KB at most), so
 * the next occurrence on a user's Mac says when it happened and what the overlay was doing.
 */
const OVERLAY_LOG_MAX = 64 * 1024;
/** The overlay page's renderer process (does a rebuilt window get a fresh one?), or '?' */
function rendererPid(win: BrowserWindow): string {
  try {
    return String((win.webContents as { getOSProcessId?: () => number }).getOSProcessId?.() ?? '?');
  } catch {
    return '?';
  }
}
/** Is Chromium's accessibility mode on (a screen reader, an automation or AX client switched it on)? '?' if unknown. */
export function accessibilityState(): string {
  try {
    const on = (app as { isAccessibilitySupportEnabled?: () => boolean }).isAccessibilitySupportEnabled?.();
    return on === undefined ? '?' : on ? 'on' : 'off';
  } catch {
    return '?';
  }
}

/** One line about this Perch: version, OS, Electron, pid and the accessibility state (the log's first line per run). */
export function overlayLogHeader(): string {
  let version = '?';
  try {
    version = app.getVersion();
  } catch {
    /* tests */
  }
  const osv = typeof process.getSystemVersion === 'function' ? process.getSystemVersion() : os.release();
  const p = process.platform === 'darwin' ? 'macOS' : process.platform === 'win32' ? 'Windows' : process.platform;
  let displays = '?';
  try {
    displays = screen
      .getAllDisplays()
      .map((d) => `${d.id}:${d.bounds.x},${d.bounds.y} ${d.bounds.width}x${d.bounds.height}@${d.scaleFactor}x`)
      .join(' ');
  } catch {
    /* no screen yet */
  }
  return `Perch ${version} started: ${p} ${osv} ${process.arch}, Electron ${process.versions.electron ?? '?'}, Chromium ${process.versions.chrome ?? '?'}, pid ${process.pid}, accessibility ${accessibilityState()}, displays ${displays}`;
}

/** the log file this run's first line went to (a new file, after a rotation or a new logs folder, gets one too) */
let overlayLogHeaderFile = '';
export function overlayLog(line: string): void {
  console.warn(`[perch overlay] ${line}`);
  try {
    const dir = app.getPath('logs');
    mkdirSync(dir, { recursive: true });
    const file = path.join(dir, 'overlay.log');
    let size = 0;
    try {
      size = statSync(file).size;
    } catch {
      /* new file */
    }
    if (size >= OVERLAY_LOG_MAX) {
      // keep the previous file and start a new one (never stop logging: a missing line must never mean "unknown")
      try {
        renameSync(file, path.join(dir, 'overlay.old.log'));
        overlayLogHeaderFile = '';
      } catch {
        // the file is held (an antivirus scan on Windows): keep appending past the cap rather than go silent
      }
    }
    let text = '';
    if (overlayLogHeaderFile !== file) {
      overlayLogHeaderFile = file;
      text += `${new Date().toISOString()} [${process.pid}] ${overlayLogHeader()}\n`;
    }
    appendFileSync(file, `${text}${new Date().toISOString()} [${process.pid}] ${line}\n`, 'utf8');
  } catch {
    /* best effort (tests, no logs dir) */
  }
}

/** The newest lines of overlay.log (the bug report: it outlives a relaunch), or [] */
export function overlayLogTail(n = 30): string[] {
  try {
    const lines = readFileSync(path.join(app.getPath('logs'), 'overlay.log'), 'utf8').split('\n').filter(Boolean);
    return lines.slice(-n);
  } catch {
    return [];
  }
}

export interface OverlayManagerDeps {
  preloadPath: string;
  htmlPath: string;
  demo: boolean;
  getConfig(): RuntimeConfig;
  getSnapshot(): PetSnapshot;
  /** linux cursor polling needs the pet's global rect */
  getPetGlobalRect(): Rect | null;
  onDisplaysChanged(): void;
  /** Den › On screen (read on every displays() call: keep it a plain settings read) */
  getScreenChoice?(): ScreenChoice;
  /** an overlay renderer died more than CRASH_LIMIT times within CRASH_WINDOW_MS (review L9) */
  onRepeatedCrash?(): void;
  /** a rebuilt overlay went deaf again within DEAF_REBUILD_COOLDOWN_MS: only a relaunch is known to cure that */
  onStillDeaf?(why: string): void;
  /** a fullscreen app is frontmost (FullscreenWatch, macOS only): with "show over fullscreen" off the overlay isn't on that Space */
  isFullscreen?(): boolean;
}

/** A second view of the lead pet (the streamer window, src/main/stream/window.ts): fed what the overlays get. */
export interface OverlayMirror {
  pet(snap: PetSnapshot): void;
  config(cfg: RuntimeConfig): void;
  trick(msg: TrickMessage): void;
  /** a message for the lead's overlay (overlay:say, overlay:tint, …); the mirror picks what it shows */
  send(channel: string, ...args: unknown[]): void;
  clear(): void;
}

export const CRASH_LIMIT = 3;
export const CRASH_WINDOW_MS = 60_000;

export function toDisplayInfo(d: Display): DisplayInfo {
  return { id: d.id, bounds: { ...d.bounds }, workArea: { ...d.workArea }, scaleFactor: d.scaleFactor };
}

/**
 * One transparent, click-through overlay window per display.
 *
 * Click-through:
 * - macOS / Windows: setIgnoreMouseEvents(true, { forward: true }); the renderer
 *   hit-tests on forwarded mousemove and asks for setIgnoreMouseEvents(false) only
 *   while the cursor is over the pet or an interactive effect object.
 * - Linux: `forward` is not supported, so the window's input/draw shape is
 *   restricted to the pet rect (plus bubble/stickers/ball) with setShape(). While
 *   effects are alive the shape is the whole window, the window ignores mouse
 *   events, and main polls the cursor to re-enable them over the pet.
 */
export class OverlayManager {
  private overlays = new Map<number, Overlay>();
  private linuxPoll: NodeJS.Timeout | null = null;
  private rebuildTimer: NodeJS.Timeout | null = null;
  private watchdog: NodeJS.Timeout | null = null;
  private destroyed = false;
  private mirror: OverlayMirror | null = null;

  constructor(private readonly deps: OverlayManagerDeps) {
    const schedule = () => {
      if (this.rebuildTimer) clearTimeout(this.rebuildTimer);
      this.rebuildTimer = setTimeout(() => {
        this.rebuildTimer = null;
        this.sync();
        this.deps.onDisplaysChanged();
      }, 300);
    };
    screen.on('display-added', schedule);
    screen.on('display-removed', schedule);
    screen.on('display-metrics-changed', schedule);
    // mac/win self-heal: macOS can drop a click-through window's mouse-move forwarding (seen in the packaged app after
    // the app's state changed), and then the renderer never hears the pointer reach a pet: the pets stop responding.
    // Re-arming is cheap and harmless, so do it every couple of seconds and whenever the app is (de)activated.
    // the cursor sampling loop: the macOS pointer rescue, and the deaf-page check on every platform
    this.startRescue();
    if (process.platform !== 'linux') {
      this.rearmTimer = setInterval(() => this.rearmForwarding(), REARM_FORWARDING_MS);
      this.rearmTimer.unref?.();
      for (const ev of ['did-become-active', 'did-resign-active', 'browser-window-blur', 'browser-window-focus'] as const) {
        (app.on as ((e: string, fn: () => void) => void) | undefined)?.call(app, ev, () => {
          // a Perch dialog left behind on another app / desktop would keep the pets unclickable: close it
          if (ev === 'did-resign-active') cancelOpenDialogs();
          this.rearmForwarding();
        });
      }
    }
    // PERCH_THEME=light|dark pins the appearance inside Perch only (screenshots / tests); unset follows the OS.
    const forced = process.env.PERCH_THEME;
    nativeTheme.themeSource = forced === 'light' || forced === 'dark' ? forced : 'system';
    // the bubble follows the OS appearance: push a fresh config when it flips
    nativeTheme.on('updated', () => {
      if (this.destroyed) return;
      // the theme can flip (or themeSource can emit) before the pet controller exists during startup
      let base: RuntimeConfig;
      try {
        base = this.deps.getConfig();
      } catch {
        return;
      }
      this.broadcastConfig(base);
    });
  }

  /** The controller's config plus main-only runtime flags (system theme). */
  private config(base = this.deps.getConfig()): RuntimeConfig {
    return { ...base, darkTheme: nativeTheme.shouldUseDarkColors };
  }

  /** Attach (or detach with null) a mirror of the lead pet. */
  setMirror(m: OverlayMirror | null): void {
    this.mirror = m;
  }

  /** The config an overlay gets right now (controller config plus the theme). */
  currentConfig(): RuntimeConfig {
    return this.config();
  }

  /** The lead's latest snapshot. */
  currentPet(): PetSnapshot {
    return this.lastPet ?? this.deps.getSnapshot();
  }

  /**
   * The displays the pets may use: every display, or only the one chosen in Den › On screen (src/shared/screens.ts),
   * primary first. The overlay windows still cover every display (sync()).
   */
  displays(): DisplayInfo[] {
    const all = screen.getAllDisplays();
    const choice = this.deps.getScreenChoice?.() ?? 'all';
    let primaryId: number | undefined;
    try {
      primaryId = screen.getPrimaryDisplay().id;
    } catch {
      /* no screen yet */
    }
    return allowedDisplays(all, choice, primaryId).map(toDisplayInfo);
  }

  /** Every connected display, named for the Den's screen list. */
  screenOptions(): ScreenOption[] {
    try {
      return screenOptions(screen.getAllDisplays(), screen.getPrimaryDisplay().id);
    } catch {
      return [];
    }
  }

  /** Create/destroy/resize windows so there is exactly one per display. */
  sync(): void {
    if (this.destroyed) return;
    const current = screen.getAllDisplays();
    const ids = new Set(current.map((d) => d.id));
    for (const [id, o] of this.overlays) {
      if (!ids.has(id)) {
        o.win.destroy();
        this.overlays.delete(id);
      }
    }
    for (const d of current) {
      const o = this.overlays.get(d.id);
      if (!o) {
        this.create(d);
      } else {
        o.display = d;
        o.frame = null; // display geometry changed: re-place from scratch
        // the window moves / resizes under the cursor: click-through again until the renderer's hit test says otherwise
        this.forceIgnore(o);
        const frame = this.place(o);
        if (o.ready) {
          o.win.webContents.send('overlay:init', { ...this.initFor(d), frame: frame ?? undefined }, this.config(), this.deps.getSnapshot());
          this.replayExtras(o);
        }
      }
    }
  }

  private initFor(d: Display): OverlayInit {
    return {
      displayId: d.id,
      bounds: { ...d.bounds },
      workArea: { ...d.workArea },
      scaleFactor: d.scaleFactor,
      platform: process.platform,
      demo: this.deps.demo,
      debug: process.env.PERCH_DEBUG === '1' || undefined,
    };
  }

  private create(d: Display): void {
    const isMac = process.platform === 'darwin';
    const win = new BrowserWindow({
      x: d.bounds.x,
      y: d.bounds.y,
      width: d.bounds.width,
      height: d.bounds.height,
      frame: false,
      transparent: true,
      hasShadow: false,
      focusable: false,
      skipTaskbar: true,
      resizable: false,
      movable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      alwaysOnTop: true,
      show: false,
      enableLargerThanScreen: true,
      roundedCorners: false,
      acceptFirstMouse: true,
      title: 'Perch overlay',
      ...(isMac ? { type: 'panel' as const } : {}),
      webPreferences: {
        preload: this.deps.preloadPath,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        spellcheck: false,
        devTools: !app.isPackaged,
      },
    });
    win.setMenu(null);
    // Windows, mixed DPI: a window created on a monitor whose scale differs from the primary's can come up sized with
    // the primary's scale; setting the bounds again once it exists lands it on the display's real DIP rect
    if (process.platform === 'win32') win.setBounds({ ...d.bounds });
    win.setAlwaysOnTop(true, OVERLAY_LEVEL);
    if (isMac) {
      win.setVisibleOnAllWorkspaces(true, {
        visibleOnFullScreen: this.deps.getConfig().settings.showOverFullscreen,
        skipTransformProcessType: true,
      });
      win.setHiddenInMissionControl(true);
    } else if (process.platform === 'linux') {
      win.setVisibleOnAllWorkspaces(true);
    }

    let crashes: number[] = [];
    const overlay: Overlay = {
      win,
      display: d,
      ready: false,
      interactive: false,
      shape: { full: false, rects: [] },
      effectsActive: false,
      extents: null,
      frame: null,
      shown: false,
      regions: [],
      hits: [],
      rescueLatched: false,
      healSince: null,
      healed: false,
      heardAt: -Infinity,
      outsideSince: null,
      composeFocus: false,
      deafSince: null,
      deafMoves: 0,
      deafLast: null,
      rebuiltAt: -Infinity,
      visit: NEW_VISIT,
      quietSince: null,
      quietMoves: 0,
      // no quiet probe in a window's first QUIET_PROBE_GAP_MS: a fresh page (just launched, or just rebuilt) may still
      // be busy loading, and its failure would ask for a relaunch seconds after a rebuild; the other checks cover it
      quietProbeAt: Date.now(),
      quietProbing: false,
      quietHeard: false,
      diagnosing: false,
    };
    this.overlays.set(d.id, overlay);

    if (process.platform === 'linux') {
      win.setShape([{ x: 0, y: 0, width: 1, height: 1 }]);
    } else {
      win.setIgnoreMouseEvents(true, { forward: true });
    }

    win.webContents.on('did-finish-load', () => {
      // a fresh (or reloaded) renderer starts with interactive = false and no compose: match it
      this.forceIgnore(overlay);
      this.releaseCompose(overlay);
      overlay.ready = true;
      overlay.frame = null;
      overlay.shown = false;
      if (Number.isFinite(overlay.rebuiltAt)) overlayLog(`display ${d.id}: the rebuilt window loaded (renderer pid ${rendererPid(win)})`);
      // a reload after a crash starts with a hidden window; place() shows it at the pet once there is something to show
      const frame = this.place(overlay);
      win.webContents.send('overlay:init', { ...this.initFor(overlay.display), frame: frame ?? undefined }, this.config(), this.deps.getSnapshot());
      this.replayExtras(overlay);
    });
    win.webContents.on('render-process-gone', (_e, details) => {
      console.error('[perch] overlay renderer gone:', details.reason);
      if (this.destroyed || this.overlays.get(d.id) !== overlay) return;
      // a renderer that keeps dying (a broken pack, a GPU problem) is not reloaded forever (review L9)
      const now = Date.now();
      crashes = crashes.filter((t) => now - t < CRASH_WINDOW_MS);
      crashes.push(now);
      if (crashes.length > CRASH_LIMIT) {
        console.error(`[perch] overlay crashed ${crashes.length} times in a minute; giving up on this display`);
        this.deps.onRepeatedCrash?.();
        return;
      }
      win.webContents.reload();
    });
    win.on('closed', () => {
      if (this.overlays.get(d.id) === overlay) this.overlays.delete(d.id);
    });
    void win.loadFile(this.deps.htmlPath);
  }

  /** The overlay on this display has loaded and been sent its init (the first-run arrival waits for it). */
  isReady(displayId: number): boolean {
    const o = this.overlays.get(displayId);
    return !!o && o.ready && !o.win.isDestroyed();
  }

  /** Which overlay (by display id) owns a webContents id. */
  displayIdFor(webContentsId: number): number | null {
    for (const [id, o] of this.overlays) if (o.win.webContents.id === webContentsId) return id;
    return null;
  }

  broadcastPet(pet: PetSnapshot): void {
    if (pet.petId && pet.petId !== this.leadId()) {
      this.broadcastCompanion(pet);
      return;
    }
    this.lastPet = pet;
    this.rescueOnWake(pet);
    this.mirror?.pet(pet);
    for (const o of this.overlays.values()) {
      if (!o.ready || o.win.isDestroyed()) continue;
      // move the window first, then send the pet with the frame it now has: the renderer lays out for both at once
      const frame = this.place(o);
      o.win.webContents.send('overlay:pet', pet, frame);
    }
  }

  private lastPet: PetSnapshot | null = null;
  /** the other pets' latest snapshots, by instance id */
  private readonly companionSnaps = new Map<string, PetSnapshot>();
  private play: PlayView | null = null;

  private cachedLeadId: string | undefined;

  /** The household's lead id, cached (getConfig builds pack info for every pet: not per snapshot). */
  private leadId(): string | undefined {
    if (this.cachedLeadId !== undefined) return this.cachedLeadId;
    try {
      this.cachedLeadId = this.deps.getConfig().leadId;
    } catch {
      return undefined;
    }
    return this.cachedLeadId;
  }

  /** A non-lead pet: every overlay gets it (each draws it only while its box is on that display). */
  /**
   * What the overlay pages are in the middle of (the automatic update restart waits for these): a hand on a pet (a
   * squish or a rub), Perch's own mic (voice chat, the lyrebird or cockatoo copying) and the chat. Pulled from each
   * page with a short timeout, so a crashed or reloaded page never leaves a stale "busy" behind.
   */
  async busyFlags(timeoutMs = 1000): Promise<{ hold: boolean; mic: boolean; chat: boolean }> {
    const out = { hold: false, mic: false, chat: false };
    const asks = [...this.overlays.values()]
      .filter((o) => o.ready && !o.win.isDestroyed() && !o.win.webContents.isDestroyed())
      .map((o) =>
        Promise.race([
          o.win.webContents.executeJavaScript('typeof window.__perchBusy === "function" ? window.__perchBusy() : null', false).catch(() => null),
          new Promise((r) => setTimeout(() => r(null), timeoutMs)),
        ]),
      );
    for (const r of await Promise.all(asks)) {
      if (!r || typeof r !== 'object') continue;
      const b = r as Record<string, unknown>;
      out.hold ||= b.hold === true;
      out.mic ||= b.mic === true;
      out.chat ||= b.chat === true;
    }
    return out;
  }

  /** Another household pet is being held (rare: only then is the companion list walked). */
  private companionDragging(): boolean {
    for (const c of this.companionSnaps.values()) if (c.mode === 'drag') return true;
    return false;
  }

  private broadcastCompanion(pet: PetSnapshot): void {
    this.companionSnaps.set(pet.petId!, pet);
    this.rescueOnWake(pet);
    for (const o of this.overlays.values()) {
      if (!o.ready || o.win.isDestroyed()) continue;
      const before = o.frame;
      const frame = this.place(o);
      if (frame !== before) o.win.webContents.send('overlay:frame', frame);
      o.win.webContents.send('overlay:companion', pet);
    }
  }

  removeCompanion(petId: string): void {
    this.companionSnaps.delete(petId);
    for (const o of this.overlays.values()) if (o.ready && !o.win.isDestroyed()) this.sendFrame(o);
  }

  /** The toy / laser dot (games, ladder step 5): every overlay; only the one on its display draws it. */
  sendPlay(view: PlayView | null): void {
    this.play = view;
    for (const o of this.overlays.values()) {
      if (!o.ready || o.win.isDestroyed()) continue;
      this.sendFrame(o);
      o.win.webContents.send('overlay:play', view);
    }
  }

  /** After an overlay (re)loads or re-inits: the companions and the toy it has not seen. */
  private replayExtras(o: Overlay): void {
    for (const c of this.companionSnaps.values()) o.win.webContents.send('overlay:companion', c);
    if (this.play) o.win.webContents.send('overlay:play', this.play);
  }

  /**
   * Show or hide one overlay for the current pet (src/main/overlay-frame.ts): the whole display while there is
   * something to draw on it, hidden otherwise (shy, paused, the pet is on another screen); with PERCH_OVERLAY_COMPACT=1
   * a pet-sized window that follows the pet. Returns the window rect, display-local (null = hidden).
   */
  private place(o: Overlay): Rect | null {
    if (o.win.isDestroyed()) return null;
    const pet = this.lastPet ?? this.deps.getSnapshot();
    const b = o.display.bounds;
    const frameFor = (p: PetSnapshot, extents: Overlay['extents']) =>
      overlayFrame({
        pet: { x: p.x, y: p.y, width: p.width, height: p.height, visible: p.visible, paused: p.paused },
        display: b,
        full: o.effectsActive,
        compact: process.env.PERCH_OVERLAY_COMPACT === '1',
        extents,
      });
    // one display-sized window hosts every pet on this display (design/multi-pet/SPEC.md A.1): it shows while any of
    // them (or the toy) is here. Compact mode follows the lead only.
    let f = frameFor(pet, o.extents);
    if (!f) {
      for (const c of this.companionSnaps.values()) {
        f = frameFor(c, null);
        if (f) break;
      }
    }
    if (!f && this.play?.toy && this.play.toy.displayId === o.display.id && !pet.paused) f = { x: 0, y: 0, width: b.width, height: b.height };
    // a drag carried the pet to another screen: the window it started in holds the pointer until the drop, so it
    // stays up (hiding it would end the drag mid-air); it hides on the next placement after the release
    if (!f && o.shown && o.frame && (pet.mode === 'drag' || this.companionDragging())) f = o.frame;
    if (!f || !o.ready) {
      if (o.shown) {
        o.win.hide(); // not composited at all; the renderer's document.hidden stops its loop
        o.shown = false;
        // never shown again still taking clicks for the whole display (the watchdog would need a second to notice)
        if (o.interactive) this.forceIgnore(o);
      }
      o.frame = null;
      return null;
    }
    const cur = o.frame;
    if (!cur || cur.x !== f.x || cur.y !== f.y || cur.width !== f.width || cur.height !== f.height) {
      o.win.setBounds({ x: b.x + f.x, y: b.y + f.y, width: f.width, height: f.height });
      const got = o.win.getBounds(); // the window manager may adjust it; lay out for what it really is
      o.frame = { x: got.x - b.x, y: got.y - b.y, width: got.width, height: got.height };
      if (process.platform === 'linux') this.applyLinuxShape(o);
    }
    if (!o.shown) {
      o.win.showInactive();
      o.shown = true;
    }
    return o.frame;
  }

  /** The renderer's UI (bubble, chat field) reaches this far past the pet box: grow the window to fit it. */
  setExtents(displayId: number, ext: Extents | null): void {
    const o = this.overlays.get(displayId);
    if (!o || o.win.isDestroyed()) return;
    const same = (a: Extents | null, b: Extents | null) => a === b || (!!a && !!b && a.left === b.left && a.top === b.top && a.right === b.right && a.bottom === b.bottom);
    if (same(o.extents, ext)) return;
    o.extents = ext;
    this.sendFrame(o);
  }

  private sendFrame(o: Overlay): void {
    const before = o.frame;
    const frame = this.place(o);
    if (before === frame) return;
    if (o.ready) o.win.webContents.send('overlay:frame', frame);
  }

  broadcastConfig(base: RuntimeConfig): void {
    this.cachedLeadId = base.leadId;
    const config = this.config(base);
    this.mirror?.config(config);
    for (const o of this.overlays.values()) {
      if (!o.ready || o.win.isDestroyed()) continue;
      o.win.webContents.send('overlay:config', config);
      if (process.platform === 'darwin') {
        o.win.setVisibleOnAllWorkspaces(true, {
          visibleOnFullScreen: config.settings.showOverFullscreen,
          skipTransformProcessType: true,
        });
      }
    }
  }

  sendTrick(displayId: number, msg: TrickMessage): void {
    if (!msg.petId) this.mirror?.trick(msg);
    const o = this.overlays.get(displayId);
    if (o && o.ready && !o.win.isDestroyed()) o.win.webContents.send('overlay:trick', msg);
  }

  /**
   * The agent permission bubble: only the overlay on `displayId` gets it, every other overlay gets null, and the
   * stream mirror never sees it (a command or a path must not reach a stream).
   */
  sendAsk(displayId: number | null, view: unknown): void {
    for (const [id, o] of this.overlays) {
      if (o.ready && !o.win.isDestroyed()) o.win.webContents.send('overlay:ask', id === displayId ? view : null);
    }
  }

  /** Send any message to the overlay that owns the pet's display. */
  sendToPetDisplay(displayId: number, channel: string, ...args: unknown[]): void {
    this.mirror?.send(channel, ...args);
    const o = this.overlays.get(displayId);
    if (o && o.ready && !o.win.isDestroyed()) o.win.webContents.send(channel, ...args);
  }

  /**
   * 📸 Capture part of Perch's own overlay window (src/main/share): `rect` is global DIP. Only the overlay's web
   * contents are read (capturePage), never the screen, so the desktop behind the pet is transparent and no
   * screen-recording permission is involved. Returns the captured part and where it sits inside `rect`, or null when
   * the rect is off the window.
   */
  async captureRegion(displayId: number, rect: Rect): Promise<{ image: Electron.NativeImage; at: Rect } | null> {
    const o = this.overlays.get(displayId);
    if (!o || !o.ready || !o.shown || o.win.isDestroyed()) return null;
    const wb = o.win.getBounds();
    const x0 = Math.max(rect.x, wb.x);
    const y0 = Math.max(rect.y, wb.y);
    const x1 = Math.min(rect.x + rect.width, wb.x + wb.width);
    const y1 = Math.min(rect.y + rect.height, wb.y + wb.height);
    if (x1 - x0 < 2 || y1 - y0 < 2) return null;
    const local = { x: Math.round(x0 - wb.x), y: Math.round(y0 - wb.y), width: Math.round(x1 - x0), height: Math.round(y1 - y0) };
    const image = await o.win.webContents.capturePage(local);
    if (image.isEmpty()) return null;
    return { image, at: { x: x0 - rect.x, y: y0 - rect.y, width: x1 - x0, height: y1 - y0 } };
  }

  /** While capturing, keep the compose field and the user's own words out of the picture (they may be private). */
  async hideChatForCapture(displayId: number, extraSelectors = ''): Promise<() => void> {
    const o = this.overlays.get(displayId);
    if (!o || !o.ready || o.win.isDestroyed()) return () => {};
    const wc = o.win.webContents;
    try {
      const key = await wc.insertCSS(`#chat, #thread, #msg-user, #bubble-user${extraSelectors ? `, ${extraSelectors}` : ''} { visibility: hidden !important; }`);
      return () => {
        if (!wc.isDestroyed()) void wc.removeInsertedCSS(key).catch(() => {});
      };
    } catch {
      return () => {};
    }
  }

  clearEffects(): void {
    this.mirror?.clear();
    for (const o of this.overlays.values()) if (o.ready && !o.win.isDestroyed()) o.win.webContents.send('overlay:clear-effects');
  }

  /**
   * Run a native dialog with every overlay out of its way (src/main/dialog-yield.ts): click-through, below modal
   * panels, compose closed, app focused; restored afterwards and the renderer re-runs its hit test.
   */
  yieldForDialog<T>(fn: (signal: AbortSignal) => Promise<T> | T): Promise<T> {
    const live = () => [...this.overlays.values()].filter((o) => !o.win.isDestroyed());
    return yieldForDialog(() => live().map((o) => o.win), fn, {
      before: () => {
        for (const o of live()) {
          o.interactive = false;
          o.outsideSince = null;
          this.releaseCompose(o);
          if (o.ready) o.win.webContents.send('overlay:dialog', true);
        }
      },
      focusApp: () => {
        if (process.platform === 'darwin') app.focus({ steal: true });
      },
      after: () => {
        for (const o of live()) {
          o.interactive = false;
          o.outsideSince = null;
          if (process.platform === 'linux') this.applyLinuxShape(o);
          if (o.ready) o.win.webContents.send('overlay:dialog', false);
        }
      },
    });
  }

  /** mac/win: renderer reports whether the cursor is over something clickable. */
  setInteractive(displayId: number, interactive: boolean): void {
    const o = this.overlays.get(displayId);
    if (!o || o.win.isDestroyed() || process.platform === 'linux') return;
    // a request queued before a native dialog opened must not take clicks over the dialog
    if (interactive && dialogActive()) {
      this.forceIgnore(o, true);
      return;
    }
    if (o.interactive === interactive) return;
    o.interactive = interactive;
    o.outsideSince = null;
    if (interactive) {
      o.win.setIgnoreMouseEvents(false);
      this.updateWatchdog();
    } else o.win.setIgnoreMouseEvents(true, { forward: true });
  }

  /**
   * mac/win: back to click-through-with-forwarding and tell the renderer, so its own `interactive` flag cannot stay
   * true (it would then never ask again). The renderer re-runs its hit test on the next mousemove.
   */
  private forceIgnore(o: Overlay, notify = false): void {
    o.outsideSince = null;
    if (process.platform === 'linux' || o.win.isDestroyed()) return;
    const was = o.interactive;
    o.interactive = false;
    // while a native dialog is up the yield's no-forward state stands (dialog-yield.ts restores forwarding after)
    if (dialogActive()) o.win.setIgnoreMouseEvents(true);
    else o.win.setIgnoreMouseEvents(true, { forward: true });
    if ((was || notify) && o.ready) o.win.webContents.send('overlay:force-ignore');
  }

  /** Is this overlay taking mouse input right now? (tests / the CDP check) */
  isInteractive(displayId: number): boolean {
    return this.overlays.get(displayId)?.interactive ?? false;
  }

  /**
   * Watchdog (mac/win): while any overlay takes mouse input, sample the real cursor; once it has been outside every
   * region the renderer reported for more than a second, force click-through. A missed leave can then never leave
   * an invisible window eating the clicks on a whole display.
   */
  private updateWatchdog(): void {
    const need = process.platform !== 'linux' && [...this.overlays.values()].some((o) => o.interactive);
    if (need && !this.watchdog) {
      this.watchdog = setInterval(() => this.watchdogTick(), WATCHDOG_INTERVAL_MS);
    } else if (!need && this.watchdog) {
      clearInterval(this.watchdog);
      this.watchdog = null;
    }
  }

  /** when the current drag or squish began (watchdog: a hold older than MAX_HOLD_MS counts as a lost release) */
  private heldSince: number | null = null;

  private watchdogTick(): void {
    if (this.destroyed) return;
    let cursor: { x: number; y: number };
    try {
      cursor = screen.getCursorScreenPoint();
    } catch {
      return;
    }
    const pet = this.lastPet ?? this.deps.getSnapshot();
    const now = Date.now();
    const hold = holdStep(pet.mode === 'drag' || pet.anim === 'squish', this.heldSince, now);
    this.heldSince = hold.since;
    const pointerHeld = hold.held;
    for (const o of this.overlays.values()) {
      if (o.win.isDestroyed()) continue;
      const r = watchdogStep({
        now,
        interactive: o.interactive,
        cursor,
        regions: regionsToGlobal(o.regions, o.frame, o.display.bounds),
        pointerHeld,
        outsideSince: o.outsideSince,
      });
      o.outsideSince = r.outsideSince;
      if (r.force) this.forceIgnore(o);
    }
    this.updateWatchdog();
  }

  /**
   * The renderer opened / closed the chat compose. Keyboard mode makes the window focusable and key so typing
   * reaches the field; it is not focusable otherwise, so it never takes focus from the user's apps. A click anywhere
   * outside the pet, bubble and compose goes through to the app beneath (the window is click-through there), which
   * takes key focus away: the renderer's blur closes the compose.
   */
  setCompose(displayId: number, open: boolean, focus: boolean): void {
    const o = this.overlays.get(displayId);
    if (!o || o.win.isDestroyed()) return;
    if (open && focus && !dialogActive()) {
      if (!o.composeFocus) {
        o.composeFocus = true;
        o.win.setFocusable(true);
      }
      o.win.focus();
      return;
    }
    this.releaseCompose(o);
    if (!open) {
      // never left interactive by a closed compose: keep clicks only if the cursor is over the pet itself
      const rect = this.deps.getPetGlobalRect();
      let over = false;
      try {
        const c = screen.getCursorScreenPoint();
        over = !!rect && c.x >= rect.x && c.x <= rect.x + rect.width && c.y >= rect.y && c.y <= rect.y + rect.height;
      } catch {
        /* no cursor: treat as away */
      }
      if (!over) this.forceIgnore(o);
    }
  }

  private releaseCompose(o: Overlay): void {
    if (!o.composeFocus || o.win.isDestroyed()) return;
    o.composeFocus = false;
    o.win.setFocusable(false);
    // not focusable is not enough: a key panel stays key (and swallows typing) until something else takes it
    if (o.win.isFocused()) o.win.blur();
  }

  /** The renderer reports its clickable rects (window-local): Linux uses them as the window shape, mac/win as the watchdog's map. */
  setShape(displayId: number, shape: ShapeMessage): void {
    const o = this.overlays.get(displayId);
    if (!o || o.win.isDestroyed()) return;
    o.shape = shape;
    o.regions = shape.full ? [] : shape.rects.map((r) => ({ ...r }));
    o.hits = shape.full ? [] : (shape.hits ?? []).map((r) => ({ ...r }));
    if (process.platform === 'linux') this.applyLinuxShape(o);
  }

  setEffectsActive(displayId: number, active: boolean): void {
    const o = this.overlays.get(displayId);
    if (!o || o.win.isDestroyed()) return;
    if (o.effectsActive === active) return;
    o.effectsActive = active;
    this.sendFrame(o);
    if (process.platform !== 'linux') return;
    this.applyLinuxShape(o);
    this.updateLinuxPolling();
  }

  private applyLinuxShape(o: Overlay): void {
    const b = o.frame ?? { width: o.display.bounds.width, height: o.display.bounds.height };
    if (o.effectsActive || o.shape.full) {
      o.win.setShape([{ x: 0, y: 0, width: b.width, height: b.height }]);
      // Whole window is drawable; make it click-through and let the cursor poll re-enable clicks over the pet.
      o.win.setIgnoreMouseEvents(true);
      o.interactive = false;
    } else {
      const rects = o.shape.rects
        .map((r) => ({
          x: Math.max(0, Math.floor(r.x)),
          y: Math.max(0, Math.floor(r.y)),
          width: Math.max(1, Math.ceil(r.width)),
          height: Math.max(1, Math.ceil(r.height)),
        }))
        .filter((r) => r.width > 0 && r.height > 0);
      o.win.setIgnoreMouseEvents(false);
      o.win.setShape(rects.length ? rects : [{ x: 0, y: 0, width: 1, height: 1 }]);
    }
  }

  private updateLinuxPolling(): void {
    const need = [...this.overlays.values()].some((o) => o.effectsActive);
    if (need && !this.linuxPoll) {
      this.linuxPoll = setInterval(() => {
        const rect = this.deps.getPetGlobalRect();
        const c = screen.getCursorScreenPoint();
        for (const o of this.overlays.values()) {
          if (!o.effectsActive || o.win.isDestroyed()) continue;
          const over = !!rect && c.x >= rect.x && c.x <= rect.x + rect.width && c.y >= rect.y && c.y <= rect.y + rect.height;
          if (over !== o.interactive) {
            o.interactive = over;
            o.win.setIgnoreMouseEvents(!over);
          }
        }
      }, 33);
    } else if (!need && this.linuxPoll) {
      clearInterval(this.linuxPoll);
      this.linuxPoll = null;
    }
  }

  /** Open detached DevTools on every overlay (dev builds). */
  openDevTools(): void {
    for (const o of this.overlays.values()) o.win.webContents.openDevTools({ mode: 'detach' });
  }

  private rearmTimer: NodeJS.Timeout | null = null;
  private rescueTimer: NodeJS.Timeout | null = null;

  /** macOS: watch the real cursor so a pet stays clickable even when AppKit stops reporting pointer moves (click-through.ts). */
  private startRescue(): void {
    if (this.rescueTimer) return;
    this.rescueTimer = setTimeout(() => this.rescueTick(), RESCUE_INTERVAL_MS);
  }

  /**
   * One rescue poll, then the next one. While the overlays hear the pointer it polls 4 times a second; after a missed
   * move, sooner the nearer the cursor is to a pet (click-through.ts rescueDelayMs).
   */
  private rescueTick(): void {
    if (this.destroyed) return;
    let near = Infinity;
    try {
      near = this.rescuePoll();
    } finally {
      if (!this.destroyed) {
        // a still cursor needs only the backstop even after a missed move: fast polls are for a cursor on its way
        // Windows / Linux: no rescue, only the deaf check, which needs the backstop rate (4 samples a second)
        const forwarding = process.platform !== 'darwin' || !this.forwardingLost || !this.cursorMoved;
        this.rescueAsleep = !forwarding && this.petsAsleep();
        // Windows / Linux with nothing shown: no pet to check, a slow sample is enough
        const idle = process.platform !== 'darwin' && ![...this.overlays.values()].some((o) => o.shown);
        const ms = idle ? IDLE_SAMPLE_MS : rescueDelayMs(near, this.rescueAsleep, forwarding);
        // the 250 ms backstop shares the pets' quiet-tick grid (shared/tick-grid.ts): one main wakeup, never later than 250 ms
        this.rescueTimer = setTimeout(() => this.rescueTick(), ms === RESCUE_MAX_MS ? gridDelay(Date.now(), RESCUE_MAX_MS) : ms);
      }
    }
  }

  /** the rescue's previous cursor sample (missed-move check) */
  private rescuePrev: { x: number; y: number; at: number } | null = null;
  /** the cursor moved between the last two rescue samples */
  private cursorMoved = false;
  /** a cursor move went unheard by the overlay under it, and no pointer move has been heard since */
  private forwardingLost = false;

  /** The renderer heard a pointer move (throttled, shared/pointer-seen.ts): forwarding works, the rescue can relax. */
  pointerSeen(displayId: number): void {
    const o = this.overlays.get(displayId);
    if (!o || this.destroyed) return;
    if (o.quietProbing) {
      // the answer to the move main injected (click-through.ts quietStep): it proves the page listens, but must not
      // wipe the other checks' evidence that the cursor's own moves go unheard
      o.quietHeard = true;
      return;
    }
    o.heardAt = Date.now();
    this.forwardingLost = false;
  }

  /** Is the rescue polling fast because a pointer move went unheard? (tests) */
  isForwardingLost(): boolean {
    return this.forwardingLost;
  }

  /** the pending rescue poll was scheduled at the all-asleep rate */
  private rescueAsleep = false;

  private petsAsleep(): boolean {
    let lead: PetSnapshot | null = this.lastPet;
    if (!lead) {
      try {
        lead = this.deps.getSnapshot();
      } catch {
        return false;
      }
    }
    return allPetsAsleep([lead, ...this.companionSnaps.values()]);
  }

  /** A pet woke while the rescue polls at the sleep rate: back to the normal rate at once. */
  private rescueOnWake(pet: PetSnapshot): void {
    if (!this.rescueAsleep || pet.mode === 'sleep' || !this.rescueTimer || this.destroyed) return;
    clearTimeout(this.rescueTimer);
    this.rescueTimer = null;
    this.rescueTick();
  }

  /** Returns the cursor's distance to the nearest hit core (global px), Infinity with none. */
  private rescuePoll(): number {
    let cursor: { x: number; y: number };
    try {
      cursor = screen.getCursorScreenPoint();
    } catch {
      return 0; // poll again soon
    }
    const dialog = dialogActive();
    const now = Date.now();
    const mac = process.platform === 'darwin';
    this.healthTick(now, cursor);
    let near = Infinity;
    let under: Overlay | null = null;
    const moved = !!this.rescuePrev && Math.hypot(cursor.x - this.rescuePrev.x, cursor.y - this.rescuePrev.y) >= MOVE_EPS_PX;
    const deaf: { o: Overlay; why: string; firm: boolean }[] = [];
    const quiet: Overlay[] = [];
    // a drag or squish captures the pointer in its own window: no deaf check while anything is held (a lost release
    // still ends that after MAX_HOLD_MS, as for the watchdog)
    const lead = this.lastPet;
    const hold = holdStep(!!lead && (lead.mode === 'drag' || lead.anim === 'squish'), this.deafHeldSince, now);
    this.deafHeldSince = hold.since;
    const held = hold.held || this.companionDragging();
    // the pets' cores from main's own snapshots: the deaf check never depends on what the renderer reports
    const cores = petCores([lead ?? this.safeSnapshot(), ...this.companionSnaps.values()]);
    const away = this.systemAway || now < this.awayGraceUntil || this.offFullscreenSpace();
    for (const o of this.overlays.values()) {
      if (o.win.isDestroyed()) continue;
      if (!under && o.shown && o.ready && o.frame && pointInRegions(cursor, regionsToGlobal([{ ...o.frame, x: 0, y: 0 }], o.frame, o.display.bounds), 0)) under = o;
      const hits = regionsToGlobal(o.hits, o.frame, o.display.bounds);
      near = Math.min(near, distanceToRegions(cursor, hits));
      const wasInteractive = o.interactive; // before this sample's rescue
      const r = rescueStep({
        cursor,
        hits,
        interactive: o.interactive,
        latched: o.rescueLatched,
        live: mac && o.shown && o.ready && !dialog,
      });
      o.rescueLatched = r.latched;
      const live = o.shown && o.ready && !dialog && !away && !o.diagnosing;
      if (r.force) {
        o.interactive = true;
        o.outsideSince = null;
        o.win.setIgnoreMouseEvents(false);
        // with the cursor: the renderer re-runs its hit test there and reports it, so a hover report that crossed this
        // one in flight can't leave the two disagreeing (click-through.ts healStep)
        o.win.webContents.send('overlay:force-interactive', { x: cursor.x, y: cursor.y });
        this.updateWatchdog();
      }
      const heal = healStep({ now, cursor, hits, interactive: o.interactive, live: mac && live, since: o.healSince, healed: o.healed });
      o.healSince = heal.since;
      o.healed = heal.healed;
      if (heal.fire) {
        // still click-through with the cursor resting on a pet: re-arm forwarding and have the renderer check again
        o.win.setIgnoreMouseEvents(true, { forward: true });
        o.win.webContents.send('overlay:rehit', { x: cursor.x, y: cursor.y });
      }
      // a page that hears nothing where it must (the window takes the clicks, or the cursor is on a pet or a bubble)
      const inFrame = !!o.frame && pointInRegions(cursor, regionsToGlobal([{ ...o.frame, x: 0, y: 0 }], o.frame, o.display.bounds), 0);
      const mustHear = inFrame && (o.interactive || pointInRegions(cursor, hits, 0) || pointInRegions(cursor, regionsToGlobal(o.regions, o.frame, o.display.bounds), 0));
      const d = deafStep({ now, live: mac && live && inFrame && !held, moved, mustHear, heardAt: o.heardAt, since: o.deafSince, moves: o.deafMoves, last: o.deafLast });
      o.deafSince = d.since;
      o.deafMoves = d.moves;
      o.deafLast = d.last;
      // v2: visits to a pet (click-through.ts visitStep), from main's cursor and main's pet boxes, every platform
      // Linux: no forwarding, so the page can hear the cursor only inside the window's input shape, and not at all while
      // the shape is the whole window (effects: click-through, main's 30 Hz poll toggles the lead only)
      const linuxHears = process.platform !== 'linux' || (!o.effectsActive && !o.shape.full && !!o.frame && pointInRegions(cursor, regionsToGlobal(o.shape.rects, o.frame, o.display.bounds), 0));
      const onPet = inFrame && linuxHears && pointInRegions(cursor, cores, 0);
      // every move counts, the arrival too; moves while the window took the clicks make a strike firm (visitStep)
      const need = axWatchStrikes(now, this.axChangedAt);
      const v = visitStep({ now, live: live && !held, onPet, moved, takingClicks: process.platform !== 'linux' && wasInteractive, prevAt: this.rescuePrev?.at ?? null, heardAt: o.heardAt, state: o.visit, need });
      o.visit = v.state;
      if (v.strike) {
        this.deafStrikes++;
        overlayLog(`display ${o.display.id}: strike: the cursor came onto a pet at ${Math.round(cursor.x)},${Math.round(cursor.y)} and moved there, and the page heard nothing (last heard ${this.heardAgo(o, now)})`);
      }
      // v3: the cursor moves anywhere over the overlay and the page hears none of it (click-through.ts quietStep)
      const q = quietStep({ now, live: mac && live && !held, moved: moved && inFrame, heardAt: o.heardAt, since: o.quietSince, moves: o.quietMoves });
      o.quietSince = q.since;
      o.quietMoves = q.moves;
      if (q.fire && !d.fire && !v.fire && now - o.quietProbeAt >= QUIET_PROBE_GAP_MS) quiet.push(o);
      if (d.fire) deaf.push({ o, firm: true, why: `the page has heard no pointer (last heard ${this.heardAgo(o, now)}) while the cursor moved ${o.interactive ? 'over the window taking clicks' : 'over a pet'}` });
      else if (v.fire) deaf.push({ o, firm: v.firm, why: `the page heard nothing on ${need === 1 ? 'a visit to a pet just after an accessibility change' : 'two visits to a pet in a row'}${v.firm ? ', while the window took the clicks' : ''} (last heard ${this.heardAgo(o, now)})` });
    }
    for (const { o, why, firm } of deaf) this.onDeaf(o, why, firm);
    for (const o of quiet) this.quietProbe(o, now);
    const missed = missedMove({ prev: this.rescuePrev, cursor, covered: !!under && !dialog, heardAt: under?.heardAt ?? -Infinity });
    this.cursorMoved = moved;
    this.rescuePrev = { x: cursor.x, y: cursor.y, at: now };
    if (missed && !this.forwardingLost) {
      this.forwardingLost = true;
      this.rearmForwarding(); // the 2 s re-arm would get there too; a missed move is the moment it is needed
    }
    return near;
  }

  /** How many overlay windows were rebuilt because their page went deaf (tests, the bug report). */
  rebuilds = 0;
  /** deaf-check strikes and detections since launch (the health line, the bug report) */
  deafStrikes = 0;
  deafDetections = 0;
  private stillDeafReported = false;
  /** the deaf check's own hold tracker (click-through.ts holdStep) */
  private deafHeldSince: number | null = null;
  /**
   * The screen is locked, the computer asleep or another user's session is in front: no app gets pointer events, so
   * nothing is deaf. One flag per reason: waking a Mac that locks on sleep sends resume while the screen is still
   * locked, and only unlock-screen clears the lock.
   */
  private readonly away = new Set<SystemAway>();
  private awayGraceUntil = 0;
  private get systemAway(): boolean {
    return this.away.size > 0;
  }

  /** powerMonitor: lock-screen / unlock-screen ('locked'), suspend / resume ('asleep'), user-did-resign / become-active ('session'). */
  setSystemAway(reason: SystemAway, away: boolean): void {
    if (this.away.has(reason) === away) return;
    const was = this.systemAway;
    if (away) this.away.add(reason);
    else this.away.delete(reason);
    if (was === this.systemAway) return;
    // the first moves after an unlock can land before the window server routes them to apps again
    if (!this.systemAway) this.awayGraceUntil = Date.now() + 3000;
    for (const o of this.overlays.values()) {
      o.visit = NEW_VISIT;
      o.deafSince = null;
      o.deafMoves = 0;
      o.deafLast = null;
    }
  }

  /** macOS, "show over fullscreen" off and a fullscreen app in front: the overlay is not on this Space, nothing can hear */
  private offFullscreenSpace(): boolean {
    try {
      // the cheap flag first: getConfig() builds a whole RuntimeConfig, and this runs on every cursor sample
      return !!this.deps.isFullscreen?.() && !this.deps.getConfig().settings.showOverFullscreen;
    } catch {
      return false;
    }
  }

  private safeSnapshot(): PetSnapshot | null {
    try {
      return this.deps.getSnapshot();
    } catch {
      return null;
    }
  }

  private heardAgo(o: Overlay, now: number): string {
    return Number.isFinite(o.heardAt) ? `${Math.round((now - o.heardAt) / 1000)} s ago` : 'never since it loaded';
  }

  /** when the last health line was written (Date.now(); 0: none yet) */
  private healthAt = 0;
  private healthMoves = 0;
  private healthCursor: { x: number; y: number } | null = null;
  /** A health line every HEALTH_MS in overlay.log: a missing detection line then means "it was fine", never "unknown". */
  private healthTick(now: number, cursor: { x: number; y: number }): void {
    if (this.healthCursor && Math.hypot(cursor.x - this.healthCursor.x, cursor.y - this.healthCursor.y) >= MOVE_EPS_PX) this.healthMoves++;
    this.healthCursor = cursor;
    if (this.healthAt === 0) this.healthAt = now; // the startup line is written by index.ts
    if (now - this.healthAt < HEALTH_MS) return;
    this.healthAt = now;
    const parts = [...this.overlays.values()]
      .filter((o) => !o.win.isDestroyed())
      .map((o) => `display ${o.display.id} ${o.shown ? 'shown' : 'hidden'}${o.interactive ? ' taking clicks' : ''}${this.levelOk(o) ? '' : ' LEVEL LOST'}, heard ${this.heardAgo(o, now)}`);
    overlayLog(`health: ${parts.join('; ') || 'no overlay'}; cursor moved in ${this.healthMoves} samples; strikes ${this.deafStrikes}, detections ${this.deafDetections}, rebuilds ${this.rebuilds}; accessibility ${accessibilityState()}${this.systemAway ? '; screen locked or asleep' : ''}`);
    this.healthMoves = 0;
  }

  /** mac/win: is the overlay still floating above other windows? (Chromium drops pointer moves to an inactive app's window at the normal level) */
  private levelOk(o: Overlay): boolean {
    if (process.platform === 'linux') return true;
    try {
      return (o.win as { isAlwaysOnTop?: () => boolean }).isAlwaysOnTop?.() ?? true;
    } catch {
      return true;
    }
  }

  /** The bug report's "Clicks" line: accessibility, when each page last heard the pointer, strikes, detections, rebuilds. */
  clickHealth(): string {
    const now = Date.now();
    const pages = [...this.overlays.values()]
      .filter((o) => !o.win.isDestroyed())
      .map((o) => `display ${o.display.id} heard the pointer ${this.heardAgo(o, now)}${o.interactive ? ' (taking clicks)' : ''}${this.levelOk(o) ? '' : ' (level lost)'}`);
    return `accessibility ${accessibilityState()}; ${pages.join('; ') || 'no overlay'}; deaf strikes ${this.deafStrikes}, detections ${this.deafDetections}, rebuilds ${this.rebuilds}`;
  }

  /** A one-line picture of an overlay and its window, for the log. */
  private describe(o: Overlay): string {
    const w = o.win as BrowserWindow & { getMediaSourceId?: () => string; isAlwaysOnTop?: () => boolean };
    const v = (f: () => unknown) => {
      try {
        return String(f());
      } catch {
        return '?';
      }
    };
    return [
      `interactive ${o.interactive}`,
      `frame ${JSON.stringify(o.frame)}`,
      `on top ${v(() => w.isAlwaysOnTop?.() ?? '?')}`,
      `visible ${v(() => (w as { isVisible?: () => boolean }).isVisible?.() ?? '?')}`,
      `focused ${v(() => w.isFocused())}`,
      `window ${v(() => w.getMediaSourceId?.() ?? '?')}`,
      `renderer pid ${rendererPid(o.win)}`,
      `accessibility ${accessibilityState()}`,
    ].join(', ');
  }

  /**
   * A page went deaf. Escalation: (1) log what the window looks like, then check where the input stops: main injects a
   * pointer move straight into Chromium (webContents.sendInputEvent, below AppKit / Win32 / X11). If the page hears
   * that, the OS window is no longer handing it events; if not, the page's own input path is stuck. (2) Rebuild the
   * window (a fresh window and renderer). (3) If a rebuilt window goes deaf again within DEAF_RECUR_MS, ask for a
   * relaunch (index.ts: at most once per 10 minutes), and rebuild anyway in case the relaunch is not allowed.
   */
  private onDeaf(o: Overlay, why: string, firm = true, quiet = false): void {
    const now = Date.now();
    if (this.destroyed || o.diagnosing) return;
    // a quiet probe still in flight: from here a pointer-seen answers this diagnosis (heardAt), not the quiet probe
    o.quietProbing = false;
    const sinceRebuild = now - o.rebuiltAt;
    this.deafDetections++;
    // without firm evidence (no move while the window took the clicks: perhaps only macOS's forwarding was lost) a
    // fresh window is the cure, never a relaunch
    if (!firm && sinceRebuild < DEAF_REBUILD_COOLDOWN_MS) return;
    // the fresh window's page heard the pointer at some point: the rebuild worked, and this is a new episode (or macOS
    // was just not sending moves for a while: a window or file dragged across the pet, Mission Control, Notification
    // Centre). Rebuild again after the cooldown, never relaunch. Only a page that has heard nothing since its rebuild
    // means the cure did not hold.
    if (firm && sinceRebuild < DEAF_RECUR_MS && Number.isFinite(o.heardAt)) {
      if (sinceRebuild < DEAF_REBUILD_COOLDOWN_MS) return;
    } else if (firm && sinceRebuild < DEAF_RECUR_MS) {
      overlayLog(`display ${o.display.id}: ${why}, again, ${Math.round(sinceRebuild / 1000)} s after its window was rebuilt (${this.describe(o)})`);
      if (!this.stillDeafReported) {
        this.stillDeafReported = true;
        this.deps.onStillDeaf?.(why);
      }
      if (sinceRebuild < DEAF_REBUILD_COOLDOWN_MS) return;
    }
    overlayLog(`display ${o.display.id}: deaf: ${why} (${this.describe(o)})`);
    o.diagnosing = true;
    const heardBefore = o.heardAt;
    const page = this.pagePing(o);
    const injected = this.injectMove(o);
    const t = setTimeout(() => {
      o.diagnosing = false;
      // the display went away, or its window was replaced (crash reload, sync) while the probe ran: nothing to rebuild
      if (this.destroyed || this.overlays.get(o.display.id) !== o || o.win.isDestroyed()) return;
      const heard = o.heardAt > heardBefore;
      if (injected) {
        overlayLog(
          (heard
            ? `display ${o.display.id}: probe: the page hears a move injected into Chromium, so the OS window stopped handing it pointer events`
            : `display ${o.display.id}: probe: the page does not hear a move injected into Chromium either, so its own input path is stuck`) + `; ${page.text()}`,
        );
      }
      // the quiet check's evidence was one missed probe: a page that hears this one was only slow (busy, throttled),
      // and the cursor never came to a pet, so there is nothing to rebuild; re-arm macOS's forwarding instead
      if (quiet && heard) {
        this.rearmForwarding();
        return;
      }
      if (quiet) this.quietRebuiltAt = Date.now();
      this.rebuild(o);
    }, DEAF_PROBE_MS);
    (t as { unref?: () => void }).unref?.();
  }

  /** Inject one pointer move at the cursor straight into the page's Chromium (below AppKit / Win32 / X11). */
  private injectMove(o: Overlay): boolean {
    try {
      const cur = screen.getCursorScreenPoint();
      const b = o.display.bounds;
      const f = o.frame ?? { x: 0, y: 0 };
      const wc = o.win.webContents as { sendInputEvent?: (e: { type: 'mouseMove'; x: number; y: number }) => void };
      if (!wc.sendInputEvent) return false;
      wc.sendInputEvent({ type: 'mouseMove', x: Math.round(cur.x - b.x - f.x), y: Math.round(cur.y - b.y - f.y) });
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Ask the page, while a probe runs, whether its JS still answers, whether it thinks it is visible and whether it
   * still gets animation frames. The answer goes on the probe's log line, so the next real event says which layer
   * broke: a page that answers with frames has only lost its input; no answer means its main thread is stuck.
   */
  private pagePing(o: Overlay): { text(): string; visibility(): string | null } {
    const t0 = Date.now();
    let vis: string | null = null;
    let visMs = 0;
    let frameMs: number | null = null;
    try {
      const wc = o.win.webContents as { executeJavaScript?: (code: string) => Promise<unknown> };
      // two questions: a hidden page answers the first at once but gets no animation frame (and clamps its timers)
      wc.executeJavaScript?.('document.visibilityState')
        .then((v) => {
          vis = String(v);
          visMs = Date.now() - t0;
        })
        .catch(() => undefined);
      wc.executeJavaScript?.('new Promise((r) => requestAnimationFrame(() => r(1)))')
        .then(() => {
          frameMs = Date.now() - t0;
        })
        .catch(() => undefined);
    } catch {
      /* no ping */
    }
    return {
      text: () => {
        const ms = Date.now() - t0;
        if (vis === null) return `the page's JS did not answer within ${ms} ms`;
        const frame = frameMs === null ? `no animation frame within ${ms} ms` : `an animation frame in ${frameMs} ms`;
        return `the page answered in ${visMs} ms: ${vis}, ${frame}`;
      },
      visibility: () => vis,
    };
  }

  /**
   * The quiet check (click-through.ts quietStep): the cursor has moved over this overlay for a few seconds and its
   * page heard none of it. Inject one move into Chromium: a page that hears it only lost macOS's forwarding (re-armed;
   * nothing to rebuild), one that does not is deaf, and goes to the diagnosis (a second probe, then the rebuild) now,
   * not when someone next tries to click a pet.
   */
  private quietProbe(o: Overlay, now: number): void {
    if (this.destroyed || o.diagnosing) return;
    o.quietProbeAt = now;
    const heardBefore = o.heardAt;
    const quietFor = Number.isFinite(heardBefore) ? `${Math.round((now - heardBefore) / 1000)} s` : 'since it loaded';
    // the other checks keep running meanwhile: this is one injected move, not a diagnosis
    o.quietProbing = true;
    o.quietHeard = false;
    const page = this.pagePing(o);
    if (!this.injectMove(o)) {
      o.quietProbing = false;
      return;
    }
    const t = setTimeout(() => {
      // a diagnosis started meanwhile (onDeaf clears quietProbing): it owns this page now
      if (!o.quietProbing) return;
      o.quietProbing = false;
      if (this.destroyed || this.overlays.get(o.display.id) !== o || o.win.isDestroyed() || o.diagnosing) return;
      if (o.quietHeard) {
        // listening, only unfed: the re-arm is the cure; say so at most every QUIET_HEARD_LOG_MS
        if (Date.now() - this.quietHeardLoggedAt >= QUIET_HEARD_LOG_MS) {
          this.quietHeardLoggedAt = Date.now();
          overlayLog(`display ${o.display.id}: quiet: the page heard none of the cursor's moves over it for ${quietFor}, but hears a move injected into Chromium: macOS stopped forwarding moves (re-armed)`);
        }
        this.rearmForwarding();
        return;
      }
      // a page that says it is hidden is not on screen (a fullscreen app's Space on another display, the display asleep,
      // a screen saver): macOS hands it nothing and Chromium holds its moves for the next frame, which never comes.
      // Nobody can see or click its pets, and a fresh window would be hidden too: not deaf
      const vis = page.visibility();
      if (vis !== null && vis !== 'visible') {
        if (Date.now() - this.quietHeardLoggedAt >= QUIET_HEARD_LOG_MS) {
          this.quietHeardLoggedAt = Date.now();
          overlayLog(`display ${o.display.id}: quiet: the page heard none of the cursor's moves over it for ${quietFor}, nor a move injected into Chromium, but it is ${vis} (not on screen): left alone; ${page.text()}`);
        }
        return;
      }
      if (Date.now() - this.quietRebuiltAt < QUIET_REBUILD_GAP_MS) return; // the visit checks cover it meanwhile
      // the diagnosis injects a second move: only a page that misses both is rebuilt. Never firm: one check that never
      // saw the cursor on a pet must not ask for a relaunch (the visit checks still can)
      this.onDeaf(o, `the page heard none of the cursor's moves over its window (last heard ${this.heardAgo(o, Date.now())}) and does not hear a move injected into Chromium (${page.text()})`, false, true);
    }, QUIET_PROBE_MS);
    (t as { unref?: () => void }).unref?.();
  }

  /** when the last "quiet, but the page hears an injected move" (or "is hidden") line was written */
  private quietHeardLoggedAt = -Infinity;
  /** when the quiet check last had a window rebuilt (QUIET_REBUILD_GAP_MS) */
  private quietRebuiltAt = -Infinity;

  /**
   * Replace a deaf page's window. The new window goes through the normal create path (click-through, placed at the
   * pet, init and the extras replayed on load), so the pets come back on a fresh window and renderer.
   */
  private rebuild(o: Overlay): void {
    if (this.destroyed) return;
    const now = Date.now();
    const d = o.display;
    overlayLog(`display ${d.id}: rebuilding its window (renderer pid ${rendererPid(o.win)})`);
    this.rebuilds++;
    if (this.overlays.get(d.id) === o) this.overlays.delete(d.id);
    if (!o.win.isDestroyed()) o.win.destroy();
    this.create(d);
    const fresh = this.overlays.get(d.id);
    if (fresh) fresh.rebuiltAt = now;
    this.updateWatchdog();
  }

  /** mac/win: re-apply click-through-with-forwarding to every overlay that is not taking clicks (see the constructor). */
  /** when an accessibility client last switched Chromium's accessibility mode (Date.now(); -Infinity: never) */
  private axChangedAt = -Infinity;
  /** the accessibility state last logged ('on' / 'off' / '?'), to notice a change that came without an event */
  private axKnown = accessibilityState();
  private axLoggedAt = -Infinity;

  /**
   * app 'accessibility-support-changed': an accessibility client (VoiceOver, Rectangle, a password manager, Grammarly,
   * an automation) switched Chromium's accessibility mode. Log it with each overlay's state, put every overlay back in
   * a known-good input state at once (always-on-top level; click-through with forwarding re-armed and the renderer told
   * to hit-test afresh, or, with the cursor resting on a pet, still taking the clicks and hit-tested at the cursor), and for AX_WATCH_MS let one deaf visit rebuild a window (click-through.ts
   * axWatchStrikes). A held pet (drag, squish) keeps its input: re-arming would drop the hold. Called on the event
   * (whose flag can be stale, so the state is read here) and by rearmForwarding when the state changed silently.
   */
  onAccessibilityChanged(now = Date.now()): void {
    if (this.destroyed) return;
    this.axChangedAt = now;
    const state = accessibilityState();
    // a line per real change; clients that keep firing the event with no change get one line a minute
    if (state !== this.axKnown || now - this.axLoggedAt >= LEVEL_LOG_MS) {
      this.axLoggedAt = now;
      const parts = [...this.overlays.values()].filter((o) => !o.win.isDestroyed()).map((o) => `display ${o.display.id}: ${this.describe(o)}`);
      overlayLog(`accessibility ${state} (a screen reader, an automation or another accessibility client); re-arming the overlays and watching the next visit to a pet closely${parts.length ? ` (${parts.join('; ')})` : ''}`);
    }
    this.axKnown = state;
    const lead = this.lastPet;
    const held = (!!lead && (lead.mode === 'drag' || lead.anim === 'squish')) || this.companionDragging();
    let cursor: { x: number; y: number } | null = null;
    try {
      cursor = screen.getCursorScreenPoint();
    } catch {
      /* no cursor: plain re-arm */
    }
    for (const o of this.overlays.values()) {
      if (o.win.isDestroyed()) continue;
      o.visit = { ...NEW_VISIT, strikes: o.visit.strikes };
      // Linux has no forwarding to re-arm; while a native dialog is up, dialog-yield.ts owns the level and input
      if (process.platform === 'linux' || dialogActive()) continue;
      o.win.setAlwaysOnTop(true, OVERLAY_LEVEL);
      if (held) continue;
      // the cursor resting on a pet: keep taking the clicks (going click-through would hand the next click to the app
      // behind) and have the renderer hit-test afresh where the cursor is
      if (o.interactive && cursor && pointInRegions(cursor, regionsToGlobal(o.hits, o.frame, o.display.bounds))) {
        o.win.setIgnoreMouseEvents(false);
        if (o.ready) o.win.webContents.send('overlay:rehit', { x: cursor.x, y: cursor.y });
      } else this.forceIgnore(o, true);
    }
  }

  /** how often an overlay was found without its level, and when that was last logged */
  private levelLost = 0;
  private levelLoggedAt = -Infinity;

  rearmForwarding(): void {
    if (this.destroyed) return;
    const ax = accessibilityState();
    if (ax !== '?' && ax !== this.axKnown) this.onAccessibilityChanged();
    if (process.platform === 'linux' || dialogActive()) return;
    for (const o of this.overlays.values()) {
      if (o.win.isDestroyed()) continue;
      // Chromium ignores pointer moves sent to an inactive app's window unless it floats above the normal level
      // (RenderWidgetHostViewCocoa acceptsMouseEventsWhenInactive): a lost level makes the page deaf, so put it back
      if (!this.levelOk(o)) {
        this.levelLost++;
        const now = Date.now();
        if (now - this.levelLoggedAt >= LEVEL_LOG_MS) {
          this.levelLoggedAt = now;
          overlayLog(`display ${o.display.id}: the overlay lost its always-on-top level (${this.levelLost} time${this.levelLost === 1 ? '' : 's'} so far); restoring it (${this.describe(o)})`);
        }
        o.win.setAlwaysOnTop(true, OVERLAY_LEVEL);
      }
      if (o.interactive || !o.shown) continue;
      o.win.setIgnoreMouseEvents(true, { forward: true });
    }
  }

  destroy(): void {
    this.destroyed = true;
    if (this.rearmTimer) clearInterval(this.rearmTimer);
    if (this.rescueTimer) clearTimeout(this.rescueTimer);
    if (this.linuxPoll) clearInterval(this.linuxPoll);
    if (this.watchdog) clearInterval(this.watchdog);
    for (const o of this.overlays.values()) if (!o.win.isDestroyed()) o.win.destroy();
    this.overlays.clear();
  }
}
