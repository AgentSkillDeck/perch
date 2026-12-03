import { describe, expect, it } from 'vitest';
import { fullscreenDisplays, ledgesFrom, parseMacWindows, parseWinWindows, type Ledge, type WinRect } from '../src/shared/perch-windows.js';
import {
  apply,
  createPet,
  floorY,
  homeWalls,
  ledgeEnv,
  planHop,
  ride,
  step,
  type DisplayInfo,
  type PetEnv,
  type PetEvent,
  type PetState,
} from '../src/shared/state-machine.js';

const D1: DisplayInfo = { id: 1, bounds: { x: 0, y: 0, width: 1440, height: 900 }, workArea: { x: 0, y: 25, width: 1440, height: 800 } };
const D2: DisplayInfo = { id: 2, bounds: { x: 1440, y: 0, width: 1280, height: 900 }, workArea: { x: 1440, y: 25, width: 1280, height: 800 } };

function env(over: Partial<PetEnv> = {}): PetEnv {
  return {
    displays: [D1],
    width: 64,
    height: 64,
    walkSpeed: 50,
    runSpeed: 200,
    walkAround: true,
    sleepWhenIdle: false,
    idleToSleepMs: 60_000,
    chaseCursor: false,
    cursor: null,
    paused: false,
    ...over,
  };
}

function seeded(seed = 1) {
  let s = seed;
  return () => {
    s = (s * 48271) % 2147483647;
    return s / 2147483647;
  };
}

function run(state: PetState, ms: number, e: PetEnv | ((t: number) => PetEnv), rng = seeded(), tick = 33) {
  const events: PetEvent[] = [];
  let t = 0;
  while (t < ms) {
    const r = step(state, tick, typeof e === 'function' ? e(t) : e, rng);
    state = r.state;
    events.push(...r.events);
    t += tick;
  }
  return { state, events };
}

/** A pet standing on the floor of D1 at x. */
function onFloor(x: number, mode: PetState['mode'] = 'idle'): PetState {
  return { ...createPet([D1]), mode, x, y: floorY(D1), modeDurationMs: 60_000 };
}

const win = (id: number, x: number, y: number, width = 600, height = 400): WinRect => ({ id, x, y, width, height });

describe('ledgesFrom: which window edges are furniture', () => {
  it('gives one ledge per visible window edge, front to back', () => {
    const l = ledgesFrom([win(1, 100, 300), win(2, 800, 200)], [D1]);
    expect(l.map((x) => x.id)).toEqual([1, 2]);
    expect(l[0]).toEqual({ id: 1, displayId: 1, y: 300, left: 100, right: 700, winX: 100 });
  });

  it('skips small windows (palettes, popups)', () => {
    expect(ledgesFrom([win(1, 100, 300, 120, 400), win(2, 100, 300, 600, 50)], [D1])).toEqual([]);
  });

  it('cuts out the part of an edge covered by a window in front', () => {
    // window 1 in front covers x 300..700 at window 2's top edge (y 400)
    const l = ledgesFrom([win(1, 300, 350, 400, 300), win(2, 100, 400, 1000, 300)], [D1]);
    const two = l.filter((x) => x.id === 2);
    expect(two.map((x) => [x.left, x.right])).toEqual([
      [100, 300],
      [700, 1100],
    ]);
  });

  it('a window in front that ends above the edge does not cover it', () => {
    const l = ledgesFrom([win(1, 300, 100, 400, 200), win(2, 100, 400, 1000, 300)], [D1]);
    expect(l.filter((x) => x.id === 2)).toHaveLength(1);
  });

  it('never perches on a display showing a full-screen app', () => {
    const wins = [win(1, 0, 0, 1440, 900), win(2, 100, 300)];
    expect(fullscreenDisplays(wins, [D1, D2])).toEqual(new Set([1]));
    expect(ledgesFrom(wins, [D1])).toEqual([]);
    // the other display still has its windows
    expect(ledgesFrom([...wins, win(3, 1600, 300)], [D1, D2]).map((x) => x.id)).toEqual([3]);
  });

  it('skips an edge under the menu bar, off screen or right on the floor', () => {
    expect(ledgesFrom([win(1, 100, 10)], [D1])).toEqual([]); // above the work area
    expect(ledgesFrom([win(1, 100, 810)], [D1])).toEqual([]); // 15 px above the floor
    expect(ledgesFrom([win(1, 3000, 300)], [D1])).toEqual([]); // not on any display
  });

  it('splits a window across two displays into one ledge per display', () => {
    const l = ledgesFrom([win(1, 1200, 300, 600, 400)], [D1, D2]);
    expect(l.map((x) => [x.displayId, x.left, x.right])).toEqual([
      [1, 1200, 1440],
      [2, 1440, 1800],
    ]);
  });
});

