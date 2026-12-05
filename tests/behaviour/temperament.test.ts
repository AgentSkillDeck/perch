import { describe, expect, it } from 'vitest';
import { SFX_IDS } from '../../src/renderer/voice/sfx.js';
import { seededRng } from '../../src/shared/behaviour/clock.js';
import {
  FLIGHTS,
  SIGNATURES,
  flightBounds,
  isBigMove,
  mergeScoreMul,
  planFlight,
  seekerBias,
  temperScoreMul,
  type FlightStyle,
  type TemperCtx,
} from '../../src/shared/behaviour/temperament.js';
import { apply, animationFor, createPet, floorY, isFlying, step, type DisplayInfo, type PetEnv, type PetEvent, type PetState } from '../../src/shared/state-machine.js';
import { chooseBehaviour, emptyMemory, recordPick, type ChooserCtx } from '../../src/shared/behaviour/chooser.js';
import { defaultBudget } from '../../src/shared/behaviour/budget.js';
import { getSpecies, SPECIES_IDS } from '../../src/shared/species/index.js';
import type { BehaviourDef } from '../../src/shared/species/types.js';
import { CLIP_FOR, BEHAVIOUR_SFX } from '../../src/shared/sound-map.js';

// a Mac-like primary (menu bar 25 px, Dock 75 px) and a secondary to its LEFT and above (negative origin)
const D1: DisplayInfo = { id: 1, bounds: { x: 0, y: 0, width: 1440, height: 900 }, workArea: { x: 0, y: 25, width: 1440, height: 800 } };
const D2: DisplayInfo = { id: 2, bounds: { x: -1920, y: -300, width: 1920, height: 1080 }, workArea: { x: -1920, y: -300, width: 1920, height: 1040 } };

function env(over: Partial<PetEnv> = {}): PetEnv {
  return {
    displays: [D1, D2],
    width: 96,
    height: 96,
    walkSpeed: 50,
    runSpeed: 200,
    walkAround: true,
    sleepWhenIdle: false,
    idleToSleepMs: 60_000,
    chaseCursor: false,
    cursor: null,
    paused: false,
    nowMs: 1_000_000,
    species: 'duck',
    ...over,
  };
}

function pick(species: string, id: string) {
  const def = getSpecies(species)!.behaviours.find((b) => b.id === id) as BehaviourDef;
  expect(def, `${species}/${id}`).toBeTruthy();
  return { def, variant: 0, durationMs: 5000, score: 1 };
}

function onFloor(d: DisplayInfo, x?: number): PetState {
  const p = createPet([D1, D2], { displayId: d.id, x: x ?? d.workArea.x + d.workArea.width / 2, y: floorY(d) });
  return { ...p, mode: 'idle', modeDurationMs: 60_000 };
}

function fly(state: PetState, e: PetEnv, ms = 60_000, tick = 33) {
  const events: PetEvent[] = [];
  const trail: { x: number; y: number }[] = [];
  let s = state;
  for (let t = 0; t < ms; t += tick) {
    const r = step(s, tick, e, seededRng(9));
    s = r.state;
    events.push(...r.events);
    trail.push({ x: s.x, y: s.y });
    if (s.mode !== 'trick' && s.mode !== 'fall') break;
  }
  return { state: s, events, trail };
}

