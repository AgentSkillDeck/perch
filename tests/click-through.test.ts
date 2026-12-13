/**
 * Beta.1 bug: "sometimes the cursor is not working while the message input is open". The compose made the overlay
 * take mouse input for its whole display, so every click on that screen landed on an invisible window.
 */
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEAF_PROBE_MS, QUIET_HEARD_LOG_MS, QUIET_PROBE_MS, QUIET_REBUILD_GAP_MS, REARM_FORWARDING_MS } from '../src/main/overlay-manager.js';
import { buildReport, issueLink, MAX_ISSUE_URL } from '../src/shared/bug-report.js';
import { AX_WATCH_MS, axWatchStrikes, DEAF_STRIKES, deafStep, petCores, visitStep, NEW_VISIT, DEAF_STRIKE_WINDOW_MS, STRIKE_DWELL_MS, healStep, shouldRelaunchForDeafness, DEAF_RELAUNCH_MIN_GAP_MS, DEAF_GAP_MS, DEAF_MS, DEAF_REBUILD_COOLDOWN_MS, HEAL_DWELL_MS, holdStep, MAX_HOLD_MS, pointInRegions, quietStep, QUIET_MIN_MOVES, QUIET_MS, QUIET_PROBE_GAP_MS, regionsToGlobal, watchdogStep, WATCHDOG_GRACE_MS } from '../src/main/click-through.js';

describe('click-through watchdog (pure)', () => {
  const regions = [{ x: 100, y: 100, width: 50, height: 40 }];

  it('maps window-local rects to global through the frame and a negative display origin', () => {
    expect(regionsToGlobal(regions, { x: 10, y: 20, width: 500, height: 500 }, { x: -1920, y: -124 })).toEqual([{ x: -1810, y: -4, width: 50, height: 40 }]);
    expect(pointInRegions({ x: -1800, y: 40 }, regionsToGlobal(regions, null, { x: -1920, y: -124 }))).toBe(false);
    expect(pointInRegions({ x: -1800, y: 0 }, regionsToGlobal(regions, null, { x: -1920, y: -124 }))).toBe(true);
  });

  it('forces click-through only after the cursor has been outside every region for more than the grace period', () => {
    const base = { interactive: true, cursor: { x: 900, y: 900 }, regions, pointerHeld: false };
    let r = watchdogStep({ ...base, now: 1000, outsideSince: null });
    expect(r).toEqual({ outsideSince: 1000, force: false });
    r = watchdogStep({ ...base, now: 1000 + WATCHDOG_GRACE_MS, outsideSince: r.outsideSince });
    expect(r.force).toBe(false);
    r = watchdogStep({ ...base, now: 1001 + WATCHDOG_GRACE_MS, outsideSince: r.outsideSince });
    expect(r).toEqual({ outsideSince: null, force: true });
  });

  it('re-entering a region (with padding) resets the clock; a held pointer (drag, squish) or a non-interactive window never trips it', () => {
    const base = { interactive: true, regions, pointerHeld: false, outsideSince: 0 };
    expect(watchdogStep({ ...base, now: 5000, cursor: { x: 155, y: 145 } })).toEqual({ outsideSince: null, force: false });
    expect(watchdogStep({ ...base, now: 5000, cursor: { x: 900, y: 900 }, pointerHeld: true }).force).toBe(false);
    expect(watchdogStep({ ...base, now: 5000, cursor: { x: 900, y: 900 }, interactive: false }).force).toBe(false);
    expect(watchdogStep({ ...base, now: 5000, cursor: { x: 900, y: 900 }, regions: [] }).force).toBe(true);
  });
});