describe('helper output parsing (bounds only)', () => {
  it('macOS: normal visible windows of other apps only', () => {
    const line = JSON.stringify([
      [11, 12, 13, 14, 15],
      [500, 77, 500, 500, 500],
      [0, 0, 25, 0, 0],
      [1, 1, 1, 0, 1],
      [
        { X: 1, Y: 2, Width: 300, Height: 200 },
        { X: 0, Y: 0, Width: 100, Height: 100 },
        { X: 0, Y: 0, Width: 1440, Height: 25 },
        { X: 5, Y: 5, Width: 300, Height: 300 },
        { X: 9, Y: 30, Width: 400, Height: 300 },
      ],
    ]);
    expect(parseMacWindows(line, 77)).toEqual([
      { id: 11, x: 1, y: 2, width: 300, height: 200 },
      { id: 15, x: 9, y: 30, width: 400, height: 300 },
    ]);
  });

  it('macOS: anything else is not a snapshot', () => {
    expect(parseMacWindows('nope', 1)).toBeNull();
    expect(parseMacWindows('[[1],[2]]', 1)).toBeNull();
    expect(parseMacWindows(JSON.stringify([[1], [2], [0], [1], []]), 1)).toBeNull();
  });

  it('Windows: rows of six numbers, own process left out', () => {
    expect(parseWinWindows('[[101,9,0,0,800,600],[102,4,10,20,300,200]]', 9)).toEqual([{ id: 102, x: 10, y: 20, width: 300, height: 200 }]);
    expect(parseWinWindows('[[1,2,3]]', 9)).toBeNull();
    expect(parseWinWindows('{}', 9)).toBeNull();
  });
});

describe('hopping onto a window', () => {
  const ledges = ledgesFrom([win(7, 300, 400, 600, 300)], [D1]);

  it('plans a leap onto the frontmost window from below it', () => {
    const p = planHop(onFloor(500), env({ ledges }));
    expect(p).not.toBeNull();
    expect(p!.ledge.id).toBe(7);
    expect(p!.reach).toBe(true);
    expect(p!.x).toBe(500);
    expect(p!.vy).toBeLessThan(0);
  });

  it('leaps and lands on the ledge, perched', () => {
    const e = env({ ledges });
    let s = apply(onFloor(250), { type: 'hop' }, e).state;
    expect(s.mode).toBe('fall');
    const r = run(s, 2000, e);
    s = r.state;
    expect(r.events.some((ev) => ev.type === 'perched' && ev.id === 7)).toBe(true);
    expect(s.perch?.id).toBe(7);
    expect(s.y).toBe(400);
    expect(s.x).toBeGreaterThanOrEqual(300 + 32);
    expect(s.x).toBeLessThanOrEqual(900 - 32);
  });

  it('walks below a far window first', () => {
    const s = apply(onFloor(1300), { type: 'hop' }, env({ ledges })).state;
    expect(s.mode).toBe('walk');
    expect(s.walkTargetX).toBeLessThan(900);
  });

  it('does not hop onto a ledge too narrow or too close to the top', () => {
    const narrow: Ledge[] = [{ id: 1, displayId: 1, y: 400, left: 100, right: 150, winX: 100 }];
    expect(planHop(onFloor(120), env({ ledges: narrow }))).toBeNull();
    const high: Ledge[] = [{ id: 1, displayId: 1, y: 60, left: 100, right: 800, winX: 100 }];
    expect(planHop(onFloor(300), env({ ledges: high }))).toBeNull();
  });

  it('only hops to ledges on its own display', () => {
    const other = ledgesFrom([win(3, 1600, 300)], [D1, D2]);
    expect(planHop(onFloor(500), env({ displays: [D1, D2], ledges: other }))).toBeNull();
  });

  it('a thrown pet can land on a window', () => {
    const e = env({ ledges });
    let s = apply(onFloor(600), { type: 'dragStart' }, e).state;
    s = apply(s, { type: 'dragMove', x: 600, y: 200 }, e).state;
    s = apply(s, { type: 'dragEnd', vx: 0, vy: 0 }, e).state;
    s = run(s, 2000, e).state;
    expect(s.perch?.id).toBe(7);
  });
});

/** A pet perched on window 7 (x 300..900, top 400) at x 600. */
function perched(): { s: PetState; ledge: Ledge } {
  const ledge = ledgesFrom([win(7, 300, 400, 600, 300)], [D1])[0];
  return { s: { ...onFloor(600), y: 400, perch: ledge }, ledge };
}