describe('flight paths (temperament.planFlight)', () => {
  const styles: FlightStyle[] = ['hop', 'glide', 'hover', 'leaps'];
  for (const d of [D1, D2]) {
    for (const style of styles) {
      it(`${style} on display ${d.id}: every point inside the work area, last point on the floor`, () => {
        const b = flightBounds(d, 96, 96);
        // the head never reaches the menu bar, the feet never go below the Dock line, the body never leaves the display
        expect(b.top - 96).toBeGreaterThanOrEqual(d.workArea.y);
        expect(b.floor).toBe(d.workArea.y + d.workArea.height);
        for (let seed = 1; seed <= 60; seed++) {
          const rng = seededRng(seed);
          const fromX = b.left + (b.right - b.left) * rng();
          const pts = planFlight(style, { x: fromX, y: b.floor }, b, rng, { petHeight: 96, scale: seed % 2 ? 1 : 0.5 });
          expect(pts.length).toBeGreaterThan(0);
          for (const p of pts) {
            expect(p.x).toBeGreaterThanOrEqual(b.left);
            expect(p.x).toBeLessThanOrEqual(b.right);
            expect(p.y).toBeGreaterThanOrEqual(b.top);
            expect(p.y).toBeLessThanOrEqual(b.floor);
          }
          expect(pts[pts.length - 1].y).toBe(b.floor);
        }
      });
    }
  }

  it('the dragon glide covers the screen: it reaches both halves and well above the floor', () => {
    const b = flightBounds(D1, 96, 96);
    const pts = planFlight('glide', { x: 300, y: b.floor }, b, seededRng(3), { petHeight: 96 });
    const xs = pts.map((p) => p.x);
    expect(Math.min(...xs)).toBeLessThan((b.left + b.right) / 2);
    expect(Math.max(...xs)).toBeGreaterThan((b.left + b.right) / 2);
    expect(Math.min(...pts.map((p) => p.y))).toBeLessThan(b.floor - (b.floor - b.top) * 0.4);
    expect(pts.some((p) => (p.pauseMs ?? 0) > 0) || pts.length > 30).toBe(true);
  });

  it('calm flights are shorter and lower than lively ones', () => {
    const b = flightBounds(D1, 96, 96);
    let lively = 0;
    let calm = 0;
    for (let seed = 1; seed <= 40; seed++) {
      const l = planFlight('hop', { x: 720, y: b.floor }, b, seededRng(seed), { petHeight: 96, scale: 1 });
      const c = planFlight('hop', { x: 720, y: b.floor }, b, seededRng(seed), { petHeight: 96, scale: 0.5 });
      lively += b.floor - Math.min(...l.map((p) => p.y));
      calm += b.floor - Math.min(...c.map((p) => p.y));
    }
    expect(calm).toBeLessThan(lively * 0.8);
  });

  it('a duck flight onto a window ends on the window top', () => {
    const b = flightBounds(D1, 96, 96);
    const pts = planFlight('hop', { x: 500, y: b.floor }, b, seededRng(4), { petHeight: 96, ledge: { left: 600, right: 900, y: 400 } });
    const last = pts[pts.length - 1];
    expect(last.y).toBe(400);
    expect(last.x).toBeGreaterThanOrEqual(600);
    expect(last.x).toBeLessThanOrEqual(900);
  });

  it('a tiny display never yields an out-of-range point', () => {
    const tiny: DisplayInfo = { id: 7, bounds: { x: 0, y: 0, width: 80, height: 120 }, workArea: { x: 0, y: 0, width: 80, height: 120 } };
    const b = flightBounds(tiny, 96, 96);
    for (const style of styles) {
      const pts = planFlight(style, { x: 40, y: 120 }, b, seededRng(2), { petHeight: 96 });
      for (const p of pts) {
        expect(p.x).toBe(40);
        expect(p.y).toBeLessThanOrEqual(120);
        expect(p.y).toBeGreaterThanOrEqual(b.top);
      }
    }
  });
});

