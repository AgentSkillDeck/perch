/**
 * The birds' Fly tricks (src/shared/tricks/fly.ts, src/shared/behaviour/fly-trick.ts): offered only for the birds,
 * every flight stays inside the pet's display work area (menu bar, Dock, displays left of and above the primary),
 * reduced motion is a short hop, "Fly to me" lands beside the pointer and never on it, and the overlay's click-through
 * logic (src/main/click-through.ts) hands clicks back once the bird has gone and never strikes the page as deaf.
 */
import { describe, expect, it } from 'vitest';
import { seededRng } from '../src/shared/behaviour/clock.js';
import { flightBounds, type FlightBounds, type FlightPoint } from '../src/shared/behaviour/temperament.js';
import {
  besideGap,
  canFly,
  cueTimes,
  FLY_SOUNDS,
  FLY_TO_ME,
  FLY_TRICK,
  FLYING_SPECIES,
  flyDurationMs,
  planFlyTo,
  planShowFlight,
  planSmallHop,
  type FlyPlan,
} from '../src/shared/behaviour/fly-trick.js';
import { apply, createPet, floorY, isFlying, step, type DisplayInfo, type PetEnv, type PetEvent, type PetState } from '../src/shared/state-machine.js';
import { enabledTricks, getTrick, pickTrick, trickFits, tricksFor, TRICKS } from '../src/shared/tricks/index.js';
import { clipFor } from '../src/shared/sound-map.js';
import { SFX_IDS } from '../src/renderer/voice/sfx.js';
import { NEW_VISIT, petCores, pointInRegions, rescueStep, visitStep, watchdogStep, WATCHDOG_GRACE_MS } from '../src/main/click-through.js';

/** The primary display: a 25 px menu bar on top, a 70 px Dock at the bottom. */
const PRIMARY: DisplayInfo = { id: 1, bounds: { x: 0, y: 0, width: 1440, height: 900 }, workArea: { x: 0, y: 25, width: 1440, height: 805 } };
/** A second display left of and above the primary (negative origin), its Dock on the left. */
const LEFT_UP: DisplayInfo = { id: 2, bounds: { x: -1920, y: -300, width: 1920, height: 1080 }, workArea: { x: -1850, y: -300, width: 1850, height: 1080 } };
/** A small portrait display on the right. */
const SMALL: DisplayInfo = { id: 3, bounds: { x: 1440, y: 0, width: 600, height: 800 }, workArea: { x: 1440, y: 0, width: 600, height: 760 } };
const DISPLAYS = [PRIMARY, LEFT_UP, SMALL];
const W = 90;
const H = 96;

function env(over: Partial<PetEnv> = {}): PetEnv {
  return {
    displays: DISPLAYS,
    width: W,
    height: H,
    walkSpeed: 50,
    runSpeed: 270,
    walkAround: true,
    sleepWhenIdle: false,
    idleToSleepMs: 60_000,
    chaseCursor: false,
    cursor: null,
    paused: false,
    nowMs: 1_000_000,
    ...over,
  };
}

function onFloor(d: DisplayInfo, x: number): PetState {
  const p = createPet(DISPLAYS, { displayId: d.id, x, y: floorY(d) });
  return { ...p, mode: 'idle', modeDurationMs: 60_000 };
}

function inside(pts: readonly FlightPoint[], b: FlightBounds): void {
  for (const q of pts) {
    expect(q.x).toBeGreaterThanOrEqual(b.left - 1e-6);
    expect(q.x).toBeLessThanOrEqual(b.right + 1e-6);
    expect(q.y).toBeGreaterThanOrEqual(b.top - 1e-6);
    expect(q.y).toBeLessThanOrEqual(b.floor + 1e-6);
  }
}

/** The whole pet (feet-centre x, feet y, W×H) is inside the display's work area (a plain check: it runs every step). */
function petInWorkArea(s: PetState, d: DisplayInfo): void {
  const wa = d.workArea;
  const e = 1e-6;
  if (s.x - W / 2 < wa.x - e || s.x + W / 2 > wa.x + wa.width + e || s.y - H < wa.y - e || s.y > wa.y + wa.height + e) {
    expect.fail(`pet at ${s.x},${s.y} (${s.mode}) leaves the work area of display ${d.id}`);
  }
}

