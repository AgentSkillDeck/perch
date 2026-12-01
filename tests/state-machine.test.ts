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
  it('never walks across to an adjacent display on its own (beta.2: only drag / throw / teleport cross)', () => {
    const e = env({ displays: [D1, D2] });
    const walls = wallsFor(e.displays, D1, 32);
    expect(walls.right).toBeNull(); // open for a throw
    expect(walls.left).toBe(32);
    let p: PetState = { ...createPet([D1, D2], { x: 900 }), mode: 'walk', walkTargetX: 1100, facing: 1, modeDurationMs: 0 };
    p = run(p, 500, env(), seeded(), 33).state; // settle
    const { state, events } = run({ ...p, mode: 'walk', walkTargetX: 1100, facing: 1 }, 6000, e);
    expect(events.some((x) => x.type === 'display-changed')).toBe(false);
    expect(state.displayId).toBe(1);
    expect(state.x).toBeLessThanOrEqual(1000 - 32);
  });

  it('a throw across the edge still hands off to the neighbour', () => {
    const e = env({ displays: [D1, D2] });
    let p: PetState = { ...createPet([D1, D2], { x: 900 }), mode: 'idle', modeDurationMs: 1e9 };
    p = apply(p, { type: 'dragStart' }, e).state;
    p = apply(p, { type: 'dragMove', x: 960, y: 500 }, e).state;
    p = apply(p, { type: 'dragEnd', vx: 900, vy: -200 }, e).state;
    const { state, events } = run(p, 4000, e);
    expect(events.some((x) => x.type === 'display-changed' && x.to === 2)).toBe(true);
    expect(state.displayId).toBe(2);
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

// ---------- behaviour chooser integration (BEHAVIOUR_SPEC §2, §8.3) ----------

import { IDLE_BEHAVIOUR, type BehaviourPick } from '../src/shared/behaviour/chooser.js';
import type { BehaviourBody } from '../src/shared/species/types.js';

function pick(body: BehaviourBody, anim = 'idle', durationMs = 5000, id = `b-${body}`): BehaviourPick {
  return { def: { ...IDLE_BEHAVIOUR, id, body, anim: anim as (typeof IDLE_BEHAVIOUR)['anim'] }, variant: 0, durationMs, score: 1 };
}

function chooserEnv(p: BehaviourPick | null, over: Partial<PetEnv> = {}): PetEnv {
  return env({ choose: () => p, nowMs: 1_000_000, ...over });
}

function groundedIdle(x = 500): PetState {
  return { ...createPet([D1], { x }), mode: 'idle', modeDurationMs: 0 };
}

describe('behaviour mapping (env.choose)', () => {
  it('stay → idle for durationMs with the behaviour anim', () => {
    const { state } = run(groundedIdle(), 33, chooserEnv(pick('stay', 'stare', 4000)));
    expect(state.mode).toBe('idle');
    expect(state.modeDurationMs).toBe(4000);
    expect(state.behaviour).toEqual({ id: 'b-stay', variant: 0, anim: 'stare', startedAt: 1_000_000, durationMs: 4000 });
    expect(animationFor(state)).toBe('stare');
    // commits until the duration ends, then re-chooses
    let calls = 0;
    const e = env({ nowMs: 5, choose: () => (calls++, pick('stay', 'stare', 4000)) });
    const later = run(groundedIdle(), 4100, e);
    expect(calls).toBe(2);
    expect(later.state.mode).toBe('idle');
  });

  it('sit → sit with the behaviour anim (loaf)', () => {
    const { state } = run(groundedIdle(), 33, chooserEnv(pick('sit', 'loaf', 30_000)));
    expect(state.mode).toBe('sit');
    expect(state.modeDurationMs).toBe(30_000);
    expect(animationFor(state)).toBe('loaf');
    expect(state.behaviour?.id).toBe('b-sit');
  });

  it('wander → walk to x ± [80, 360]', () => {
    const { state } = run(groundedIdle(), 33, chooserEnv(pick('wander', 'walk')));
    expect(state.mode).toBe('walk');
    const dist = Math.abs((state.walkTargetX ?? 500) - 500);
    expect(dist).toBeGreaterThanOrEqual(80 - 50 * 0.033 - 1);
    expect(dist).toBeLessThanOrEqual(360);
    expect(animationFor(state)).toBe('walk');
    expect(state.behaviour?.id).toBe('b-wander');
    // arrives and asks the chooser again
    let calls = 0;
    const e = env({ nowMs: 1, choose: () => (calls++, pick('wander', 'walk')) });
    run(groundedIdle(), 30_000, e);
    expect(calls).toBeGreaterThan(1);
  });

  it('patrol → walk toward the far side of the display, at most 600 px', () => {
    const left = run(groundedIdle(100), 33, chooserEnv(pick('patrol', 'walk'))).state;
    expect(left.mode).toBe('walk');
    expect(left.walkTargetX).toBe(700); // far wall is 968, capped at +600
    expect(left.facing).toBe(1);
    const right = run(groundedIdle(900), 33, chooserEnv(pick('patrol', 'walk'))).state;
    expect(right.walkTargetX).toBe(300);
    expect(right.facing).toBe(-1);
    const near = run(groundedIdle(700), 33, chooserEnv(pick('patrol', 'walk'))).state;
    expect(near.walkTargetX).toBe(32 + 68); // left wall 32 is 668 px away → clamped to 700-600 = 100
  });

  it('approachCursor → run chasing when the cursor is on this display, else stay', () => {
    const on = run(groundedIdle(100), 33, chooserEnv(pick('approachCursor', 'happy', 6000), { cursor: { x: 700, y: 400 } }));
    expect(on.state.mode).toBe('run');
    expect(on.state.chasing).toBe(true);
    expect(on.events.some((e) => e.type === 'chase-start')).toBe(true);
    // keeps running even with chaseCursor off, because a behaviour drives it
    const arrived = run(on.state, 6000, chooserEnv(null, { cursor: { x: 700, y: 400 } }));
    expect(Math.abs(arrived.state.x - 700)).toBeLessThanOrEqual(49);
    const off = run(groundedIdle(100), 33, chooserEnv(pick('approachCursor', 'happy', 6000), { cursor: { x: 1500, y: 400 } }));
    expect(off.state.mode).toBe('idle');
    expect(off.state.behaviour?.id).toBe('b-approachCursor');
    const none = run(groundedIdle(100), 33, chooserEnv(pick('approachCursor', 'happy', 6000), { cursor: null }));
    expect(none.state.mode).toBe('idle');
  });

  it('zoomies → trick motion zoomies', () => {
    const { state } = run(groundedIdle(), 33, chooserEnv(pick('zoomies', 'run', 5000)));
    expect(state.mode).toBe('trick');
    expect(state.trick?.motion).toBe('zoomies');
    expect(state.trick?.id).toBe('b-zoomies');
    expect(animationFor(state)).toBe('run');
    expect(state.behaviour?.id).toBe('b-zoomies');
  });

  it('sleep → a nap that wakes itself after durationMs', () => {
    const r = run(groundedIdle(), 33, chooserEnv(pick('sleep', 'sleep', 3000)));
    expect(r.state.mode).toBe('sleep');
    expect(r.events.some((e) => e.type === 'slept')).toBe(true);
    expect(animationFor(r.state)).toBe('sleep');
    const mid = run(r.state, 2000, chooserEnv(null));
    expect(mid.state.mode).toBe('sleep');
    const woke = run(mid.state, 1100, chooserEnv(null));
    expect(woke.state.mode).toBe('idle');
    expect(woke.events.some((e) => e.type === 'woke')).toBe(true);
    expect(woke.state.behaviour).toBeNull();
  });

  it('hold → trick motion hold with the behaviour anim', () => {
    const r = run(groundedIdle(), 33, chooserEnv(pick('hold', 'stretch', 2000)));
    expect(r.state.mode).toBe('trick');
    expect(r.state.trick?.motion).toBe('hold');
    expect(r.state.trick?.holdMs).toBe(2000);
    expect(animationFor(r.state)).toBe('stretch');
    const done = run(r.state, 2100, chooserEnv(null));
    expect(done.events).toContainEqual({ type: 'trick-done', id: 'b-hold' });
    expect(done.state.mode).toBe('idle');
    expect(done.state.behaviour).toBeNull();
  });

  it('choose returning null falls back to a short idle, not legacy decide', () => {
    const { state } = run(groundedIdle(), 30_000, chooserEnv(null), seeded(7));
    expect(state.x).toBe(500);
    expect(state.mode).toBe('idle');
  });
});

describe('travelAllowed: false', () => {
  const modesSeen = (s0: PetState, ms: number, e: PetEnv, rng = seeded(7)) => {
    const seen = new Set<string>();
    let s = s0;
    let t = 0;
    while (t < ms) {
      s = step(s, 33, e, rng).state;
      seen.add(s.mode);
      seen.add(animationFor(s));
      t += 33;
    }
    return { seen, state: s };
  };

  it('chooser picks that travel become stay', () => {
    for (const body of ['wander', 'patrol', 'approachCursor', 'zoomies'] as BehaviourBody[]) {
      const e = chooserEnv(pick(body, 'walk', 3000), { travelAllowed: false, cursor: { x: 700, y: 400 }, chaseCursor: true });
      const { seen, state } = modesSeen(groundedIdle(), 10_000, e);
      expect(seen.has('walk'), body).toBe(false);
      expect(seen.has('run'), body).toBe(false);
      expect(state.x).toBe(500);
    }
  });

  it('legacy decide never walks or chases', () => {
    const e = env({ travelAllowed: false, chaseCursor: true, cursor: { x: 900, y: 400 } });
    const { seen, state } = modesSeen(groundedIdle(), 60_000, e, () => 0.1);
    expect(seen.has('walk')).toBe(false);
    expect(seen.has('run')).toBe(false);
    expect(state.x).toBe(500);
    const r2 = modesSeen(groundedIdle(), 60_000, env({ travelAllowed: false }), seeded(3));
    expect(r2.seen.has('walk')).toBe(false);
    expect(r2.state.x).toBe(500);
  });

  it('an ongoing walk or chase stops when travel is withdrawn', () => {
    const walking: PetState = { ...groundedIdle(), mode: 'walk', walkTargetX: 900 };
    const w = step(walking, 33, env({ travelAllowed: false })).state;
    expect(w.mode).toBe('idle');
    expect(w.x).toBe(500);
    const running: PetState = { ...groundedIdle(), mode: 'run', chasing: true, modeDurationMs: 8000 };
    const r = step(running, 33, env({ travelAllowed: false, chaseCursor: true, cursor: { x: 900, y: 400 } })).state;
    expect(r.mode).toBe('idle');
    expect(r.x).toBe(500);
  });
});

describe('legacy decide when choose is absent', () => {
  it('still walks around and chases exactly as before', () => {
    const on = run(groundedIdle(), 30_000, env(), seeded(7));
    expect(on.state.x).not.toBe(500);
    expect(on.state.behaviour).toBeNull();
    const chase = run(groundedIdle(100), 6000, env({ chaseCursor: true, cursor: { x: 700, y: 400 } }), () => 0.1);
    expect(chase.events.some((x) => x.type === 'chase-start')).toBe(true);
  });
});

describe('behave and react actions', () => {
  it('behave starts the pick immediately; ignored while dragging or falling', () => {
    const r = apply(groundedIdle(), { type: 'behave', pick: pick('sit', 'groom', 9000) }, env({ nowMs: 42 }));
    expect(r.state.mode).toBe('sit');
    expect(r.state.behaviour).toEqual({ id: 'b-sit', variant: 0, anim: 'groom', startedAt: 42, durationMs: 9000 });
    expect(animationFor(r.state)).toBe('groom');
    const dragging = apply(groundedIdle(), { type: 'dragStart' }, env()).state;
    expect(apply(dragging, { type: 'behave', pick: pick('sit') }, env()).state.mode).toBe('drag');
    const falling = createPet([D1], { x: 500, y: 100 });
    expect(apply(falling, { type: 'behave', pick: pick('sit') }, env()).state.mode).toBe('fall');
    // behave wakes a sleeping pet into the new behaviour
    const asleep = { ...groundedIdle(), mode: 'sleep' as const };
    const w = apply(asleep, { type: 'behave', pick: pick('stay', 'stretch', 2000) }, env());
    expect(w.state.mode).toBe('idle');
    expect(w.events).toContainEqual({ type: 'woke' });
  });

  it('react = hold trick with anim; it clears the behaviour and returns to idle', () => {
    const sitting = apply(groundedIdle(), { type: 'behave', pick: pick('sit', 'loaf', 60_000) }, env()).state;
    const r = apply(sitting, { type: 'react', id: 'bonk2', anim: 'offended', holdMs: 900 }, env());
    expect(r.state.mode).toBe('trick');
    expect(r.state.trick).toMatchObject({ id: 'bonk2', motion: 'hold', holdMs: 900, anim: 'offended' });
    expect(r.state.behaviour).toBeNull();
    expect(animationFor(r.state)).toBe('offended');
    expect(r.state.sinceInteractionMs).toBe(0);
    const done = run(r.state, 1000, env());
    expect(done.events).toContainEqual({ type: 'trick-done', id: 'bonk2' });
    expect(done.state.mode).toBe('idle');
    const dragging = apply(groundedIdle(), { type: 'dragStart' }, env()).state;
    expect(apply(dragging, { type: 'react', id: 'tap', anim: 'happy', holdMs: 600 }, env()).state.mode).toBe('drag');
  });

  it('tap, dragStart, startTrick and longPress clear the committed behaviour', () => {
    const sitting = apply(groundedIdle(), { type: 'behave', pick: pick('sit', 'loaf', 60_000) }, env()).state;
    expect(sitting.behaviour).not.toBeNull();
    expect(apply(sitting, { type: 'tap' }, env()).state.behaviour).toBeNull();
    expect(apply(sitting, { type: 'dragStart' }, env()).state.behaviour).toBeNull();
    expect(apply(sitting, { type: 'startTrick', id: 'hearts', motion: 'hold', holdMs: 500 }, env()).state.behaviour).toBeNull();
    expect(apply(sitting, { type: 'longPress' }, env()).state.behaviour).toBeNull();
    expect(apply(sitting, { type: 'nap' }, env()).state.behaviour).toBeNull();
    expect(apply(sitting, { type: 'cancelTrick' }, env()).state.behaviour).not.toBeNull(); // not a trick: no change
  });
});

describe('animationFor precedence', () => {
  it('trick.anim beats behaviour.anim, which beats the mode (idle/sit only)', () => {
    const base = groundedIdle();
    const b = { id: 'x', variant: 0, anim: 'stare', startedAt: 0, durationMs: 1000 };
    expect(animationFor({ ...base, mode: 'idle', behaviour: b })).toBe('stare');
    expect(animationFor({ ...base, mode: 'sit', behaviour: b })).toBe('stare');
    expect(animationFor({ ...base, mode: 'walk', behaviour: b })).toBe('walk');
    expect(animationFor({ ...base, mode: 'sleep', behaviour: b })).toBe('sleep');
    const trick = { id: 't', motion: 'hold' as const, holdMs: 1, phase: 0, targetX: null, homeX: 0, elapsedMs: 0, anim: 'offended' };
    expect(animationFor({ ...base, mode: 'trick', trick, behaviour: b })).toBe('offended');
    expect(animationFor({ ...base, mode: 'trick', trick: { ...trick, anim: undefined }, behaviour: b })).toBe('happy');
    expect(animationFor({ ...base, mode: 'trick', trick: { ...trick, motion: 'zoomies', anim: undefined }, behaviour: b })).toBe('run');
    // a stale trick object outside trick mode is ignored
    expect(animationFor({ ...base, mode: 'idle', trick, behaviour: null })).toBe('idle');
  });
});

describe('hard sleep with systemIdleMs (§8.3, test 32)', () => {
  const sleepy = (): PetState => ({ ...createPet([D1]), mode: 'idle', modeDurationMs: 1e9 });

  it('systemIdleMs undefined: the old rule holds', () => {
    const { state } = run(sleepy(), 61_000, env({ idleToSleepMs: 60_000 }));
    expect(state.mode).toBe('sleep');
  });

  it('systemIdleMs 0: the pet never hard-sleeps', () => {
    const { state, events } = run(sleepy(), 10 * 60_000, env({ idleToSleepMs: 60_000, systemIdleMs: 0 }));
    expect(state.mode).not.toBe('sleep');
    expect(events.some((e) => e.type === 'slept')).toBe(false);
    const sitting: PetState = { ...sleepy(), mode: 'sit' };
    expect(run(sitting, 2 * 60_000, env({ idleToSleepMs: 60_000, systemIdleMs: 0 })).state.mode).not.toBe('sleep');
  });

  it('sleeps only when both the pet and the system have been idle long enough', () => {
    const both = run(sleepy(), 61_000, env({ idleToSleepMs: 60_000, systemIdleMs: 60_000 }));
    expect(both.state.mode).toBe('sleep');
    const systemBusy = run(sleepy(), 61_000, env({ idleToSleepMs: 60_000, systemIdleMs: 59_999 }));
    expect(systemBusy.state.mode).not.toBe('sleep');
    const petBusy: PetState = { ...sleepy(), sinceInteractionMs: 0 };
    expect(step(petBusy, 33, env({ idleToSleepMs: 60_000, systemIdleMs: 3_600_000 })).state.mode).toBe('idle');
    // a nap from the chooser still happens while the user works
    const nap = run(groundedIdle(), 33, chooserEnv(pick('sleep', 'sleep', 3000), { systemIdleMs: 0 }));
    expect(nap.state.mode).toBe('sleep');
  });
});