describe('flight in the state machine', () => {
  for (const [species, id, d] of [
    ['duck', 'shortFlight', D1],
    ['dragon', 'skyGlide', D1],
    ['dragon', 'skyGlide', D2],
    ['dragon', 'hover', D2],
    ['frog', 'bigLeap', D1],
    ['slime', 'megaBounce', D1],
    ['bunny', 'binkyHops', D2],
  ] as const) {
    it(`${species}/${id} on display ${d.id}: flies on its own display, stays on screen, lands on the floor`, () => {
      const e = env({ species });
      const start = onFloor(d);
      const r = apply(start, { type: 'behave', pick: pick(species, id) }, e, seededRng(5));
      expect(isFlying(r.state)).toBe(true);
      expect(animationFor(r.state)).toBe(FLIGHTS[species][id].anim);
      const out = fly(r.state, e);
      const b = flightBounds(d, e.width, e.height);
      for (const p of out.trail) {
        expect(p.x).toBeGreaterThanOrEqual(b.left - 0.01);
        expect(p.x).toBeLessThanOrEqual(b.right + 0.01);
        expect(p.y).toBeGreaterThanOrEqual(b.top - 0.01);
        expect(p.y).toBeLessThanOrEqual(b.floor + 0.01);
      }
      expect(out.state.displayId).toBe(d.id);
      expect(out.state.mode).toBe('idle');
      expect(out.state.y).toBe(floorY(d));
      expect(out.events.some((ev) => ev.type === 'trick-done')).toBe(true);
      expect(out.events.some((ev) => ev.type === 'landed')).toBe(true);
      if (id !== 'hover' && species !== 'bunny') expect(Math.min(...out.trail.map((p) => p.y))).toBeLessThan(floorY(d) - 30);
    });
  }

  it('reduced motion / travel not allowed: the calm in-place version (no travel, no height)', () => {
    for (const [species, id] of [['duck', 'shortFlight'], ['dragon', 'skyGlide'], ['frog', 'bigLeap']] as const) {
      const e = env({ species, travelAllowed: false });
      const start = onFloor(D1);
      const r = apply(start, { type: 'behave', pick: pick(species, id) }, e, seededRng(5));
      expect(isFlying(r.state)).toBe(false);
      expect(r.state.mode).toBe('trick');
      expect(r.state.trick?.motion).toBe('hold');
      expect(r.state.trick?.anim).toBe(FLIGHTS[species][id].calm.anim);
      const out = fly(r.state, e, 10_000);
      for (const p of out.trail) {
        expect(p.x).toBe(start.x);
        expect(p.y).toBe(start.y);
      }
    }
  });

  it('a flying pet stays grabbable: dragStart takes it at once; dropping it falls and lands', () => {
    const e = env({ species: 'dragon' });
    let s = apply(onFloor(D1), { type: 'behave', pick: pick('dragon', 'skyGlide') }, e, seededRng(1)).state;
    for (let i = 0; i < 40; i++) s = step(s, 33, e, seededRng(1)).state;
    expect(s.y).toBeLessThan(floorY(D1));
    s = apply(s, { type: 'dragStart' }, e).state;
    expect(s.mode).toBe('drag');
    expect(s.trick).toBeNull();
    s = apply(s, { type: 'dragEnd', vx: 0, vy: 0 }, e).state;
    const out = fly(s, e, 5000);
    expect(out.state.y).toBe(floorY(D1));
  });

  it('household scripts never teleport a flying pet to the floor (goTo and behave wait for the landing)', () => {
    const e = env({ species: 'duck' });
    let s = apply(onFloor(D1), { type: 'behave', pick: pick('duck', 'shortFlight') }, e, seededRng(2)).state;
    for (let i = 0; i < 10; i++) s = step(s, 33, e, seededRng(1)).state;
    const y = s.y;
    expect(y).toBeLessThan(floorY(D1));
    expect(apply(s, { type: 'goTo', x: 100 }, e).state).toMatchObject({ mode: 'trick', y });
    expect(apply(s, { type: 'behave', pick: pick('duck', 'waddle') }, e).state).toMatchObject({ mode: 'trick', y });
  });

  it('cancelling a flight mid-air (quiet turned on) drops the pet softly to the floor', () => {
    const e = env({ species: 'dragon' });
    let s = apply(onFloor(D1), { type: 'behave', pick: pick('dragon', 'skyGlide') }, e, seededRng(1)).state;
    for (let i = 0; i < 40; i++) s = step(s, 33, e, seededRng(1)).state;
    s = apply(s, { type: 'cancelTrick' }, e).state;
    const out = fly({ ...s }, e, 5000);
    expect(out.state.y).toBe(floorY(D1));
    expect(out.state.mode).toBe('idle');
  });

  it('paused mid-flight: the pet holds still', () => {
    const e = env({ species: 'dragon' });
    let s = apply(onFloor(D1), { type: 'behave', pick: pick('dragon', 'skyGlide') }, e, seededRng(1)).state;
    for (let i = 0; i < 20; i++) s = step(s, 33, e, seededRng(1)).state;
    const held = step(s, 500, { ...e, paused: true }, seededRng(1)).state;
    expect(held.x).toBe(s.x);
    expect(held.y).toBe(s.y);
  });

  it('the duck can fly up onto a window and perches there', () => {
    const ledge = { id: 42, displayId: 1, left: 400, right: 1000, y: 420, winX: 400 };
    const e = env({ species: 'duck', ledges: [ledge] });
    // rng 0 makes the window branch win (< 0.4)
    let found = false;
    for (let seed = 1; seed < 30 && !found; seed++) {
      const r = apply(onFloor(D1, 600), { type: 'behave', pick: pick('duck', 'shortFlight') }, e, seededRng(seed));
      const out = fly(r.state, e);
      if (out.state.perch?.id === 42) {
        found = true;
        expect(out.state.y).toBe(420);
        expect(out.events.some((ev) => ev.type === 'perched')).toBe(true);
      }
    }
    expect(found).toBe(true);
  });

  it('belly slide, zoomies with their own travel anim, show it while travelling', () => {
    const e = env({ species: 'penguin' });
    const r = apply(onFloor(D1), { type: 'behave', pick: pick('penguin', 'bellySlide') }, e, seededRng(1));
    expect(animationFor(r.state)).toBe('slide');
  });
});

