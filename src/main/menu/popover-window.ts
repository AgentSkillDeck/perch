/**
 * The menu-bar popover (tray left-click on macOS and Windows). A frameless, rounded window, 340 px wide. Vibrancy on
 * macOS, acrylic on Windows 11, a solid page elsewhere. Closes on blur and Esc. It never polls: main pushes a
 * MenuState before it shows and on changes while it is visible.
 *
 * Lifecycle (memory, perf/REPORT.md "Opus pass"): the window and its renderer process (~60-80 MB) exist only while
 * the popover is in use. The first open creates it and shows it once the page has the state and has measured itself
 * (no blank panel flashes); a close keeps it warm for IDLE_DESTROY_MS so a quick reopen is instant, then destroys it.
 */
import { app, BrowserWindow, screen } from 'electron';
import { POPOVER_CH, POPOVER_WIDTH, clampPopoverHeight, popoverBounds, type Box, type MenuState } from '../../shared/popover.js';

/** A tray click within this long after a blur-hide is the same click that caused the blur: do not reopen. */
const REOPEN_GUARD_MS = 300;
/** A closed popover's window (and renderer process) is destroyed after this long. */
export const IDLE_DESTROY_MS = 60_000;
/** A cold open shows the window this long after the state push at the latest, measured or not. */
export const COLD_SHOW_FALLBACK_MS = 150;

export interface PopoverOptions {
  preloadPath: string;
  htmlPath: string;
  getState(): MenuState;
  /** PERCH_SHOW_POPOVER=1 (screenshots, probes): stays open on blur */
  pinned?: boolean;
  /** keep the window alive while closed (no idle destroy); the old pre-created behaviour */
  keepAlive?: boolean;
}

export class Popover {
  private win: BrowserWindow | null = null;
  private height = 480;
  private hiddenAt = 0;
  private anchor: Box | null = null;
  private destroyed = false;
  /** the page has loaded (state pushes reach it) */
  private loaded = false;
  /** a cold open waiting for the page: shown by reveal() */
  private pendingShow = false;
  private stateSentAt = 0;
  private openStartedAt = 0;
  private fallbackTimer: ReturnType<typeof setTimeout> | null = null;
  private idleTimer: ReturnType<typeof setTimeout> | null = null;
  /** how long the last open took from the click to the window showing (ms), and whether it was cold */
  lastOpen: { ms: number; cold: boolean } | null = null;

  constructor(private readonly opts: PopoverOptions) {}

  /** Whether the window (and its renderer process) exists right now. */
  get alive(): boolean {
    return !!this.win && !this.win.isDestroyed();
  }

