/**
 * Beta.1 bug: "when multiple screens are connected, sometimes it moves automatically with the cursor".
 * A fake two-display layout: a 1× display LEFT of the primary (negative x) and a 2× Retina primary, bottoms aligned so
 * the pet could walk across. The pet must never change display on its own; only drag / throw, Bring here (a teleport
 * that names the display) or its display going away move it.
 */
import { describe, expect, it } from 'vitest';
import {
  apply,
  clampToHome,
  createPet,
  cursorOnDisplay,
  displaySetChanged,
  floorY,
  homeWalls,
  reconcileDisplays,
  step,
  type DisplayInfo,
  type PetEnv,
  type PetEvent,
  type PetState,
} from '../src/shared/state-machine.js';
import { IDLE_BEHAVIOUR, type BehaviourPick } from '../src/shared/behaviour/chooser.js';
import type { BehaviourDef } from '../src/shared/species/types.js';

/** left external monitor, 1×, at negative x; its bottom lines up with the primary's */
const LEFT: DisplayInfo = { id: 7, bounds: { x: -1920, y: -124, width: 1920, height: 1080 }, workArea: { x: -1920, y: -124, width: 1920, height: 1080 }, scaleFactor: 1 };
/** built-in Retina primary, 2×, menu bar on top, Dock at the bottom */
const MAIN: DisplayInfo = { id: 1, bounds: { x: 0, y: 0, width: 1470, height: 956 }, workArea: { x: 0, y: 33, width: 1470, height: 853 }, scaleFactor: 2 };
const DISPLAYS = [MAIN, LEFT];
const W = 64;

function env(over: Partial<PetEnv> = {}): PetEnv {
  return {
    displays: DISPLAYS,
    width: W,
    height: W,
    walkSpeed: 60,
    runSpeed: 260,
    walkAround: true,
    sleepWhenIdle: false,
    idleToSleepMs: 60_000,
    chaseCursor: true,
    cursor: null,
    paused: false,
    ...over,
  };
}

function seeded(seed = 7) {
  let s = seed;
  return () => {
    s = (s * 48271) % 2147483647;
    return s / 2147483647;
  };
}

function grounded(x: number, d = MAIN): PetState {
  return { ...createPet(DISPLAYS, { x, y: floorY(d), displayId: d.id }), mode: 'idle', modeDurationMs: 0 };
}

function run(state: PetState, ms: number, e: PetEnv | ((t: number) => PetEnv), rng = seeded(), tick = 33) {
  const events: PetEvent[] = [];
  const xs: number[] = [];
  let t = 0;
  while (t < ms) {
    const r = step(state, tick, typeof e === 'function' ? e(t) : e, rng);
    state = r.state;
    events.push(...r.events);
    xs.push(state.x);
    t += tick;
  }
  return { state, events, xs };
}

const pick = (body: BehaviourDef['body'], anim: BehaviourDef['anim'] = 'walk'): BehaviourPick => ({
  def: { ...IDLE_BEHAVIOUR, id: `test-${body}`, body, anim },
  variant: 0,
  durationMs: 6000,
  score: 1,
});

describe('fake layout sanity', () => {
  it('the displays touch at x = 0 with bottoms aligned, so a walk could cross if it were allowed', () => {
    expect(LEFT.bounds.x + LEFT.bounds.width).toBe(MAIN.bounds.x);
    expect(LEFT.bounds.y + LEFT.bounds.height).toBe(MAIN.bounds.y + MAIN.bounds.height);
    expect(homeWalls(MAIN, W / 2)).toEqual({ left: 32, right: 1470 - 32 });
    expect(homeWalls(LEFT, W / 2)).toEqual({ left: -1920 + 32, right: -32 });
  });
});

describe('the cursor on another display is ignored', () => {
  it('cursorOnDisplay handles negative origins', () => {
    expect(cursorOnDisplay(DISPLAYS, MAIN.id, { x: -10, y: 500 })).toBeNull();
    expect(cursorOnDisplay(DISPLAYS, LEFT.id, { x: -10, y: 500 })).toEqual({ x: -10, y: 500 });
    expect(cursorOnDisplay(DISPLAYS, LEFT.id, { x: 0, y: 500 })).toBeNull(); // x = 0 is the primary's first column
    expect(cursorOnDisplay(DISPLAYS, MAIN.id, null)).toBeNull();
  });

  it('a cursor on the left display never starts a chase (legacy decide or approachCursor)', () => {
    const p = grounded(200);
    const legacy = run(p, 3000, env({ cursor: { x: -900, y: 600 } }), () => 0.1);
    expect(legacy.events.some((x) => x.type === 'chase-start')).toBe(false);
    const viaChooser = apply(p, { type: 'behave', pick: pick('approachCursor', 'run') }, env({ cursor: { x: -900, y: 600 } }));
    expect(viaChooser.state.chasing).toBe(false);
    expect(viaChooser.state.mode).toBe('idle');
  });

  it('a chase ends the moment the cursor leaves for the other display, without following it', () => {
    let s = grounded(1200);
    const e = (t: number) => env({ cursor: t < 400 ? { x: 300, y: 600 } : { x: -1500, y: 300 } });
    const r = run({ ...s, mode: 'run', chasing: true, modeDurationMs: 8000 }, 3000, e);
    s = r.state;
    expect(r.events.some((x) => x.type === 'chase-end')).toBe(true);
    expect(s.displayId).toBe(MAIN.id);
    expect(Math.min(...r.xs)).toBeGreaterThan(300); // stopped running, never reached the edge
  });
});