describe('renderer: the compose never makes the whole display interactive', () => {
  const src = readFileSync(join(process.cwd(), 'src/renderer/overlay/main.ts'), 'utf8');
  const fn = (name: string) => {
    const i = src.indexOf(`function ${name}(`);
    return src.slice(i, src.indexOf('\n}\n', i));
  };

  it('the hover test asks for clicks only over a hit region (no `|| chatOpen`)', () => {
    expect(fn('updateHover')).toMatch(/setInteractive\(hit !== null\);/);
    expect(src).not.toMatch(/setInteractive\(hit !== null \|\| chatOpen\)/);
  });

  it('opening the compose or the help panel re-runs the hit test instead of forcing interactive', () => {
    expect(fn('openChat')).not.toMatch(/setInteractive\(true\)/);
    expect(fn('openChat')).toMatch(/updateHover\(lastPointer\.x, lastPointer\.y\)/);
    expect(fn('showHelp')).not.toMatch(/setInteractive\(true\)/);
    expect(src).not.toMatch(/setInteractive\(true\)/);
  });

  it('closing tells main (focus back, click-through) and a blur (a click in another app) closes the compose', () => {
    expect(fn('closeChat')).toMatch(/perch\.setCompose\(false, false\)/);
    expect(src).toMatch(/window\.addEventListener\('blur', \(\) => \{\n  if \(!chatOpen[^]*?closeChat\(\);/);
    expect(src).toMatch(/perch\.onForceIgnore\(\(\) => \{\n  interactive = false;/);
  });

  it('hit regions reach main: always on macOS (the pointer rescue), on Windows while interactive (the watchdog map)', () => {
    expect(fn('scheduleShape')).toMatch(/if \(init\?\.platform === 'win32' && !interactive\) return;/);
    expect(fn('scheduleShape')).toMatch(/perch\.setShape\(\{ full: false, rects, hits \}\)/);
  });
});

// ---- OverlayManager with a fake electron ------------------------------------------------------------------------

const h = vi.hoisted(() => {
  const state = { cursor: { x: 5000, y: 5000 }, displays: [] as unknown[], ax: false, logs: '' };
  class FakeWin {
    static all: FakeWin[] = [];
    ignore = true;
    forward = true;
    focusable = false;
    focused = false;
    level = 'screen-saver';
    destroyed = false;
    bounds = { x: 0, y: 0, width: 0, height: 0 };
    sent: unknown[][] = [];
    handlers: Record<string, (...a: unknown[]) => void> = {};
    webContents = {
      id: Math.random(),
      send: (...a: unknown[]) => this.sent.push(a),
      on: (ev: string, cb: (...a: unknown[]) => void) => {
        this.handlers[ev] = cb;
      },
      reload() {},
      openDevTools() {},
      sendInputEvent: (e: unknown) => this.sent.push(['input', e]),
      getOSProcessId: () => 4242,
    };
    constructor(o: { x: number; y: number; width: number; height: number }) {
      this.bounds = { x: o.x, y: o.y, width: o.width, height: o.height };
      FakeWin.all.push(this);
    }
    isDestroyed = () => this.destroyed;
    setMenu() {}
    setAlwaysOnTop(f: boolean, l?: string) {
      this.level = f ? (l ?? 'floating') : 'normal';
    }
    isAlwaysOnTop = () => this.level !== 'normal';
    setVisibleOnAllWorkspaces() {}
    setHiddenInMissionControl() {}
    setIgnoreMouseEvents(i: boolean, o?: { forward?: boolean }) {
      this.ignore = i;
      this.forward = !!o?.forward;
    }
    setShape() {}
    setFocusable(f: boolean) {
      this.focusable = f;
    }
    focus() {
      if (this.focusable) this.focused = true;
    }
    blur() {
      this.focused = false;
    }
    isFocused = () => this.focused;
    setBounds(b: { x: number; y: number; width: number; height: number }) {
      this.bounds = b;
    }
    getBounds = () => this.bounds;
    showInactive() {}
    hide() {}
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
  app: { isPackaged: false, focus: () => undefined, getVersion: () => '9.9.9', getPath: () => h.state.logs, isAccessibilitySupportEnabled: () => h.state.ax },
  BrowserWindow: h.FakeWin,
  nativeTheme: { on: () => undefined, shouldUseDarkColors: false, themeSource: 'system' },
  screen: {
    on: () => undefined,
    getAllDisplays: () => h.state.displays,
    getCursorScreenPoint: () => h.state.cursor,
  },
}));

describe.skipIf(process.platform === 'linux')('OverlayManager click-through (mac/win)', () => {
  const MAIN = { id: 1, bounds: { x: 0, y: 0, width: 1470, height: 956 }, workArea: { x: 0, y: 33, width: 1470, height: 853 }, scaleFactor: 2 };
  const pet = { x: 700, y: 886, width: 64, height: 64, visible: true, paused: false, mode: 'idle', anim: 'idle' };

  beforeEach(() => {
    vi.useFakeTimers();
    h.FakeWin.all = [];
    h.state.displays = [MAIN];
    h.state.cursor = { x: 5000, y: 5000 };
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
      getPetGlobalRect: () => ({ x: pet.x - 32, y: pet.y - 64, width: 64, height: 64 }),
      onDisplaysChanged: () => undefined,
    });
    om.sync();
    const win = h.FakeWin.all[0];
    win.handlers['did-finish-load']();
    return { om, win };
  }

  it('the watchdog forces click-through (and tells the renderer) once the cursor is away for > 1 s', async () => {
    const { om, win } = await setup();
    om.setShape(1, { full: false, rects: [{ x: 600, y: 780, width: 240, height: 40 }] }); // the compose, window-local
    om.setInteractive(1, true);
    expect(win.ignore).toBe(false);
    h.state.cursor = { x: 710, y: 800 }; // over the compose
    vi.advanceTimersByTime(3000);
    expect(om.isInteractive(1)).toBe(true);
    h.state.cursor = { x: 100, y: 100 }; // away, and the renderer missed the leave
    vi.advanceTimersByTime(800);
    expect(om.isInteractive(1)).toBe(true);
    vi.advanceTimersByTime(600);
    expect(om.isInteractive(1)).toBe(false);
    expect([win.ignore, win.forward]).toEqual([true, true]);
    expect(win.sent.some((m) => m[0] === 'overlay:force-ignore')).toBe(true);
    om.destroy();
  });

  it('keyboard compose makes the window focusable and key; closing it gives focus back and is click-through away from the pet', async () => {
    const { om, win } = await setup();
    om.setCompose(1, true, true);
    expect([win.focusable, win.focused]).toEqual([true, true]);
    om.setInteractive(1, true);
    om.setCompose(1, false, false); // Escape / send-and-close / blur
    expect([win.focusable, win.focused]).toEqual([false, false]);
    expect(om.isInteractive(1)).toBe(false);
    expect(win.ignore).toBe(true);
    om.destroy();
  });

  it('a voice-only compose never takes focus', async () => {
    const { om, win } = await setup();
    om.setCompose(1, true, false);
    expect([win.focusable, win.focused]).toEqual([false, false]);
    om.destroy();
  });

  it('an overlay hidden while it took clicks comes back click-through (paused, shy, the pet on another screen)', async () => {
    const { om, win } = await setup();
    om.setInteractive(1, true);
    om.broadcastPet({ ...pet, paused: true } as never);
    expect(om.isInteractive(1)).toBe(false);
    expect([win.ignore, win.forward]).toEqual([true, true]);
    expect(win.sent.some((m) => m[0] === 'overlay:force-ignore')).toBe(true);
    om.destroy();
  });

  it('a display change resets interactivity', async () => {
    const { om, win } = await setup();
    om.setInteractive(1, true);
    h.state.displays = [{ ...MAIN, workArea: { ...MAIN.workArea, height: 923 } }];
    om.sync();
    expect(om.isInteractive(1)).toBe(false);
    expect(win.ignore).toBe(true);
    om.destroy();
  });

  it('while a native dialog is up a late set-interactive is refused, the compose loses focus, and afterwards it stays click-through', async () => {
    const { om, win } = await setup();
    om.setCompose(1, true, true);
    om.setInteractive(1, true);
    let during: unknown = null;
    await om.yieldForDialog(async () => {
      om.setInteractive(1, true); // queued before the dialog opened
      during = { interactive: om.isInteractive(1), ignore: win.ignore, forward: win.forward, focused: win.focused, focusable: win.focusable };
    });
    // no forwarding during the dialog (the renderer must not see moves and re-ask), and the renderer was told
    expect(during).toEqual({ interactive: false, ignore: true, forward: false, focused: false, focusable: false });
    expect(win.sent.filter((m) => m[0] === 'overlay:force-ignore').length).toBeGreaterThan(0);
    expect(om.isInteractive(1)).toBe(false);
    expect([win.ignore, win.forward]).toEqual([true, true]);
    om.destroy();
  });
});

describe('self-heal step (pure)', () => {
  const hits = [{ x: 100, y: 100, width: 50, height: 50 }];
  const on = { x: 120, y: 120 };
  const base = { hits, interactive: false, live: true, healed: false, since: null as number | null };
  it('fires once the cursor has rested on a core for HEAL_DWELL_MS while click-through', () => {
    let r = healStep({ ...base, now: 0, cursor: on });
    expect(r).toEqual({ since: 0, healed: false, fire: false });
    r = healStep({ ...base, now: HEAL_DWELL_MS - 1, cursor: on, since: r.since });
    expect(r.fire).toBe(false);
    r = healStep({ ...base, now: HEAL_DWELL_MS, cursor: on, since: r.since });
    expect(r).toEqual({ since: null, healed: true, fire: true });
    expect(healStep({ ...base, now: 5000, cursor: on, healed: true, since: 1000 }).fire).toBe(false);
  });
  it('resets on leaving; never fires while interactive, hidden or off the cores', () => {
    expect(healStep({ ...base, now: 9000, cursor: { x: 10, y: 10 }, healed: true, since: 0 })).toEqual({ since: null, healed: false, fire: false });
    expect(healStep({ ...base, now: 9000, cursor: on, interactive: true, since: 0 }).fire).toBe(false);
    expect(healStep({ ...base, now: 9000, cursor: on, live: false, since: 0 }).fire).toBe(false);
  });
});

describe('renderer: main\'s rescue and self-heal always get a fresh answer', () => {
  const src = readFileSync(join(process.cwd(), 'src/renderer/overlay/main.ts'), 'utf8');
  it('the force and the re-check re-run the hit test at main\'s cursor and always report it', () => {
    expect(src).toMatch(/perch\.onForceInteractive\(\(at\) => \{[^]*?if \(at\) resyncHover\(at\);/);
    expect(src).toMatch(/perch\.onRehit\(\(at\) => resyncHover\(at\)\);/);
    const i = src.indexOf('function resyncHover(');
    const fn = src.slice(i, src.indexOf('\n}\n', i));
    expect(fn).toMatch(/hitCache\.seq = -1;/);
    expect(fn).toMatch(/interactive = hit === null;[^]*setInteractive\(hit !== null\);/);
  });
});

describe('holdStep (a lost release never disables the watchdog for good)', () => {
  it('a fresh hold counts, an old one does not', () => {
    let h = holdStep(true, null, 1000);
    expect(h).toEqual({ since: 1000, held: true });
    h = holdStep(true, h.since, 1000 + MAX_HOLD_MS);
    expect(h.held).toBe(true);
    h = holdStep(true, h.since, 1000 + MAX_HOLD_MS + 1);
    expect(h.held).toBe(false);
    expect(holdStep(false, h.since, 99_999)).toEqual({ since: null, held: false });
  });
  it('a pet stuck in drag for over 20 s: the watchdog forces click-through again', () => {
    const since = 0;
    const now = MAX_HOLD_MS + 5000;
    const held = holdStep(true, since, now).held;
    const r1 = watchdogStep({ now, interactive: true, cursor: { x: 900, y: 900 }, regions: [{ x: 0, y: 0, width: 10, height: 10 }], pointerHeld: held, outsideSince: null });
    const r2 = watchdogStep({ now: now + 1500, interactive: true, cursor: { x: 900, y: 900 }, regions: [{ x: 0, y: 0, width: 10, height: 10 }], pointerHeld: held, outsideSince: r1.outsideSince });
    expect(r2.force).toBe(true);
  });
});

describe('renderer: a lost release never glues the pet to the cursor', () => {
  const src = readFileSync(join(process.cwd(), 'src/renderer/overlay/main.ts'), 'utf8');
  it('a buttonless mouse move while a gesture is held drops every gesture', () => {
    expect(src).toMatch(/e\.pointerType === 'mouse' && \(e\.buttons & 1\) === 0 && anyGestureDown\(\)\) \{\n    cancelAllGestures\(\);/);
  });
  it('forced click-through, a dialog, blur and pointercancel all drop held gestures (lead, companion and toy)', () => {
    expect(src).toMatch(/perch\.onForceIgnore\(\(\) => \{\n  interactive = false;\n[^]*?cancelAllGestures\(\);/);
    expect(src).toMatch(/if \(open\) \{\n    cancelAllGestures\(\);/);
    expect(src).toMatch(/addEventListener\('pointercancel', \(\) => cancelAllGestures\(\)\)/);
    expect(src).toMatch(/function cancelAllGestures[^]*?toyDown = null;[^]*?companionDown = null;[^]*?gestures\.cancel\(\)/);
  });
});

describe.skipIf(process.platform !== 'darwin')('pointer rescue while every pet is asleep (macOS)', () => {
  const MAIN = { id: 1, bounds: { x: 0, y: 0, width: 1470, height: 956 }, workArea: { x: 0, y: 33, width: 1470, height: 853 }, scaleFactor: 2 };
  const core = { x: 680, y: 830, width: 40, height: 40 }; // window-local; the window fills the display (frame 0,0)
  let snap = { x: 700, y: 886, width: 64, height: 64, visible: true, paused: false, mode: 'sleep', anim: 'sleep' };
  let polls = 0;

  beforeEach(() => {
    vi.useFakeTimers();
    h.FakeWin.all = [];
    h.state.displays = [MAIN];
    polls = 0;
    // count the rescue's cursor samples: the far point is only ever read by it here
    Object.defineProperty(h.state, 'cursor', { configurable: true, get: () => (polls++, cursorAt), set: (v) => (cursorAt = v) });
    cursorAt = { x: 1400, y: 100 };
    snap = { ...snap, mode: 'sleep', anim: 'sleep' };
  });
  let cursorAt = { x: 0, y: 0 };
  afterEach(() => {
    vi.useRealTimers();
    Object.defineProperty(h.state, 'cursor', { configurable: true, writable: true, value: { x: 5000, y: 5000 } });
  });

  async function setup() {
    const { OverlayManager } = await import('../src/main/overlay-manager.js');
    const om = new OverlayManager({
      preloadPath: '',
      htmlPath: '',
      demo: false,
      getConfig: () => ({ settings: { showOverFullscreen: true } }) as never,
      getSnapshot: () => snap as never,
      getPetGlobalRect: () => ({ x: snap.x - 32, y: snap.y - 64, width: 64, height: 64 }),
      onDisplaysChanged: () => undefined,
    });
    om.sync();
    const win = h.FakeWin.all[0];
    win.handlers['did-finish-load']();
    om.setShape(1, { full: false, rects: [core], hits: [core] });
    om.broadcastPet(snap as never);
    return { om, win };
  }

  it('polls 4 times a second or less, wherever the cursor is', async () => {
    const { om } = await setup();
    cursorAt = { x: 900, y: 700 }; // ~200 px from the pet: inside the normal 50 ms zone
    vi.advanceTimersByTime(1000); // let the schedule settle on the sleep rate
    polls = 0;
    vi.advanceTimersByTime(4000);
    expect(polls).toBeLessThanOrEqual(17);
    om.destroy();
  });

  it('a sleeping pet still takes the click within ~300 ms of the cursor reaching it', async () => {
    const { om, win } = await setup();
    vi.advanceTimersByTime(2000);
    cursorAt = { x: 700, y: 850 }; // onto the core
    vi.advanceTimersByTime(300);
    expect(om.isInteractive(1)).toBe(true);
    expect(win.sent.some((m: unknown[]) => m[0] === 'overlay:force-interactive')).toBe(true);
    om.destroy();
  });

  it('after a missed move: back to the normal rate the moment a pet wakes', async () => {
    const { om } = await setup();
    vi.advanceTimersByTime(100);
    // the cursor keeps moving ~200 px from the pet, and the renderer hears nothing: forwarding is lost
    const jiggle = (ms: number) => {
      for (let t = 0; t < ms; t += 50) {
        cursorAt = { x: 900 + ((t / 50) % 2) * 10, y: 700 };
        vi.advanceTimersByTime(50);
      }
    };
    jiggle(2000);
    expect(om.isForwardingLost()).toBe(true);
    snap = { ...snap, mode: 'idle', anim: 'idle' };
    polls = 0;
    om.broadcastPet(snap as never); // polls once at once, then every 50 ms this close to the pet
    expect(polls).toBe(1);
    jiggle(1000);
    expect(polls).toBeGreaterThanOrEqual(15);
    om.destroy();
  });
});

describe.skipIf(process.platform !== 'darwin')('pointer rescue while the overlay hears the pointer (macOS, event-driven)', () => {
  const MAIN = { id: 1, bounds: { x: 0, y: 0, width: 1470, height: 956 }, workArea: { x: 0, y: 33, width: 1470, height: 853 }, scaleFactor: 2 };
  const core = { x: 680, y: 830, width: 40, height: 40 }; // window-local; the window fills the display (frame 0,0)
  let snap = { x: 700, y: 886, width: 64, height: 64, visible: true, paused: false, mode: 'idle', anim: 'idle' };
  let polls = 0;
  let cursorAt = { x: 0, y: 0 };

  beforeEach(() => {
    vi.useFakeTimers();
    h.FakeWin.all = [];
    h.state.displays = [MAIN];
    polls = 0;
    Object.defineProperty(h.state, 'cursor', { configurable: true, get: () => (polls++, cursorAt), set: (v) => (cursorAt = v) });
    cursorAt = { x: 900, y: 700 }; // ~200 px from the pet: the old rescue polled 20 times a second here
    snap = { ...snap, mode: 'idle', anim: 'idle', x: 700 };
  });
  afterEach(() => {
    vi.useRealTimers();
    Object.defineProperty(h.state, 'cursor', { configurable: true, writable: true, value: { x: 5000, y: 5000 } });
  });

  async function setup() {
    const { OverlayManager } = await import('../src/main/overlay-manager.js');
    const om = new OverlayManager({
      preloadPath: '',
      htmlPath: '',
      demo: false,
      getConfig: () => ({ settings: { showOverFullscreen: true } }) as never,
      getSnapshot: () => snap as never,
      getPetGlobalRect: () => ({ x: snap.x - 32, y: snap.y - 64, width: 64, height: 64 }),
      onDisplaysChanged: () => undefined,
    });
    om.sync();
    const win = h.FakeWin.all[0];
    win.handlers['did-finish-load']();
    om.setShape(1, { full: false, rects: [core], hits: [core] });
    om.broadcastPet(snap as never);
    return { om, win };
  }

  it('an awake pet with the cursor parked near it: 4 polls a second, not 20', async () => {
    const { om } = await setup();
    vi.advanceTimersByTime(1000);
    polls = 0;
    vi.advanceTimersByTime(4000);
    expect(polls).toBeLessThanOrEqual(17);
    expect(om.isForwardingLost()).toBe(false);
    om.destroy();
  });

  it('the 250 ms backstop polls on the shared quiet-tick grid (with the pets\' ticks), never more than 250 ms apart', async () => {
    const { om } = await setup();
    vi.advanceTimersByTime(600);
    const at: number[] = [];
    Object.defineProperty(h.state, 'cursor', { configurable: true, get: () => (at.push(Date.now()), cursorAt), set: (v) => (cursorAt = v) });
    vi.advanceTimersByTime(2000);
    expect(at.length).toBeGreaterThanOrEqual(7);
    for (const t of at) expect(t % 250).toBe(0);
    for (let i = 1; i < at.length; i++) expect(at[i] - at[i - 1]).toBeLessThanOrEqual(250);
    om.destroy();
  });

  it('moves the renderer hears keep the slow rate', async () => {
    const { om } = await setup();
    vi.advanceTimersByTime(1000);
    polls = 0;
    for (let t = 0; t < 4000; t += 100) {
      cursorAt = { x: 900 + (t % 400), y: 700 };
      if (t % 200 === 0) om.pointerSeen(1); // the renderer's throttle: one report per 200 ms of moving
      vi.advanceTimersByTime(100);
    }
    expect(om.isForwardingLost()).toBe(false);
    expect(polls).toBeLessThanOrEqual(17);
    om.destroy();
  });

  it('the click still lands within ~300 ms of the cursor reaching an awake pet, heard or not', async () => {
    const { om, win } = await setup();
    vi.advanceTimersByTime(2000);
    cursorAt = { x: 700, y: 850 }; // onto the core, and macOS forwarded nothing
    vi.advanceTimersByTime(300);
    expect(om.isInteractive(1)).toBe(true);
    expect(win.sent.some((m: unknown[]) => m[0] === 'overlay:force-interactive')).toBe(true);
    om.destroy();
  });

  it('a pet walking under a parked cursor is rescued within ~300 ms', async () => {
    const { om } = await setup();
    cursorAt = { x: 1000, y: 850 };
    vi.advanceTimersByTime(2000);
    om.setShape(1, { full: false, rects: [{ ...core, x: 980 }], hits: [{ ...core, x: 980 }] }); // the pet walked here
    vi.advanceTimersByTime(300);
    expect(om.isInteractive(1)).toBe(true);
    om.destroy();
  });

  it('a missed move (the cursor moved, the renderer heard nothing): fast polls near the pet and a re-arm, until a move is heard', async () => {
    const { om, win } = await setup();
    vi.advanceTimersByTime(1000);
    win.forward = false; // macOS dropped the forwarding
    cursorAt = { x: 860, y: 700 };
    vi.advanceTimersByTime(300);
    expect(om.isForwardingLost()).toBe(true);
    expect(win.forward).toBe(true); // re-armed at once, not at the next 2 s re-arm
    const move = (ms: number) => {
      for (let t = 0; t < ms; t += 50) {
        cursorAt = { x: 860 + ((t / 50) % 2) * 10, y: 700 }; // still moving, still unheard
        vi.advanceTimersByTime(50);
      }
    };
    move(300); // the cursor sat still for a moment: the next poll was a backstop one, at most 250 ms away
    polls = 0;
    move(1000);
    expect(polls).toBeGreaterThanOrEqual(15); // ~200 px from the pet: the 50 ms rate
    vi.advanceTimersByTime(300); // the cursor stops: back to the backstop, still lost
    polls = 0;
    vi.advanceTimersByTime(4000);
    expect(om.isForwardingLost()).toBe(true);
    expect(polls).toBeLessThanOrEqual(17);
    om.pointerSeen(1); // the renderer hears the pointer again
    expect(om.isForwardingLost()).toBe(false);
    vi.advanceTimersByTime(300);
    polls = 0;
    vi.advanceTimersByTime(4000);
    expect(polls).toBeLessThanOrEqual(17);
    om.destroy();
  });

  it('regression: a hover report crossing the rescue no longer leaves the pet unclickable while the cursor rests on it', async () => {
    const { om, win } = await setup();
    vi.advanceTimersByTime(2000);
    cursorAt = { x: 700, y: 850 }; // onto the core; macOS forwarded nothing
    vi.advanceTimersByTime(300);
    expect(om.isInteractive(1)).toBe(true);
    // the force carries the cursor, so the renderer re-checks there and reports whatever it finds
    expect(win.sent.find((m) => m[0] === 'overlay:force-interactive')?.[1]).toEqual({ x: 700, y: 850 });
    // the renderer's "not over anything", sent just before it saw the force, lands after it
    om.setInteractive(1, false);
    expect([om.isInteractive(1), win.ignore]).toEqual([false, true]);
    // the cursor rests on the pet: before the fix nothing ever asked again (latched rescue, renderer flag already true)
    vi.advanceTimersByTime(1500);
    const rehits = win.sent.filter((m) => m[0] === 'overlay:rehit');
    expect(rehits).toHaveLength(1);
    expect(rehits[0][1]).toEqual({ x: 700, y: 850 });
    expect([win.ignore, win.forward]).toEqual([true, true]); // forwarding re-armed too
    om.setInteractive(1, true); // the renderer's fresh answer
    expect([om.isInteractive(1), win.ignore]).toEqual([true, false]);
    om.destroy();
  });

  it('self-heal: once per visit, only after a rest on a core, never far from the pets or under a dialog', async () => {
    const { om, win } = await setup();
    const rehits = () => win.sent.filter((m) => m[0] === 'overlay:rehit').length;
    cursorAt = { x: 900, y: 700 }; // near the pet, not on it
    vi.advanceTimersByTime(3000);
    expect(rehits()).toBe(0);
    cursorAt = { x: 700, y: 850 };
    vi.advanceTimersByTime(300);
    om.setInteractive(1, false); // the renderer: a see-through gap, hand the clicks back
    vi.advanceTimersByTime(5000);
    expect(rehits()).toBe(1); // one check, not one a second
    om.pointerSeen(1); // the re-armed forwarding works again: the page hears the pointer
    cursorAt = { x: 900, y: 700 }; // leave, and come back
    vi.advanceTimersByTime(500);
    cursorAt = { x: 700, y: 850 };
    vi.advanceTimersByTime(300);
    om.setInteractive(1, false);
    vi.advanceTimersByTime(1500);
    expect(rehits()).toBe(2);
    om.destroy();
  });

  it('a cursor moving over another display, or while the overlay is hidden, is not a missed move', async () => {
    const { om } = await setup();
    vi.advanceTimersByTime(1000);
    for (let i = 0; i < 10; i++) {
      cursorAt = { x: 2000 + i * 50, y: 300 }; // right of the only display
      vi.advanceTimersByTime(250);
    }
    expect(om.isForwardingLost()).toBe(false);
    om.destroy();
  });
});

describe('deaf page check (pure)', () => {
  const base = { now: 0, live: true, moved: true, mustHear: true, heardAt: -Infinity, since: null as number | null, moves: 0, last: null as number | null };
  const run = (samples: Partial<typeof base>[], start = base) => {
    let s = { since: start.since, moves: start.moves, last: start.last };
    let fired = -1;
    samples.forEach((p, i) => {
      const r = deafStep({ ...base, ...s, ...p });
      s = { since: r.since, moves: r.moves, last: r.last };
      if (r.fire && fired < 0) fired = i;
    });
    return fired;
  };
  const every = (ms: number, n: number, extra: Partial<typeof base> = {}) => Array.from({ length: n }, (_, i) => ({ now: i * ms, ...extra }));

  it('fires once the pointer has moved where the page must hear it for DEAF_MS with nothing reported', () => {
    const fired = run(every(250, 20));
    expect(fired).toBeGreaterThan(0);
    expect(fired * 250).toBeGreaterThanOrEqual(DEAF_MS);
  });
  it('never fires while the page reports moves', () => {
    expect(run(every(250, 40).map((p) => ({ ...p, heardAt: p.now - 100 })))).toBe(-1);
  });
  it('never fires for a still cursor, a cursor away from the pets, a hidden overlay or a dialog', () => {
    expect(run(every(250, 40, { moved: false }))).toBe(-1);
    expect(run(every(250, 40, { mustHear: false }))).toBe(-1);
    expect(run(every(250, 40, { live: false }))).toBe(-1);
  });
  it('a pause longer than DEAF_GAP_MS starts the count again', () => {
    const samples = [...every(250, 6), ...every(250, 6).map((p) => ({ ...p, now: p.now + 1500 + DEAF_GAP_MS }))];
    expect(run(samples)).toBe(-1);
  });
});

describe.skipIf(process.platform !== 'darwin')('regression: a deaf overlay page is rebuilt (macOS)', () => {
  const MAIN = { id: 1, bounds: { x: 0, y: 0, width: 1470, height: 956 }, workArea: { x: 0, y: 33, width: 1470, height: 923 }, scaleFactor: 2 };
  const core = { x: 680, y: 830, width: 40, height: 40 };
  const snap = { x: 700, y: 956, width: 64, height: 64, visible: true, paused: false, mode: 'idle', anim: 'idle' };
  let cursorAt = { x: 0, y: 0 };

  beforeEach(() => {
    vi.useFakeTimers();
    h.FakeWin.all = [];
    h.state.displays = [MAIN];
    Object.defineProperty(h.state, 'cursor', { configurable: true, get: () => cursorAt, set: (v) => (cursorAt = v) });
    cursorAt = { x: 300, y: 300 };
  });
  afterEach(() => {
    vi.useRealTimers();
    Object.defineProperty(h.state, 'cursor', { configurable: true, writable: true, value: { x: 5000, y: 5000 } });
  });

  async function setup() {
    const { OverlayManager } = await import('../src/main/overlay-manager.js');
    const om = new OverlayManager({
      preloadPath: '',
      htmlPath: '',
      demo: false,
      getConfig: () => ({ settings: { showOverFullscreen: true } }) as never,
      getSnapshot: () => snap as never,
      getPetGlobalRect: () => ({ x: snap.x - 32, y: snap.y - 64, width: 64, height: 64 }),
      onDisplaysChanged: () => undefined,
    });
    om.sync();
    const win = h.FakeWin.all[0];
    win.handlers['did-finish-load']();
    om.setShape(1, { full: false, rects: [core], hits: [core] });
    om.broadcastPet(snap as never);
    return { om, win };
  }
  /** the user moves the mouse around on the pet for `ms`; a healthy page reports what it hears */
  const wiggle = (om: { pointerSeen(id: number): void }, ms: number, heard: boolean) => {
    for (let t = 0; t < ms; t += 50) {
      cursorAt = { x: 690 + ((t / 50) % 4) * 6, y: 845 + ((t / 50) % 3) * 4 };
      if (heard && t % 200 === 0) om.pointerSeen(1);
      vi.advanceTimersByTime(50);
    }
  };

  it('the cursor moves over the pet and the page hears nothing (v0.1.9, Laxman): its window is replaced', async () => {
    const { om, win } = await setup();
    vi.advanceTimersByTime(1000);
    wiggle(om, 6000, false);
    expect(om.rebuilds).toBe(1);
    expect(win.destroyed).toBe(true);
    const fresh = h.FakeWin.all.at(-1)!;
    expect(fresh).not.toBe(win);
    expect(fresh.destroyed).toBe(false);
    expect([fresh.ignore, fresh.forward]).toEqual([true, true]); // click-through until its page asks
    fresh.handlers['did-finish-load']();
    expect(fresh.sent.some((m) => m[0] === 'overlay:init')).toBe(true); // the pets come back on it
    om.destroy();
  });

  it('the window took the clicks (the rescue) and the page hears no move while the cursor leaves: replaced', async () => {
    const { om, win } = await setup();
    vi.advanceTimersByTime(1000);
    cursorAt = { x: 700, y: 850 };
    vi.advanceTimersByTime(300);
    expect(om.isInteractive(1)).toBe(true); // the rescue forced it; the page never answers
    for (let t = 0; t < 3000; t += 50) {
      cursorAt = { x: 700 + t / 10, y: 850 - t / 20 }; // sweeping away; the watchdog hands the clicks back after 1 s
      vi.advanceTimersByTime(50);
    }
    // still deaf while the cursor crosses the pet again
    wiggle(om, 5000, false);
    expect(om.rebuilds).toBe(1);
    expect(win.destroyed).toBe(true);
    om.destroy();
  });

  it('a page that hears the pointer is never rebuilt, nor one far from the cursor, nor under a native dialog', async () => {
    const { om, win } = await setup();
    wiggle(om, 10_000, true);
    // macOS stopped forwarding moves, but the page hears a move injected into Chromium (the quiet probe): not deaf
    win.webContents.sendInputEvent = (e: unknown) => {
      const n = win.sent.push(['input', e]);
      om.pointerSeen(1);
      return n;
    };
    vi.advanceTimersByTime(30_000); // no quiet probe in a window's first 30 s
    for (let t = 0; t < 10_000; t += 50) {
      cursorAt = { x: 200 + (t % 400), y: 300 }; // moving far from every pet: forwarding loss here is the rescue's business
      vi.advanceTimersByTime(50);
    }
    expect(win.sent.some((m) => m[0] === 'input')).toBe(true); // probed once
    let checked = false;
    await om.yieldForDialog(async () => {
      wiggle(om, 5000, false);
      checked = true;
    });
    expect(checked).toBe(true);
    expect(om.rebuilds).toBe(0);
    om.destroy();
  });

  it('a rebuilt window that goes deaf again asks for a relaunch, once', async () => {
    const { OverlayManager } = await import('../src/main/overlay-manager.js');
    const still: string[] = [];
    const om = new OverlayManager({
      preloadPath: '',
      htmlPath: '',
      demo: false,
      getConfig: () => ({ settings: { showOverFullscreen: true } }) as never,
      getSnapshot: () => snap as never,
      getPetGlobalRect: () => ({ x: snap.x - 32, y: snap.y - 64, width: 64, height: 64 }),
      onDisplaysChanged: () => undefined,
      onStillDeaf: (why) => still.push(why),
    });
    om.sync();
    h.FakeWin.all[0].handlers['did-finish-load']();
    om.setShape(1, { full: false, rects: [core], hits: [core] });
    om.broadcastPet(snap as never);
    vi.advanceTimersByTime(1000);
    wiggle(om, 6000, false);
    expect([om.rebuilds, still.length]).toEqual([1, 0]);
    h.FakeWin.all.at(-1)!.handlers['did-finish-load']();
    om.setShape(1, { full: false, rects: [core], hits: [core] });
    wiggle(om, 6000, false);
    expect([om.rebuilds, still.length]).toEqual([1, 1]);
    wiggle(om, 8000, false);
    expect(still.length).toBe(1);
    om.destroy();
  });

  it('a rebuilt page that heard the pointer once is not deaf, just unfed for a while: no relaunch', async () => {
    const { OverlayManager } = await import('../src/main/overlay-manager.js');
    const still: string[] = [];
    const om = new OverlayManager({
      preloadPath: '',
      htmlPath: '',
      demo: false,
      getConfig: () => ({ settings: { showOverFullscreen: true } }) as never,
      getSnapshot: () => snap as never,
      getPetGlobalRect: () => ({ x: snap.x - 32, y: snap.y - 64, width: 64, height: 64 }),
      onDisplaysChanged: () => undefined,
      onStillDeaf: (why) => still.push(why),
    });
    om.sync();
    h.FakeWin.all[0].handlers['did-finish-load']();
    om.setShape(1, { full: false, rects: [core], hits: [core] });
    om.broadcastPet(snap as never);
    vi.advanceTimersByTime(1000);
    wiggle(om, 6000, false);
    expect(om.rebuilds).toBe(1);
    h.FakeWin.all.at(-1)!.handlers['did-finish-load']();
    om.setShape(1, { full: false, rects: [core], hits: [core] });
    wiggle(om, 1000, true); // the new page hears
    wiggle(om, 6000, false); // then a file dragged across the pet, a context menu, Mission Control…
    expect([om.rebuilds, still.length]).toEqual([1, 0]);
    om.destroy();
  });

  it('no deaf check while a pet is held: a drag captures the pointer in the window it started in', async () => {
    const { om } = await setup();
    vi.advanceTimersByTime(1000);
    om.broadcastPet({ ...snap, mode: 'drag', anim: 'drag' } as never); // carried, maybe onto another display
    wiggle(om, 8000, false);
    expect(om.rebuilds).toBe(0);
    om.broadcastPet(snap as never); // dropped; this page really is deaf
    wiggle(om, 6000, false);
    expect(om.rebuilds).toBe(1);
    om.destroy();
  });

  it('the relaunch is never repeated within 10 minutes', () => {
    expect(shouldRelaunchForDeafness(null, 1_000)).toBe(true);
    expect(shouldRelaunchForDeafness(1_000, 1_000 + DEAF_RELAUNCH_MIN_GAP_MS - 1)).toBe(false);
    expect(shouldRelaunchForDeafness(1_000, 1_000 + DEAF_RELAUNCH_MIN_GAP_MS)).toBe(true);
    expect(shouldRelaunchForDeafness(5_000, 1_000)).toBe(true); // the clock went back: allowed
  });

  it('at most one rebuild per cooldown, even if the new page stays deaf', async () => {
    const { om } = await setup();
    vi.advanceTimersByTime(1000);
    wiggle(om, 6000, false);
    h.FakeWin.all.at(-1)!.handlers['did-finish-load']();
    om.setShape(1, { full: false, rects: [core], hits: [core] });
    wiggle(om, 10_000, false);
    expect(om.rebuilds).toBe(1);
    wiggle(om, DEAF_REBUILD_COOLDOWN_MS, false);
    expect(om.rebuilds).toBe(2);
    om.destroy();
  });
});

// ---- deaf overlay v2 (v0.1.10 missed it on a second Mac: overlay.log was never even written) ----------------------

describe('deaf visits (pure, click-through.ts visitStep)', () => {
  const run = (samples: { now: number; onPet: boolean; moved: boolean; heardAt?: number; live?: boolean; clicks?: boolean }[]) => {
    let state = NEW_VISIT;
    let prevAt: number | null = null;
    const out = { strikes: 0, fired: -1, firm: false };
    samples.forEach((p, i) => {
      const r = visitStep({ now: p.now, live: p.live ?? true, onPet: p.onPet, moved: p.moved, takingClicks: p.clicks ?? false, prevAt, heardAt: p.heardAt ?? -Infinity, state });
      state = r.state;
      prevAt = p.now;
      if (r.strike) out.strikes++;
      if (r.fire && out.fired < 0) {
        out.fired = i;
        out.firm = r.firm;
      }
    });
    return out;
  };
  /** cursor far away, then onto a pet (moving), resting there for `rest` ms, sampled every 250 ms */
  const visit = (t0: number, rest: number, extra: { heardAt?: number; live?: boolean; clicks?: boolean } = {}) => [
    { now: t0, onPet: false, moved: true, ...extra },
    { now: t0 + 250, onPet: true, moved: true, ...extra },
    ...Array.from({ length: Math.ceil(rest / 250) }, (_, k) => ({ now: t0 + 500 + k * 250, onPet: true, moved: false, ...extra })),
  ];

  it('two visits to a pet with nothing heard: deaf (someone moving onto the pet, resting and clicking, twice)', () => {
    const r = run([...visit(0, 2000), ...visit(4000, 2000)]);
    expect(r.strikes).toBe(2);
    expect(r.fired).toBeGreaterThan(0);
  });
  it('a detection is firm only when every strike saw the cursor move while the window took the clicks', () => {
    expect(run([...visit(0, 2000), ...visit(4000, 2000)]).firm).toBe(false); // maybe only macOS's forwarding was lost
    expect(run([...visit(0, 2000, { clicks: true }), ...visit(4000, 2000, { clicks: true })]).firm).toBe(true);
    expect(run([...visit(0, 2000, { clicks: true }), ...visit(4000, 2000)]).firm).toBe(false);
  });
  it('one visit is not enough (a file dragged across the pet, a look through Mission Control)', () => {
    expect(run(visit(0, 5000)).fired).toBe(-1);
    expect(run(visit(0, 5000)).strikes).toBe(1);
  });
  it('a page that heard the arrival, or anything after a strike, is not deaf', () => {
    expect(run([...visit(0, 2000, { heardAt: 200 }), ...visit(4000, 2000, { heardAt: 4200 })]).strikes).toBe(0);
    const healed = run([...visit(0, 2000), { now: 3000, onPet: false, moved: true, heardAt: 2900 }, ...visit(4000, 2000, { heardAt: 2900 })]);
    expect([healed.strikes, healed.fired]).toEqual([2, -1]); // the second strike starts a new count
  });
  it('a dwell shorter than STRIKE_DWELL_MS, a cursor that never moved there, or a locked screen never strikes', () => {
    expect(run([...visit(0, STRIKE_DWELL_MS - 400), ...visit(4000, STRIKE_DWELL_MS - 400)]).strikes).toBe(0);
    const still = (t0: number) => [{ now: t0, onPet: true, moved: false }, { now: t0 + 250, onPet: true, moved: false }, { now: t0 + 2000, onPet: true, moved: false }];
    expect(run([...still(0), { now: 2500, onPet: false, moved: false }, ...still(3000)]).strikes).toBe(0);
    expect(run([...visit(0, 2000, { live: false }), ...visit(4000, 2000, { live: false })]).strikes).toBe(0);
  });
  it('strikes older than DEAF_STRIKE_WINDOW_MS are forgotten', () => {
    expect(run([...visit(0, 2000), ...visit(DEAF_STRIKE_WINDOW_MS + 5000, 2000)]).fired).toBe(-1);
  });
  it("the pets' cores come from main's snapshots: visible, not paused, inset from the box", () => {
    const cores = petCores([{ x: 700, y: 900, width: 80, height: 80, visible: true, paused: false }, { x: 100, y: 100, width: 50, height: 50, visible: false, paused: false }, null]);
    expect(cores).toEqual([{ x: 676, y: 836, width: 48, height: 48 }]);
  });
});

describe('regression: deaf pages are caught on every platform, from main alone (v0.1.10 never fired on a second Mac)', () => {
  const MAIN = { id: 1, bounds: { x: 0, y: 0, width: 1470, height: 956 }, workArea: { x: 0, y: 33, width: 1470, height: 923 }, scaleFactor: 2 };
  // the pet's feet at (700, 900), 80 px: main's core is 676..724 × 836..884; the renderer reports the same core
  const snap = { x: 700, y: 900, width: 80, height: 80, visible: true, paused: false, mode: 'idle', anim: 'idle' };
  const core = { x: 676, y: 836, width: 48, height: 48 };
  const realPlatform = process.platform;
  let cursorAt = { x: 0, y: 0 };

  beforeEach(() => {
    vi.useFakeTimers();
    h.FakeWin.all = [];
    h.state.displays = [MAIN];
    h.state.ax = false;
    h.state.logs = '';
    Object.defineProperty(h.state, 'cursor', { configurable: true, get: () => cursorAt, set: (v) => (cursorAt = v) });
    cursorAt = { x: 300, y: 300 };
  });
  afterEach(() => {
    vi.useRealTimers();
    Object.defineProperty(process, 'platform', { value: realPlatform });
    Object.defineProperty(h.state, 'cursor', { configurable: true, writable: true, value: { x: 5000, y: 5000 } });
  });

  async function setup(platform: NodeJS.Platform, opts: { showOverFullscreen?: boolean; isFullscreen?: () => boolean } = {}) {
    Object.defineProperty(process, 'platform', { value: platform });
    const { OverlayManager } = await import('../src/main/overlay-manager.js');
    const still: string[] = [];
    const om = new OverlayManager({
      preloadPath: '',
      htmlPath: '',
      demo: false,
      getConfig: () => ({ settings: { showOverFullscreen: opts.showOverFullscreen ?? true } }) as never,
      isFullscreen: opts.isFullscreen,
      getSnapshot: () => snap as never,
      getPetGlobalRect: () => ({ x: snap.x - 40, y: snap.y - 80, width: 80, height: 80 }),
      onDisplaysChanged: () => undefined,
      onStillDeaf: (why) => still.push(why),
    });
    om.sync();
    const win = h.FakeWin.all[0];
    win.handlers['did-finish-load']();
    om.setShape(1, { full: false, rects: [core], hits: [core] });
    om.broadcastPet(snap as never);
    vi.advanceTimersByTime(1000);
    return { om, win, still };
  }

  /**
   * Someone whose pet stopped responding: moves onto it (a little jiggle), rests and clicks for two seconds, moves
   * away, and tries again. `heard`: a healthy page reports the moves it hears.
   */
  function tryToClick(om: { pointerSeen(id: number): void }, heard = false) {
    const at = (x: number, y: number, ms: number) => {
      cursorAt = { x, y };
      if (heard) om.pointerSeen(1);
      vi.advanceTimersByTime(ms);
    };
    at(700, 860, 300);
    at(704, 862, 250);
    at(699, 857, 250);
    at(702, 861, 250);
    vi.advanceTimersByTime(2000); // resting, clicking: nothing happens
    at(300, 300, 1500); // away
  }

  it('macOS: moving onto the pet, resting and clicking, twice, with nothing heard: the window is rebuilt (deafStep never fired)', async () => {
    const { om, win } = await setup('darwin');
    tryToClick(om);
    tryToClick(om);
    vi.advanceTimersByTime(DEAF_PROBE_MS + 50);
    expect(om.rebuilds).toBe(1);
    expect(win.destroyed).toBe(true);
    expect(win.sent.some((m) => m[0] === 'input')).toBe(true); // the probe: a move injected into Chromium first
    const fresh = h.FakeWin.all.at(-1)!;
    expect([fresh.destroyed, fresh.ignore, fresh.forward]).toEqual([false, true, true]);
    om.destroy();
  });

  it('macOS: the same with a healthy page, or with the screen locked, rebuilds nothing', async () => {
    const { om } = await setup('darwin');
    for (let i = 0; i < 4; i++) tryToClick(om, true);
    om.setSystemAway('locked', true);
    for (let i = 0; i < 4; i++) tryToClick(om);
    expect(om.rebuilds).toBe(0);
    om.setSystemAway('locked', false);
    vi.advanceTimersByTime(3500);
    tryToClick(om);
    tryToClick(om);
    vi.advanceTimersByTime(DEAF_PROBE_MS + 50);
    expect(om.rebuilds).toBe(1);
    om.destroy();
  });

  it('waking a Mac that locks on sleep (resume before unlock) is still away: the lock screen is never deaf', async () => {
    const { om } = await setup('darwin');
    om.setSystemAway('locked', true);
    om.setSystemAway('asleep', true);
    om.setSystemAway('asleep', false); // resume: the screen is still locked
    vi.advanceTimersByTime(3500);
    for (let i = 0; i < 4; i++) tryToClick(om);
    expect(om.rebuilds).toBe(0);
    om.setSystemAway('locked', false);
    vi.advanceTimersByTime(3500);
    tryToClick(om);
    tryToClick(om);
    vi.advanceTimersByTime(DEAF_PROBE_MS + 50);
    expect(om.rebuilds).toBe(1);
    om.destroy();
  });

  it("macOS: a deaf page whose renderer hands the clicks back after every force is still rebuilt (main's own samples), but never relaunched", async () => {
    const { om, still } = await setup('darwin');
    const win = h.FakeWin.all[0];
    // the OS stopped handing it pointer events, but it hears a move injected into Chromium (probes): never firm
    const hearsInjected = (w: InstanceType<typeof h.FakeWin>) => {
      w.webContents.sendInputEvent = (e: unknown) => {
        const n = w.sent.push(['input', e]);
        om.pointerSeen(1);
        return n;
      };
    };
    hearsInjected(win);
    const send = win.webContents.send;
    // the page hears nothing, but its JS still runs: each force-interactive is answered "not over the pet"
    win.webContents.send = (...a: unknown[]) => {
      const n = send(...a);
      if (a[0] === 'overlay:force-interactive') om.setInteractive(1, false);
      return n;
    };
    tryToClick(om);
    tryToClick(om);
    vi.advanceTimersByTime(DEAF_PROBE_MS + 50);
    expect(om.rebuilds).toBe(1);
    const fresh = h.FakeWin.all.at(-1)!;
    hearsInjected(fresh);
    fresh.handlers['did-finish-load']();
    om.setShape(1, { full: false, rects: [core], hits: [core] });
    fresh.webContents.send = (...a: unknown[]) => {
      const n = fresh.sent.push(a);
      if (a[0] === 'overlay:force-interactive') om.setInteractive(1, false);
      return n;
    };
    for (let i = 0; i < 6; i++) tryToClick(om);
    vi.advanceTimersByTime(DEAF_REBUILD_COOLDOWN_MS);
    tryToClick(om);
    tryToClick(om);
    vi.advanceTimersByTime(DEAF_PROBE_MS + 50);
    expect(still).toHaveLength(0); // no firm evidence: rebuilds only
    expect(om.rebuilds).toBe(2);
    om.destroy();
  });

  for (const platform of ['win32', 'linux'] as const) {
    it(`${platform}: a deaf page is caught and rebuilt too (v0.1.10 had no check there)`, async () => {
      const { om, win } = await setup(platform);
      tryToClick(om);
      tryToClick(om);
      vi.advanceTimersByTime(DEAF_PROBE_MS + 50);
      expect(om.rebuilds).toBe(1);
      expect(win.destroyed).toBe(true);
      om.destroy();
    });
    it(`${platform}: a page that hears the pointer is never rebuilt`, async () => {
      const { om } = await setup(platform);
      for (let i = 0; i < 6; i++) tryToClick(om, true);
      expect(om.rebuilds).toBe(0);
      om.destroy();
    });
  }

  it('a rebuilt window whose page never hears the pointer and goes deaf again within minutes asks for a relaunch (once)', async () => {
    const { om, still } = await setup('darwin');
    tryToClick(om);
    tryToClick(om);
    vi.advanceTimersByTime(DEAF_PROBE_MS + 50);
    expect(om.rebuilds).toBe(1);
    h.FakeWin.all.at(-1)!.handlers['did-finish-load']();
    om.setShape(1, { full: false, rects: [core], hits: [core] });
    vi.advanceTimersByTime(DEAF_REBUILD_COOLDOWN_MS);
    tryToClick(om); // the fresh page hears nothing either
    tryToClick(om);
    vi.advanceTimersByTime(DEAF_PROBE_MS + 50);
    expect(still).toHaveLength(1);
    expect(om.rebuilds).toBe(2); // rebuilt anyway, in case the relaunch is refused (once per 10 minutes)
    om.destroy();
  });

  it('a rebuilt page that heard the pointer and later goes quiet (Mission Control, Notification Centre over the pet) is rebuilt again, never relaunched', async () => {
    const { om, still } = await setup('darwin');
    tryToClick(om);
    tryToClick(om);
    vi.advanceTimersByTime(DEAF_PROBE_MS + 50);
    h.FakeWin.all.at(-1)!.handlers['did-finish-load']();
    om.setShape(1, { full: false, rects: [core], hits: [core] });
    tryToClick(om, true); // the fresh page hears: the rebuild worked
    vi.advanceTimersByTime(DEAF_REBUILD_COOLDOWN_MS);
    tryToClick(om); // …then something covers the pet, twice
    tryToClick(om);
    vi.advanceTimersByTime(DEAF_PROBE_MS + 50);
    expect(still).toHaveLength(0);
    expect(om.rebuilds).toBe(2);
    om.destroy();
  });

  it('a display unplugged while the probe runs is not rebuilt (no window for a display that is gone)', async () => {
    const { om } = await setup('darwin');
    tryToClick(om);
    cursorAt = { x: 700, y: 860 };
    for (let i = 0; i < 40 && om.deafDetections === 0; i++) {
      cursorAt = { x: 700 + (i % 2) * 4, y: 860 };
      vi.advanceTimersByTime(50);
    }
    expect(om.deafDetections).toBe(1); // detected: the probe is running
    const before = h.FakeWin.all.length;
    h.state.displays = [];
    om.sync();
    vi.advanceTimersByTime(DEAF_PROBE_MS + 50);
    expect(om.rebuilds).toBe(0);
    expect(h.FakeWin.all.length).toBe(before);
    om.destroy();
  });

  it('macOS with "show over fullscreen" off: a fullscreen app over the pet is not a deaf page (the overlay is not on that Space)', async () => {
    let fullscreen = true;
    const { om, still } = await setup('darwin', { showOverFullscreen: false, isFullscreen: () => fullscreen });
    for (let i = 0; i < 6; i++) tryToClick(om);
    vi.advanceTimersByTime(DEAF_PROBE_MS + 50);
    expect([om.rebuilds, still.length]).toEqual([0, 0]);
    fullscreen = false;
    tryToClick(om);
    tryToClick(om);
    vi.advanceTimersByTime(DEAF_PROBE_MS + 50);
    expect(om.rebuilds).toBe(1);
    om.destroy();
  });

  it('linux: strikes are never firm (no lock-screen event there, a fullscreen window can stack above the overlay): rebuilds, never a relaunch', async () => {
    const { om, still } = await setup('linux');
    tryToClick(om);
    tryToClick(om);
    vi.advanceTimersByTime(DEAF_PROBE_MS + 50);
    expect(om.rebuilds).toBe(1);
    h.FakeWin.all.at(-1)!.handlers['did-finish-load']();
    om.setShape(1, { full: false, rects: [core], hits: [core] });
    vi.advanceTimersByTime(DEAF_REBUILD_COOLDOWN_MS);
    tryToClick(om);
    tryToClick(om);
    vi.advanceTimersByTime(DEAF_PROBE_MS + 50);
    expect(still).toHaveLength(0);
    expect(om.rebuilds).toBe(2);
    om.destroy();
  });

  it('linux: no strike where the page cannot hear (outside its input shape, or a click-through whole-window shape)', async () => {
    const { om } = await setup('linux');
    om.setShape(1, { full: false, rects: [{ x: 0, y: 0, width: 10, height: 10 }], hits: [core] });
    for (let i = 0; i < 4; i++) tryToClick(om);
    om.setShape(1, { full: true });
    for (let i = 0; i < 4; i++) tryToClick(om);
    vi.advanceTimersByTime(DEAF_PROBE_MS + 50);
    expect(om.rebuilds).toBe(0);
    om.destroy();
  });

  it('macOS: an overlay that lost its always-on-top level gets it back (Chromium drops moves to an inactive window at the normal level)', async () => {
    const { om, win } = await setup('darwin');
    const dir = mkdtempSync(join(tmpdir(), 'perch-overlay-log-'));
    h.state.logs = dir;
    win.setAlwaysOnTop(false);
    expect(win.isAlwaysOnTop()).toBe(false);
    vi.advanceTimersByTime(REARM_FORWARDING_MS + 10);
    expect([win.isAlwaysOnTop(), win.level]).toEqual([true, 'screen-saver']);
    for (let i = 0; i < 5; i++) {
      win.setAlwaysOnTop(false); // something keeps lowering it: restored every time, logged once a minute
      vi.advanceTimersByTime(REARM_FORWARDING_MS);
      expect(win.isAlwaysOnTop()).toBe(true);
    }
    const lines = readFileSync(join(dir, 'overlay.log'), 'utf8').split('\n').filter((l) => /lost its always-on-top level/.test(l));
    expect(lines).toHaveLength(1);
    om.destroy();
  });

  // ---- v3, the quiet check (Laxman's v0.1.16, 8 Dec 2026: deaf at 21:20:54Z, caught at 21:27:08Z, 374 s later) ----

  /** The cursor wanders over the display, never near the pet (typing, reading, using other apps): `ms` of motion. */
  async function wander(om: { pointerSeen(id: number): void }, ms: number, heard = false) {
    for (let t = 0; t < ms; t += 100) {
      cursorAt = { x: 200 + ((t / 100) % 20) * 30, y: 200 + ((t / 100) % 7) * 25 };
      if (heard && t % 200 === 0) om.pointerSeen(1);
      await vi.advanceTimersByTimeAsync(100); // the page ping's answer is a promise
    }
  }
  const hearsInjected = (om: { pointerSeen(id: number): void }, w: InstanceType<typeof h.FakeWin>) => {
    w.webContents.sendInputEvent = (e: unknown) => {
      const n = w.sent.push(['input', e]);
      om.pointerSeen(1);
      return n;
    };
  };
  const probes = (w: InstanceType<typeof h.FakeWin>) => w.sent.filter((m) => m[0] === 'input').length;

  it('macOS: a page that stops hearing is rebuilt within seconds while the cursor wanders far from the pet (no visit needed)', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'perch-overlay-log-'));
    h.state.logs = dir;
    const { om, win } = await setup('darwin');
    (win.webContents as unknown as { executeJavaScript: (c: string) => Promise<unknown> }).executeJavaScript = (c) => Promise.resolve(c.includes('requestAnimationFrame') ? 1 : 'visible');
    vi.advanceTimersByTime(QUIET_PROBE_GAP_MS); // no quiet probe in a window's first 30 s
    await wander(om, 5000, true); // healthy for a while
    expect(om.rebuilds).toBe(0);
    // deaf from here: the cursor keeps moving over the overlay, nowhere near the pet
    await wander(om, QUIET_MS + 3000);
    vi.advanceTimersByTime(2 * DEAF_PROBE_MS + 50);
    expect(om.rebuilds).toBe(1);
    expect(probes(win)).toBe(2); // the quiet probe, then the diagnosis's
    const log = readFileSync(join(dir, 'overlay.log'), 'utf8').split('\n').filter(Boolean);
    expect(log.some((l) => /deaf: the page heard none of the cursor's moves over its window \(last heard \d+ s ago\) and does not hear a move injected into Chromium/.test(l))).toBe(true);
    expect(log.some((l) => /probe: the page does not hear a move injected into Chromium either, so its own input path is stuck; the page answered in \d+ ms: visible, an animation frame in \d+ ms/.test(l))).toBe(true);
    expect(log.some((l) => / strike: /.test(l))).toBe(false);
    om.destroy();
  });

  it('macOS: the probe line says so when the page\'s JS does not answer either', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'perch-overlay-log-'));
    h.state.logs = dir;
    const { om, win } = await setup('darwin');
    const js = win.webContents as unknown as { executeJavaScript: (c: string) => Promise<unknown> };
    js.executeJavaScript = () => new Promise(() => undefined);
    vi.advanceTimersByTime(QUIET_PROBE_GAP_MS);
    await wander(om, QUIET_MS + 3000);
    vi.advanceTimersByTime(2 * DEAF_PROBE_MS + 50);
    expect(readFileSync(join(dir, 'overlay.log'), 'utf8')).toMatch(/its own input path is stuck; the page's JS did not answer within 400 ms/);
    om.destroy();
  });

  it('macOS: a hidden page (not on screen: a fullscreen Space on another display, the display asleep) is left alone, never rebuilt', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'perch-overlay-log-'));
    h.state.logs = dir;
    const { om, win, still } = await setup('darwin');
    const js = win.webContents as unknown as { executeJavaScript: (c: string) => Promise<unknown> };
    js.executeJavaScript = (c) => (c.includes('requestAnimationFrame') ? new Promise(() => undefined) : Promise.resolve('hidden'));
    vi.advanceTimersByTime(QUIET_PROBE_GAP_MS);
    await wander(om, 5 * QUIET_PROBE_GAP_MS); // minutes of motion over a hidden page: probed every 30 s, nothing more
    vi.advanceTimersByTime(QUIET_PROBE_MS + DEAF_PROBE_MS + 50);
    expect([om.rebuilds, om.deafDetections, still.length]).toEqual([0, 0, 0]);
    expect(probes(win)).toBe(5);
    const lines = readFileSync(join(dir, 'overlay.log'), 'utf8').split('\n').filter((l) => / quiet: /.test(l));
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(/but it is hidden \(not on screen\): left alone; the page answered in \d+ ms: hidden, no animation frame within \d+ ms/);
    om.destroy();
  });

  it('macOS: a busy page that misses the quiet probe but hears the diagnosis\'s move is not rebuilt (it was only slow)', async () => {
    const { om, win } = await setup('darwin');
    let n = 0;
    win.webContents.sendInputEvent = (e: unknown) => {
      const k = win.sent.push(['input', e]);
      if (++n >= 2) om.pointerSeen(1); // the first injected move goes unanswered in time, the second is heard
      return k;
    };
    vi.advanceTimersByTime(QUIET_PROBE_GAP_MS);
    await wander(om, QUIET_MS + 3000);
    vi.advanceTimersByTime(QUIET_PROBE_MS + DEAF_PROBE_MS + 50);
    expect(probes(win)).toBe(2);
    expect(om.rebuilds).toBe(0);
    expect(win.forward).toBe(true);
    om.destroy();
  });

  it('macOS: the quiet check never asks for a relaunch, and rebuilds at most once every 10 minutes', async () => {
    const { om, still } = await setup('darwin');
    vi.advanceTimersByTime(QUIET_PROBE_GAP_MS);
    await wander(om, QUIET_MS + 3000);
    vi.advanceTimersByTime(QUIET_PROBE_MS + DEAF_PROBE_MS + 50);
    expect(om.rebuilds).toBe(1);
    // the fresh page never hears anything either (whatever the cause): the cursor wanders for minutes, far from the pet
    const fresh = h.FakeWin.all.at(-1)!;
    fresh.handlers['did-finish-load']();
    om.setShape(1, { full: false, rects: [core], hits: [core] });
    await wander(om, QUIET_REBUILD_GAP_MS - 60_000);
    vi.advanceTimersByTime(QUIET_PROBE_MS + DEAF_PROBE_MS + 50);
    expect([om.rebuilds, still.length]).toEqual([1, 0]);
    expect(probes(fresh)).toBeGreaterThan(1); // still probing (and re-arming), only not rebuilding
    om.destroy();
  });

  it('macOS: a deaf check that stops on its cooldown leaves an in-flight quiet probe alone (its answer is not the cursor)', async () => {
    const { om, win } = await setup('darwin');
    win.webContents.sendInputEvent = (e: unknown) => win.sent.push(['input', e]); // answered later, by hand
    vi.advanceTimersByTime(QUIET_PROBE_GAP_MS);
    for (let t = 0; probes(win) === 0 && t < 20_000; t += 100) {
      cursorAt = { x: 200 + ((t / 100) % 20) * 30, y: 200 + ((t / 100) % 7) * 25 };
      await vi.advanceTimersByTimeAsync(100);
    }
    expect(probes(win)).toBe(1);
    const o = (om as unknown as { overlays: Map<number, { rebuiltAt: number; heardAt: number; quietHeard: boolean }> }).overlays.get(1)!;
    o.rebuiltAt = Date.now(); // inside the rebuild cooldown: a non-firm detection returns without a diagnosis
    (om as unknown as { onDeaf(o: unknown, why: string, firm: boolean): void }).onDeaf(o, 'test', false);
    const heardBefore = o.heardAt;
    om.pointerSeen(1); // the quiet probe's answer
    expect([o.heardAt, o.quietHeard]).toEqual([heardBefore, true]);
    vi.advanceTimersByTime(QUIET_PROBE_MS + 50);
    expect(om.rebuilds).toBe(0);
    om.destroy();
  });

  it('macOS: no quiet probe in a fresh window\'s first 30 s, so a page still loading after a rebuild never asks for a relaunch', async () => {
    const { om, win, still } = await setup('darwin');
    vi.advanceTimersByTime(QUIET_PROBE_GAP_MS);
    await wander(om, QUIET_MS + 3000);
    vi.advanceTimersByTime(2 * DEAF_PROBE_MS + 50);
    expect(om.rebuilds).toBe(1);
    const fresh = h.FakeWin.all.at(-1)!;
    expect(fresh).not.toBe(win);
    fresh.handlers['did-finish-load']();
    om.setShape(1, { full: false, rects: [core], hits: [core] });
    await wander(om, 10_000); // the fresh page hears nothing yet, far from the pet
    vi.advanceTimersByTime(2 * DEAF_PROBE_MS + 50);
    expect([probes(fresh), om.rebuilds, still.length]).toEqual([0, 1, 0]);
    om.destroy();
  });

  it('macOS: a page that only lost macOS\'s forwarding hears the injected move: re-armed, never rebuilt, probed at most every 30 s, logged once', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'perch-overlay-log-'));
    h.state.logs = dir;
    const { om, win } = await setup('darwin');
    hearsInjected(om, win);
    vi.advanceTimersByTime(QUIET_PROBE_GAP_MS);
    await wander(om, QUIET_PROBE_GAP_MS - 1000);
    expect(probes(win)).toBe(1);
    await wander(om, 2 * QUIET_PROBE_GAP_MS);
    expect(probes(win)).toBe(3);
    vi.advanceTimersByTime(DEAF_PROBE_MS + 50);
    expect([om.rebuilds, om.deafDetections]).toEqual([0, 0]);
    expect(win.forward).toBe(true);
    const lines = readFileSync(join(dir, 'overlay.log'), 'utf8').split('\n').filter((l) => / quiet: /.test(l));
    expect(lines).toHaveLength(1); // at most every QUIET_HEARD_LOG_MS
    expect(QUIET_HEARD_LOG_MS).toBeGreaterThan(3 * QUIET_PROBE_GAP_MS);
    expect(lines[0]).toMatch(/hears a move injected into Chromium: macOS stopped forwarding moves \(re-armed\)/);
    om.destroy();
  });

  it('macOS: no quiet probe with the screen locked, under a native dialog, while a pet is held, or with the cursor still', async () => {
    const { om, win } = await setup('darwin');
    om.setSystemAway('locked', true);
    await wander(om, 3 * QUIET_MS);
    om.setSystemAway('locked', false);
    vi.advanceTimersByTime(3500);
    await om.yieldForDialog(async () => {
      await wander(om, 3 * QUIET_MS);
    });
    om.broadcastPet({ ...snap, mode: 'drag' } as never);
    await wander(om, 3 * QUIET_MS);
    om.broadcastPet(snap as never);
    vi.advanceTimersByTime(4 * QUIET_MS); // still
    expect(probes(win)).toBe(0);
    expect(om.rebuilds).toBe(0);
    om.destroy();
  });

  for (const platform of ['win32', 'linux'] as const) {
    it(`${platform}: no quiet check (Linux has no forwarding; Windows keeps the visit check)`, async () => {
      const { om, win } = await setup(platform);
      await wander(om, 4 * QUIET_MS);
      vi.advanceTimersByTime(DEAF_PROBE_MS + 50);
      expect([probes(win), om.rebuilds]).toEqual([0, 0]);
      om.destroy();
    });
  }

  it('overlay.log: a first line with the version, OS and accessibility, then each strike, the diagnosis, the probe and the rebuild', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'perch-overlay-log-'));
    h.state.logs = dir;
    h.state.ax = true;
    const { om } = await setup('darwin');
    tryToClick(om);
    tryToClick(om);
    vi.advanceTimersByTime(DEAF_PROBE_MS + 50);
    const log = readFileSync(join(dir, 'overlay.log'), 'utf8').split('\n').filter(Boolean);
    expect(log[0]).toMatch(/Perch 9\.9\.9 started: macOS .*Electron .*pid \d+, accessibility on, displays 1:0,0 1470x956@2x/);
    expect(log.filter((l) => / strike: /.test(l))).toHaveLength(2);
    expect(log.some((l) => /deaf: the page heard nothing on two visits .*interactive true.*on top true.*renderer pid 4242.*accessibility on/.test(l))).toBe(true);
    expect(log.some((l) => /probe: the page does not hear a move injected into Chromium either/.test(l))).toBe(true);
    expect(log.some((l) => /rebuilding its window/.test(l))).toBe(true);
    expect(om.clickHealth()).toMatch(/^accessibility on; display 1 heard the pointer never since it loaded; deaf strikes 2, detections 1, rebuilds 1$/);
    om.destroy();
  });

  it('a long overlay log is trimmed to its newest lines so the report still fits the issue link', () => {
    const facts = { version: '9.9.9', os: 'macOS 26.5', arch: 'arm64', electron: '45', locale: 'en', displays: [], pets: ['cat'], uptimeMin: 3, settings: {}, log: Array.from({ length: 50 }, (_, i) => `log line ${i} ${'x'.repeat(80)}`) };
    const overlay = Array.from({ length: 40 }, (_, i) => `2026-12-06T05:00:${String(i).padStart(2, '0')}Z [123] display 1: strike ${i}: ${'y'.repeat(260)}`);
    const link = issueLink({ ...facts, clicks: 'accessibility off', overlayLog: overlay }, 'pets stop taking clicks');
    expect(link.clipboard).toBe(false);
    expect(link.url.length).toBeLessThanOrEqual(MAX_ISSUE_URL);
    const body = new URL(link.url).searchParams.get('body')!;
    expect(body).toMatch(/strike 39:/); // the newest overlay lines stay
    expect(body).not.toMatch(/strike 0:/);
  });

  it('the bug report carries the click health and the overlay log', () => {
    const facts = { version: '9.9.9', os: 'macOS 26.5', arch: 'arm64', electron: '45', locale: 'en', displays: [], pets: ['cat'], uptimeMin: 3, settings: {}, log: [] };
    const text = buildReport({ ...facts, clicks: 'accessibility on; deaf strikes 2', overlayLog: ['x deaf: …'] });
    expect(text).toMatch(/- Clicks: accessibility on; deaf strikes 2/);
    expect(text).toMatch(/### Overlay log \(last 1 lines\)\n```\nx deaf: …\n```/);
    expect(buildReport(facts)).not.toMatch(/Clicks|Overlay log/);
  });
});

