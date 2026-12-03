/**
 * "Perch on windows" (opt-in): which window top edges the pet may stand on. Pure: no Electron, no timers.
 *
 * The main process asks a small helper for the on-screen application windows (bounds only, front to back; never
 * titles, owners' names or contents) and turns them into `Ledge`s here. The state machine treats a ledge as a floor
 * with its own two walls (src/shared/state-machine.ts).
 *
 * Coordinates are global DIP, like everything in the state machine.
 */
import type { DisplayInfo, Rect } from './state-machine.js';

/** One application window, global DIP. The list is front to back; Perch's own windows are already left out. */
export interface WinRect {
  /** the OS window id (CGWindowID on macOS, the HWND on Windows) */
  id: number;
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * A visible stretch of a window's top edge on one display. A window whose top edge is partly covered by a window in
 * front of it, or crosses two displays, gives several ledges with the same `id`.
 */
export interface Ledge {
  /** the window's id */
  id: number;
  displayId: number;
  /** the top edge, where the pet's feet go */
  y: number;
  /** the visible stretch of the edge, global x */
  left: number;
  right: number;
  /** the window's own left edge: when it changes the window moved, and a pet on it rides along */
  winX: number;
}

/** Smaller windows (palettes, popups, toasts) are not furniture. */
export const MIN_WINDOW_WIDTH = 160;
export const MIN_WINDOW_HEIGHT = 80;
/** A window this close to a display's edges on every side fills it: a full-screen app. */
export const FULLSCREEN_SLACK = 2;
/** A ledge closer than this to the floor is not worth a hop. */
export const MIN_LEDGE_RISE = 40;
/** Shorter visible stretches are dropped. */
export const MIN_LEDGE_WIDTH = 40;

const finite = (...v: number[]): boolean => v.every((n) => typeof n === 'number' && Number.isFinite(n));

/** Does `w` fill the display (full-screen app, or a window sized exactly to the screen)? */
export function fillsDisplay(w: Rect, d: DisplayInfo, slack = FULLSCREEN_SLACK): boolean {
  const b = d.bounds;
  return w.x <= b.x + slack && w.y <= b.y + slack && w.x + w.width >= b.x + b.width - slack && w.y + w.height >= b.y + b.height - slack;
}

function overlaps(a: Rect, b: Rect): boolean {
  return a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
}

/**
 * Displays showing a full-screen app: the frontmost window on that display fills it. Nothing perches on those
 * displays (and the windows behind are hidden anyway).
 */
export function fullscreenDisplays(wins: readonly WinRect[], displays: readonly DisplayInfo[]): Set<number> {
  const out = new Set<number>();
  for (const d of displays) {
    const front = wins.find((w) => overlaps(w, d.bounds));
    if (front && fillsDisplay(front, d)) out.add(d.id);
  }
  return out;
}

/** Subtract the intervals in `cut` from [lo, hi]. */
function subtract(lo: number, hi: number, cut: ReadonlyArray<[number, number]>): Array<[number, number]> {
  let parts: Array<[number, number]> = [[lo, hi]];
  for (const [a, b] of cut) {
    const next: Array<[number, number]> = [];
    for (const [p, q] of parts) {
      if (b <= p || a >= q) {
        next.push([p, q]);
        continue;
      }
      if (a > p) next.push([p, a]);
      if (b < q) next.push([b, q]);
    }
    parts = next;
  }
  return parts;
}

/**
 * The ledges the pet may use, front to back (the first ledge belongs to the frontmost suitable window).
 * - windows smaller than MIN_WINDOW_WIDTH x MIN_WINDOW_HEIGHT are skipped;
 * - a display showing a full-screen app has no ledges;
 * - the top edge must lie inside a display's work area (not under the menu bar, not off screen) and at least
 *   MIN_LEDGE_RISE above its floor;
 * - parts of the edge covered by a window in front are cut out.
 */
export function ledgesFrom(wins: readonly WinRect[], displays: readonly DisplayInfo[]): Ledge[] {
  const usable = wins.filter((w) => finite(w.id, w.x, w.y, w.width, w.height) && w.width > 0 && w.height > 0);
  const full = fullscreenDisplays(usable, displays);
  const out: Ledge[] = [];
  usable.forEach((w, i) => {
    if (w.width < MIN_WINDOW_WIDTH || w.height < MIN_WINDOW_HEIGHT) return;
    const y = w.y;
    // windows in front whose body covers this top edge
    const cover: Array<[number, number]> = [];
    for (let j = 0; j < i; j++) {
      const f = usable[j];
      if (f.y <= y && f.y + f.height > y) cover.push([f.x, f.x + f.width]);
    }
    for (const d of displays) {
      if (full.has(d.id)) continue;
      const wa = d.workArea;
      if (y < wa.y || y > wa.y + wa.height - MIN_LEDGE_RISE) continue;
      const lo = Math.max(w.x, wa.x);
      const hi = Math.min(w.x + w.width, wa.x + wa.width);
      if (hi - lo < MIN_LEDGE_WIDTH) continue;
      for (const [left, right] of subtract(lo, hi, cover)) {
        if (right - left >= MIN_LEDGE_WIDTH) out.push({ id: w.id, displayId: d.id, y, left, right, winX: w.x });
      }
    }
  });
  return out;
}

// ---------- helper output ----------

/**
 * The macOS helper's line: five columns from CGWindowListCopyWindowInfo, front to back:
 * [window numbers, owner pids, layers, alphas, bounds {X, Y, Width, Height}]. Only normal windows (layer 0), visible
 * (alpha > 0), not owned by `ownPid`. null when the line is not that shape.
 */
export function parseMacWindows(line: string, ownPid: number): WinRect[] | null {
  let v: unknown;
  try {
    v = JSON.parse(line);
  } catch {
    return null;
  }
  if (!Array.isArray(v) || v.length !== 5 || !v.every(Array.isArray)) return null;
  const [ids, pids, layers, alphas, bounds] = v as unknown[][];
  const n = ids.length;
  if (pids.length !== n || layers.length !== n || alphas.length !== n || bounds.length !== n) return null;
  const out: WinRect[] = [];
  for (let i = 0; i < n; i++) {
    if (layers[i] !== 0 || pids[i] === ownPid) continue;
    if (typeof alphas[i] === 'number' && (alphas[i] as number) <= 0) continue;
    const b = bounds[i] as Record<string, unknown> | null;
    if (!b || typeof b !== 'object') continue;
    const r = { id: ids[i] as number, x: b.X as number, y: b.Y as number, width: b.Width as number, height: b.Height as number };
    if (finite(r.id, r.x, r.y, r.width, r.height)) out.push(r);
  }
  return out;
}

/**
 * The Windows helper's line: [[hwnd, pid, x, y, width, height], ...] front to back, in physical pixels (the caller
 * converts to DIP). Leaves out `ownPid`. null when the line is not that shape.
 */
export function parseWinWindows(line: string, ownPid: number): WinRect[] | null {
  let v: unknown;
  try {
    v = JSON.parse(line);
  } catch {
    return null;
  }
  if (!Array.isArray(v)) return null;
  const out: WinRect[] = [];
  for (const row of v) {
    if (!Array.isArray(row) || row.length !== 6) return null;
    const [id, pid, x, y, width, height] = row as number[];
    if (!finite(id, pid, x, y, width, height)) return null;
    if (pid === ownPid) continue;
    out.push({ id, x, y, width, height });
  }
  return out;
}