/** Fly a plan with the state machine's own `fly` action, the way PetController.flyTrick does; every 16 ms step. */
function fly(s0: PetState, plan: FlyPlan, id: string, e: PetEnv, onStep?: (s: PetState, ms: number) => void): { s: PetState; events: PetEvent[]; ms: number } {
  let s = apply(s0, { type: 'fly', id, anim: plan.anim, path: plan.path, calm: 'flap', speedMul: plan.speedMul, endOnPath: plan.endOnPath, asked: true }, e).state;
  expect(isFlying(s)).toBe(true);
  const events: PetEvent[] = [];
  let ms = 0;
  for (; ms < 60_000; ms += 16) {
    const r = step(s, 16, e, () => 0.5);
    s = r.state;
    events.push(...r.events);
    onStep?.(s, ms);
    if (!isFlying(s) && s.mode !== 'fall') break;
  }
  return { s, events, ms };
}

const opts = (reducedMotion = false) => ({ petWidth: W, petHeight: H, reducedMotion });

describe('Fly tricks: registration and visibility per species', () => {
  it('each bird has its own visible Fly trick and "Fly to me"; nobody else sees them', () => {
    for (const sp of FLYING_SPECIES) {
      const ids = tricksFor(sp).map((t) => t.id);
      expect(ids).toContain(FLY_TRICK[sp]);
      expect(ids).toContain(FLY_TO_ME);
      for (const other of FLYING_SPECIES) if (other !== sp) expect(ids).not.toContain(FLY_TRICK[other]);
      const t = getTrick(FLY_TRICK[sp])!;
      expect(t.hidden).toBeFalsy();
      expect(t.relief).toBeFalsy();
      expect(t.motion).toBe('flight');
      expect(t.flight).toBe('show');
      expect(trickFits(t, sp)).toBe(true);
    }
    for (const sp of ['cat', 'dog', 'dragon', 'penguin', 'kangaroo', 'frog']) {
      const ids = tricksFor(sp).map((t) => t.id);
      for (const id of [...Object.values(FLY_TRICK), FLY_TO_ME]) expect(ids, `${sp} ${id}`).not.toContain(id);
      expect(canFly(sp)).toBe(false);
      // every shared trick is still offered
      expect(ids).toEqual(TRICKS.filter((t) => !t.species).map((t) => t.id));
    }
  });

  it('a household lists a trick any of its pets does (the Den)', () => {
    const ids = tricksFor(['cat', 'cockatoo']).map((t) => t.id);
    expect(ids).toContain('cockyfly');
    expect(ids).toContain(FLY_TO_ME);
    expect(ids).not.toContain('lyrefly');
    expect(ids).not.toContain('duckfly');
  });

  it('the Den switch list (Random) shows the show flight, "Fly to me" is asked for only', () => {
    expect(getTrick(FLY_TO_ME)?.menuOnly).toBe(true);
    for (const sp of FLYING_SPECIES) {
      const random = enabledTricks([], sp).map((t) => t.id);
      expect(random).toContain(FLY_TRICK[sp]);
      expect(random).not.toContain(FLY_TO_ME);
      expect(enabledTricks([FLY_TRICK[sp]], sp).map((t) => t.id)).not.toContain(FLY_TRICK[sp]);
    }
    // Random never picks a bird's trick for a cat, nor when the species is unknown
    for (let i = 0; i < 300; i++) {
      expect(getTrick(pickTrick('random', [], () => i / 300, undefined, 'cat')!.id)?.species).toBeUndefined();
      expect(getTrick(pickTrick('random', [], () => i / 300)!.id)?.species).toBeUndefined();
    }
  });

  it('short, warm names and descriptions in Australian/British spelling', () => {
    const fly = [...Object.values(FLY_TRICK), FLY_TO_ME].map((id) => getTrick(id)!);
    expect(new Set(fly.map((t) => t.name)).size).toBe(fly.length);
    for (const t of fly) {
      expect(t.name.length).toBeLessThanOrEqual(20);
      expect(t.description.length).toBeLessThanOrEqual(110);
      expect(`${t.name} ${t.description}`).not.toMatch(/\b(color|favorite|center|behavior|gray|maneuver)\w*/i);
      expect(t.description.endsWith('.')).toBe(true);
    }
  });

  it('every sound is one of the bird\'s own (a clip or a synth voice it has)', () => {
    for (const sp of FLYING_SPECIES) {
      for (const id of Object.values(FLY_SOUNDS[sp])) {
        if (!id) continue;
        const own = clipFor(sp, id) !== null || (SFX_IDS as readonly string[]).includes(id);
        expect(own, `${sp} ${id}`).toBe(true);
        if (sp !== 'duck') expect(id.startsWith(sp === 'lyrebird' ? 'lyre-' : 'cocky-'), `${sp} ${id}`).toBe(true);
      }
    }
  });
});

