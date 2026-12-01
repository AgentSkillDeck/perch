/**
 * The menu-bar popover (tray left-click on macOS and Windows). A frameless, rounded window, 340 px wide, created
 * hidden at startup so it opens at once. Vibrancy on macOS, acrylic on Windows 11, a solid page elsewhere. Closes
 * on blur and Esc. It never polls: main pushes a MenuState before it shows and on changes while it is visible.
 */
import { app, BrowserWindow, screen } from 'electron';
import { POPOVER_CH, POPOVER_WIDTH, clampPopoverHeight, popoverBounds, type Box, type MenuState } from '../../shared/popover.js';

/** A tray click within this long after a blur-hide is the same click that caused the blur: do not reopen. */
const REOPEN_GUARD_MS = 300;

export interface PopoverOptions {
  preloadPath: string;
  htmlPath: string;
  getState(): MenuState;
  /** PERCH_SHOW_POPOVER=1 (screenshots, probes): stays open on blur */
  pinned?: boolean;
}

export class Popover {
  private win: BrowserWindow | null = null;
  private height = 480;
  private hiddenAt = 0;
  private anchor: Box | null = null;
  private destroyed = false;

  constructor(private readonly opts: PopoverOptions) {}

  /** Pre-create the hidden window (call once the app is ready). */
  create(): void {
    if (this.destroyed || (this.win && !this.win.isDestroyed())) return;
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
      this.win = null;
    });
    // a push that raced the page load is lost: send the state again once the page is there (only if open)
    win.webContents.on('did-finish-load', () => this.push());
    void win.loadFile(this.opts.htmlPath);
    this.win = win;
  }

  get webContents(): Electron.WebContents | null {
    return this.win && !this.win.isDestroyed() ? this.win.webContents : null;
  }

  isVisible(): boolean {
    return !!this.win && !this.win.isDestroyed() && this.win.isVisible();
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
    if (!this.win || this.win.isDestroyed()) this.create();
    const win = this.win;
    if (!win) return;
    this.anchor = trayBounds;
    this.push(true);
    this.place();
    win.show();
    win.focus();
  }

  hide(): void {
    if (!this.win || this.win.isDestroyed() || !this.win.isVisible()) return;
    this.hiddenAt = Date.now();
    this.win.hide();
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
    if (h === null || h === this.height) return;
    this.height = h;
    if (this.isVisible()) this.place();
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
    if (this.win && !this.win.isDestroyed()) this.win.destroy();
    this.win = null;
  }
}
