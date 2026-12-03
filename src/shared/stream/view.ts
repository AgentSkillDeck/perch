/**
 * The streamer window (pure): where the mirrored pet stands in it, and which background it has.
 *
 * The window reuses the overlay renderer with a virtual display the size of the window. The pet keeps its walk:
 * its x across the work area of the display it is on maps to x across the window, and its height above the floor
 * (hops, falls, being carried) maps to height above the window's floor.
 */

import type { Rect } from '../state-machine.js';

export const STREAM_BACKGROUNDS = ['green', 'transparent'] as const;
export type StreamBackground = (typeof STREAM_BACKGROUNDS)[number];
/** Pure chroma green: OBS's Chroma Key filter defaults to it. */
export const CHROMA_GREEN = '#00ff00';

export const STREAM_WINDOW_DEFAULT = { width: 480, height: 360 } as const;
export const STREAM_WINDOW_MIN = { width: 200, height: 160 } as const;
/** Space under the pet's feet, so a shadow or a squash is not cut off by the capture edge. */
export const STREAM_FLOOR_MARGIN = 12;

export interface StreamPlacementInput {
  /** pet feet point and box, global DIP */
  x: number;
  y: number;
  width: number;
  height: number;
  /** the work area of the display the pet is on (null: unknown, centre it) */
  workArea: Rect | null;
  /** the stream window's content size */
  view: { width: number; height: number };
}

/** The pet's feet point inside the stream window. */
export function streamPlacement(p: StreamPlacementInput): { x: number; y: number } {
  const W = Math.max(1, p.view.width);
  const H = Math.max(1, p.view.height);
  const half = Math.min(p.width / 2, W / 2);
  const floor = H - STREAM_FLOOR_MARGIN;
  if (!p.workArea || p.workArea.width <= p.width) return { x: W / 2, y: floor };
  const wa = p.workArea;
  const t = (p.x - (wa.x + p.width / 2)) / (wa.width - p.width);
  const x = half + clamp01(t) * (W - 2 * half);
  const above = Math.max(0, wa.y + wa.height - p.y);
  const y = Math.max(Math.min(p.height, floor), floor - above);
  return { x: round1(x), y: round1(y) };
}

/** A global x (a treat drop) in the same mapping as the pet. */
export function streamX(globalX: number, petWidth: number, workArea: Rect | null, view: { width: number }): number {
  return streamPlacement({ x: globalX, y: 0, width: petWidth, height: 0, workArea, view: { width: view.width, height: 1 } }).x;
}

export function sanitizeStreamBackground(v: unknown, fallback: StreamBackground = 'green'): StreamBackground {
  return typeof v === 'string' && (STREAM_BACKGROUNDS as readonly string[]).includes(v) ? (v as StreamBackground) : fallback;
}

function clamp01(v: number): number {
  return Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 0.5;
}
function round1(v: number): number {
  return Math.round(v * 10) / 10;
}