describe('temperament gates (scoreMul)', () => {
  const base: TemperCtx = { species: 'duck', level: 'lively', activity: 'present', fullscreen: false, meeting: false, otherBigMove: false, kidMode: false, sinceFedMs: Infinity };

  it('off mutes every signature, calm scales them down, lively leaves ordinary behaviours alone', () => {
    for (const species of SPECIES_IDS) {
      const off = temperScoreMul({ ...base, species, level: 'off' });
      for (const id of SIGNATURES[species]) expect(off[id], `${species}/${id}`).toBe(0);
      const calm = temperScoreMul({ ...base, species, level: 'calm' });
      for (const id of SIGNATURES[species]) expect(calm[id]).toBeLessThan(1);
      const lively = temperScoreMul({ ...base, species });
      expect(lively.loaf ?? 1).toBe(1);
      expect(lively.wander ?? 1).toBe(1);
    }
  });

  it('big moves never start in full screen, in a meeting, while the user types, or while another pet flies', () => {
    for (const over of [{ fullscreen: true }, { meeting: true }, { activity: 'active' as const }, { otherBigMove: true }]) {
      const m = temperScoreMul({ ...base, ...over });
      expect(m.shortFlight).toBe(0);
      expect(m.panicRun).toBe(0);
      const dragon = temperScoreMul({ ...base, species: 'dragon', ...over });
      expect(dragon.skyGlide).toBe(0);
    }
    expect(temperScoreMul(base).shortFlight).toBeGreaterThan(0);
  });

  it('attention seeking needs someone present and not busy', () => {
    expect(temperScoreMul({ ...base, species: 'dog', activity: 'active' }).seekAttention).toBe(0);
    expect(temperScoreMul({ ...base, species: 'dog', meeting: true }).seekAttention).toBe(0);
    expect(temperScoreMul({ ...base, species: 'dog' }).seekAttention ?? 1).toBe(1);
  });

  it('kid-safe: the cat knocks nothing off; food: the hamster stuffs its cheeks after a meal, the guinea pig wheeks when hungry', () => {
    expect(temperScoreMul({ ...base, species: 'cat', kidMode: true }).knockOff).toBe(0);
    expect(temperScoreMul({ ...base, species: 'hamster', sinceFedMs: 60_000 }).cheekStuff).toBeGreaterThan(1);
    expect(temperScoreMul({ ...base, species: 'guineapig', sinceFedMs: 3 * 3_600_000 }).wheek).toBeGreaterThan(1);
    expect(temperScoreMul({ ...base, species: 'guineapig', sinceFedMs: 60_000 }).wheek).toBeLessThan(1);
  });

  it('mergeScoreMul multiplies', () => {
    expect(mergeScoreMul({ a: 2 }, undefined, { a: 0.5, b: 0 })).toEqual({ a: 1, b: 0 });
    expect(mergeScoreMul(undefined)).toBeUndefined();
  });

  it('the dog is the keenest attention seeker, the cat the least; off is neutral', () => {
    expect(seekerBias('dog', 'lively')).toBeGreaterThan(seekerBias('cat', 'lively'));
    expect(seekerBias('dog', 'off')).toBe(1);
    expect(seekerBias('dog', 'calm')).toBeLessThan(seekerBias('dog', 'lively'));
  });

  it('every flight and signature id exists in its species JSON; big flights are big moves', () => {
    for (const [species, ids] of Object.entries(SIGNATURES)) {
      const sp = getSpecies(species)!;
      for (const id of ids) expect(sp.behaviours.some((b) => b.id === id), `${species}/${id}`).toBe(true);
    }
    for (const [species, flights] of Object.entries(FLIGHTS)) {
      const sp = getSpecies(species)!;
      for (const [id, f] of Object.entries(flights)) {
        const def = sp.behaviours.find((b) => b.id === id);
        expect(def?.body, `${species}/${id}`).toBe('flight');
        // flights must not carry notReducedMotion or travel: reduced motion gets the calm version instead
        expect(def?.gates).not.toContain('notReducedMotion');
        expect(def?.gates).not.toContain('travel');
        if (f.big) expect(isBigMove(species, id)).toBe(true);
      }
    }
  });

  it('a behaviour sound of a signature is a real clip of that species (or its synth voice: the kangaroo has no clips)', () => {
    for (const [species, m] of Object.entries(BEHAVIOUR_SFX)) {
      for (const sfx of Object.values(m)) {
        const ok = CLIP_FOR[species] ? !!CLIP_FOR[species]![sfx] : (SFX_IDS as readonly string[]).includes(sfx);
        expect(ok, `${species}:${sfx}`).toBe(true);
      }
    }
  });
});

