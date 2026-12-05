/**
 * Echo the lyrebird flies the way a weak flier does (research lyrebird-behaviour.md §2): flutter-hops up branch by
 * branch (beating 'fly' stretches that rise), glides down steeply with the wings spread ('glide' stretches that never
 * climb), lands softly on the floor or a window top, bursts off a few metres when startled, flutters in a chase.
 */
import { describe, expect, it } from 'vitest';
import { seededRng } from '../src/shared/behaviour/clock.js';
import { FLIGHTS, flightBounds, isBigMove, pathDurationMs, planFlight, type FlightPoint } from '../src/shared/behaviour/temperament.js';
import { apply, animationFor, createPet, floorY, isFlying, step, type DisplayInfo, type PetEnv, type PetEvent, type PetState } from '../src/shared/state-machine.js';
import { getSpecies } from '../src/shared/species/index.js';
import type { BehaviourDef } from '../src/shared/species/types.js';
import { ANIMS } from '../src/shared/behaviour/vocab.js';
import { chaseOff, dash, lyreFlutter } from '../src/shared/household/joint.js';
import { wingBeat } from '../src/renderer/overlay/pets/lyrebird.js';
import type { Ledge } from '../src/shared/perch-windows.js';

const D1: DisplayInfo = { id: 1, bounds: { x: 0, y: 0, width: 1440, height: 900 }, workArea: { x: 0, y: 25, width: 1440, height: 800 } };
const H = 96;
const B = flightBounds(D1, H, H);

function env(over: Partial<PetEnv> = {}): PetEnv {
  return {
    displays: [D1],
    width: H,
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
    species: 'lyrebird',
    ...over,
  };
}

function onFloor(x = 700): PetState {
  const p = createPet([D1], { displayId: 1, x, y: floorY(D1) });
  return { ...p, mode: 'idle', modeDurationMs: 60_000 };
}

function inside(pts: FlightPoint[]): void {
  for (const q of pts) {
    expect(q.x).toBeGreaterThanOrEqual(B.left - 1e-6);
    expect(q.x).toBeLessThanOrEqual(B.right + 1e-6);
    expect(q.y).toBeGreaterThanOrEqual(B.top - 1e-6);
    expect(q.y).toBeLessThanOrEqual(B.floor + 1e-6);
  }
}

/** glide stretches never gain height (y grows downward) */
function glidesGoDown(from: { x: number; y: number }, pts: FlightPoint[]): void {
  let p = from;
  for (const q of pts) {
    if (q.anim === 'glide') expect(q.y, `glide to ${q.x},${q.y} from ${p.x},${p.y}`).toBeGreaterThanOrEqual(p.y - 1e-6);
    p = q;
  }
}

function run(state: PetState, e: PetEnv, ms = 30_000, tick = 33) {
  const events: PetEvent[] = [];
  const anims: string[] = [];
  let s = state;
  for (let t = 0; t < ms; t += tick) {
    const r = step(s, tick, e);
    s = r.state;
    events.push(...r.events);
    anims.push(animationFor(s));
    if (!isFlying(s) && s.mode !== 'fall' && t > 100) break;
  }
  return { s, events, anims };
}