  /** Create the hidden window. show() calls it on demand; call it up front only to pre-warm. */
  create(): void {
    if (this.destroyed || (this.win && !this.win.isDestroyed())) return;
    this.loaded = false;
    this.stateSentAt = 0;
    const mac = process.platform === 'darwin';
    const win = new BrowserWindow({
      width: POPOVER_WIDTH,
      height: this.height,
      show: false,
      frame: false,
      resizable: false,
      movable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      skipTaskbar: true,
      alwaysOnTop: true,
      hasShadow: true,
      title: 'Perch',
      transparent: !mac && process.platform !== 'win32',
      backgroundColor: '#00000000',
      ...(mac ? { vibrancy: 'menu' as const, visualEffectState: 'active' as const, roundedCorners: true } : {}),
      ...(process.platform === 'win32' ? { backgroundMaterial: 'acrylic' as const, roundedCorners: true } : {}),
      webPreferences: {
        preload: this.opts.preloadPath,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        spellcheck: false,
        devTools: !app.isPackaged,
        backgroundThrottling: true,
      },
    });
    // navigation / window.open policy: src/main/web-security.ts (installed app-wide)
    win.setAlwaysOnTop(true, 'pop-up-menu');
    if (mac) win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true });
    win.on('blur', () => {
      if (!this.opts.pinned) this.hide();
    });
    win.on('closed', () => {
      if (this.win === win) {
        this.win = null;
        this.loaded = false;
        this.pendingShow = false;
      }
    });
    // a push that raced the page load is lost: send the state again once the page is there (only if open)
    win.webContents.on('did-finish-load', () => {
      this.loaded = true;
      if (!app.isPackaged && this.openStartedAt) console.log(`[perch popover] page loaded ${Date.now() - this.openStartedAt} ms after the open`);
      if (this.pendingShow) {
        this.push(true);
        this.stateSentAt = Date.now();
        this.fallbackTimer = setTimeout(() => this.reveal(), COLD_SHOW_FALLBACK_MS);
      } else {
        this.push();
      }
    });
    void win.loadFile(this.opts.htmlPath);
    this.win = win;
  }

  get webContents(): Electron.WebContents | null {
    return this.win && !this.win.isDestroyed() ? this.win.webContents : null;
  }

  isVisible(): boolean {
    return !!this.win && !this.win.isDestroyed() && this.win.isVisible();
  }

  /**
   * The pointer entered the tray icon: a click is likely, so start the window now (a cold open is ~150-220 ms under
   * Low Power Mode, most of it the renderer starting). Unused, it is destroyed after the same idle delay.
   */
  prewarm(): void {
    if (this.destroyed || this.isVisible() || this.pendingShow) return;
    if (!this.alive) {
      this.openStartedAt = 0;
      this.create();
    }
    this.armIdle();
  }

  /** Tray click: open under (or above) the icon, or close if open. */
  toggle(trayBounds: Box | null): void {
    if (this.isVisible()) {
      this.hide();
      return;
    }
    if (Date.now() - this.hiddenAt < REOPEN_GUARD_MS) return;
    this.show(trayBounds);
  }

  show(trayBounds: Box | null): void {
    this.anchor = trayBounds;
    this.clearIdle();
    this.openStartedAt = Date.now();
    if (!this.win || this.win.isDestroyed()) this.create();
    const win = this.win;
    if (!win) return;
    if (!this.loaded) {
      // cold: did-finish-load pushes the state, the page renders and measures itself, then reveal() shows it
      this.pendingShow = true;
      return;
    }
    const t0 = Date.now();
    this.push(true);
    this.place();
    win.show();
    win.focus();
    this.lastOpen = { ms: Date.now() - t0, cold: false };
  }

  /** Cold open: the page has the state (and measured its height, or the fallback fired). */
  private reveal(): void {
    if (this.fallbackTimer) clearTimeout(this.fallbackTimer);
    this.fallbackTimer = null;
    const win = this.win;
    if (!this.pendingShow || !win || win.isDestroyed()) return;
    this.pendingShow = false;
    this.stateSentAt = 0;
    this.place();
    win.show();
    win.focus();
    this.lastOpen = { ms: Date.now() - this.openStartedAt, cold: true };
    this.openStartedAt = 0;
    if (!app.isPackaged) console.log(`[perch popover] cold open in ${this.lastOpen.ms} ms`);
  }

  hide(): void {
    if (this.pendingShow) {
      // closed before it ever showed (a second click, Esc): do not pop up later
      this.pendingShow = false;
      this.openStartedAt = 0;
      if (this.fallbackTimer) clearTimeout(this.fallbackTimer);
      this.fallbackTimer = null;
      this.armIdle();
    }
    if (!this.win || this.win.isDestroyed() || !this.win.isVisible()) return;
    this.hiddenAt = Date.now();
    this.win.hide();
    this.armIdle();
  }

  private armIdle(): void {
    if (this.opts.keepAlive || this.opts.pinned) return;
    this.clearIdle();
    this.idleTimer = setTimeout(() => {
      this.idleTimer = null;
      if (this.isVisible() || this.pendingShow) return;
      const win = this.win;
      this.win = null;
      this.loaded = false;
      if (win && !win.isDestroyed()) win.destroy();
    }, IDLE_DESTROY_MS);
    this.idleTimer.unref?.();
  }

  private clearIdle(): void {
    if (this.idleTimer) clearTimeout(this.idleTimer);
    this.idleTimer = null;
  }

  /** Push fresh state. Without `force` it does nothing while hidden (no work for a closed popover). */
  push(force = false): void {
    const wc = this.webContents;
    if (!wc || (!force && !this.isVisible())) return;
    let state: MenuState;
    try {
      state = this.opts.getState();
    } catch (err) {
      console.warn('[perch popover] state failed:', (err as Error).message);
      return;
    }
    wc.send(POPOVER_CH.state, state);
  }

  /** The renderer measured its content. Resize, then re-place (above-the-taskbar placement depends on height). */
  setHeight(raw: unknown): void {
    const h = clampPopoverHeight(raw);
    // a cold open shows once the page has measured itself with the state in it
    const reveal = this.pendingShow && this.stateSentAt > 0 && h !== null;
    if (h !== null && h !== this.height) {
      this.height = h;
      if (this.isVisible()) this.place();
    }
    if (reveal) this.reveal();
  }

  private place(): void {
    const win = this.win;
    if (!win || win.isDestroyed()) return;
    const a = this.anchor;
    const point = a && a.width > 0 ? { x: Math.round(a.x + a.width / 2), y: Math.round(a.y + a.height / 2) } : screen.getCursorScreenPoint();
    const d = screen.getDisplayNearestPoint(point);
    const b = popoverBounds(a, { width: POPOVER_WIDTH, height: this.height }, d.bounds, d.workArea);
    win.setBounds(b);
  }

  destroy(): void {
    this.destroyed = true;
    this.clearIdle();
    if (this.fallbackTimer) clearTimeout(this.fallbackTimer);
    this.fallbackTimer = null;
    this.pendingShow = false;
    if (this.win && !this.win.isDestroyed()) this.win.destroy();
    this.win = null;
  }
}
