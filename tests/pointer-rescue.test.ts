import { describe, expect, it } from 'vitest';
import { allPetsAsleep, distanceToRegions, missedMove, MOVE_EPS_PX, POINTER_SEEN_MS, RESCUE_INTERVAL_MS, RESCUE_REACH_PX, RESCUE_MAX_MS, RESCUE_MAX_PX_PER_S, rescueDelayMs, rescueStep } from '../src/main/click-through.js';
import { shouldReportPointer } from '../src/shared/pointer-seen.js';

const pet = [{ x: 100, y: 100, width: 50, height: 50 }];
const base = { hits: pet, interactive: false, latched: false, live: true };

describe('macOS pointer rescue (pets clickable even when macOS stops reporting the pointer)', () => {
  it('takes the clicks when the cursor reaches a pet while the window is click-through', () => {
    expect(rescueStep({ ...base, cursor: { x: 120, y: 120 } })).toEqual({ latched: true, force: true });
  });
  it('does nothing away from the pets', () => {
    expect(rescueStep({ ...base, cursor: { x: 10, y: 10 } })).toEqual({ latched: false, force: false });
  });
  it('once per visit: after the renderer hands clicks back it is not forced again until the cursor leaves', () => {
    let s = rescueStep({ ...base, cursor: { x: 120, y: 120 } });
    s = rescueStep({ ...base, latched: s.latched, cursor: { x: 125, y: 125 } });
    expect(s.force).toBe(false);
    s = rescueStep({ ...base, latched: s.latched, cursor: { x: 300, y: 300 } });
    expect(s.latched).toBe(false);
    expect(rescueStep({ ...base, latched: s.latched, cursor: { x: 120, y: 120 } }).force).toBe(true);
  });
  it('leaves an already interactive window alone, and never acts while hidden or under a dialog', () => {
    expect(rescueStep({ ...base, interactive: true, cursor: { x: 120, y: 120 } }).force).toBe(false);
    expect(rescueStep({ ...base, live: false, cursor: { x: 120, y: 120 } }).force).toBe(false);
  });
});

describe('pointer rescue polling rate (cheap while the cursor is far from every pet)', () => {
  it('measures the distance to the nearest core', () => {
    expect(distanceToRegions({ x: 120, y: 120 }, pet)).toBe(0);
    expect(distanceToRegions({ x: 100 + 50 + 30, y: 120 }, pet)).toBe(30);
    expect(distanceToRegions({ x: 150 + 30, y: 150 + 40 }, pet)).toBe(50);
    expect(distanceToRegions({ x: 0, y: 0 }, [])).toBe(Infinity);
  });
  it('polls every 50 ms on or near a pet', () => {
    expect(rescueDelayMs(0)).toBe(RESCUE_INTERVAL_MS);
    expect(rescueDelayMs(200)).toBe(RESCUE_INTERVAL_MS);
    expect(rescueDelayMs(Number.NaN)).toBe(RESCUE_INTERVAL_MS);
  });
  it('farther away it waits only as long as a fast flick needs to arrive, up to the cap', () => {
    expect(rescueDelayMs(1000)).toBe(100);
    expect(rescueDelayMs(2000)).toBe(200);
    expect(rescueDelayMs(5000)).toBe(RESCUE_MAX_MS);
    expect(rescueDelayMs(Infinity)).toBe(RESCUE_MAX_MS);
  });
  it('the next poll always comes before a cursor at RESCUE_MAX_PX_PER_S could reach a pet', () => {
    for (const d of [60, 300, 800, 1500, 2400]) {
      expect((rescueDelayMs(d) / 1000) * RESCUE_MAX_PX_PER_S).toBeLessThanOrEqual(Math.max(d, (RESCUE_INTERVAL_MS / 1000) * RESCUE_MAX_PX_PER_S) + 1);
    }
  });
});

describe('pointer rescue while every pet is asleep', () => {
  it('polls at RESCUE_MAX_MS wherever the cursor is, until it is within RESCUE_REACH_PX of a core', () => {
    expect(rescueDelayMs(300, true)).toBe(RESCUE_MAX_MS);
    expect(rescueDelayMs(Infinity, true)).toBe(RESCUE_MAX_MS);
    expect(rescueDelayMs(RESCUE_REACH_PX, true)).toBe(RESCUE_INTERVAL_MS);
    expect(rescueDelayMs(0, true)).toBe(RESCUE_INTERVAL_MS);
    expect(1000 / RESCUE_MAX_MS).toBeLessThanOrEqual(4);
  });
  it('allPetsAsleep needs every known pet asleep', () => {
    expect(allPetsAsleep([{ mode: 'sleep' }, { mode: 'sleep' }])).toBe(true);
    expect(allPetsAsleep([{ mode: 'sleep' }, { mode: 'idle' }])).toBe(false);
    expect(allPetsAsleep([null, { mode: 'sleep' }])).toBe(true);
    expect(allPetsAsleep([])).toBe(false);
  });
});

describe('pointer rescue: event-driven while the overlay hears the pointer', () => {
  it('while moves are heard it polls at the backstop rate wherever the cursor is, still inside the ~300 ms promise', () => {
    for (const d of [0, 40, 300, 5000, Infinity]) expect(rescueDelayMs(d, false, true)).toBe(RESCUE_MAX_MS);
    expect(RESCUE_MAX_MS).toBeLessThanOrEqual(300);
    // after a missed move: the old distance-based rate
    expect(rescueDelayMs(40, false, false)).toBe(RESCUE_INTERVAL_MS);
  });

  const prev = { x: 500, y: 500, at: 10_000 };
  it('a move across a live overlay that its renderer did not hear is a missed move', () => {
    expect(missedMove({ prev, cursor: { x: 600, y: 520 }, covered: true, heardAt: -Infinity })).toBe(true);
    expect(missedMove({ prev, cursor: { x: 600, y: 520 }, covered: true, heardAt: prev.at - POINTER_SEEN_MS - 1 })).toBe(true);
  });
  it('heard moves, a still cursor, jitter, no overlay under the cursor or no earlier sample are not', () => {
    // the renderer's throttle: a report up to POINTER_SEEN_MS before the interval still covers moves inside it
    expect(missedMove({ prev, cursor: { x: 600, y: 520 }, covered: true, heardAt: prev.at - POINTER_SEEN_MS })).toBe(false);
    expect(missedMove({ prev, cursor: { x: 600, y: 520 }, covered: true, heardAt: prev.at + 120 })).toBe(false);
    expect(missedMove({ prev, cursor: { x: 500, y: 500 }, covered: true, heardAt: -Infinity })).toBe(false);
    expect(missedMove({ prev, cursor: { x: 500 + MOVE_EPS_PX - 0.5, y: 500 }, covered: true, heardAt: -Infinity })).toBe(false);
    expect(missedMove({ prev, cursor: { x: 600, y: 520 }, covered: false, heardAt: -Infinity })).toBe(false);
    expect(missedMove({ prev: null, cursor: { x: 600, y: 520 }, covered: true, heardAt: -Infinity })).toBe(false);
  });
  it('the renderer reports the first move at once, then at most one per POINTER_SEEN_MS', () => {
    expect(shouldReportPointer(5, -Infinity)).toBe(true);
    expect(shouldReportPointer(1000 + POINTER_SEEN_MS - 1, 1000)).toBe(false);
    expect(shouldReportPointer(1000 + POINTER_SEEN_MS, 1000)).toBe(true);
  });
});