describe('riding and falling off', () => {
  it('a perched pet treats the ledge as its floor and walls', () => {
    const { s, ledge } = perched();
    const e = ledgeEnv(env({ ledges: [ledge] }), ledge);
    expect(floorY(e.displays[0])).toBe(400);
    expect(homeWalls(e.displays[0], 32)).toEqual({ left: 332, right: 868 });
    // wandering around for a minute never leaves the ledge
    const r = run({ ...s, modeDurationMs: 0 }, 60_000, env({ ledges: [ledge] }));
    expect(r.state.perch?.id).toBe(7);
    expect(r.state.y).toBe(400);
    expect(r.state.x).toBeGreaterThanOrEqual(332);
    expect(r.state.x).toBeLessThanOrEqual(868);
  });

  it('rides along when the window moves', () => {
    const { s } = perched();
    const moved = ledgesFrom([win(7, 400, 300, 600, 300)], [D1]);
    const r = step(s, 33, env({ ledges: moved }));
    expect(r.state.perch?.id).toBe(7);
    expect(r.state.x).toBeCloseTo(700);
    expect(r.state.y).toBe(300);
  });

  it('rides onto another display with its window', () => {
    const { s } = perched();
    const moved = ledgesFrom([win(7, 1500, 400, 600, 300)], [D1, D2]);
    const r = step(s, 33, env({ displays: [D1, D2], ledges: moved }));
    expect(r.state.displayId).toBe(2);
    expect(r.state.x).toBeCloseTo(1800);
    expect(r.events).toContainEqual({ type: 'display-changed', from: 1, to: 2 });
  });

  it('falls to the floor, with the landing, when the window closes or minimises', () => {
    const { s } = perched();
    const r = run(s, 2500, env({ ledges: [], walkAround: false }));
    expect(r.events[0]).toEqual({ type: 'unperched', reason: 'gone' });
    expect(r.events.some((ev) => ev.type === 'landed')).toBe(true);
    expect(r.state.perch ?? null).toBeNull();
    expect(r.state.y).toBe(floorY(D1));
    expect(r.state.x).toBe(600); // straight down
  });

  it('falls when a window in front covers the edge under it', () => {
    const { s } = perched();
    const covered = ledgesFrom([win(9, 500, 350, 300, 400), win(7, 300, 400, 600, 300)], [D1]);
    const r = step(s, 33, env({ ledges: covered }));
    expect(r.events).toContainEqual({ type: 'unperched', reason: 'gone' });
    expect(r.state.mode).toBe('fall');
  });

  it('does not land back on the window it is falling from', () => {
    const { s, ledge } = perched();
    const partly = ledgesFrom([win(9, 500, 350, 300, 400), win(7, 300, 400, 600, 300)], [D1]);
    expect(partly.some((l) => l.id === 7)).toBe(true);
    const r = run(s, 2500, env({ ledges: partly }));
    expect(r.state.perch ?? null).toBeNull();
    expect(r.state.y).toBe(floorY(D1));
    void ledge;
  });

  it('drops when the mode goes off, holds still while no snapshot has come yet', () => {
    const { s } = perched();
    expect(ride(s.perch!, s.x, env({ ledges: null }))).toEqual({ kind: 'stay' });
    const held = run(s, 2000, env({ ledges: null })).state;
    expect(held.perch?.id).toBe(7);
    expect(held.y).toBe(400);
    const r = step(s, 33, env());
    expect(r.events).toContainEqual({ type: 'unperched', reason: 'off' });
    expect(run(r.state, 2500, env()).state.y).toBe(floorY(D1));
  });

  it('never sleeps on a window: hops down first, then sleeps on the floor', () => {
    const { s, ledge } = perched();
    const e = env({ ledges: [ledge], sleepWhenIdle: true, idleToSleepMs: 1000 });
    const r = run({ ...s, sinceInteractionMs: 5000 }, 4000, e);
    expect(r.events).toContainEqual({ type: 'unperched', reason: 'sleep' });
    expect(r.state.perch ?? null).toBeNull();
    expect(r.state.mode).toBe('sleep');
    expect(r.state.y).toBe(floorY(D1));
    // a nap from the menu also hops down
    expect(apply(s, { type: 'nap' }, env({ ledges: [ledge] })).state.mode).toBe('fall');
  });

  it('a drag takes the pet off the window', () => {
    const { s, ledge } = perched();
    const r = apply(s, { type: 'dragStart' }, env({ ledges: [ledge] }));
    expect(r.state.perch ?? null).toBeNull();
    expect(r.state.mode).toBe('drag');
  });

  it('hops down on request', () => {
    const { s, ledge } = perched();
    const e = env({ ledges: [ledge] });
    const r = apply(s, { type: 'hopDown' }, e);
    expect(r.state.mode).toBe('fall');
    expect(r.events).toContainEqual({ type: 'unperched', reason: 'hop' });
    expect(run(r.state, 2500, e).state.y).toBe(floorY(D1));
  });

  it('a fetch while perched jumps down for the ball', () => {
    const { s, ledge } = perched();
    const e = env({ ledges: [ledge] });
    const r = apply(s, { type: 'startTrick', id: 'fetch', motion: 'fetch', holdMs: 5000 }, e);
    expect(r.state.perch ?? null).toBeNull();
    expect(run(r.state, 1500, e).state.y).toBe(floorY(D1));
  });

  it('with the mode off nothing changes: no ledges, no landing on windows', () => {
    const s = { ...createPet([D1]), x: 600, y: 200 };
    const r = run(s, 2000, env());
    expect(r.state.y).toBe(floorY(D1));
    expect(r.state.perch).toBeUndefined();
  });
});
