/**
 * The streamer window ("Perch for OBS", docs/STREAMING.md): an ordinary window OBS or Streamlabs can add as a
 * Window Capture. It loads the overlay renderer as a view only. The lead pet's snapshots, config, tricks and lines
 * are mirrored in (OverlayManager.setMirror), mapped into the window by src/shared/stream/view.ts. Nothing it sends
 * back is heard: main's overlay IPC answers only the real overlays' web contents (ipc.ts displayOf).
 */

import { app, BrowserWindow } from 'electron';
import type { OverlayMirror } from '../overlay-manager.js';
import type { OverlayInit, PetSnapshot, Rect, RuntimeConfig, SayMessage, TrickMessage } from '../../shared/ipc.js';
import type { DisplayInfo } from '../../shared/state-machine.js';
import type { GuestsMessage } from '../../shared/stream/guests.js';
import { CHROMA_GREEN, STREAM_WINDOW_DEFAULT, STREAM_WINDOW_MIN, streamPlacement, streamX, type StreamBackground } from '../../shared/stream/view.js';

/** The virtual display id the stream renderer lays out on (no real display has it). */
export const STREAM_DISPLAY_ID = -42;
export const STREAM_WINDOW_TITLE = 'Perch for OBS';

export interface StreamWindowDeps {
  preloadPath: string;
  htmlPath: string;
  demo: boolean;
  background: StreamBackground;
  getConfig(): RuntimeConfig;
  getSnapshot(): PetSnapshot;
  displays(): DisplayInfo[];
  /** the guest pets in the window now (re-sent whenever the page re-inits: a resize, a reload) */
  getGuests?(): GuestsMessage;
  /** the user closed the window (its close button): streamer mode goes off */
  onUserClose(): void;
}

/** Messages for the lead's overlay that the stream view shows too. Sounds, the mic and the chat field stay home. */
const MIRRORED_CHANNELS = new Set(['overlay:say', 'overlay:tint']);

export class StreamWindow implements OverlayMirror {
  private win: BrowserWindow | null = null;
  private ready = false;
  private closingOurselves = false;
  private resizeTimer: NodeJS.Timeout | null = null;
  private lastSnap: PetSnapshot | null = null;

  constructor(private readonly deps: StreamWindowDeps) {}

  get background(): StreamBackground {
    return this.deps.background;
  }

  get window(): BrowserWindow | null {
    return this.win && !this.win.isDestroyed() ? this.win : null;
  }

  open(): void {
    if (this.window) {
      this.win!.show();
      return;
    }
    const transparent = this.deps.background === 'transparent';
    const win = new BrowserWindow({
      width: STREAM_WINDOW_DEFAULT.width,
      height: STREAM_WINDOW_DEFAULT.height,
      minWidth: STREAM_WINDOW_MIN.width,
      minHeight: STREAM_WINDOW_MIN.height,
      useContentSize: true,
      title: STREAM_WINDOW_TITLE,
      // green: an ordinary titled window, easy to find in OBS's window list; transparent: frameless, dragged anywhere
      frame: !transparent,
      transparent,
      hasShadow: !transparent,
      backgroundColor: transparent ? '#00000000' : CHROMA_GREEN,
      resizable: true,
      maximizable: false,
      fullscreenable: false,
      show: false,
      webPreferences: {
        preload: this.deps.preloadPath,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        spellcheck: false,
        devTools: !app.isPackaged,
        // keep drawing while other windows cover it: OBS captures it from behind them
        backgroundThrottling: false,
      },
    });
    win.setMenu(null);
    this.win = win;
    this.ready = false;
    win.on('page-title-updated', (e) => e.preventDefault()); // the overlay page's <title> must not rename it
    win.webContents.on('did-finish-load', () => {
      if (this.win !== win) return;
      this.ready = true;
      this.sendInit();
    });
    win.webContents.on('render-process-gone', (_e, d) => {
      console.error('[perch stream] renderer gone:', d.reason);
      if (this.win === win && !win.isDestroyed()) win.webContents.reload();
    });
    win.on('resize', () => {
      if (this.resizeTimer) clearTimeout(this.resizeTimer);
      this.resizeTimer = setTimeout(() => {
        this.resizeTimer = null;
        if (this.win === win && this.ready) this.sendInit();
      }, 80);
    });
    win.on('close', () => {
      if (!this.closingOurselves && this.win === win) this.deps.onUserClose();
    });
    win.on('closed', () => {
      if (this.win === win) {
        this.win = null;
        this.ready = false;
      }
    });
    void win.loadFile(this.deps.htmlPath);
    // shown at once (without taking focus), not on did-finish-load: a never-shown window may not finish its first
    // load at all on macOS, and the solid background makes an early show look fine
    win.showInactive();
  }

