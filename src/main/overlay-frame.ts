/**
 * Where each overlay window sits (pure, unit-tested).
 *
 * Default: the whole display, shown only when there is something to draw there (the pet is on it, visible and not
 * paused, or a bubble / effects are up); hidden otherwise, so shy and paused cost nothing.
 *
 * Opt-in compact mode (PERCH_OVERLAY_COMPACT=1): a pet-sized window that follows the pet and grows to the display only
 * while effects run. perf/REPORT.md offender 1 expected the display-sized window to be the main cost; measured on the
 * M3 in Low Power Mode it was not: renderer and GPU cost per frame were the same at 450x342 and at full size, and
 * moving the window every tick added ~7 points of main-process CPU while walking (25-27 % compact vs 15-17 % full).
 * Compact layout rules, kept for window managers or machines where the window size does matter:
 *
 * Layout rules that keep the pet steady:
 * - The window's left and top edges sit a FIXED distance from the pet box (the bubble reserve), so while the pet walks
 *   the window moves with it and the pet keeps the same spot inside the window: no lag between the two.
 * - Bubbles, the chat field and other UI only ever grow the window to the right and down (a resize from the bottom-right
 *   never shifts what is already drawn). They report how far they reach past the pet box (`Extents`).
 * - The rect is clipped to its display; a display the pet is not on gets no window (multi-display handoff: both
 *   displays show their part while the pet crosses).
 */
import type { Rect } from '../shared/ipc.js';

/** How far visible UI reaches past the pet box on each side, CSS px (0 = nothing there). */
export interface Extents {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export const NO_EXTENTS: Extents = { left: 0, top: 0, right: 0, bottom: 0 };

/**
 * Fixed room left of and above the pet box: a speech bubble (max 240 px wide, grows away from the nearer screen edge)
 * and its tail fit on the left, a two-message thread fits above. Keeping these fixed is what keeps the pet steady.
 */
export const BUBBLE_RESERVE_LEFT = 256;
export const BUBBLE_RESERVE_TOP = 232;

/** Room the pet itself needs around its box for hops, flips and wide poses, × its height (pets/stage.ts overhang). */
export const PET_PAD_SIDE = 0.75;
export const PET_PAD_TOP = 1.1;
export const PET_PAD_BOTTOM = 0.5;

export interface PetBox {
  /** feet centre, global */
  x: number;
  y: number;
  width: number;
  height: number;
}

/** The compact window in global coordinates (before clipping to a display). */
export function compactRect(pet: PetBox, ext: Extents = NO_EXTENTS): Rect {
  const h = pet.height;
  const left = Math.max(BUBBLE_RESERVE_LEFT, PET_PAD_SIDE * h, ext.left);
  const top = Math.max(BUBBLE_RESERVE_TOP, PET_PAD_TOP * h, ext.top);
  const right = Math.max(PET_PAD_SIDE * h, ext.right);
  const bottom = Math.max(PET_PAD_BOTTOM * h, ext.bottom);
  const x = pet.x - pet.width / 2 - left;
  const y = pet.y - h - top;
  return { x, y, width: left + pet.width + right, height: top + h + bottom };
}

/** Clip a global rect to a display, as integer display-local coordinates; null when they do not overlap. */
export function clipToDisplay(r: Rect, display: Rect): Rect | null {
  const x0 = Math.max(display.x, Math.floor(r.x));
  const y0 = Math.max(display.y, Math.floor(r.y));
  const x1 = Math.min(display.x + display.width, Math.ceil(r.x + r.width));
  const y1 = Math.min(display.y + display.height, Math.ceil(r.y + r.height));
  if (x1 - x0 < 1 || y1 - y0 < 1) return null;
  return { x: x0 - display.x, y: y0 - display.y, width: x1 - x0, height: y1 - y0 };
}

export interface FrameInput {
  pet: PetBox & { visible: boolean; paused: boolean };
  /** pet-sized window that follows the pet (PERCH_OVERLAY_COMPACT=1) instead of the whole display */
  compact?: boolean;
  /** display bounds, global */
  display: Rect;
  /** effects, bubble wrap or the help panel are up: the whole display */
  full: boolean;
  /** UI the renderer is showing (bubble, chat): keeps the window up even while the pet itself is hidden */
  extents: Extents | null;
}

/** The window rect for one display, display-local; null = hide the window (nothing to show there). */
export function overlayFrame(i: FrameInput): Rect | null {
  const whole = { x: 0, y: 0, width: i.display.width, height: i.display.height };
  if (i.full) return whole;
  if ((!i.pet.visible || i.pet.paused) && !i.extents) return null;
  const compact = clipToDisplay(compactRect(i.pet, i.extents ?? NO_EXTENTS), i.display);
  if (!compact) return null; // the pet (and its bubble) is on another display
  return i.compact ? compact : whole;
}

/** Sanitise renderer-reported extents (IPC input): finite, 0..4096 px. */
export function sanitizeExtents(v: unknown): Extents | null {
  if (v === null || typeof v !== 'object') return null;
  const o = v as Record<string, unknown>;
  const n = (k: string) => {
    const x = o[k];
    return typeof x === 'number' && Number.isFinite(x) ? Math.min(4096, Math.max(0, Math.round(x))) : 0;
  };
  return { left: n('left'), top: n('top'), right: n('right'), bottom: n('bottom') };
}
