/**
 * More touch interactions: headpats, belly rubs, pats while napping and the "Sit pretty" pose
 * (src/shared/behaviour/touch.ts, src/shared/tricks/touch.ts). Stroke vs tap vs drag thresholds, the sound every pet
 * makes for each reaction, and the Random pool never freezing the pet in a pose.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  BELLY_MIN_REVERSALS, boxZones, classifyStroke, defaultStrokeState, endStroke, headZones, HEADPAT_MAX_SPEED, reversalsAlong, sleepyPatFor,
  STROKE_COOLDOWN_MS, STROKE_MIN_MS, strokeStep, TOUCH_REACTIONS, type HoverSample, type StrokeBox, type StrokeKind, type TouchReactionId,
} from '../src/shared/behaviour/touch.js';
import { DRAG_THRESHOLD_PX, DOUBLE_TAP_MS, GestureTracker, LONG_PRESS_MS, type GestureCallbacks } from '../src/renderer/overlay/gestures.js';
import { defaultRubState, rubStep } from '../src/shared/behaviour/rub.js';
import { resolveReactionSfx } from '../src/shared/sound-map.js';
import { getSpecies, SPECIES_IDS } from '../src/shared/species/index.js';
import { packVoiceFor } from '../src/shared/pet-format.js';
import { ALL_TRICKS, enabledTricks, getTrick, pickTrick, TRICKS } from '../src/shared/tricks/index.js';
import type { TrickContext } from '../src/shared/tricks/types.js';
import { GESTURE_KINDS } from '../src/shared/ipc.js';

/** a 96 × 96 pet box: head above 40 px, belly below 53 px */
const BOX: StrokeBox = boxZones(96, 96);

/** A back-and-forth stroke at height `y`, between x0 and x1, `legs` one-way legs, `speed` px/s, a sample every `stepMs`. */
function strokePath(y: number, x0: number, x1: number, legs: number, speed: number, stepMs = 16, t0 = 0): HoverSample[] {
  const out: HoverSample[] = [];
  const legMs = (Math.abs(x1 - x0) / speed) * 1000;
  const total = legMs * legs;
  for (let t = 0; t <= total + 1e-6; t += stepMs) {
    const leg = Math.min(legs - 1, Math.floor(t / legMs));
    const f = (t - leg * legMs) / legMs;
    const from = leg % 2 === 0 ? x0 : x1;
    const to = leg % 2 === 0 ? x1 : x0;
    out.push({ x: from + (to - from) * f, y, t: t0 + t });
  }
  return out;
}

/** Feed samples through the stateful detector, return everything it fired. */
function feed(samples: HoverSample[], box = BOX, state = defaultStrokeState()): { fired: StrokeKind[]; state: ReturnType<typeof defaultStrokeState> } {
  const fired: StrokeKind[] = [];
  let s = state;
  for (const p of samples) {
    const r = strokeStep(s, p.x, p.y, p.t, () => box);
    s = r.state;
    if (r.fired) fired.push(r.fired);
  }
  return { fired, state: s };
}