describe('lyrebird flight paths', () => {
  it('the climb with no window: two to four beating rises, then a long glide down across the screen to the floor', () => {
    for (let seed = 1; seed <= 40; seed++) {
      const from = { x: 200 + seed * 25, y: B.floor };
      const pts = planFlight('roost', from, B, seededRng(seed), { petHeight: H });
      inside(pts);
      glidesGoDown(from, pts);
      const top = Math.min(...pts.map((q) => q.y));
      expect(B.floor - top).toBeGreaterThan(2 * H);
      // it climbs first (beating stretches and short sags) and only then glides: after the top, all the way down
      const topIdx = pts.findIndex((q) => q.y === top);
      expect(topIdx).toBeGreaterThanOrEqual(3);
      expect(pts.slice(topIdx + 1).every((q) => q.anim === 'glide')).toBe(true);
      const flyRises = pts.filter((q, i) => q.anim === 'fly' && q.y < (i === 0 ? from.y : pts[i - 1].y)).length;
      expect(flyRises).toBeGreaterThanOrEqual(2);
      // and lands on the floor a good way across
      expect(pts[pts.length - 1].y).toBe(B.floor);
      expect(Math.abs(pts[pts.length - 1].x - from.x)).toBeGreaterThan(150);
      // the landing is a slow flare
      expect(pts[pts.length - 1].speedMul).toBeLessThan(1);
    }
  });

  it('the climb with a window top in reach ends on the ledge, beating all the way', () => {
    const ledge = { left: 600, right: 600, y: 420 };
    for (let seed = 1; seed <= 20; seed++) {
      const from = { x: 520, y: B.floor };
      const pts = planFlight('roost', from, B, seededRng(seed), { petHeight: H, ledge });
      inside(pts);
      const last = pts[pts.length - 1];
      expect(last).toMatchObject({ x: 600, y: 420 });
      expect(pts.filter((q) => q.anim === 'fly').length).toBeGreaterThan(pts.length / 2);
      expect(pts.every((q) => q.anim === 'fly' || q.anim === 'glide')).toBe(true);
    }
  });

  it('from up high (a window top) the roost behaviour is the glide down: steep, never climbing, onto the floor', () => {
    for (let seed = 1; seed <= 30; seed++) {
      const from = { x: 300 + seed * 20, y: 300 };
      const pts = planFlight('roost', from, B, seededRng(seed), { petHeight: H });
      inside(pts);
      expect(pts[0].anim).toBe('fly'); // a beat to step off
      glidesGoDown(pts[0], pts.slice(1));
      expect(pts.slice(1).every((q) => q.anim === 'glide')).toBe(true);
      const end = pts[pts.length - 1];
      expect(end.y).toBe(B.floor);
      const slope = (end.y - from.y) / Math.abs(end.x - from.x);
      expect(slope).toBeGreaterThan(0.35); // steep, a lyrebird's heavy plane
    }
  });

  it('the startled burst is short, away from the hand, and lands on the floor', () => {
    for (let seed = 1; seed <= 30; seed++) {
      const from = { x: 700, y: B.floor };
      for (const away of [1, -1] as const) {
        const pts = planFlight('burst', from, B, seededRng(seed), { petHeight: H, away });
        inside(pts);
        glidesGoDown(from, pts);
        const end = pts[pts.length - 1];
        expect(end.y).toBe(B.floor);
        expect(Math.sign(end.x - from.x)).toBe(away);
        expect(pathDurationMs(from, pts, 270 * 1.3)).toBeLessThan(3000);
        expect(pts.slice(0, 2).every((q) => q.anim === 'fly')).toBe(true);
      }
    }
    // against a wall it flees the other way
    const pinned = planFlight('burst', { x: B.right - 10, y: B.floor }, B, seededRng(3), { petHeight: H, away: 1 });
    expect(pinned[pinned.length - 1].x).toBeLessThan(B.right - 10);
  });

  it('the flutter-hop is small and low', () => {
    for (let seed = 1; seed <= 30; seed++) {
      const from = { x: 700, y: B.floor };
      const pts = planFlight('flutter', from, B, seededRng(seed), { petHeight: H });
      inside(pts);
      expect(B.floor - Math.min(...pts.map((q) => q.y))).toBeLessThanOrEqual(H);
      expect(pts[pts.length - 1].y).toBe(B.floor);
      expect(pts[0].anim).toBe('fly');
      expect(pts[pts.length - 1].anim).toBe('glide');
    }
  });

  it('the wing beat: a quick downstroke, a slower upstroke with the wrist folding', () => {
    expect(wingBeat(0).pos).toBeCloseTo(1);
    expect(wingBeat(0.4).pos).toBeCloseTo(-1);
    expect(wingBeat(0.2).fold).toBe(0);
    expect(wingBeat(0.7).fold).toBeCloseTo(1);
    expect(wingBeat(1).pos).toBeCloseTo(1);
  });
});

