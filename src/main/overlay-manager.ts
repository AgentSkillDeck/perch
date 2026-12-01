import { yieldForDialog } from './dialog-yield.js';
import { app, BrowserWindow, nativeTheme, screen, type Display } from 'electron';
import type { OverlayInit, PetSnapshot, Rect, RuntimeConfig, ShapeMessage, TrickMessage } from '../shared/ipc.js';
import type { DisplayInfo } from '../shared/state-machine.js';
import { overlayFrame, type Extents } from './overlay-frame.js';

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
  /** an overlay renderer died more than CRASH_LIMIT times within CRASH_WINDOW_MS (review L9) */
  onRepeatedCrash?(): void;
}

export const CRASH_LIMIT = 3;
export const CRASH_WINDOW_MS = 60_000;

export function toDisplayInfo(d: Display): DisplayInfo {
  return { id: d.id, bounds: { ...d.bounds }, workArea: { ...d.workArea } };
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
  private destroyed = false;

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

  displays(): DisplayInfo[] {
    return screen.getAllDisplays().map(toDisplayInfo);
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
        const frame = this.place(o);
        if (o.ready) o.win.webContents.send('overlay:init', { ...this.initFor(d), frame: frame ?? undefined }, this.config(), this.deps.getSnapshot());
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
    win.setAlwaysOnTop(true, 'screen-saver');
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
    };
    this.overlays.set(d.id, overlay);

    if (process.platform === 'linux') {
      win.setShape([{ x: 0, y: 0, width: 1, height: 1 }]);
    } else {
      win.setIgnoreMouseEvents(true, { forward: true });
    }

    win.webContents.on('did-finish-load', () => {
      overlay.ready = true;
      overlay.frame = null;
      overlay.shown = false;
      // a reload after a crash starts with a hidden window; place() shows it at the pet once there is something to show
      const frame = this.place(overlay);
      win.webContents.send('overlay:init', { ...this.initFor(overlay.display), frame: frame ?? undefined }, this.config(), this.deps.getSnapshot());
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

  /** Which overlay (by display id) owns a webContents id. */
  displayIdFor(webContentsId: number): number | null {
    for (const [id, o] of this.overlays) if (o.win.webContents.id === webContentsId) return id;
    return null;
  }

  broadcastPet(pet: PetSnapshot): void {
    this.lastPet = pet;
    for (const o of this.overlays.values()) {
      if (!o.ready || o.win.isDestroyed()) continue;
      // move the window first, then send the pet with the frame it now has: the renderer lays out for both at once
      const frame = this.place(o);
      o.win.webContents.send('overlay:pet', pet, frame);
    }
  }

  private lastPet: PetSnapshot | null = null;

  /**
   * Show or hide one overlay for the current pet (src/main/overlay-frame.ts): the whole display while there is
   * something to draw on it, hidden otherwise (shy, paused, the pet is on another screen); with PERCH_OVERLAY_COMPACT=1
   * a pet-sized window that follows the pet. Returns the window rect, display-local (null = hidden).
   */
  private place(o: Overlay): Rect | null {
    if (o.win.isDestroyed()) return null;
    const pet = this.lastPet ?? this.deps.getSnapshot();
    const b = o.display.bounds;
    const f = overlayFrame({
      pet: { x: pet.x, y: pet.y, width: pet.width, height: pet.height, visible: pet.visible, paused: pet.paused },
      display: b,
      full: o.effectsActive,
      compact: process.env.PERCH_OVERLAY_COMPACT === '1',
      extents: o.extents,
    });
    if (!f || !o.ready) {
      if (o.shown) {
        o.win.hide(); // not composited at all; the renderer's document.hidden stops its loop
        o.shown = false;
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
    const config = this.config(base);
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
    const o = this.overlays.get(displayId);
    if (o && o.ready && !o.win.isDestroyed()) o.win.webContents.send('overlay:trick', msg);
  }

  /** Send any message to the overlay that owns the pet's display. */
  sendToPetDisplay(displayId: number, channel: string, ...args: unknown[]): void {
    const o = this.overlays.get(displayId);
    if (o && o.ready && !o.win.isDestroyed()) o.win.webContents.send(channel, ...args);
  }

  clearEffects(): void {
    for (const o of this.overlays.values()) if (o.ready && !o.win.isDestroyed()) o.win.webContents.send('overlay:clear-effects');
  }

  /**
   * Run a native dialog with every overlay out of its way (src/main/dialog-yield.ts): click-through, below modal
   * panels, compose closed, app focused; restored afterwards and the renderer re-runs its hit test.
   */
  yieldForDialog<T>(fn: () => Promise<T> | T): Promise<T> {
    const live = () => [...this.overlays.values()].filter((o) => !o.win.isDestroyed());
    return yieldForDialog(() => live().map((o) => o.win), fn, {
      before: () => {
        for (const o of live()) {
          o.interactive = false;
          if (o.ready) o.win.webContents.send('overlay:dialog', true);
        }
      },
      focusApp: () => {
        if (process.platform === 'darwin') app.focus({ steal: true });
      },
      after: () => {
        for (const o of live()) {
          o.interactive = false;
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
    if (o.interactive === interactive) return;
    o.interactive = interactive;
    if (interactive) o.win.setIgnoreMouseEvents(false);
    else o.win.setIgnoreMouseEvents(true, { forward: true });
  }

  /** linux: renderer reports the rects that should be drawable + clickable. */
  setShape(displayId: number, shape: ShapeMessage): void {
    const o = this.overlays.get(displayId);
    if (!o || o.win.isDestroyed() || process.platform !== 'linux') return;
    o.shape = shape;
    this.applyLinuxShape(o);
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

  destroy(): void {
    this.destroyed = true;
    if (this.linuxPoll) clearInterval(this.linuxPoll);
    for (const o of this.overlays.values()) if (!o.win.isDestroyed()) o.win.destroy();
    this.overlays.clear();
  }
}