describe('accessibility changes (an AX client switches Chromium accessibility on or off): re-arm and watch closely', () => {
  it('pure: one strike makes the page deaf for AX_WATCH_MS after a change, two otherwise', () => {
    expect(axWatchStrikes(1000, -Infinity)).toBe(DEAF_STRIKES);
    expect(axWatchStrikes(1000, 1000)).toBe(1);
    expect(axWatchStrikes(1000 + AX_WATCH_MS, 1000)).toBe(1);
    expect(axWatchStrikes(1001 + AX_WATCH_MS, 1000)).toBe(DEAF_STRIKES);
    expect(axWatchStrikes(500, 1000)).toBe(DEAF_STRIKES); // a clock that went back: no watch
    // visitStep with need 1 fires on its first deaf visit, and never when the page heard the visit
    const visit = (heardAt: number, need?: number) => {
      let state = NEW_VISIT;
      let fired = false;
      const samples = [
        { now: 0, onPet: false, moved: true },
        { now: 250, onPet: true, moved: true },
        ...Array.from({ length: 6 }, (_, k) => ({ now: 500 + k * 250, onPet: true, moved: false })),
      ];
      let prevAt: number | null = null;
      for (const p of samples) {
        const r = visitStep({ ...p, live: true, takingClicks: true, prevAt, heardAt, state, need });
        state = r.state;
        prevAt = p.now;
        fired ||= r.fire;
      }
      return fired;
    };
    expect(visit(-Infinity)).toBe(false);
    expect(visit(-Infinity, 1)).toBe(true);
    expect(visit(300, 1)).toBe(false);
  });
});