  close(): void {
    if (this.resizeTimer) clearTimeout(this.resizeTimer);
    this.resizeTimer = null;
    const w = this.window;
    this.win = null;
    this.ready = false;
    if (!w) return;
    this.closingOurselves = true;
    w.close();
    this.closingOurselves = false;
  }

  // ---- OverlayMirror ----

  pet(snap: PetSnapshot): void {
    this.lastSnap = snap;
    const w = this.live();
    if (w) w.webContents.send('overlay:pet', this.mapPet(snap), this.frame());
  }

  config(cfg: RuntimeConfig): void {
    const w = this.live();
    if (w) w.webContents.send('overlay:config', this.mapConfig(cfg));
  }

  trick(msg: TrickMessage): void {
    const w = this.live();
    if (!w) return;
    const out = msg.dropX !== undefined ? { ...msg, dropX: this.mapX(msg.dropX) } : msg;
    w.webContents.send('overlay:trick', out);
  }

  send(channel: string, ...args: unknown[]): void {
    if (!MIRRORED_CHANNELS.has(channel)) return;
    if (channel === 'overlay:say') {
      const msg = args[0] as SayMessage | undefined;
      // the lead's lines only; the help panel (a distress reply) stays on the desktop, never on stream
      if (!msg || msg.petId || msg.help) return;
    }
    const w = this.live();
    if (w) w.webContents.send(channel, ...args);
  }

  clear(): void {
    const w = this.live();
    if (w) w.webContents.send('overlay:clear-effects');
  }

  // ---- guest pets (src/shared/stream/guests.ts): this window only, never the desktop overlays ----

  guests(msg: GuestsMessage): void {
    const w = this.live();
    if (w) w.webContents.send('overlay:guests', msg);
  }

  // ---- mapping ----

  private live(): BrowserWindow | null {
    const w = this.window;
    return w && this.ready ? w : null;
  }

  private view(): { width: number; height: number } {
    const w = this.window;
    if (!w) return { ...STREAM_WINDOW_DEFAULT };
    const [width, height] = w.getContentSize();
    return { width: Math.max(1, width), height: Math.max(1, height) };
  }

  private frame(): Rect {
    const v = this.view();
    return { x: 0, y: 0, width: v.width, height: v.height };
  }

  private workAreaFor(displayId: number): Rect | null {
    return this.deps.displays().find((d) => d.id === displayId)?.workArea ?? null;
  }

  private mapX(globalX: number): number {
    const snap = this.lastSnap ?? this.deps.getSnapshot();
    return streamX(globalX, snap.width, this.workAreaFor(snap.displayId), this.view());
  }

  private mapPet(snap: PetSnapshot): PetSnapshot {
    const p = streamPlacement({ x: snap.x, y: snap.y, width: snap.width, height: snap.height, workArea: this.workAreaFor(snap.displayId), view: this.view() });
    // never the recording dot (a privacy light, not for an audience) and never hidden by shy: streamer mode overrides it
    const out: PetSnapshot = { ...snap, x: p.x, y: p.y, displayId: STREAM_DISPLAY_ID, visible: !snap.paused };
    delete out.recording;
    delete out.z;
    return out;
  }

  /** No sounds (OBS already captures the desktop's), no speech, no mic, and only the lead pet. */
  private mapConfig(cfg: RuntimeConfig): RuntimeConfig {
    return { ...cfg, settings: { ...cfg.settings, sounds: false, voiceMode: 'off', micEnabled: false }, companions: [] };
  }

  private sendInit(): void {
    const w = this.live();
    if (!w) return;
    const frame = this.frame();
    const init: OverlayInit = {
      displayId: STREAM_DISPLAY_ID,
      bounds: { ...frame },
      workArea: { ...frame },
      scaleFactor: 1,
      platform: process.platform,
      demo: this.deps.demo,
      frame,
      stream: { background: this.deps.background },
      debug: process.env.PERCH_DEBUG === '1' || undefined,
    };
    const snap = this.lastSnap ?? this.deps.getSnapshot();
    w.webContents.send('overlay:init', init, this.mapConfig(this.deps.getConfig()), this.mapPet(snap));
    // after the init: the page lays guests out on the size it was just given; `instant` so a resize replays no exits
    const guests = this.deps.getGuests?.();
    if (guests) w.webContents.send('overlay:guests', { ...guests, instant: true });
  }
}
