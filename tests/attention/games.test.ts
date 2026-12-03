import { describe, expect, it } from 'vitest';
import { mulberry32 } from '../helpers/rng.js';
import { makeToy, stepToy, throwVelocity, toyKindFor, type ToyFloor } from '../../src/shared/attention/toy.js';
import {
  canStartTug,
  fetchStyle,
  findHidden,
  grabToy,
  hideSpot,
  laserAllowed,
  laserInput,
  releaseTug,
  startFetch,
  startHide,
  startLaser,
  startTug,
  stepFetch,
  stepHide,
  stepLaser,
  stepTug,
  throwToy,
  tugPull,
  type GameAction,
  type GameCtx,
  type GameEnd,
  type GamePet,
} from '../../src/shared/attention/games.js';
import { ATTENTION } from '../../src/shared/attention/generated.js';

const FLOOR: ToyFloor = { left: 0, right: 1470, y: 886 };
const TICK = 50;

function gpet(over: Partial<GamePet> = {}): GamePet {
  return { id: 'p_a', species: 'dog', x: 400, width: 64, displayId: 1, facing: 1, ...over };
}

/** A pet body that walks toward goTo targets (walk 60, run 260 px/s). */
class Body {
  target: { x: number; speed: number } | null = null;
  log: GameAction[] = [];
  constructor(public pet: GamePet) {}
  apply(actions: GameAction[]) {
    for (const a of actions) {
      this.log.push(a);
      if (a.type === 'goTo') this.target = { x: a.x, speed: a.speed === 'run' ? 260 : 60 };
    }
  }
  move(dtMs: number) {
    if (!this.target) return;
    const step = (this.target.speed * dtMs) / 1000;
    const dx = this.target.x - this.pet.x;
    this.pet = { ...this.pet, x: Math.abs(dx) <= step ? this.target.x : this.pet.x + Math.sign(dx) * step, facing: dx >= 0 ? 1 : -1 };
  }
}

const ctx = (now: number, pet: GamePet, over: Partial<GameCtx> = {}): GameCtx => ({ now, dtMs: TICK, pet, floor: FLOOR, cursor: { x: 1000, y: 700, displayId: 1 }, reducedMotion: false, ...over });

describe('toy physics', () => {
  it('a thrown toy bounces, settles on the floor and never leaves its display', () => {
    const rng = mulberry32(1);
    for (let i = 0; i < 300; i++) {
      let t = { ...makeToy('ball', 200 + rng() * 1000, FLOOR, 1), resting: false, vx: (rng() - 0.5) * 4400, vy: -rng() * 2200, y: 500 };
      let ms = 0;
      while (!t.resting && ms < 20_000) {
        t = stepToy(t, 16, FLOOR);
        ms += 16;
        expect(t.x).toBeGreaterThanOrEqual(FLOOR.left + t.radius - 1e-6);
        expect(t.x).toBeLessThanOrEqual(FLOOR.right - t.radius + 1e-6);
        expect(t.y).toBeLessThanOrEqual(FLOOR.y - t.radius + 1e-6);
      }
      expect(t.resting, `throw ${i}`).toBe(true);
      expect(t.y).toBeCloseTo(FLOOR.y - t.radius);
    }
  }, 30_000); // 300 simulated throws: slow when the machine is busy, not wrong

  it('throw velocity uses the last 80 ms and is capped', () => {
    const v = throwVelocity([{ t: 0, x: 0, y: 0 }, { t: 100, x: 10, y: 0 }, { t: 180, x: 90, y: -40 }]);
    expect(v.vx).toBeCloseTo(1000);
    expect(v.vy).toBeCloseTo(-500);
    const fast = throwVelocity([{ t: 0, x: 0, y: 0 }, { t: 80, x: 1000, y: 0 }]);
    expect(Math.hypot(fast.vx, fast.vy)).toBeCloseTo(ATTENTION.games.fetch.maxThrowSpeed);
    expect(throwVelocity([])).toEqual({ vx: 0, vy: 0 });
    expect(toyKindFor('cat')).toBe('yarn');
    expect(toyKindFor('dragon')).toBe('gem');
    expect(toyKindFor('frog')).toBe('ball');
  });
});

