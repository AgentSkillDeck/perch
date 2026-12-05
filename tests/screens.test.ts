/**
 * Multi-monitor and HiDPI geometry with fake display layouts (no real monitors needed): Den › On screen
 * (src/shared/screens.ts), the walk back in when a screen goes away, and drags toward a screen the pet may not use.
 * Layouts are in DIP, as Electron reports them, at mixed scale factors.
 */
import { describe, expect, it } from 'vitest';
import { allowedDisplays, chosenDisplay, sanitizeScreenChoice, screenFromValue, screenOptions, screenSelect, type ScreenChoice } from '../src/shared/screens.js';
import { apply, createPet, floorY, homeWalls, reconcileDisplays, step, walkBackIn, wallsFor, type DisplayInfo, type PetEnv, type PetState } from '../src/shared/state-machine.js';
import { defaultSettings, sanitizeSettings } from '../src/shared/settings.js';

type D = DisplayInfo & { label?: string };
const r = (x: number, y: number, width: number, height: number) => ({ x, y, width, height });

/** three across, 1× / 2× / 1.5×: a 1080p on the left, the Retina main, a 4K at 150% on the right (bottoms aligned) */
const LEFT: D = { id: 7, label: 'DELL P2419H', bounds: r(-1920, -124, 1920, 1080), workArea: r(-1920, -124, 1920, 1080), scaleFactor: 1 };
const MAIN: D = { id: 1, label: 'Built-in Retina Display', bounds: r(0, 0, 1470, 956), workArea: r(0, 33, 1470, 853), scaleFactor: 2 };
const RIGHT: D = { id: 9, label: 'LG HDR 4K', bounds: r(1470, -1484, 2560, 1440 + 1000), workArea: r(1470, -1484, 2560, 2440), scaleFactor: 1.5 };
const THREE = [LEFT, MAIN, RIGHT];
/** a monitor stacked above the main one (negative y), Dock on its left edge */
const ABOVE: D = { id: 4, label: 'Studio Display', bounds: r(-200, -1440, 2560, 1440), workArea: r(-120, -1415, 2480, 1415), scaleFactor: 2 };
/** Windows-style: a taskbar at the top of a 125% screen */
const TOPBAR: D = { id: 5, label: '', bounds: r(0, 0, 1536, 864), workArea: r(0, 40, 1536, 824), scaleFactor: 1.25 };

const W = 64;
function env(displays: DisplayInfo[], over: Partial<PetEnv> = {}): PetEnv {
  return { displays, width: W, height: W, walkSpeed: 60, runSpeed: 260, walkAround: false, sleepWhenIdle: false, idleToSleepMs: 60_000, chaseCursor: false, cursor: null, paused: false, ...over };
}
function run(s: PetState, ms: number, e: PetEnv): PetState {
  for (let t = 0; t < ms; t += 50) s = step(s, 50, e, () => 0.5).state;
  return s;
}

describe('Den › On screen: which displays the pet may use', () => {
  it('All screens: every display, main first (createPet falls back to the first one)', () => {
    expect(allowedDisplays(THREE, 'all', MAIN.id).map((d) => d.id)).toEqual([1, 7, 9]);
    expect(createPet(allowedDisplays(THREE, 'all', MAIN.id)).displayId).toBe(MAIN.id);
  });

  it('Main screen: only the primary; with no primary known, the first display', () => {
    expect(allowedDisplays(THREE, 'main', RIGHT.id).map((d) => d.id)).toEqual([9]);
    expect(allowedDisplays(THREE, 'main').map((d) => d.id)).toEqual([7]);
  });

  it('one display: by id, else by its name (Windows can renumber a reconnected monitor)', () => {
    expect(allowedDisplays(THREE, { id: 9, label: 'LG HDR 4K' }, MAIN.id).map((d) => d.id)).toEqual([9]);
    const renumbered = [LEFT, MAIN, { ...RIGHT, id: 99 }];
    expect(allowedDisplays(renumbered, { id: 9, label: 'LG HDR 4K' }, MAIN.id).map((d) => d.id)).toEqual([99]);
    expect(chosenDisplay(THREE, { id: 3, label: '' })).toBeUndefined();
  });

  it('a chosen display that is unplugged falls back to the main screen; never an empty list', () => {
    expect(allowedDisplays([LEFT, MAIN], { id: 9, label: 'LG HDR 4K' }, MAIN.id).map((d) => d.id)).toEqual([1]);
    expect(allowedDisplays([], 'all', MAIN.id)).toEqual([]);
  });

  it('settings: defaults to All, keeps a valid choice, drops junk', () => {
    expect(defaultSettings().screen).toBe('all');
    expect(sanitizeSettings({ screen: 'main' }).screen).toBe('main');
    expect(sanitizeSettings({ screen: { id: 9, label: 'LG' } }).screen).toEqual({ id: 9, label: 'LG' });
    expect(sanitizeSettings({ screen: { id: 'x' } }).screen).toBe('all');
    expect(sanitizeSettings({ screen: 'left' }).screen).toBe('all');
    expect(sanitizeScreenChoice({ id: 2, label: 'x'.repeat(200) })).toEqual({ id: 2, label: 'x'.repeat(80) });
  });
});