describe('stroke classifier: headpat', () => {
  it('a slow back-and-forth over the head is a headpat', () => {
    // 20 → 76 → 20 → 76 at 150 px/s over the top of the head
    expect(classifyStroke(strokePath(20, 20, 76, 3, 150), BOX)).toBe('headpat');
    expect(feed(strokePath(20, 20, 76, 3, 150)).fired).toEqual(['headpat']);
  });

  it('a single slow one-way pass over the head is the pointer moving on, not a pat', () => {
    expect(classifyStroke(strokePath(20, 0, 96, 1, 120), BOX)).toBeNull();
    expect(feed(strokePath(20, 0, 96, 1, 120)).fired).toEqual([]);
  });

  it('a fast pass-through across the head never pats', () => {
    // 1200 px/s, there and back: too fast for a headpat, and over in well under STROKE_MIN_MS
    expect(feed(strokePath(20, 0, 96, 2, 1200)).fired).toEqual([]);
  });

  it('a stationary hover never pats', () => {
    const still: HoverSample[] = Array.from({ length: 60 }, (_, i) => ({ x: 48, y: 20, t: i * 16 }));
    expect(classifyStroke(still, BOX)).toBeNull();
    expect(feed(still).fired).toEqual([]);
  });

  it('a slow stroke over the middle of the body is neither a headpat nor a belly rub', () => {
    expect(classifyStroke(strokePath(47, 20, 76, 4, 150), BOX)).toBeNull();
  });

  it('fast rubbing over the head stays ordinary petting (the rub detector has it)', () => {
    const fast = strokePath(20, 30, 66, 8, HEADPAT_MAX_SPEED + 300);
    expect(classifyStroke(fast, BOX)).toBeNull();
    let rub = defaultRubState();
    for (const p of fast) rub = rubStep(rub, p.x, p.y, p.t);
    expect(rub.active).toBe(true);
  });

  it('tiny jitter on the head is not a stroke (segments under the minimum)', () => {
    const jitter: HoverSample[] = Array.from({ length: 60 }, (_, i) => ({ x: 48 + (i % 2) * 3, y: 20, t: i * 16 }));
    expect(reversalsAlong(jitter, 'x', 9.6)).toBe(0);
    expect(classifyStroke(jitter, BOX)).toBeNull();
  });

  it('needs STROKE_MIN_MS of stroking', () => {
    const short = strokePath(20, 30, 66, 2, 200).filter((p) => p.t < STROKE_MIN_MS - 20);
    expect(classifyStroke(short, BOX)).toBeNull();
  });

  it('a vertical stroke down the back of the head counts too', () => {
    const v = strokePath(0, 0, 0, 1, 1).slice(0, 0);
    for (let i = 0; i <= 60; i++) {
      const t = i * 16;
      const y = 6 + 30 * Math.abs(((t / 400) % 2) - 1); // 6..36 and back, 75 px/s
      v.push({ x: 48 + (i % 3), y, t });
    }
    expect(classifyStroke(v, { ...BOX, width: 40 })).toBe('headpat');
  });
});

describe('stroke classifier: belly rub', () => {
  it('a rub over the lower body is a belly rub', () => {
    const rub = strokePath(75, 30, 66, BELLY_MIN_REVERSALS + 2, 300);
    expect(classifyStroke(rub, BOX)).toBe('bellyRub');
    expect(feed(rub).fired).toEqual(['bellyRub']);
  });

  it('a slow single pass under the chin is not', () => {
    expect(classifyStroke(strokePath(75, 0, 96, 1, 150), BOX)).toBeNull();
  });

  it('a mostly-outside-the-zone rub is not', () => {
    const mixed = strokePath(75, 30, 66, 6, 300).map((p, i) => (i % 2 ? { ...p, y: 20 } : p));
    expect(classifyStroke(mixed, BOX)).toBeNull();
  });
});

describe('stroke detector state', () => {
  it('fires once per stroke and then rests for STROKE_COOLDOWN_MS', () => {
    const first = feed(strokePath(20, 20, 76, 8, 150));
    expect(first.fired).toEqual(['headpat']);
    // keep stroking inside the cooldown: nothing more
    const again = feed(strokePath(20, 20, 76, 4, 150, 16, 2700), BOX, first.state);
    expect(again.fired).toEqual([]);
    // after the cooldown a new stroke pats again
    const later = feed(strokePath(20, 20, 76, 3, 150, 16, STROKE_COOLDOWN_MS + 3000), BOX, again.state);
    expect(later.fired).toEqual(['headpat']);
  });

  it('a pause or leaving the pet ends the stroke (half a stroke never adds up with the next)', () => {
    const half = feed(strokePath(20, 20, 76, 1, 150));
    expect(half.fired).toEqual([]);
    expect(endStroke(half.state).samples).toEqual([]);
    // the return leg after a 600 ms pause starts fresh: one leg again, no pat
    const after = feed(strokePath(20, 76, 20, 1, 150, 16, 373 + 600), BOX, half.state);
    expect(after.fired).toEqual([]);
  });

  it('measures the zones once per stroke', () => {
    const zones = vi.fn(() => BOX);
    let s = defaultStrokeState();
    for (const p of strokePath(20, 20, 50, 1, 150)) s = strokeStep(s, p.x, p.y, p.t, zones).state;
    expect(zones).toHaveBeenCalledTimes(1);
  });

  it('head zones follow the projected head, clamped to the box', () => {
    const tall = headZones(80, 160, 30);
    expect(tall.headLine).toBeCloseTo(30 + 160 * 0.12);
    expect(tall.bellyLine).toBeGreaterThan(tall.headLine);
    expect(headZones(80, 160, NaN)).toEqual(boxZones(80, 160));
    const low = headZones(80, 80, 200);
    expect(low.headLine).toBeLessThanOrEqual(80 * 0.7);
    expect(low.bellyLine).toBeLessThanOrEqual(80 * 0.9);
  });
});