describe('Fly tricks: every flight stays inside the work area', () => {
  const starts: [DisplayInfo, number][] = [
    [PRIMARY, 80],
    [PRIMARY, 720],
    [PRIMARY, 1380],
    [LEFT_UP, -1800],
    [LEFT_UP, -900],
    [LEFT_UP, -60],
    [SMALL, 1500],
    [SMALL, 1990],
  ];

  it('the show flight of each bird, from anywhere on each display, many seeds', () => {
    for (const sp of FLYING_SPECIES) {
      for (const [d, x] of starts) {
        const b = flightBounds(d, W, H);
        for (let seed = 1; seed <= 8; seed++) {
          const s0 = onFloor(d, x);
          const plan = planShowFlight(sp, { x: s0.x, y: s0.y }, b, seededRng(seed), opts())!;
          expect(plan.small).toBe(false);
          inside(plan.path, b);
          expect(plan.path[plan.path.length - 1]!.y).toBeCloseTo(b.floor, 6);
          const r = fly(s0, plan, FLY_TRICK[sp], env({ species: sp }), (s) => petInWorkArea(s, d));
          expect(r.s.displayId).toBe(d.id);
          expect(r.s.y).toBeCloseTo(floorY(d), 6);
          expect(r.events.some((e) => e.type === 'trick-done' && e.id === FLY_TRICK[sp])).toBe(true);
          expect(r.events.some((e) => e.type === 'landed')).toBe(true);
        }
      }
    }
  });

  it('Echo flutters up and glides down a long way; Sunny laps a loop and swoops', () => {
    const b = flightBounds(PRIMARY, W, H);
    for (let seed = 1; seed <= 20; seed++) {
      const from = { x: 300, y: b.floor };
      const echo = planShowFlight('lyrebird', from, b, seededRng(seed), opts())!;
      const top = Math.min(...echo.path.map((q) => q.y));
      expect(b.floor - top).toBeGreaterThan(2 * H); // a big flutter-hop up
      const glide = echo.path.filter((q) => q.anim === 'glide');
      expect(glide.length).toBeGreaterThan(4);
      expect(Math.abs(echo.path[echo.path.length - 1]!.x - from.x)).toBeGreaterThan(300); // a long glide across
      expect(echo.path[echo.path.length - 1]!.anim).toBe('glide');

      const sunny = planShowFlight('cockatoo', from, b, seededRng(seed), opts())!;
      const xs = sunny.path.map((q) => q.x);
      const ys = sunny.path.map((q) => q.y);
      expect(Math.max(...xs) - Math.min(...xs)).toBeGreaterThan(300); // a loop over part of the screen
      expect(b.floor - Math.min(...ys)).toBeGreaterThan(300);
      // the lap turns all the way round: the path goes back the way it came at some point
      const dx = sunny.path.slice(1).map((q, i) => q.x - sunny.path[i]!.x);
      expect(dx.some((v) => v > 5)).toBe(true);
      expect(dx.some((v) => v < -5)).toBe(true);
      // the screech is at the top of the loop, after the take-off call
      const t = cueTimes(from, sunny, 400);
      expect(t.map((c) => c.sound)).toEqual(['cocky-contact', 'cocky-screech']);
      expect(t[1]!.atMs).toBeGreaterThan(t[0]!.atMs);
      expect(t[1]!.atMs).toBeLessThan(flyDurationMs(from, sunny, 400));
    }
  });

  it('a big Sunny (size 2, 220 px) on a laptop screen still loops the loop', () => {
    const laptop: DisplayInfo = { id: 8, bounds: { x: 0, y: 0, width: 1470, height: 956 }, workArea: { x: 0, y: 33, width: 1470, height: 923 } };
    const b = flightBounds(laptop, 220, 220);
    for (let seed = 1; seed <= 10; seed++) {
      const plan = planShowFlight('cockatoo', { x: 735, y: b.floor }, b, seededRng(seed), { petWidth: 220, petHeight: 220, reducedMotion: false })!;
      inside(plan.path, b);
      expect(plan.path.length).toBeGreaterThan(30); // the lap, not the plain-flight fallback
      const dx = plan.path.slice(1).map((q, i) => q.x - plan.path[i]!.x);
      expect(dx.some((v) => v > 5) && dx.some((v) => v < -5)).toBe(true);
    }
  });

  it('a screen too small for a loop gets a plain flight, still inside', () => {
    const tiny: DisplayInfo = { id: 9, bounds: { x: 0, y: 0, width: 400, height: 300 }, workArea: { x: 0, y: 24, width: 400, height: 260 } };
    const b = flightBounds(tiny, W, H);
    const plan = planShowFlight('cockatoo', { x: 200, y: b.floor }, b, seededRng(3), opts())!;
    inside(plan.path, b);
    expect(plan.path[plan.path.length - 1]!.y).toBeCloseTo(b.floor, 6);
  });

  it('"Fly to me" lands beside the pointer, never on it, and stays on its own display', () => {
    const pointers = [
      { x: 700, y: 400 }, // mid-screen
      { x: 1000, y: 780 }, // near the floor
      { x: 700, y: 5 }, // up in the menu bar (the menu was just used)
      { x: 1435, y: 500 }, // at the right edge
      { x: 3, y: 500 }, // at the left edge
      { x: -800, y: 200 }, // on another display
      { x: 700, y: 895 }, // over the Dock
    ];
    for (const sp of FLYING_SPECIES) {
      for (const c of pointers) {
        for (const x0 of [100, 720, 1340]) {
          const b = flightBounds(PRIMARY, W, H);
          const s0 = onFloor(PRIMARY, x0);
          const plan = planFlyTo(sp, { x: s0.x, y: s0.y }, c, b, seededRng(7), opts())!;
          inside(plan.path, b);
          const r = fly(s0, plan, FLY_TO_ME, env({ species: sp }), (s) => petInWorkArea(s, PRIMARY));
          expect(r.s.displayId).toBe(PRIMARY.id);
          expect(r.s.y).toBeCloseTo(floorY(PRIMARY), 6);
          if (c.x > b.left && c.x < b.right) {
            // beside it: the pointer is not over the landed pet's body
            const core = petCores([{ x: r.s.x, y: r.s.y, width: W, height: H, visible: true, paused: false }], 0);
            const onScreen = { x: c.x, y: Math.min(c.y, b.floor - 1) };
            if (Math.abs(c.x - r.s.x) < W / 2) expect.fail(`${sp} from ${x0} landed on the pointer at ${c.x}`);
            expect(pointInRegions({ x: c.x, y: r.s.y - H / 2 }, core, 0)).toBe(false);
            expect(Math.abs(r.s.x - c.x)).toBeLessThanOrEqual(besideGap(W) + 40);
            void onScreen;
          }
        }
      }
    }
  });

  it('"Fly to me" with a window under the pointer lands on its top', () => {
    const b = flightBounds(PRIMARY, W, H);
    const ledge = { left: 500, right: 1000, y: 450 };
    const plan = planFlyTo('cockatoo', { x: 200, y: b.floor }, { x: 760, y: 420 }, b, seededRng(1), opts(), ledge)!;
    expect(plan.endOnPath).toBe(true);
    const end = plan.path[plan.path.length - 1]!;
    expect(end.y).toBe(450);
    expect(end.x).toBeGreaterThanOrEqual(500);
    expect(end.x).toBeLessThanOrEqual(1000);
    // a window top far above the pointer is not "under" it: the floor instead
    const high = planFlyTo('cockatoo', { x: 200, y: b.floor }, { x: 760, y: 600 }, b, seededRng(1), opts(), { left: 500, right: 1000, y: 300 })!;
    expect(high.endOnPath).toBe(false);
    expect(high.path[high.path.length - 1]!.y).toBe(b.floor);
  });
});