describe('Den › On screen: the list', () => {
  it('names each screen, main first then left to right; unnamed ones are numbered, twins are told apart', () => {
    const twins = [{ ...RIGHT, label: 'DELL' }, { ...LEFT, label: 'DELL' }, MAIN, { ...TOPBAR, id: 6, bounds: r(4030, 0, 1536, 864) }];
    expect(screenOptions(twins, MAIN.id)).toEqual([
      { id: 1, label: 'Built-in Retina Display', primary: true },
      { id: 7, label: 'DELL', primary: false },
      { id: 9, label: 'DELL (2)', primary: false },
      { id: 6, label: 'Screen 4', primary: false },
    ]);
  });

  it('the select: hidden with one screen, a help line per choice, and an unplugged choice stays listed', () => {
    const one = screenOptions([MAIN], MAIN.id);
    expect(screenSelect('all', one).hidden).toBe(true);
    const many = screenOptions(THREE, MAIN.id);
    const all = screenSelect('all', many);
    expect(all.hidden).toBe(false);
    expect(all.options.map((o) => o.label)).toEqual(['All screens', 'Main screen', 'Built-in Retina Display (main)', 'DELL P2419H', 'LG HDR 4K']);
    expect(all.help).toBe('Drag your pet across to another screen.');
    expect(screenSelect('main', many).help).toBe('Stays on your main screen.');
    const right = screenSelect({ id: 9, label: 'LG HDR 4K' }, many);
    expect([right.value, right.help]).toEqual(['display:9', 'Stays on this screen.']);
    const gone = screenSelect({ id: 9, label: 'LG HDR 4K' }, one);
    expect(gone.hidden).toBe(false);
    expect(gone.options.at(-1)).toEqual({ value: 'display:9', label: 'LG HDR 4K (not connected)' });
    expect(gone.help).toBe('Not connected; your pet waits on the main screen.');
  });

  it('select values round-trip to choices', () => {
    const many = screenOptions(THREE, MAIN.id);
    const back: (ScreenChoice | null)[] = ['all', 'main', 'display:7', 'display:3', 'nope'].map((v) => screenFromValue(v, many));
    expect(back).toEqual(['all', 'main', { id: 7, label: 'DELL P2419H' }, null, null]);
  });
});

describe('a screen goes away: the pet walks back onto a visible one', () => {
  it('the left screen is unplugged: it appears at the main screen’s left edge, on the floor, and walks in', () => {
    const to = reconcileDisplays(THREE, [MAIN, RIGHT], { x: -500, y: floorY(LEFT), displayId: LEFT.id }, W / 2)!;
    expect(to).toEqual({ x: W / 2, y: floorY(MAIN), displayId: MAIN.id, walkTo: W / 2 + 6 * (W / 2) });
    // the controller's sequence: teleport, land, then a scripted walk in
    let s = apply({ ...createPet(THREE, { x: -500, displayId: LEFT.id }), mode: 'idle' }, { type: 'teleport', x: to.x, y: to.y, displayId: to.displayId }, env([MAIN, RIGHT])).state;
    s = run(s, 200, env([MAIN, RIGHT]));
    expect([s.mode, s.displayId, s.y]).toEqual(['idle', MAIN.id, floorY(MAIN)]);
    s = apply(s, { type: 'goTo', x: to.walkTo! }, env([MAIN, RIGHT])).state;
    expect([s.mode, s.facing]).toEqual(['walk', 1]);
    s = run(s, 6000, env([MAIN, RIGHT]));
    expect(s.x).toBeCloseTo(to.walkTo!, 0);
    expect(s.displayId).toBe(MAIN.id);
  });

  it('the right (1.5×) screen is unplugged: it comes in from the main screen’s right edge', () => {
    const to = walkBackIn([LEFT, MAIN], { x: 3000, y: 900 }, W / 2)!;
    expect(to.displayId).toBe(MAIN.id);
    expect(to.x).toBe(homeWalls(MAIN, W / 2).right);
    expect(to.targetX).toBeLessThan(to.x);
  });

  it('a screen stacked above (negative y) goes away: the nearer edge of the main screen', () => {
    const to = walkBackIn([MAIN], { x: 1200, y: -40 }, W / 2)!;
    expect([to.displayId, to.x, to.y]).toEqual([MAIN.id, homeWalls(MAIN, W / 2).right, floorY(MAIN)]);
  });

  it('a narrow screen never walks it past the middle', () => {
    const tiny: D = { id: 2, bounds: r(0, 0, 300, 400), workArea: r(0, 0, 300, 400) };
    const to = walkBackIn([tiny], { x: -10, y: 0 }, W / 2)!;
    expect(to.targetX).toBe(150);
  });

  it('choosing a screen in the Den is the same as the others going away (the filtered list no longer has it)', () => {
    const to = reconcileDisplays(THREE, allowedDisplays(THREE, { id: 9, label: '' }, MAIN.id), { x: 700, y: floorY(MAIN), displayId: MAIN.id }, W / 2)!;
    expect(to.displayId).toBe(RIGHT.id);
    expect(to.x).toBe(homeWalls(RIGHT, W / 2).left);
    expect(to.y).toBe(floorY(RIGHT));
  });
});

