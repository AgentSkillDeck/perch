/**
 * The popover's window exists only while it is in use (perf/REPORT.md "Opus pass", memory): created on the first
 * open, shown once the page has the state and has measured itself (no blank panel), kept warm after a close for
 * IDLE_DESTROY_MS, then destroyed with its renderer process.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { COLD_SHOW_FALLBACK_MS, IDLE_DESTROY_MS, Popover } from '../src/main/menu/popover-window.js';

const { FakeWindow, windows } = vi.hoisted(() => {
type Handler = (...a: unknown[]) => void;
  class FakeEmitter {
  private h = new Map<string, Handler[]>();
  on(ev: string, fn: Handler): this {
    (this.h.get(ev) ?? this.h.set(ev, []).get(ev)!).push(fn);
    return this;
  }
  emit(ev: string, ...a: unknown[]): void {
    for (const fn of this.h.get(ev) ?? []) fn(...a);
  }
}
  const windows: FakeWindow[] = [];
  class FakeWindow extends FakeEmitter {
  visible = false;
  destroyed = false;
  webContents = Object.assign(new FakeEmitter(), { sent: [] as unknown[][], send: (...a: unknown[]) => this.webContents.sent.push(a) });
  constructor(readonly opts: unknown) {
    super();
    windows.push(this);
  }
  setAlwaysOnTop(): void {}
  setVisibleOnAllWorkspaces(): void {}
  loadFile(): Promise<void> {
    return Promise.resolve();
  }
  isDestroyed(): boolean {
    return this.destroyed;
  }
  isVisible(): boolean {
    return this.visible;
  }
  show(): void {
    this.visible = true;
  }
  focus(): void {}
  hide(): void {
    this.visible = false;
  }
  setBounds(): void {}
  destroy(): void {
    this.destroyed = true;
    this.visible = false;
    this.emit('closed');
  }
}
  return { FakeWindow, windows };
});
vi.mock('electron', () => ({
  app: { isPackaged: true },
  BrowserWindow: FakeWindow,
  screen: {
    getCursorScreenPoint: () => ({ x: 10, y: 10 }),
    getDisplayNearestPoint: () => ({ bounds: { x: 0, y: 0, width: 1440, height: 900 }, workArea: { x: 0, y: 25, width: 1440, height: 875 } }),
  },
}));


function make(extra = {}) {
  return new Popover({ preloadPath: 'p.js', htmlPath: 'i.html', getState: () => ({ fake: true }) as never, ...extra });
}
const TRAY = { x: 1200, y: 0, width: 24, height: 24 };

describe('popover lifecycle', () => {
  beforeEach(() => {
    windows.length = 0;
    vi.useFakeTimers();
  });
  afterEach(() => vi.useRealTimers());

  it('no window until the first open', () => {
    const p = make();
    expect(p.alive).toBe(false);
    expect(windows.length).toBe(0);
  });

  it('a cold open shows only after the page has the state and measured itself', () => {
    const p = make();
    p.show(TRAY);
    expect(windows.length).toBe(1);
    const w = windows[0];
    expect(w.visible).toBe(false); // not before the page is loaded: no blank vibrancy panel
    w.webContents.emit('did-finish-load');
    expect(w.webContents.sent.length).toBe(1); // the state went out
    expect(w.visible).toBe(false);
    p.setHeight(420); // the page rendered the state and measured it
    expect(w.visible).toBe(true);
    expect(p.lastOpen?.cold).toBe(true);
  });

  it('a cold open shows after the fallback even when no height arrives', () => {
    const p = make();
    p.show(TRAY);
    windows[0].webContents.emit('did-finish-load');
    vi.advanceTimersByTime(COLD_SHOW_FALLBACK_MS + 1);
    expect(windows[0].visible).toBe(true);
  });

  it('closing keeps the window warm, then destroys it after the idle delay; reopening creates a fresh one', () => {
    const p = make();
    p.show(TRAY);
    windows[0].webContents.emit('did-finish-load');
    p.setHeight(400);
    p.hide();
    expect(windows[0].visible).toBe(false);
    vi.advanceTimersByTime(IDLE_DESTROY_MS - 1000);
    expect(p.alive).toBe(true);
    // a warm reopen is instant and cancels the destroy
    vi.advanceTimersByTime(500);
    p.show(TRAY);
    expect(windows.length).toBe(1);
    expect(windows[0].visible).toBe(true);
    expect(p.lastOpen?.cold).toBe(false);
    vi.advanceTimersByTime(IDLE_DESTROY_MS * 2);
    expect(p.alive).toBe(true); // open: never destroyed
    p.hide();
    vi.advanceTimersByTime(IDLE_DESTROY_MS + 1);
    expect(p.alive).toBe(false);
    expect(windows[0].destroyed).toBe(true);
    p.show(TRAY);
    expect(windows.length).toBe(2);
  });

  it('a close before a cold open finished never pops it up later', () => {
    const p = make();
    p.show(TRAY);
    p.hide();
    windows[0].webContents.emit('did-finish-load');
    vi.advanceTimersByTime(COLD_SHOW_FALLBACK_MS + 1);
    expect(windows[0].visible).toBe(false);
    vi.advanceTimersByTime(IDLE_DESTROY_MS + 1);
    expect(p.alive).toBe(false);
  });

  it('keepAlive (PERCH_POPOVER_PRECREATE=1) and pinned windows are never idle-destroyed', () => {
    for (const opts of [{ keepAlive: true }, { pinned: true }]) {
      const p = make(opts);
      p.create();
      windows.at(-1)!.webContents.emit('did-finish-load');
      p.show(TRAY);
      p.hide();
      vi.advanceTimersByTime(IDLE_DESTROY_MS * 3);
      expect(p.alive).toBe(true);
    }
  });

  it('push while closed sends nothing (a closed popover does no work)', () => {
    const p = make();
    p.show(TRAY);
    const w = windows[0];
    w.webContents.emit('did-finish-load');
    p.setHeight(400);
    p.hide();
    const n = w.webContents.sent.length;
    p.push();
    expect(w.webContents.sent.length).toBe(n);
  });

  it('hovering the tray icon pre-warms the window: the click then opens it warm; unused, it is destroyed later', () => {
    const p = make();
    p.prewarm();
    expect(p.alive).toBe(true);
    expect(windows[0].visible).toBe(false);
    windows[0].webContents.emit('did-finish-load');
    p.show(TRAY);
    expect(windows[0].visible).toBe(true);
    expect(p.lastOpen?.cold).toBe(false);
    p.hide();
    const q = make();
    q.prewarm();
    vi.advanceTimersByTime(IDLE_DESTROY_MS + 1);
    expect(q.alive).toBe(false);
  });
});
