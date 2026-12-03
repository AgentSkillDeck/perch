import { describe, expect, it } from 'vitest';
import { sanitizeStreamBackground, STREAM_FLOOR_MARGIN, streamPlacement, streamX } from '../../src/shared/stream/view.js';

const wa = { x: 0, y: 25, width: 1440, height: 875 }; // floor at y = 900
const view = { width: 480, height: 360 };
const pet = { width: 100, height: 100 };

describe('stream window placement', () => {
  it('maps the walk across the work area onto the window', () => {
    expect(streamPlacement({ ...pet, x: 50, y: 900, workArea: wa, view })).toEqual({ x: 50, y: 360 - STREAM_FLOOR_MARGIN });
    expect(streamPlacement({ ...pet, x: 1390, y: 900, workArea: wa, view }).x).toBe(430);
    expect(streamPlacement({ ...pet, x: 720, y: 900, workArea: wa, view }).x).toBe(240);
  });

  it('keeps the pet inside the window at the edges', () => {
    expect(streamPlacement({ ...pet, x: -500, y: 900, workArea: wa, view }).x).toBe(50);
    expect(streamPlacement({ ...pet, x: 9000, y: 900, workArea: wa, view }).x).toBe(430);
  });

  it('keeps hops and carries above the floor, but never above the top', () => {
    const floor = 360 - STREAM_FLOOR_MARGIN;
    expect(streamPlacement({ ...pet, x: 720, y: 860, workArea: wa, view }).y).toBe(floor - 40);
    expect(streamPlacement({ ...pet, x: 720, y: 100, workArea: wa, view }).y).toBe(100);
  });

  it('centres the pet when the display is unknown', () => {
    expect(streamPlacement({ ...pet, x: 123, y: 456, workArea: null, view })).toEqual({ x: 240, y: 360 - STREAM_FLOOR_MARGIN });
  });

  it('maps a treat drop with the same mapping', () => {
    expect(streamX(720, 100, wa, view)).toBe(240);
  });

  it('sanitises the background', () => {
    expect(sanitizeStreamBackground('transparent')).toBe('transparent');
    expect(sanitizeStreamBackground('blue')).toBe('green');
  });
});