describe('autonomous targets stay on the current display', () => {
  it('the chase target is clamped to the pet’s display: a cursor at its very edge never pulls the pet across', () => {
    const p = { ...grounded(700), mode: 'run' as const, chasing: true, modeDurationMs: 8000 };
    const r = run(p, 6000, env({ cursor: { x: 1, y: 900 } }));
    expect(r.events.some((x) => x.type === 'display-changed')).toBe(false);
    expect(r.state.displayId).toBe(MAIN.id);
    expect(Math.min(...r.xs)).toBeGreaterThanOrEqual(32);
    expect(clampToHome(MAIN, W / 2, -500)).toBe(32);
  });

  it('wander, patrol and zoomies next to the shared edge turn back at the pet’s own wall', () => {
    for (const body of ['wander', 'patrol', 'zoomies'] as const) {
      for (let seed = 1; seed < 30; seed++) {
        const p = apply(grounded(40), { type: 'behave', pick: pick(body) }, env(), seeded(seed)).state;
        const r = run(p, 8000, env(), seeded(seed));
        expect(r.events.some((x) => x.type === 'display-changed'), `${body} seed ${seed}`).toBe(false);
        expect(Math.min(...r.xs), `${body} seed ${seed}`).toBeGreaterThanOrEqual(32);
      }
    }
  });

  it('fetch: a ball that lands on the other display is fetched at the pet’s edge', () => {
    let s = apply(grounded(100), { type: 'startTrick', id: 'fetch', motion: 'fetch', holdMs: 5000 }, env()).state;
    s = apply(s, { type: 'fetchTarget', x: -700 }, env()).state;
    expect(s.trick?.targetX).toBe(32);
    const r = run(s, 6000, env());
    expect(r.events.some((x) => x.type === 'display-changed')).toBe(false);
    expect(Math.min(...r.xs)).toBeGreaterThanOrEqual(32);
  });

  it('no migration without a user action: 20 simulated minutes of legacy behaviour with the cursor darting between displays', () => {
    const rng = seeded(42);
    // the cursor alternates between the left display and the primary's left edge every 700 ms
    const e = (t: number) => env({ cursor: Math.floor(t / 700) % 2 ? { x: -40, y: 700 } : { x: 4, y: 880 } });
    const r = run(grounded(60), 20 * 60_000, e, rng, 50);
    expect(r.events.filter((x) => x.type === 'display-changed')).toEqual([]);
    expect(r.state.displayId).toBe(MAIN.id);
    expect(Math.min(...r.xs)).toBeGreaterThanOrEqual(32);
  });

  it('the same on the left display (negative x), with a chooser picking every travelling body', () => {
    const bodies = ['wander', 'patrol', 'approachCursor', 'zoomies'] as const;
    let i = 0;
    const choose = () => pick(bodies[i++ % bodies.length], 'walk');
    const e = (t: number) => env({ choose, nowMs: t, cursor: Math.floor(t / 900) % 2 ? { x: 10, y: 500 } : { x: -3, y: 900 } });
    const r = run(grounded(-60, LEFT), 10 * 60_000, e, seeded(3), 50);
    expect(r.events.filter((x) => x.type === 'display-changed')).toEqual([]);
    expect(r.state.displayId).toBe(LEFT.id);
    expect(Math.max(...r.xs)).toBeLessThanOrEqual(-32);
  });

  it('a pet left outside its display by a layout change is held on it, not handed to the neighbour', () => {
    const s = { ...grounded(200), x: -150 }; // global x now on LEFT, but the pet belongs to MAIN
    const r = run(s, 1000, env({ walkAround: false, chaseCursor: false }));
    expect(r.events.some((x) => x.type === 'display-changed')).toBe(false);
    expect(r.state.displayId).toBe(MAIN.id);
    expect(r.state.x).toBe(32);
  });
});