describe('Fly tricks: reduced motion is a short hop', () => {
  it('every bird, both tricks: a small hop near where it stood, quickly over', () => {
    const b = flightBounds(PRIMARY, W, H);
    for (const sp of FLYING_SPECIES) {
      for (const make of [
        (rng: () => number) => planShowFlight(sp, { x: 700, y: b.floor }, b, rng, opts(true)),
        (rng: () => number) => planFlyTo(sp, { x: 700, y: b.floor }, { x: 100, y: 200 }, b, rng, opts(true)),
      ]) {
        for (let seed = 1; seed <= 10; seed++) {
          const plan = make(seededRng(seed))!;
          expect(plan.small).toBe(true);
          expect(plan.cues).toEqual([]);
          inside(plan.path, b);
          for (const q of plan.path) {
            expect(Math.abs(q.x - 700)).toBeLessThanOrEqual(40 + 1e-6);
            expect(b.floor - q.y).toBeLessThanOrEqual(Math.min(40, H / 2) + 1e-6);
          }
          expect(plan.path[plan.path.length - 1]!.y).toBe(b.floor);
          expect(flyDurationMs({ x: 700, y: b.floor }, plan, 270 * plan.speedMul)).toBeLessThan(1500);
        }
      }
    }
    // "Fly to me" hops towards the pointer
    const toward = planFlyTo('duck', { x: 700, y: b.floor }, { x: 100, y: 200 }, b, seededRng(1), opts(true))!;
    expect(toward.path[toward.path.length - 1]!.x).toBeLessThan(700);
  });

  it('the hop pinned at a wall turns the other way, still inside', () => {
    const b = flightBounds(PRIMARY, W, H);
    const plan = planSmallHop('lyrebird', { x: b.right, y: b.floor }, b, seededRng(1), opts(true), 1)!;
    inside(plan.path, b);
    expect(plan.path[plan.path.length - 1]!.x).toBeLessThan(b.right);
  });

  it('an asked flight flies with "Walk around" off or the cursor by the pet; an unasked one stays calm', () => {
    const b = flightBounds(PRIMARY, W, H);
    const s0 = onFloor(PRIMARY, 700);
    const plan = planShowFlight('duck', { x: s0.x, y: s0.y }, b, seededRng(2), opts())!;
    const e = env({ species: 'duck', travelAllowed: false, walkAround: false });
    const asked = apply(s0, { type: 'fly', id: 'duckfly', anim: 'fly', path: plan.path, calm: 'flap', speedMul: plan.speedMul, asked: true }, e).state;
    expect(isFlying(asked)).toBe(true);
    const unasked = apply(s0, { type: 'fly', id: 'duckfly', anim: 'fly', path: plan.path, calm: 'flap', speedMul: plan.speedMul }, e).state;
    expect(isFlying(unasked)).toBe(false);
    expect(unasked.trick?.anim).toBe('flap');
  });
});