describe('press gestures: tap vs drag vs hold thresholds (gestures.ts)', () => {
  type Ev = [string, ...number[]];
  let events: Ev[];
  let g: GestureTracker;
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal('window', globalThis);
    events = [];
    const rec = (name: string) => (...a: number[]) => events.push([name, ...a]);
    const cb: GestureCallbacks = {
      onPress: rec('press'), onTap: rec('tap'), onDoubleTap: rec('doubleTap'), onLongPress: rec('longPress'), onLongPressEnd: rec('longPressEnd'),
      onDragStart: rec('dragStart'), onDragMove: rec('dragMove'), onDragEnd: rec('dragEnd'),
    };
    g = new GestureTracker(cb);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });
  const names = () => events.map((e) => e[0]);

  it('a press that moves less than the drag threshold is a tap, after the double-tap wait', () => {
    g.pointerDown(10, 10, 0);
    g.pointerMove(10 + DRAG_THRESHOLD_PX - 1, 10, 50);
    g.pointerUp(10 + DRAG_THRESHOLD_PX - 1, 10, 100);
    expect(names()).toEqual(['press']);
    vi.advanceTimersByTime(DOUBLE_TAP_MS);
    expect(names()).toEqual(['press', 'tap']);
  });

  it('moving the drag threshold with the button down is a drag, never a tap or a stroke', () => {
    g.pointerDown(10, 10, 0);
    g.pointerMove(10 + DRAG_THRESHOLD_PX, 10, 30);
    g.pointerUp(30, 10, 80);
    vi.advanceTimersByTime(1000);
    expect(names()).toEqual(['press', 'dragStart', 'dragMove', 'dragEnd']);
  });

  it('two quick taps are a double tap', () => {
    g.pointerDown(10, 10, 0);
    g.pointerUp(10, 10, 60);
    g.pointerDown(10, 10, 120);
    g.pointerUp(10, 10, 180);
    vi.advanceTimersByTime(1000);
    expect(names()).toEqual(['press', 'press', 'doubleTap']);
  });

  it('a still hold past LONG_PRESS_MS is a squeeze, and moving then does not drag', () => {
    g.pointerDown(10, 10, 0);
    vi.advanceTimersByTime(LONG_PRESS_MS);
    g.pointerMove(40, 10, LONG_PRESS_MS + 50);
    g.pointerUp(40, 10, LONG_PRESS_MS + 100);
    expect(names()).toEqual(['press', 'longPress', 'longPressEnd']);
  });
});

describe('what the pet does', () => {
  it('a napping pet stretches and rolls over in turn; a belly rub always rolls it over', () => {
    expect([0, 1, 2, 3].map((n) => sleepyPatFor('rub', n))).toEqual(['sleepyStretch', 'rollOver', 'sleepyStretch', 'rollOver']);
    expect(sleepyPatFor('headpat', 0)).toBe('sleepyStretch');
    expect(sleepyPatFor('bellyRub', 0)).toBe('rollOver');
  });

  it('main accepts the new gestures from the overlay', () => {
    expect(GESTURE_KINDS).toContain('headpat');
    expect(GESTURE_KINDS).toContain('bellyRub');
  });

  const ids = Object.keys(TOUCH_REACTIONS) as TouchReactionId[];

  it('no pet is ever silent: every species has a sound for every touch reaction', () => {
    expect(SPECIES_IDS).toContain('kangaroo');
    for (const species of SPECIES_IDS) {
      const sp = getSpecies(species)!;
      for (const id of ids) {
        const key = TOUCH_REACTIONS[id].sound;
        const sfx = resolveReactionSfx(species, key, sp.reactions[key]?.sound?.id, true, null);
        expect(sfx, `${species} ${id}`).toBeTruthy();
      }
    }
  });

  it('gallery and imported pets answer with their own voice or the default voice set', () => {
    for (const id of ids) {
      const key = TOUCH_REACTIONS[id].packSound;
      expect(resolveReactionSfx('my-gallery-pet', key, undefined, false, null), id).toBeTruthy();
      // a pet.json voice answers the touches it covers
      const voiced = resolveReactionSfx('my-gallery-pet', key, undefined, false, packVoiceFor({ voice: 'squeak' }, key));
      expect(voiced, id).toBeTruthy();
    }
  });

  it('under reduced motion nothing flops or rolls', () => {
    for (const id of ids) expect(['coma', 'tumble', 'spin']).not.toContain(TOUCH_REACTIONS[id].calmAnim);
  });
});

