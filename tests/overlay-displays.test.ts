/**
 * OverlayManager with Electron's `screen` mocked: several displays at mixed scale factors, displays coming and
 * going while running, Den › On screen filtering what the pets see, and a drag carried to another screen keeping
 * the window that holds the pointer. Real monitors are not needed (and not available in CI).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => {
  const state = {
    displays: [] as { id: number; label: string; bounds: Rect; workArea: Rect; scaleFactor: number }[],
    primary: 1,
    handlers: {} as Record<string, (() => void)[]>,
  };
  type Rect = { x: number; y: number; width: number; height: number };
  class FakeWin {
    static all: FakeWin[] = [];
    destroyed = false;
    shown = false;
    bounds: Rect;
    setBoundsCalls: Rect[] = [];
    sent: unknown[][] = [];
    handlers: Record<string, (...a: unknown[]) => void> = {};
    webContents = {
      id: Math.random(),
      send: (...a: unknown[]) => this.sent.push(a),
      on: (ev: string, cb: (...a: unknown[]) => void) => {
        this.handlers[ev] = cb;
      },
      reload() {},
    };
    constructor(o: Rect) {
      this.bounds = { x: o.x, y: o.y, width: o.width, height: o.height };
      FakeWin.all.push(this);
    }
    isDestroyed = () => this.destroyed;
    setMenu() {}
    setAlwaysOnTop() {}
    setVisibleOnAllWorkspaces() {}
    setHiddenInMissionControl() {}
    setIgnoreMouseEvents() {}
    setShape() {}
    setFocusable() {}
    blur() {}
    isFocused = () => false;
    setBounds(b: Rect) {
      this.bounds = b;
      this.setBoundsCalls.push(b);
    }
    getBounds = () => this.bounds;
    showInactive() {
      this.shown = true;
    }
    hide() {
      this.shown = false;
    }
    on() {}
    loadFile() {
      return Promise.resolve();
    }
    destroy() {
      this.destroyed = true;
    }
  }
  return { state, FakeWin };
});

vi.mock('electron', () => ({
  app: { isPackaged: false, focus: () => undefined, on: () => undefined },
  BrowserWindow: h.FakeWin,
  nativeTheme: { on: () => undefined, shouldUseDarkColors: false, themeSource: 'system' },
  screen: {
    on: (ev: string, cb: () => void) => {
      (h.state.handlers[ev] ??= []).push(cb);
    },
    getAllDisplays: () => h.state.displays,
    getPrimaryDisplay: () => h.state.displays.find((d) => d.id === h.state.primary) ?? h.state.displays[0],
    getCursorScreenPoint: () => ({ x: 5000, y: 5000 }),
  },
}));

const r = (x: number, y: number, width: number, height: number) => ({ x, y, width, height });
const LEFT = { id: 7, label: 'DELL P2419H', bounds: r(-1920, -124, 1920, 1080), workArea: r(-1920, -124, 1920, 1080), scaleFactor: 1 };
const MAIN = { id: 1, label: 'Built-in Retina Display', bounds: r(0, 0, 1470, 956), workArea: r(0, 33, 1470, 853), scaleFactor: 2 };
const RIGHT = { id: 9, label: 'LG HDR 4K', bounds: r(1470, -484, 2560, 1440), workArea: r(1470, -484, 2560, 1440), scaleFactor: 1.5 };

type Choice = 'all' | 'main' | { id: number; label: string };

describe('OverlayManager across displays (mocked screen)', () => {
  let pet = { x: 700, y: 886, width: 64, height: 64, visible: true, paused: false, mode: 'idle', anim: 'idle' };
  let choice: Choice = 'all';
  let changed = 0;

  beforeEach(() => {
    vi.useFakeTimers();
    h.FakeWin.all = [];
    h.state.handlers = {};
    h.state.displays = [MAIN, LEFT, RIGHT];
    h.state.primary = 1;
    pet = { x: 700, y: 886, width: 64, height: 64, visible: true, paused: false, mode: 'idle', anim: 'idle' };
    choice = 'all';
    changed = 0;
  });
  afterEach(() => vi.useRealTimers());

  async function setup() {
    const { OverlayManager } = await import('../src/main/overlay-manager.js');
    const om = new OverlayManager({
      preloadPath: '',
      htmlPath: '',
      demo: false,
      getConfig: () => ({ settings: { showOverFullscreen: true } }) as never,
      getSnapshot: () => pet as never,
      getPetGlobalRect: () => null,
      onDisplaysChanged: () => void changed++,
      getScreenChoice: () => choice,
    });
    om.sync();
    for (const w of h.FakeWin.all) w.handlers['did-finish-load']();
    const winOn = (id: number) => h.FakeWin.all.find((w) => !w.destroyed && w.sent.some((m) => m[0] === 'overlay:init' && (m[1] as { displayId: number }).displayId === id))!;
    return { om, winOn };
  }
  const emit = (ev: string) => h.state.handlers[ev]?.forEach((f) => f());

  it('one display-sized overlay per screen, each told its own scale factor', async () => {
    const { om, winOn } = await setup();
    expect(h.FakeWin.all).toHaveLength(3);
    for (const d of [MAIN, LEFT, RIGHT]) {
      const w = winOn(d.id);
      const init = w.sent.find((m) => m[0] === 'overlay:init')![1] as { bounds: unknown; scaleFactor: number };
      expect(init.bounds).toEqual(d.bounds);
      expect(init.scaleFactor).toBe(d.scaleFactor);
    }
    // only the screen the pet is on is shown; the others cost nothing
    expect([winOn(1).shown, winOn(7).shown, winOn(9).shown]).toEqual([true, false, false]);
    om.destroy();
  });

  it('the pets see only the screens chosen in the Den; the windows still cover every screen', async () => {
    const { om } = await setup();
    expect(om.displays().map((d) => d.id)).toEqual([1, 7, 9]);
    choice = 'main';
    expect(om.displays().map((d) => d.id)).toEqual([1]);
    choice = { id: 9, label: 'LG HDR 4K' };
    expect(om.displays().map((d) => d.id)).toEqual([9]);
    expect(om.displays()[0].scaleFactor).toBe(1.5);
    h.state.displays = [MAIN, LEFT]; // unplugged: the main screen until it is back
    expect(om.displays().map((d) => d.id)).toEqual([1]);
    expect(om.screenOptions().map((o) => o.label)).toEqual(['Built-in Retina Display', 'DELL P2419H']);
    om.destroy();
  });

  it('a screen unplugged while running: its window goes, the rest are re-placed, the controller hears once (debounced)', async () => {
    const { om, winOn } = await setup();
    const right = winOn(9);
    h.state.displays = [MAIN, LEFT];
    emit('display-removed');
    emit('display-metrics-changed'); // macOS sends a burst
    expect(changed).toBe(0);
    vi.advanceTimersByTime(300);
    expect(changed).toBe(1);
    expect(right.destroyed).toBe(true);
    expect(h.FakeWin.all.filter((w) => !w.destroyed)).toHaveLength(2);
    om.destroy();
  });

  it('a screen plugged in while running gets its own overlay', async () => {
    h.state.displays = [MAIN];
    const { om } = await setup();
    expect(h.FakeWin.all).toHaveLength(1);
    h.state.displays = [MAIN, RIGHT];
    emit('display-added');
    vi.advanceTimersByTime(300);
    expect(h.FakeWin.all.filter((w) => !w.destroyed)).toHaveLength(2);
    expect(h.FakeWin.all[1].bounds).toEqual(RIGHT.bounds);
    om.destroy();
  });

  it('a scale change (HiDPI on or off) re-sends the overlay its new scale factor, so the canvas follows', async () => {
    const { om, winOn } = await setup();
    const left = winOn(7);
    left.sent = [];
    h.state.displays = [MAIN, { ...LEFT, bounds: r(-1280, 236, 1280, 720), workArea: r(-1280, 236, 1280, 720), scaleFactor: 1.5 }, RIGHT];
    emit('display-metrics-changed');
    vi.advanceTimersByTime(300);
    const init = left.sent.find((m) => m[0] === 'overlay:init')![1] as { scaleFactor: number; bounds: unknown };
    expect(init.scaleFactor).toBe(1.5);
    expect(init.bounds).toEqual(r(-1280, 236, 1280, 720));
    om.destroy();
  });

  it('a drag carried onto another screen keeps the window it started in until the drop', async () => {
    const { om, winOn } = await setup();
    const main = winOn(1);
    const right = winOn(9);
    expect(main.shown).toBe(true);
    // picked up and carried well onto the right screen
    pet = { ...pet, mode: 'drag', x: 2600, y: 300 };
    om.broadcastPet(pet as never);
    expect(right.shown).toBe(true);
    expect(main.shown).toBe(true); // still holds the pointer
    // dropped: the main screen's window has nothing to show any more
    pet = { ...pet, mode: 'fall' };
    om.broadcastPet(pet as never);
    expect(main.shown).toBe(false);
    expect(right.shown).toBe(true);
    om.destroy();
  });

  it('the same for a second household pet carried across', async () => {
    const { om, winOn } = await setup();
    const main = winOn(1);
    // the lead is asleep on the left screen; a companion sits on the main one
    pet = { ...pet, x: -900, y: 956 };
    om.broadcastPet(pet as never);
    const buddy = { ...pet, petId: 'p2', x: 700, y: 886, mode: 'idle' };
    om.broadcastPet(buddy as never);
    expect(main.shown).toBe(true);
    om.broadcastPet({ ...buddy, mode: 'drag', x: 2600, y: 300 } as never);
    expect(main.shown).toBe(true);
    expect(winOn(9).shown).toBe(true);
    om.broadcastPet({ ...buddy, mode: 'fall', x: 2600, y: 300 } as never);
    expect(main.shown).toBe(false);
    om.destroy();
  });

  it('an overlay that was hidden is not woken by someone else’s drag', async () => {
    const { om, winOn } = await setup();
    pet = { ...pet, mode: 'drag', x: 800, y: 500 };
    om.broadcastPet(pet as never);
    expect(winOn(7).shown).toBe(false);
    om.destroy();
  });
});