describe('fetch (SPEC §2.1)', () => {
  function playFetch(species: string, throwsWanted: number, seed = 1) {
    const rng = mulberry32(seed);
    const body = new Body(gpet({ species }));
    let now = 0;
    let g = startFetch(body.pet, FLOOR, now);
    let end: GameEnd | null = null;
    let thrown = 0;
    let pickups = 0;
    for (let ms = 0; ms < 120_000 && !end; ms += TICK) {
      now = ms;
      if (g.phase === 'waitThrow' && g.toy.resting && !g.toy.held && thrown < throwsWanted) {
        g = throwToy(grabToy(g, now), { vx: (rng() < 0.5 ? -1 : 1) * (600 + rng() * 900), vy: -600 - rng() * 600 }, now);
        thrown++;
      }
      const r = stepFetch(g, ctx(now, body.pet));
      body.apply(r.actions);
      body.move(TICK);
      if (r.actions.some((a) => a.type === 'anim' && a.anim !== 'happy' && a.anim !== 'sit')) pickups++;
      if (r.end) end = r.end;
      else g = r.game!;
    }
    return { end, body, thrown, pickups, now };
  }

  it('the pet chases, picks up, returns and drops; 5 throws end the game with affection and a line', () => {
    const { end, body, thrown, pickups } = playFetch('dog', 5);
    expect(thrown).toBe(5);
    expect(pickups).toBeGreaterThanOrEqual(5);
    expect(end).toMatchObject({ reason: 'completed', line: 'fetchDone' });
    expect(end!.effects.affection).toBeLessThan(0);
    for (const a of body.log) if (a.type === 'goTo') expect(a.x).toBeGreaterThanOrEqual(32), expect(a.x).toBeLessThanOrEqual(1470 - 32);
  });

  it('ends on its own when the toy is left alone for 20 s, and within 90 s at most', () => {
    const idle = playFetch('dog', 1);
    expect(idle.end?.reason).toBe('completed');
    expect(idle.now).toBeLessThan(ATTENTION.games.maxMs);
    const none = playFetch('dog', 0);
    expect(none.end).toMatchObject({ reason: 'completed', line: null });
    expect(none.now).toBeGreaterThanOrEqual(ATTENTION.games.fetch.idleEndMs);
  });

  it('every species fetches in its own style', () => {
    for (const sp of Object.keys(ATTENTION.games.fetch.styles)) {
      const r = playFetch(sp, 2, 7);
      expect(r.end?.reason, sp).toBe('completed');
    }
    expect(fetchStyle('frog')).toBe('tongue');
    expect(fetchStyle('slime')).toBe('absorb');
  });
});

describe('laser (SPEC §2.2)', () => {
  it('cat only; stalks while the dot moves, pounces when it rests, tires after 8 pounces or 45 s', () => {
    expect(laserAllowed('cat')).toBe(true);
    expect(laserAllowed('dog')).toBe(false);
    const rng = mulberry32(2);
    const body = new Body(gpet({ species: 'cat' }));
    let g = startLaser('p_a', 'modifier', 0, rng);
    let end: GameEnd | null = null;
    let pounces = 0;
    for (let ms = 0; ms < 60_000 && !end; ms += TICK) {
      // the dot hops somewhere new every 1.2 s and rests in between
      const k = Math.floor(ms / 1200);
      g = laserInput(g, { x: 300 + ((k * 137) % 400), y: 850 }, ms);
      const r = stepLaser(g, ctx(ms, body.pet), rng);
      body.apply(r.actions);
      body.move(TICK);
      if (r.actions.some((a) => a.type === 'anim' && a.anim === 'hop')) pounces++;
      if (r.end) end = r.end;
      else g = r.game!;
    }
    expect(pounces).toBe(8);
    expect(end).toMatchObject({ reason: 'completed', line: 'laserDone' });
    expect(body.log.some((a) => a.type === 'anim' && a.anim === 'groom')).toBe(true);
  });

  it('releasing the modifier ends it; the popover toggle ends itself; reduced motion paws instead of pouncing', () => {
    const rng = mulberry32(3);
    const pet = gpet({ species: 'cat' });
    let g = laserInput(startLaser('p_a', 'modifier', 0, rng), { x: 420, y: 850 }, 0);
    g = laserInput(g, null, 100);
    expect(stepLaser(g, ctx(2000, pet), rng).end?.reason).toBe('interrupted');
    const t = laserInput(startLaser('p_a', 'toggle', 0, rng), { x: 420, y: 850 }, 0);
    expect(stepLaser(t, ctx(ATTENTION.games.laser.maxMs + 1, pet), rng).end).not.toBeNull();
    let rm = laserInput(startLaser('p_a', 'modifier', 0, rng), { x: 420, y: 850 }, 0);
    let paw = false;
    for (let ms = 0; ms < 3000; ms += TICK) {
      const r = stepLaser(rm, ctx(ms, pet, { reducedMotion: true }), rng);
      if (r.actions.some((a) => a.type === 'goTo')) throw new Error('reduced motion pounced');
      if (r.actions.some((a) => a.type === 'anim' && a.anim === 'reach')) paw = true;
      rm = r.game ?? rm;
    }
    expect(paw).toBe(true);
  });
});