describe('lyrebird flight in the state machine', () => {
  it('glide is an anim, and a travelling one', () => {
    expect((ANIMS as readonly string[]).includes('glide')).toBe(true);
  });

  it('perchFlight shows fly on the climb and glide on the way down, then lands softly on the floor', () => {
    const def = getSpecies('lyrebird')!.behaviours.find((b) => b.id === 'perchFlight') as BehaviourDef;
    const e = env({ travelAllowed: true });
    const { state } = apply(onFloor(), { type: 'behave', pick: { def, variant: 0, durationMs: 5000, score: 1 } }, e, seededRng(7));
    expect(isFlying(state)).toBe(true);
    const { s, events, anims } = run(state, e);
    expect(anims).toContain('fly');
    expect(anims).toContain('glide');
    expect(anims.indexOf('fly')).toBeLessThan(anims.indexOf('glide'));
    const landed = events.find((x) => x.type === 'landed');
    expect(landed && landed.type === 'landed' && landed.impact).toBeLessThan(400); // soft, no bounce
    expect(events.some((x) => x.type === 'bounce')).toBe(false);
    expect(s.y).toBe(floorY(D1));
  });

  it('a planned climb onto a window ends perched on it', () => {
    const ledge: Ledge = { id: 42, displayId: 1, y: 420, left: 450, right: 900, winX: 450 };
    const e = env({ travelAllowed: true, ledges: [ledge] });
    const start = onFloor(620);
    const b = flightBounds(D1, H, H);
    const path = planFlight('roost', { x: start.x, y: start.y }, b, seededRng(5), { petHeight: H, ledge: { left: 640, right: 640, y: 420 } });
    const { state } = apply(start, { type: 'fly', id: 'lyre:roost', anim: 'fly', path, calm: 'flap', speedMul: 1.3, endOnPath: true }, e);
    const { s, events } = run(state, e);
    expect(events.some((x) => x.type === 'perched' && x.id === 42)).toBe(true);
    expect(s.perch?.id).toBe(42);
    expect(s.y).toBe(420);
  });

  it('without travel (reduced motion, quiet) the flights are the calm flap in place', () => {
    for (const id of ['perchFlight', 'flutterHop']) {
      const def = getSpecies('lyrebird')!.behaviours.find((b) => b.id === id) as BehaviourDef;
      const start = onFloor();
      const { state } = apply(start, { type: 'behave', pick: { def, variant: 0, durationMs: 3000, score: 1 } }, env({ travelAllowed: false }));
      expect(isFlying(state)).toBe(false);
      expect(animationFor(state)).toBe('flap');
      expect(state.x).toBe(start.x);
    }
  });
});

describe('lyrebird flight stays occasional', () => {
  it('the big climb is a rare set piece; the flutter-hop is a small ambient with its own cooldown', () => {
    const sp = getSpecies('lyrebird')!;
    const climb = sp.behaviours.find((b) => b.id === 'perchFlight')!;
    const flutter = sp.behaviours.find((b) => b.id === 'flutterHop')!;
    expect(climb.kind).toBe('setPiece');
    expect(climb.gates).toContain('setPiece');
    expect(climb.cooldownMs).toBeGreaterThanOrEqual(10 * 60_000);
    expect(isBigMove('lyrebird', 'perchFlight')).toBe(true);
    expect(flutter.cooldownMs).toBeGreaterThanOrEqual(5 * 60_000);
    expect(FLIGHTS.lyrebird.flutterHop.big).toBe(false);
  });
});

describe('Play together: the lyrebird flutters in a chase', () => {
  it('a low flutter that beats up first, planes down, and ends on the floor at the target', () => {
    const w = { floors: { 1: { left: 50, right: 1390, y: 825 } } } as unknown as Parameters<typeof lyreFlutter>[2];
    const p = { id: 'p', species: 'lyrebird', x: 400, y: 825, height: 96, width: 96, displayId: 1 } as unknown as Parameters<typeof lyreFlutter>[0];
    const path = lyreFlutter(p, 640, w);
    expect(path[path.length - 1]).toMatchObject({ x: 640, y: 825 });
    expect(path[0].anim).toBe('fly');
    expect(path[path.length - 1].anim).toBe('glide');
    expect(825 - Math.min(...path.map((q) => q.y))).toBeLessThanOrEqual(96);
  });
});

describe('Play together: every chase dash (tag, keep-away) goes through dash / chaseOff', () => {
  const w = { floors: { 1: { left: 50, right: 1390, y: 825 } } } as unknown as Parameters<typeof dash>[3];
  const mk = (species: string) => ({ id: species, species, x: 400, y: 825, height: 96, width: 96, displayId: 1 }) as unknown as Parameters<typeof dash>[1];
  const run = (reducedMotion: boolean) => ({ reducedMotion }) as unknown as Parameters<typeof dash>[0];
  it('the lyrebird flutters (with its glide stretches), others run, reduced motion runs', () => {
    const a = dash(run(false), mk('lyrebird'), 700, w);
    expect(a.action.type).toBe('fly');
    if (a.action.type === 'fly') expect(a.action.path.some((q) => (q as FlightPoint).anim === 'glide')).toBe(true);
    expect(dash(run(false), mk('dog'), 700, w).action.type).toBe('goTo');
    expect(dash(run(true), mk('lyrebird'), 700, w).action.type).toBe('goTo');
  });
  it('a lyrebird chaser flutters part of the way (then runs on); a short hop is just a run', () => {
    const a = chaseOff(run(false), mk('lyrebird'), 900, w);
    expect(a.action.type).toBe('fly');
    if (a.action.type === 'fly') expect(a.action.path[a.action.path.length - 1].x).toBeLessThan(900);
    expect(chaseOff(run(false), mk('lyrebird'), 450, w).action.type).toBe('goTo');
    expect(chaseOff(run(true), mk('lyrebird'), 900, w).action.type).toBe('goTo');
  });
});