describe('drag across screens', () => {
  const grabbed = (d: DisplayInfo, x: number) => ({ ...createPet(THREE, { x, displayId: d.id }), mode: 'drag' as const });

  it('All screens: a drag carries it onto the 1.5× screen and a drop lands it on that floor', () => {
    let s = apply(grabbed(MAIN, 1400), { type: 'dragMove', x: 2500, y: 300 }, env(THREE)).state;
    expect([s.displayId, s.x, s.y]).toEqual([RIGHT.id, 2500, 300]);
    s = apply(s, { type: 'dragEnd', vx: 0, vy: 0 }, env(THREE)).state;
    s = run(s, 4000, env(THREE));
    expect([s.displayId, s.y]).toEqual([RIGHT.id, floorY(RIGHT)]);
  });

  it('Main screen only: dragged toward another screen it stops at the edge, and drops on the main floor', () => {
    const only = allowedDisplays(THREE, 'main', MAIN.id);
    let s = apply(grabbed(MAIN, 1400), { type: 'dragMove', x: 2500, y: 300 }, env(only)).state;
    expect([s.displayId, s.x, s.y]).toEqual([MAIN.id, 1469, 300]);
    s = apply(s, { type: 'dragMove', x: -900, y: -60 }, env(only)).state;
    expect([s.x, s.y]).toEqual([0, 0]);
    s = run(apply(s, { type: 'dragEnd', vx: -1500, vy: 0 }, env(only)).state, 4000, env(only));
    expect([s.displayId, s.y]).toEqual([MAIN.id, floorY(MAIN)]);
    expect(s.x).toBeGreaterThanOrEqual(W / 2);
  });

  it('a throw toward a screen that is not allowed bounces off the wall instead of crossing', () => {
    const only = allowedDisplays(THREE, 'main', MAIN.id);
    expect(wallsFor(only, MAIN, W / 2)).toEqual({ left: W / 2, right: 1470 - W / 2 });
    expect(wallsFor(THREE, MAIN, W / 2).left).toBeNull(); // with all screens, the left screen is next door
  });
});

describe('menu bar, Dock and taskbar per screen', () => {
  it('each screen’s floor is its own work area bottom (Dock on the main, none on the 1080p, a top taskbar)', () => {
    expect(floorY(MAIN)).toBe(886);
    expect(floorY(LEFT)).toBe(956);
    expect(floorY(TOPBAR)).toBe(864);
    expect(floorY(ABOVE)).toBe(0);
  });

  it('a Dock on the left edge of a secondary screen is a wall the pet walks up to, not under', () => {
    const w = homeWalls(ABOVE, W / 2);
    expect(w.left).toBe(-120 + W / 2);
    let s: PetState = { ...createPet([ABOVE, MAIN], { x: 0, displayId: ABOVE.id }), mode: 'idle' };
    s = run(apply(s, { type: 'goTo', x: -5000 }, env([ABOVE, MAIN])).state, 8000, env([ABOVE, MAIN]));
    expect(s.x).toBe(w.left);
    expect(s.displayId).toBe(ABOVE.id);
  });
});

describe('HiDPI: the pet is the same size on every screen', () => {
  it('geometry is DIP: the same walk on a 1× and a 2× copy of a screen gives the same path', () => {
    const at = (scaleFactor: number): number[] => {
      const d: D = { ...MAIN, scaleFactor };
      let s: PetState = { ...createPet([d], { x: 200, displayId: d.id }), mode: 'idle' };
      s = apply(s, { type: 'goTo', x: 1000 }, env([d])).state;
      const xs: number[] = [];
      for (let i = 0; i < 40; i++) {
        s = step(s, 50, env([d]), () => 0.5).state;
        xs.push(s.x);
      }
      return xs;
    };
    expect(at(1)).toEqual(at(2));
    expect(at(1.5)).toEqual(at(3));
  });
});