describe('tug (SPEC §2.3)', () => {
  it('dog only, within reach; let go and the dog wins; hold 12 s and the dog lets go', () => {
    expect(canStartTug(gpet(), 460)).toBe(true);
    expect(canStartTug(gpet(), 700)).toBe(false);
    expect(canStartTug(gpet({ species: 'cat' }), 410)).toBe(false);
    const g = startTug('p_a', 0);
    expect(stepTug(g, ctx(3000, gpet())).end).toBeNull();
    expect(stepTug(releaseTug(g), ctx(3000, gpet())).end).toMatchObject({ reason: 'completed', line: 'tugWin' });
    expect(stepTug(g, ctx(ATTENTION.games.tug.dogLetsGoMs, gpet())).end).toMatchObject({ line: 'tugLose' });
    const amps = Array.from({ length: 200 }, (_, i) => Math.abs(tugPull(i * 25)));
    expect(Math.max(...amps)).toBeLessThanOrEqual(ATTENTION.games.tug.amplitudePx * 1.6 + 1e-9);
    expect(Math.max(...amps)).toBeGreaterThan(ATTENTION.games.tug.amplitudePx);
  });
});

describe('hide and seek (SPEC §2.4)', () => {
  it('hides at the nearer edge of its own display with 40 % visible; a tap finds it', () => {
    const pet = gpet({ x: 1300 });
    const spot = hideSpot(pet, FLOOR)!;
    expect(spot.edge).toBe('right');
    expect(FLOOR.right - (spot.x - pet.width / 2)).toBeCloseTo(0.4 * pet.width);
    const body = new Body(pet);
    let r = startHide(pet, FLOOR, 0, false);
    body.apply(r.actions);
    let g = r.game!;
    let end: GameEnd | null = null;
    for (let ms = 0; ms < 20_000 && !end; ms += TICK) {
      body.move(TICK);
      if (ms === 8000) g = findHidden(g, ms);
      r = stepHide(g, ctx(ms, body.pet));
      body.apply(r.actions);
      if (r.end) end = r.end;
      else g = r.game!;
    }
    expect(end).toMatchObject({ reason: 'completed', line: 'hideFound' });
    // it walks back in on its own display
    const last = [...body.log].reverse().find((a) => a.type === 'goTo');
    expect(last && last.type === 'goTo' && last.x).toBeLessThanOrEqual(FLOOR.right - 32);
  });

  it('nobody finds it: it peeks more and walks out after 30 s (never a sad line)', () => {
    const pet = gpet({ x: 100 });
    const body = new Body(pet);
    let r = startHide(pet, FLOOR, 0, false);
    body.apply(r.actions);
    let g = r.game!;
    let end: GameEnd | null = null;
    let t = 0;
    for (let ms = 0; ms < 60_000 && !end; ms += TICK) {
      body.move(TICK);
      r = stepHide(g, ctx(ms, body.pet));
      body.apply(r.actions);
      if (r.end) [end, t] = [r.end, ms];
      else g = r.game!;
    }
    expect(end).toMatchObject({ reason: 'completed', line: 'hideTimeout' });
    expect(t).toBeGreaterThanOrEqual(ATTENTION.games.hideSeek.findWithinMs);
  });

  it('reduced motion: no walking; the pet covers its eyes in place', () => {
    const r = startHide(gpet(), FLOOR, 0, true);
    expect(r.actions).toEqual([{ type: 'anim', anim: 'coverEyes', holdMs: ATTENTION.games.hideSeek.findWithinMs }]);
    const found = stepHide(findHidden(r.game!, 500), ctx(500, gpet(), { reducedMotion: true }));
    expect(found.end?.line).toBe('hideFound');
    expect(found.actions.some((a) => a.type === 'goTo')).toBe(false);
  });
});

describe('toy impact (the bounce sound plays as the ball lands, not when it settles)', () => {
  it('reports the first floor hit long before the ball comes to rest', () => {
    const FLOOR_T = { y: 900, left: 0, right: 1600 };
    let t = { ...makeToy('ball', 600, FLOOR_T, 1), resting: false, y: 300, vx: 200, vy: 0 };
    let firstImpactAt = -1;
    let restAt = -1;
    for (let ms = 0; ms < 20_000 && restAt < 0; ms += 33) {
      t = stepToy(t, 33, FLOOR_T);
      if (firstImpactAt < 0 && (t.impact ?? 0) > 0) firstImpactAt = ms;
      if (t.resting) restAt = ms;
    }
    expect(firstImpactAt).toBeGreaterThanOrEqual(0);
    expect(restAt).toBeGreaterThan(firstImpactAt + 500);
    // the drop from 600 px is a hard hit
    t = { ...makeToy('ball', 600, FLOOR_T, 1), resting: false, y: 300, vx: 0, vy: 0 };
    let hardest = 0;
    for (let ms = 0; ms < 2000; ms += 33) {
      t = stepToy(t, 33, FLOOR_T);
      hardest = Math.max(hardest, t.impact ?? 0);
    }
    expect(hardest).toBeGreaterThan(220);
  });
  it('a resting or held toy reports no impact', () => {
    const t = { ...makeToy('ball', 600, { y: 900, left: 0, right: 1600 }, 1), impact: 500 };
    expect(stepToy(t, 33, { y: 900, left: 0, right: 1600 }).impact ?? 0).toBe(0);
  });
});
