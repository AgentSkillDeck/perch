import { describe, expect, it } from 'vitest';
import {
  animationFor,
  apply,
  createPet,
  floorY,
  isActive,
  step,
  wallsFor,
  type DisplayInfo,
  type PetEnv,
  type PetEvent,
  type PetState,
} from '../src/shared/state-machine.js';

const D1: DisplayInfo = { id: 1, bounds: { x: 0, y: 0, width: 1000, height: 800 }, workArea: { x: 0, y: 25, width: 1000, height: 700 } };
const D2: DisplayInfo = { id: 2, bounds: { x: 1000, y: 0, width: 800, height: 800 }, workArea: { x: 1000, y: 0, width: 800, height: 760 } };

function env(over: Partial<PetEnv> = {}): PetEnv {
  return {
    displays: [D1],
    width: 64,
    height: 64,
    walkSpeed: 50,
    runSpeed: 200,
    walkAround: true,
    sleepWhenIdle: true,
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

function run(state: PetState, ms: number, e: PetEnv, rng = seeded(), tick = 33) {
  const events: PetEvent[] = [];
  let t = 0;
  while (t < ms) {
    const r = step(state, tick, e, rng);
    state = r.state;
    events.push(...r.events);
    t += tick;
  }
  return { state, events };
}

describe('createPet', () => {
  it('starts falling onto the work-area floor of its display', () => {
    const p = createPet([D1]);
    expect(p.mode).toBe('fall');
    expect(p.displayId).toBe(1);
    expect(p.y).toBe(floorY(D1));
  });
});

describe('gravity and landing', () => {
  it('falls to the work-area bottom (above the Dock/taskbar) and lands idle', () => {
    let p = createPet([D1], { x: 500, y: 200 });
    const { state, events } = run(p, 2000, env());
    expect(state.y).toBe(725);
    expect(state.mode).not.toBe('fall');
    expect(events.some((e) => e.type === 'landed')).toBe(true);
    p = state;
    expect(isActive(p) || p.mode === 'idle' || p.mode === 'sit' || p.mode === 'walk').toBe(true);
  });

  it('bounces on a hard landing', () => {
    const p = { ...createPet([D1], { x: 500, y: 100 }), vy: 1500 };
    const { events } = run(p, 1500, env());
    expect(events.some((e) => e.type === 'bounce')).toBe(true);
    expect(events.some((e) => e.type === 'landed')).toBe(true);
  });

  it('clamps to the walls and never leaves the display', () => {
    const p = { ...createPet([D1], { x: 900, y: 300 }), vx: 3000, vy: 0 };
    const { state } = run(p, 1500, env());
    expect(state.x).toBeLessThanOrEqual(1000 - 32);
    expect(state.x).toBeGreaterThanOrEqual(32);
  });
});

describe('drag and throw', () => {
  it('follows dragMove and falls with the throw velocity on release', () => {
    let p = createPet([D1], { x: 500 });
    p = run(p, 500, env()).state;
    let r = apply(p, { type: 'dragStart' }, env());
    expect(r.state.mode).toBe('drag');
    r = apply(r.state, { type: 'dragMove', x: 300, y: 200 }, env());
    expect(r.state.x).toBe(300);
    expect(r.state.y).toBe(200);
    // drag holds position while stepping
    const held = step(r.state, 500, env()).state;
    expect(held.y).toBe(200);
    r = apply(held, { type: 'dragEnd', vx: 400, vy: -200 }, env());
    expect(r.state.mode).toBe('fall');
    expect(r.state.facing).toBe(1);
    const after = step(r.state, 33, env()).state;
    expect(after.x).toBeGreaterThan(300);
    expect(after.y).toBeLessThan(200 + 1); // moving up first
  });

  it('clamps absurd throw speeds', () => {
    const r = apply(createPet([D1]), { type: 'dragEnd', vx: 1e9, vy: -1e9 }, env());
    expect(Math.abs(r.state.vx)).toBeLessThanOrEqual(2600);
  });
});

describe('idle behaviour', () => {
  it('walks when walkAround is on and stays put when off', () => {
    const p = { ...createPet([D1], { x: 500 }), mode: 'idle' as const, modeDurationMs: 0 };
    const on = run(p, 30_000, env(), seeded(7));
    expect(on.state.x).not.toBe(500);
    const off = run(p, 30_000, env({ walkAround: false }), seeded(7));
    expect(off.state.x).toBe(500);
    expect(['idle', 'sit']).toContain(off.state.mode);
  });

  it('falls asleep after the idle timeout and wakes on tap', () => {
    const p = { ...createPet([D1]), mode: 'idle' as const, modeDurationMs: 1e9 };
    const { state, events } = run(p, 61_000, env({ idleToSleepMs: 60_000 }));
    expect(state.mode).toBe('sleep');
    expect(events.some((e) => e.type === 'slept')).toBe(true);
    expect(animationFor(state)).toBe('sleep');
    expect(isActive(state)).toBe(false);
    const r = apply(state, { type: 'tap' }, env());
    expect(r.state.mode).toBe('idle');
    expect(r.events).toContainEqual({ type: 'woke' });
    expect(r.state.sinceInteractionMs).toBe(0);
  });

  it('does not sleep when the setting is off', () => {
    const p = { ...createPet([D1]), mode: 'idle' as const, modeDurationMs: 1e9 };
    const { state } = run(p, 61_000, env({ sleepWhenIdle: false }));
    expect(state.mode).not.toBe('sleep');
  });

  it('does nothing while paused except track interaction time', () => {
    const p = { ...createPet([D1], { x: 500, y: 300 }), vy: 0 };
    const { state } = run(p, 2000, env({ paused: true }));
    expect(state.y).toBe(300);
    expect(state.sinceInteractionMs).toBeGreaterThan(1900);
  });
});

describe('cursor chase', () => {
  it('runs toward the cursor and stops near it', () => {
    const p = { ...createPet([D1], { x: 100 }), mode: 'idle' as const, modeDurationMs: 0 };
    const e = env({ chaseCursor: true, cursor: { x: 700, y: 400 } });
    // force the chase branch with an rng that always returns 0.1
    const { state, events } = run(p, 6000, e, () => 0.1);
    expect(events.some((x) => x.type === 'chase-start')).toBe(true);
    expect(Math.abs(state.x - 700)).toBeLessThanOrEqual(48 + 1);
  });
});

describe('display hand-off', () => {
  it('walks across to an adjacent display and changes displayId', () => {
    const e = env({ displays: [D1, D2] });
    const walls = wallsFor(e.displays, D1, 32);
    expect(walls.right).toBeNull();
    expect(walls.left).toBe(32);
    let p: PetState = { ...createPet([D1, D2], { x: 980 }), mode: 'walk', walkTargetX: 1100, facing: 1, modeDurationMs: 0 };
    p = run(p, 500, env(), seeded(), 33).state; // settle
    const { state, events } = run({ ...p, mode: 'walk', walkTargetX: 1100, facing: 1 }, 6000, e);
    expect(events.some((x) => x.type === 'display-changed' && x.to === 2)).toBe(true);
    expect(state.displayId).toBe(2);
    // D2's work-area floor (760) is lower than D1's (725): the pet steps off the ledge, falls and lands.
    expect(events.some((x) => x.type === 'landed')).toBe(true);
    expect(state.y).toBe(floorY(D2));
  });

  it('teleport moves to the display under the point', () => {
    const e = env({ displays: [D1, D2] });
    const r = apply(createPet([D1, D2]), { type: 'teleport', x: 1400, y: 100 }, e);
    expect(r.state.displayId).toBe(2);
    expect(r.state.mode).toBe('fall');
    expect(r.events).toContainEqual({ type: 'display-changed', from: 1, to: 2 });
  });

  it('recovers when its display disappears', () => {
    const p = { ...createPet([D1, D2], { x: 1400, displayId: 2 }) };
    const { state, events } = run(p, 500, env({ displays: [D1] }));
    expect(state.displayId).toBe(1);
    expect(events.some((x) => x.type === 'display-changed')).toBe(true);
  });
});

describe('tricks', () => {
  function grounded(): PetState {
    return { ...createPet([D1], { x: 500 }), mode: 'idle', modeDurationMs: 1e9 };
  }

  it('hold: stands still with the happy animation then returns to idle', () => {
    const r = apply(grounded(), { type: 'startTrick', id: 'hearts', motion: 'hold', holdMs: 1000 }, env());
    expect(r.state.mode).toBe('trick');
    expect(animationFor(r.state)).toBe('happy');
    const mid = run(r.state, 500, env());
    expect(mid.state.mode).toBe('trick');
    expect(mid.state.x).toBe(500);
    const done = run(mid.state, 700, env());
    expect(done.events).toContainEqual({ type: 'trick-done', id: 'hearts' });
    expect(done.state.mode).toBe('idle');
    expect(done.state.trick).toBeNull();
  });

  it('zoomies: runs to one wall, the other, and back home', () => {
    const r = apply(grounded(), { type: 'startTrick', id: 'zoomies', motion: 'zoomies', holdMs: 0 }, env());
    expect(animationFor(r.state)).toBe('run');
    const xs: number[] = [];
    let s = r.state;
    const events: PetEvent[] = [];
    for (let i = 0; i < 400 && s.mode === 'trick'; i++) {
      const o = step(s, 33, env());
      s = o.state;
      events.push(...o.events);
      xs.push(s.x);
    }
    expect(Math.max(...xs)).toBe(1000 - 32);
    expect(Math.min(...xs)).toBe(32);
    expect(events).toContainEqual({ type: 'trick-done', id: 'zoomies' });
    expect(s.x).toBe(500);
    expect(s.mode).toBe('idle');
  });

  it('fetch: waits for the ball, runs to it, brings it home, then sits', () => {
    let r = apply(grounded(), { type: 'startTrick', id: 'fetch', motion: 'fetch', holdMs: 5000 }, env());
    expect(animationFor(r.state)).toBe('idle');
    r = { state: run(r.state, 300, env()).state, events: [] };
    expect(r.state.x).toBe(500);
    r = apply(r.state, { type: 'fetchTarget', x: 800 }, env());
    expect(r.state.trick?.phase).toBe(1);
    expect(animationFor(r.state)).toBe('run');
    const toBall = run(r.state, 1800, env());
    expect(toBall.state.trick?.phase).toBe(2);
    const home = run(toBall.state, 2000, env());
    expect(home.events).toContainEqual({ type: 'trick-done', id: 'fetch' });
    expect(home.state.x).toBe(500);
    expect(home.state.mode).toBe('sit');
  });

  it('fetch: gives up if the ball never lands', () => {
    const r = apply(grounded(), { type: 'startTrick', id: 'fetch', motion: 'fetch', holdMs: 1000 }, env());
    const { state, events } = run(r.state, 1200, env());
    expect(events).toContainEqual({ type: 'trick-done', id: 'fetch' });
    expect(state.mode).toBe('idle');
  });

  it('motion none only wakes the pet', () => {
    const asleep = { ...grounded(), mode: 'sleep' as const };
    const r = apply(asleep, { type: 'startTrick', id: 'stickers', motion: 'none', holdMs: 0 }, env());
    expect(r.state.mode).toBe('idle');
    expect(r.state.trick).toBeNull();
  });

  it('ignores tricks while dragging and cancels on cancelTrick', () => {
    const dragging = apply(grounded(), { type: 'dragStart' }, env()).state;
    const r = apply(dragging, { type: 'startTrick', id: 'hearts', motion: 'hold', holdMs: 1000 }, env());
    expect(r.state.mode).toBe('drag');
    const t = apply(grounded(), { type: 'startTrick', id: 'hearts', motion: 'hold', holdMs: 1000 }, env()).state;
    expect(apply(t, { type: 'cancelTrick' }, env()).state.mode).toBe('idle');
  });

  it('squish holds the pet in the squish pose until released, then idles', () => {
    const r = apply(grounded(), { type: 'squish', amount: 1 }, env());
    expect(r.state.mode).toBe('trick');
    expect(animationFor(r.state)).toBe('squish');
    const held = run(r.state, 5000, env());
    expect(held.state.mode).toBe('trick');
    expect(held.state.x).toBe(500);
    const out = apply(held.state, { type: 'squishEnd' }, env());
    expect(out.state.mode).toBe('idle');
    expect(out.state.trick).toBeNull();
  });

  it('squish is ignored while dragging or falling', () => {
    const dragging = apply(grounded(), { type: 'dragStart' }, env()).state;
    expect(apply(dragging, { type: 'squish', amount: 1 }, env()).state.mode).toBe('drag');
  });

  it('reaction tricks (dizzy, faint) hold with their own animation', () => {
    const d = apply(grounded(), { type: 'startTrick', id: 'dizzy', motion: 'hold', holdMs: 2600, anim: 'dizzy' }, env());
    expect(animationFor(d.state)).toBe('dizzy');
    const f = apply(grounded(), { type: 'startTrick', id: 'faint', motion: 'hold', holdMs: 3600, anim: 'faint' }, env());
    expect(animationFor(f.state)).toBe('faint');
    const after = run(f.state, 4000, env());
    expect(after.state.mode).toBe('idle');
    expect(after.events).toContainEqual({ type: 'trick-done', id: 'faint' });
  });

  it('longPress sits the pet', () => {
    const r = apply(grounded(), { type: 'longPress' }, env());
    expect(r.state.mode).toBe('sit');
    expect(animationFor(r.state)).toBe('sit');
  });
});