describe('user actions still move the pet between displays', () => {
  it('drag onto the left display changes display', () => {
    let s = apply(grounded(300), { type: 'dragStart' }, env()).state;
    const r = apply(s, { type: 'dragMove', x: -800, y: 400 }, env());
    s = r.state;
    expect(s.displayId).toBe(LEFT.id);
    expect(r.events).toContainEqual({ type: 'display-changed', from: MAIN.id, to: LEFT.id });
  });

  it('a throw toward the left display lands on it', () => {
    let s = apply(grounded(80), { type: 'dragStart' }, env()).state;
    s = apply(s, { type: 'dragMove', x: 40, y: 500 }, env()).state;
    s = apply(s, { type: 'dragEnd', vx: -1400, vy: -300 }, env()).state;
    const r = run(s, 4000, env({ chaseCursor: false }));
    expect(r.state.displayId).toBe(LEFT.id);
    expect(r.state.y).toBe(floorY(LEFT));
  });

  it('Bring here names the cursor’s display', () => {
    const r = apply(grounded(300), { type: 'teleport', x: -1000, y: 900, displayId: LEFT.id }, env());
    expect(r.state.displayId).toBe(LEFT.id);
    expect(r.events).toContainEqual({ type: 'display-changed', from: MAIN.id, to: LEFT.id });
  });

  it('a teleport on the pet’s own bottom edge keeps its display (no nearest-display tie-break)', () => {
    // a display stacked BELOW the primary, sharing the y = 956 edge; MAIN with no Dock reaches the bottom
    const below: DisplayInfo = { id: 9, bounds: { x: 0, y: 956, width: 1470, height: 900 }, workArea: { x: 0, y: 956, width: 1470, height: 900 } };
    const flat: DisplayInfo = { ...MAIN, workArea: { x: 0, y: 33, width: 1470, height: 923 } };
    const e = env({ displays: [below, flat] });
    const s: PetState = { ...createPet([below, flat], { x: 500, displayId: flat.id }), mode: 'idle', modeDurationMs: 1e9 };
    const r = apply({ ...s, y: floorY(flat) }, { type: 'teleport', x: 600, y: floorY(flat) }, e);
    expect(r.state.displayId).toBe(flat.id);
    expect(r.events.some((x) => x.type === 'display-changed')).toBe(false);
  });
});

describe('display changes', () => {
  it('display removal: the pet appears at the near edge of the remaining display and walks in (walkTo)', () => {
    const pet = { x: -500, y: floorY(LEFT), displayId: LEFT.id };
    const to = reconcileDisplays(DISPLAYS, [MAIN], pet, W / 2);
    expect(to).toEqual({ x: W / 2, y: floorY(MAIN), displayId: MAIN.id, walkTo: W / 2 + 3 * W });
    const s = apply({ ...grounded(-500, LEFT) }, { type: 'teleport', ...to! }, env({ displays: [MAIN] }));
    expect(s.state.displayId).toBe(MAIN.id);
    const landed = run(s.state, 3000, env({ displays: [MAIN], chaseCursor: false, walkAround: false }));
    expect(landed.state.displayId).toBe(MAIN.id);
    expect(landed.state.y).toBe(floorY(MAIN));
  });

  it('display removal picks the nearest remaining display; the state machine recovers on its own too', () => {
    expect(reconcileDisplays(DISPLAYS, [MAIN], { x: -500, y: 900, displayId: LEFT.id })?.displayId).toBe(MAIN.id);
    const r = run(grounded(-500, LEFT), 2000, env({ displays: [MAIN], chaseCursor: false }));
    expect(r.state.displayId).toBe(MAIN.id);
    expect(r.state.x).toBeGreaterThanOrEqual(0);
  });

  it('the left display moved to the right of the primary: the pet keeps its relative spot on it', () => {
    const moved: DisplayInfo = { ...LEFT, bounds: { ...LEFT.bounds, x: 1470 }, workArea: { ...LEFT.workArea, x: 1470 } };
    const to = reconcileDisplays(DISPLAYS, [MAIN, moved], { x: -480, y: floorY(LEFT), displayId: LEFT.id });
    expect(to).toEqual({ x: 1470 + 1440, y: floorY(moved), displayId: LEFT.id });
  });

  it('a scale / resolution change on the pet’s display maps it proportionally (mixed scale factors)', () => {
    const scaled: DisplayInfo = { ...LEFT, bounds: { x: -1280, y: 236, width: 1280, height: 720 }, workArea: { x: -1280, y: 236, width: 1280, height: 720 }, scaleFactor: 1.5 };
    const to = reconcileDisplays(DISPLAYS, [MAIN, scaled], { x: -960, y: floorY(LEFT), displayId: LEFT.id });
    expect(to).toEqual({ x: -640, y: floorY(scaled), displayId: LEFT.id });
  });

  it('only the work area changed (the Dock followed the cursor to the other screen): the pet stays put, no curiosity', () => {
    const noDock: DisplayInfo = { ...MAIN, workArea: { x: 0, y: 33, width: 1470, height: 923 } };
    expect(reconcileDisplays(DISPLAYS, [noDock, LEFT], { x: 400, y: floorY(MAIN), displayId: MAIN.id })).toBeNull();
    expect(displaySetChanged(DISPLAYS, [noDock, LEFT])).toBe(false);
    expect(displaySetChanged(DISPLAYS, [MAIN])).toBe(true);
    expect(displaySetChanged([MAIN], DISPLAYS)).toBe(true);
  });

  it('a saved position on a display that is gone starts in the middle of the one chosen', () => {
    const p = createPet([MAIN], { x: -900, y: 900, displayId: LEFT.id });
    expect(p.displayId).toBe(MAIN.id);
    expect(p.x).toBe(735);
    const kept = createPet(DISPLAYS, { x: -900, y: 900, displayId: LEFT.id });
    expect(kept.displayId).toBe(LEFT.id);
    expect(kept.x).toBe(-900);
  });
});
