/** Overlay window placement (src/main/overlay-frame.ts): the display by default, hidden when nothing is there; compact opt-in. */
import { describe, expect, it } from 'vitest';
import { BUBBLE_RESERVE_LEFT, BUBBLE_RESERVE_TOP, clipToDisplay, compactRect, overlayFrame, sanitizeExtents } from '../src/main/overlay-frame.js';

const display = { x: 0, y: 0, width: 1470, height: 956 };
const pet = { x: 735, y: 900, width: 110, height: 110, visible: true, paused: false };

describe('overlay frame (default: the whole display, shown only when needed)', () => {
  it('is the whole display while the pet is there and visible', () => {
    expect(overlayFrame({ pet, display, full: false, extents: null })).toEqual({ x: 0, y: 0, width: 1470, height: 956 });
  });
  it('is hidden when the pet is shy, paused or on another display', () => {
    expect(overlayFrame({ pet: { ...pet, visible: false }, display, full: false, extents: null })).toBeNull();
    expect(overlayFrame({ pet: { ...pet, paused: true }, display, full: false, extents: null })).toBeNull();
    expect(overlayFrame({ pet: { ...pet, x: 3000 }, display, full: false, extents: null })).toBeNull();
  });
  it('both displays show while the pet crosses between them', () => {
    const right = { x: 1470, y: 0, width: 1920, height: 1080 };
    const atEdge = { ...pet, x: 1460 };
    expect(overlayFrame({ pet: atEdge, display, full: false, extents: null })).not.toBeNull();
    expect(overlayFrame({ pet: atEdge, display: right, full: false, extents: null })).not.toBeNull();
  });
});

describe('overlay frame, compact (PERCH_OVERLAY_COMPACT=1)', () => {
  it('is pet-sized, far smaller than the display, and holds the pet with room for hops and a bubble', () => {
    const f = overlayFrame({ pet, display, full: false, extents: null, compact: true })!;
    expect(f.width * f.height).toBeLessThan(display.width * display.height * 0.15);
    expect(f.x).toBeLessThanOrEqual(pet.x - pet.width / 2 - BUBBLE_RESERVE_LEFT);
    expect(f.y).toBeLessThanOrEqual(pet.y - pet.height - BUBBLE_RESERVE_TOP);
    expect(f.x + f.width).toBeGreaterThanOrEqual(pet.x + pet.width / 2);
    expect(f.y + f.height).toBeGreaterThanOrEqual(pet.y);
  });

  it('follows the pet: the pet keeps the same spot inside the window while it walks', () => {
    const a = overlayFrame({ pet, display, full: false, extents: null, compact: true })!;
    const b = overlayFrame({ pet: { ...pet, x: pet.x + 37 }, display, full: false, extents: null, compact: true })!;
    expect(b.x - a.x).toBe(37);
    expect(b.width).toBe(a.width);
  });

  it('UI grows the window to the right and down without moving its origin', () => {
    const a = overlayFrame({ pet, display, full: false, extents: null, compact: true })!;
    const b = overlayFrame({ pet: { ...pet, y: 600 }, display, full: false, extents: { left: 0, top: 120, right: 300, bottom: 160 }, compact: true })!;
    const a2 = overlayFrame({ pet: { ...pet, y: 600 }, display, full: false, extents: null, compact: true })!;
    expect(b.x).toBe(a.x);
    expect(b.y).toBe(a2.y);
    expect(b.width).toBeGreaterThan(a.width);
    expect(b.height).toBeGreaterThan(a2.height);
  });

  it('covers the whole display while effects run', () => {
    expect(overlayFrame({ pet, display, full: true, extents: null })).toEqual({ x: 0, y: 0, width: 1470, height: 956 });
  });

  it('hides when the pet is shy or paused, unless UI is still showing', () => {
    expect(overlayFrame({ pet: { ...pet, visible: false }, display, full: false, extents: null })).toBeNull();
    expect(overlayFrame({ pet: { ...pet, paused: true }, display, full: false, extents: null })).toBeNull();
    expect(overlayFrame({ pet: { ...pet, paused: true }, display, full: false, extents: { left: 0, top: 80, right: 0, bottom: 0 } })).not.toBeNull();
  });

  it('multi-display: each display gets only its part, and none when the pet is elsewhere', () => {
    const right = { x: 1470, y: 0, width: 1920, height: 1080 };
    const atEdge = { ...pet, x: 1460 };
    const l = overlayFrame({ pet: atEdge, display, full: false, extents: null, compact: true })!;
    const r = overlayFrame({ pet: atEdge, display: right, full: false, extents: null, compact: true })!;
    expect(l.x + l.width).toBe(display.width);
    expect(r.x).toBe(0);
    expect(overlayFrame({ pet: { ...pet, x: 3000 }, display, full: false, extents: null })).toBeNull();
  });

  it('clips to integer display-local coordinates', () => {
    expect(clipToDisplay({ x: -10.5, y: 5.2, width: 100, height: 50 }, display)).toEqual({ x: 0, y: 5, width: 90, height: 51 });
    expect(compactRect({ x: 0, y: 0, width: 100, height: 100 }).width).toBeGreaterThan(100);
  });

  it('sanitises renderer extents', () => {
    expect(sanitizeExtents(null)).toBeNull();
    expect(sanitizeExtents({ left: -5, top: 1e9, right: Number.NaN, bottom: 12.6 })).toEqual({ left: 0, top: 4096, right: 0, bottom: 13 });
  });
});