describe.skipIf(process.platform === 'linux')('OverlayManager.onAccessibilityChanged (mac/win)', () => {
  const MAIN = { id: 1, bounds: { x: 0, y: 0, width: 1470, height: 956 }, workArea: { x: 0, y: 33, width: 1470, height: 923 }, scaleFactor: 2 };
  const snap = { x: 700, y: 900, width: 80, height: 80, visible: true, paused: false, mode: 'idle', anim: 'idle' };
  const core = { x: 676, y: 836, width: 48, height: 48 };
  const realPlatform = process.platform;
  let cursorAt = { x: 300, y: 300 };
  let dir = '';

  beforeEach(() => {
    vi.useFakeTimers();
    h.FakeWin.all = [];
    h.state.displays = [MAIN];
    dir = mkdtempSync(join(tmpdir(), 'perch-ax-log-'));
    h.state.logs = dir;
    h.state.ax = false;
    Object.defineProperty(h.state, 'cursor', { configurable: true, get: () => cursorAt, set: (v) => (cursorAt = v) });
    cursorAt = { x: 300, y: 300 };
    Object.defineProperty(process, 'platform', { value: 'darwin' });
  });
  afterEach(() => {
    vi.useRealTimers();
    Object.defineProperty(process, 'platform', { value: realPlatform });
    Object.defineProperty(h.state, 'cursor', { configurable: true, writable: true, value: { x: 5000, y: 5000 } });
  });

  async function setup(pet = snap) {
    const { OverlayManager } = await import('../src/main/overlay-manager.js');
    const om = new OverlayManager({
      preloadPath: '',
      htmlPath: '',
      demo: false,
      getConfig: () => ({ settings: { showOverFullscreen: true } }) as never,
      getSnapshot: () => pet as never,
      getPetGlobalRect: () => ({ x: pet.x - 40, y: pet.y - 80, width: 80, height: 80 }),
      onDisplaysChanged: () => undefined,
      onStillDeaf: () => undefined,
    });
    om.sync();
    const win = h.FakeWin.all[0];
    win.handlers['did-finish-load']();
    om.setShape(1, { full: false, rects: [core], hits: [core] });
    om.broadcastPet(pet as never);
    vi.advanceTimersByTime(1000);
    return { om, win };
  }
  /** onto the pet with a jiggle, a rest (clicking), then away; `heard`: a healthy page reports what it hears */
  function tryToClick(om: { pointerSeen(id: number): void }, heard = false) {
    const at = (x: number, y: number, ms: number) => {
      cursorAt = { x, y };
      if (heard) om.pointerSeen(1);
      vi.advanceTimersByTime(ms);
    };
    at(700, 860, 300);
    at(704, 862, 250);
    at(699, 857, 250);
    at(702, 861, 250);
    vi.advanceTimersByTime(2000);
    at(300, 300, 1500);
  }
  const log = () => readFileSync(join(dir, 'overlay.log'), 'utf8');

  it('puts every overlay back in a known-good input state at once, and logs the change with the window state', async () => {
    const { om, win } = await setup();
    om.setInteractive(1, true);
    win.setAlwaysOnTop(false); // whatever the AX client did to the window
    win.sent = [];
    h.state.ax = true;
    om.onAccessibilityChanged();
    expect([win.level, win.ignore, win.forward]).toEqual(['screen-saver', true, true]);
    expect(win.sent.some((m) => m[0] === 'overlay:force-ignore')).toBe(true); // the renderer hit-tests afresh
    expect(om.isInteractive(1)).toBe(false);
    expect(log()).toMatch(/accessibility on \(a screen reader, an automation or another accessibility client\); re-arming the overlays and watching the next visit to a pet closely \(display 1: /);
    om.destroy();
  });

  it('the cursor resting on a pet: the window keeps taking the clicks across a change, and the renderer re-hit-tests there', async () => {
    const { om, win } = await setup();
    cursorAt = { x: 700, y: 860 };
    om.setInteractive(1, true);
    win.sent = [];
    h.state.ax = true;
    om.onAccessibilityChanged();
    expect([win.ignore, om.isInteractive(1)]).toEqual([false, true]);
    expect(win.sent.find((m) => m[0] === 'overlay:rehit')?.[1]).toEqual({ x: 700, y: 860 });
    expect(win.sent.some((m) => m[0] === 'overlay:force-ignore')).toBe(false);
    om.destroy();
  });

  it('a client firing the event again and again with no change: re-armed every time, logged once a minute', async () => {
    const { om } = await setup();
    h.state.ax = true;
    for (let i = 0; i < 5; i++) {
      om.onAccessibilityChanged();
      vi.advanceTimersByTime(500);
    }
    expect(log().split('\n').filter((l) => /accessibility on \(/.test(l))).toHaveLength(1);
    h.state.ax = false;
    om.onAccessibilityChanged(); // a real change is always logged
    expect(log().split('\n').filter((l) => /accessibility (on|off) \(/.test(l))).toHaveLength(2);
    om.destroy();
  });

  it('a held pet keeps its input (re-arming would drop the drag); the level is still restored', async () => {
    const held = { ...snap, mode: 'drag' };
    const { om, win } = await setup(held);
    om.setInteractive(1, true);
    win.setAlwaysOnTop(false);
    h.state.ax = true;
    om.onAccessibilityChanged();
    expect([win.level, win.ignore]).toEqual(['screen-saver', false]);
    om.destroy();
  });

  it('within the watch, ONE deaf visit rebuilds the window; a healthy page never is; after the watch it takes two again', async () => {
    const a = await setup();
    h.state.ax = true;
    a.om.onAccessibilityChanged();
    tryToClick(a.om, true);
    vi.advanceTimersByTime(DEAF_PROBE_MS + 50);
    expect(a.om.rebuilds).toBe(0);
    tryToClick(a.om);
    vi.advanceTimersByTime(DEAF_PROBE_MS + 50);
    expect(a.om.rebuilds).toBe(1);
    expect(log()).toMatch(/the page heard nothing on a visit to a pet just after an accessibility change/);
    a.om.destroy();

    h.FakeWin.all = [];
    const b = await setup();
    h.state.ax = false;
    b.om.onAccessibilityChanged();
    vi.advanceTimersByTime(AX_WATCH_MS + 1000);
    tryToClick(b.om);
    vi.advanceTimersByTime(DEAF_PROBE_MS + 50);
    expect(b.om.rebuilds).toBe(0);
    tryToClick(b.om);
    vi.advanceTimersByTime(DEAF_PROBE_MS + 50);
    expect(b.om.rebuilds).toBe(1);
    b.om.destroy();
  });

  it('notices a change that came without an event (or with a stale flag) on its 2 s re-arm tick', async () => {
    const { om, win } = await setup();
    win.setAlwaysOnTop(false);
    h.state.ax = true; // e.g. AXManualAccessibility: the event said "off", the mode turned on later
    vi.advanceTimersByTime(REARM_FORWARDING_MS + 10);
    expect(log()).toMatch(/accessibility on \(a screen reader/);
    expect(win.level).toBe('screen-saver');
    tryToClick(om);
    vi.advanceTimersByTime(DEAF_PROBE_MS + 50);
    expect(om.rebuilds).toBe(1); // inside the watch: one deaf visit
    const lines = log().split('\n').filter((l) => /accessibility on \(/.test(l));
    vi.advanceTimersByTime(REARM_FORWARDING_MS * 3);
    expect(log().split('\n').filter((l) => /accessibility on \(/.test(l))).toHaveLength(lines.length); // once per change
    om.destroy();
  });
});

describe('quiet check (pure, click-through.ts quietStep)', () => {
  const run = (samples: { at: number; moved: boolean; heardAt?: number; live?: boolean }[]) => {
    let st = { since: null as number | null, moves: 0 };
    const fired: number[] = [];
    for (const x of samples) {
      const r = quietStep({ now: x.at, live: x.live ?? true, moved: x.moved, heardAt: x.heardAt ?? -Infinity, since: st.since, moves: st.moves });
      st = { since: r.since, moves: r.moves };
      if (r.fire) fired.push(x.at);
    }
    return fired;
  };
  const moving = (from: number, n: number, every = 250) => Array.from({ length: n }, (_, i) => ({ at: from + i * every, moved: true }));

  it('fires after QUIET_MS and QUIET_MIN_MOVES of unheard motion, once, then counts again', () => {
    const f = run(moving(0, 2 * QUIET_MIN_MOVES + 2));
    expect(f[0]).toBe(Math.max((QUIET_MIN_MOVES - 1) * 250, QUIET_MS));
    expect(f).toHaveLength(2);
  });

  it('pauses do not reset the count (a deaf page stays deaf), but too few moves never fire', () => {
    expect(run([...moving(0, 6), ...moving(20_000, 6)])).toEqual([20_000 + 5 * 250]);
    expect(run(moving(0, QUIET_MIN_MOVES - 1, 1000))).toEqual([]);
  });

  it('anything heard since the run began, or not live, starts over', () => {
    const heard = moving(0, 20).map((x) => ({ ...x, heardAt: x.at >= 2000 ? 2000 : -Infinity }));
    expect(run(heard)).toEqual([]);
    const away = moving(0, 30).map((x) => ({ ...x, live: x.at !== 2000 }));
    expect(run(away)).toEqual([2250 + Math.max((QUIET_MIN_MOVES - 1) * 250, QUIET_MS)]);
  });
});