describe('the chooser with temperament', () => {
  function ctx(over: Partial<ChooserCtx> = {}): ChooserCtx {
    const now = Date.UTC(2026, 5, 1, 12);
    return {
      now,
      needs: { tiredness: 0.1, boredom: 0.9, affection: 0.3, curiosity: 0.5 },
      mood: 'playful',
      personality: getSpecies('dragon')!.personality,
      travelAllowed: true,
      reducedMotion: false,
      mischief: false,
      cursorOnDisplay: true,
      awakeMs: 3_600_000,
      activity: 'present',
      budget: defaultBudget(now),
      flavour: {},
      ...over,
    };
  }

  it('a rested, bored dragon glides a good share of its set pieces; off: never', () => {
    const sp = getSpecies('dragon')!;
    const rng = seededRng(11);
    let glides = 0;
    for (let i = 0; i < 400; i++) if (chooseBehaviour(sp, ctx(), emptyMemory(), rng).def.id === 'skyGlide') glides++;
    expect(glides).toBeGreaterThan(20);
    const off = temperScoreMul({ species: 'dragon', level: 'off', activity: 'present', fullscreen: false, meeting: false, otherBigMove: false, kidMode: false, sinceFedMs: Infinity });
    let none = 0;
    for (let i = 0; i < 400; i++) if (chooseBehaviour(sp, ctx({ scoreMul: off }), emptyMemory(), rng).def.id === 'skyGlide') none++;
    expect(none).toBe(0);
  });

  it('cooldowns: after a glide, never another before its cooldown; afterwards it can come back', () => {
    const sp = getSpecies('dragon')!;
    const def = sp.behaviours.find((b) => b.id === 'skyGlide')!;
    const rng = seededRng(21);
    const now = ctx().now;
    // something else in between, so recency does not mask the cooldown
    const mem = recordPick(recordPick(emptyMemory(), 'skyGlide', now), 'perch', now + 1000);
    for (const t of [now + 60_000, now + def.cooldownMs / 2, now + def.cooldownMs - 1000]) {
      for (let i = 0; i < 200; i++) expect(chooseBehaviour(sp, ctx({ now: t, budget: defaultBudget(t) }), mem, rng).def.id).not.toBe('skyGlide');
    }
    const later = now + def.cooldownMs + 60_000;
    let back = 0;
    for (let i = 0; i < 400; i++) if (chooseBehaviour(sp, ctx({ now: later, budget: defaultBudget(later) }), mem, rng).def.id === 'skyGlide') back++;
    expect(back).toBeGreaterThan(0);
  });

  it('a tired dragon rarely glides (energy dependence)', () => {
    const sp = getSpecies('dragon')!;
    const rng = seededRng(12);
    let rested = 0;
    let tired = 0;
    for (let i = 0; i < 600; i++) {
      if (chooseBehaviour(sp, ctx(), emptyMemory(), rng).def.id === 'skyGlide') rested++;
      if (chooseBehaviour(sp, ctx({ needs: { tiredness: 0.9, boredom: 0.9, affection: 0.3, curiosity: 0.5 }, mood: 'sleepy' }), emptyMemory(), rng).def.id === 'skyGlide') tired++;
    }
    expect(tired).toBeLessThan(rested / 3);
  });

  it('no set-piece token (budget spent, DND or quiet hours): no glide', () => {
    const sp = getSpecies('dragon')!;
    const rng = seededRng(13);
    const now = Date.UTC(2026, 5, 1, 12);
    const spent = { ...defaultBudget(now), tokens: { ...defaultBudget(now).tokens, setPiece: 0 } };
    const gates = { dnd: true, quietHours: false, activity: 'present' as const, sounds: true, speechBubbles: true, invitesEnabled: true };
    for (let i = 0; i < 200; i++) {
      expect(chooseBehaviour(sp, ctx({ budget: spent }), emptyMemory(), rng).def.id).not.toBe('skyGlide');
      expect(chooseBehaviour(sp, ctx({ gates }), emptyMemory(), rng).def.id).not.toBe('skyGlide');
    }
  });
});