describe('Fly tricks: clicks work during and after the flight', () => {
  /** The renderer's hit regions for the pet at `s` (global): the drawn box, padded like scheduleShape's. */
  const regionsAt = (s: PetState) => [{ x: s.x - W / 2 - 8, y: s.y - H - 56, width: W + 16, height: H + 72 }];
  const core = (s: PetState) => petCores([{ x: s.x, y: s.y, width: W, height: H, visible: true, paused: false }]);

  it('after landing the pet is an ordinary pet again: it can be tapped, picked up and thrown', () => {
    for (const sp of FLYING_SPECIES) {
      const b = flightBounds(PRIMARY, W, H);
      const s0 = onFloor(PRIMARY, 300);
      const plan = planShowFlight(sp, { x: s0.x, y: s0.y }, b, seededRng(5), opts())!;
      const { s } = fly(s0, plan, FLY_TRICK[sp], env({ species: sp }));
      expect(isFlying(s)).toBe(false);
      expect(s.mode).not.toBe('trick');
      expect(s.mode).not.toBe('fall');
      const e = env({ species: sp });
      expect(apply(s, { type: 'tap' }, e).state.mode).not.toBe('drag');
      const held = apply(s, { type: 'dragStart' }, e).state;
      expect(held.mode).toBe('drag');
      expect(apply(held, { type: 'dragEnd', vx: 300, vy: -200 }, e).state.mode).toBe('fall');
    }
  });

  it('a pick-up mid-flight takes the bird out of the air (no stuck flight)', () => {
    const b = flightBounds(PRIMARY, W, H);
    const s0 = onFloor(PRIMARY, 300);
    const plan = planShowFlight('cockatoo', { x: s0.x, y: s0.y }, b, seededRng(5), opts())!;
    const e = env({ species: 'cockatoo' });
    let s = apply(s0, { type: 'fly', id: 'cockyfly', anim: 'fly', path: plan.path, calm: 'flap', speedMul: plan.speedMul, asked: true }, e).state;
    for (let i = 0; i < 60; i++) s = step(s, 16, e, () => 0.5).state;
    expect(isFlying(s)).toBe(true);
    const held = apply(s, { type: 'dragStart' }, e).state;
    expect(held.mode).toBe('drag');
    expect(isFlying(held)).toBe(false);
  });

  it('the bird flying away from a still pointer: the watchdog hands the clicks back; no deaf strike', () => {
    const b = flightBounds(PRIMARY, W, H);
    const s0 = onFloor(PRIMARY, 300);
    // the pointer rests on the bird as it takes off (a tap with "Tap does: Fly"), the window taking clicks
    const cursor = { x: s0.x, y: s0.y - H / 2 };
    expect(pointInRegions(cursor, regionsAt(s0))).toBe(true);
    const plan = planShowFlight('lyrebird', { x: s0.x, y: s0.y }, b, seededRng(4), opts())!;
    let outsideSince: number | null = null;
    let interactive = true;
    let forcedAt: number | null = null;
    let leftAt: number | null = null;
    let visit = NEW_VISIT;
    fly(s0, plan, 'lyrefly', env({ species: 'lyrebird' }), (s, ms) => {
      const now = 10_000 + ms;
      if (interactive) {
        const w = watchdogStep({ now, interactive, cursor, regions: regionsAt(s), pointerHeld: false, outsideSince });
        outsideSince = w.outsideSince;
        if (leftAt === null && !pointInRegions(cursor, regionsAt(s))) leftAt = now;
        if (w.force) {
          interactive = false;
          forcedAt = now;
        }
      }
      // the pointer never moves, so the page hearing nothing is not deafness
      const v = visitStep({ now, live: true, onPet: pointInRegions(cursor, core(s), 0), moved: false, takingClicks: interactive, prevAt: now - 16, heardAt: 9_000, state: visit });
      expect(v.strike).toBe(false);
      expect(v.fire).toBe(false);
      visit = v.state;
    });
    expect(leftAt).not.toBeNull();
    expect(forcedAt).not.toBeNull();
    expect(forcedAt! - leftAt!).toBeLessThanOrEqual(WATCHDOG_GRACE_MS + 50);
  });

  it('"Fly to me" landing beside a still pointer: the rescue never grabs the clicks for it', () => {
    for (const sp of FLYING_SPECIES) {
      const b = flightBounds(PRIMARY, W, H);
      const s0 = onFloor(PRIMARY, 1200);
      const cursor = { x: 500, y: 760 };
      const plan = planFlyTo(sp, { x: s0.x, y: s0.y }, cursor, b, seededRng(2), opts())!;
      const { s } = fly(s0, plan, FLY_TO_ME, env({ species: sp }));
      const r = rescueStep({ cursor, hits: core(s), interactive: false, latched: false, live: true });
      expect(r.force).toBe(false);
      // a click-through window stays click-through where the pointer rests
      expect(watchdogStep({ now: 1, interactive: false, cursor, regions: regionsAt(s), pointerHeld: false, outsideSince: null }).force).toBe(false);
    }
  });
});
