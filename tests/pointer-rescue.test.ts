import { describe, expect, it } from 'vitest';
import { rescueStep } from '../src/main/click-through.js';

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