describe('temperament wiring', () => {
  it('the ladder picks the keener seeker (dog over cat at equal needs), and a bias lowers its threshold', async () => {
    const { pickSeeker } = await import('../../src/shared/attention/ladder.js');
    const needs = { tiredness: 0.2, boredom: 0.55, affection: 0.55, curiosity: 0.3 };
    const base = { mood: 'content' as const, asleep: false, available: true, x: 0, width: 80, displayId: 1, needs };
    const cat = { ...base, id: 'c', species: 'cat', bias: seekerBias('cat', 'lively') };
    const dog = { ...base, id: 'd', species: 'dog', bias: seekerBias('dog', 'lively') };
    expect(pickSeeker([cat, dog])?.id).toBe('d');
    const low = { tiredness: 0.2, boredom: 0.45, affection: 0.45, curiosity: 0.3 };
    expect(pickSeeker([{ ...dog, needs: low, bias: 1 }])).toBeNull();
    expect(pickSeeker([{ ...dog, needs: low }])?.id).toBe('d');
  });

  it('settings: Personality defaults to lively and sanitises', async () => {
    const { defaultSettings, sanitizeSettings } = await import('../../src/shared/settings.js');
    expect(defaultSettings().temperament).toBe('lively');
    expect(sanitizeSettings({ ...defaultSettings(), temperament: 'calm' }).temperament).toBe('calm');
    expect(sanitizeSettings({ ...defaultSettings(), temperament: 'wild' }).temperament).toBe('lively');
  });

  it('the signature effects are real hidden tricks', async () => {
    const { getTrick } = await import('../../src/shared/tricks/index.js');
    const { BEHAVIOUR_FX } = await import('../../src/shared/behaviour/temperament.js');
    for (const [species, m] of Object.entries(BEHAVIOUR_FX)) {
      for (const [id, fx] of Object.entries(m)) {
        expect(getTrick(fx.trick)?.hidden, `${species}/${id} → ${fx.trick}`).toBe(true);
        expect(getSpecies(species)!.behaviours.some((b) => b.id === id)).toBe(true);
      }
    }
  });
});