describe('the tricks behind them', () => {
  function fake(): { ctx: TrickContext; ops: string[] } {
    const ops: string[] = [];
    const rec = (op: string) => () => void ops.push(op);
    let seed = 3;
    const ctx = {
      pet: { x: 400, y: 600, width: 64, height: 64, cx: 432, cy: 632, feetY: 664, facing: 1 },
      view: { width: 1440, height: 900 },
      scale: 1,
      quips: [],
      rng: () => ((seed = (seed * 48271) % 2147483647) / 2147483647),
      spawn: rec('spawn'), sticker: rec('sticker'), ball: rec('ball'), bubble: rec('bubble'), shake: rec('shake'),
      petTransform: (_ms: number, fn: (t: number) => object) => {
        ops.push('petTransform');
        for (const t of [0, 0.25, 0.5, 0.75, 1]) for (const v of Object.values(fn(t))) expect(Number.isFinite(v)).toBe(true);
      },
      after: rec('after'), fetchTarget: rec('fetchTarget'), species: 'kangaroo', mouth: { x: 0, y: 0 },
      sound: rec('sound'), bubbleWrap: rec('bubbleWrap'), disco: rec('disco'), runTrick: rec('runTrick'),
    } as TrickContext;
    return { ctx, ops };
  }

  it('each touch reaction is a hidden trick that moves the body (any rig, glTF or sprite) and leaves the sound to main', () => {
    for (const id of ['headpat', 'bellyUp', 'sleepyStretch', 'rollOver'] as const) {
      const t = getTrick(id)!;
      expect(t.hidden, id).toBe(true);
      expect(t.holdMs).toBe(TOUCH_REACTIONS[id].holdMs);
      const { ctx, ops } = fake();
      t.run(ctx);
      expect(ops, id).toContain('petTransform');
      expect(ops, id).not.toContain('sound');
      expect(ops, id).not.toContain('bubble'); // a touch never spends a speech bubble
    }
  });

  it('"Sit pretty" is in the menu, holds long enough for a clip, and is never a random tap trick', () => {
    const sit = getTrick('sitPretty')!;
    expect(TRICKS.map((t) => t.id)).toContain('sitPretty');
    expect(sit.holdMs).toBeGreaterThanOrEqual(8000);
    expect(enabledTricks([]).map((t) => t.id)).not.toContain('sitPretty');
    for (let i = 0; i < 300; i++) expect(pickTrick('random', [], () => i / 300)?.id).not.toBe('sitPretty');
    // the user can still make it what a tap does
    expect(pickTrick('sitPretty', [])?.id).toBe('sitPretty');
    const { ctx, ops } = fake();
    sit.run(ctx);
    expect(ops).not.toContain('sound');
  });

  it('every trick id stays unique', () => {
    expect(new Set(ALL_TRICKS.map((t) => t.id)).size).toBe(ALL_TRICKS.length);
  });
});

describe('asking for the pose in chat', () => {
  it('"sit pretty", "strike a pose" and "say cheese" ask for Sit pretty; a plain "sit" still sits', async () => {
    const { parseIntent } = await import('../src/shared/intents.js');
    for (const text of ['sit pretty', 'Strike a pose!', 'say cheese', 'pose for a photo', 'do a pose']) {
      expect(parseIntent(text), text).toEqual({ kind: 'trick', id: 'sitPretty' });
    }
    expect(parseIntent('sit')).toEqual({ kind: 'sit' });
    expect(parseIntent('sit down')).toEqual({ kind: 'sit' });
  });
});
