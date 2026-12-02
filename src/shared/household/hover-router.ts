/**
 * Pointer routing between overlapping pets (design/multi-pet/SPEC.md §2.4 as amended by A.1). Pure.
 *
 * Every pet on a display lives in that display's one overlay, so routing is in-window: the topmost pet whose box
 * (plus 6 px slop) contains the pointer gets hover, press, drag and rub. Once pressed, the pet owns the pointer until
 * pointer-up + 150 ms, even if the pointer slides over another pet.
 */
import type { Rect } from './bubble-layout.js';

export const HOVER_SLOP = 6;
export const OWN_AFTER_UP_MS = 150;

export interface PetRect {
  id: string;
  rect: Rect;
}

function contains(r: Rect, x: number, y: number, slop: number): boolean {
  return x >= r.x - slop && x < r.x + r.width + slop && y >= r.y - slop && y < r.y + r.height + slop;
}

/**
 * The pet under the pointer: walk `zOrder` (topmost first) and return the first whose rect contains the point.
 * `hit` (optional) is the renderer's per-pixel test for the candidate; a transparent pixel passes the point down.
 */
export function routeHover(zOrder: readonly string[], rects: readonly PetRect[], x: number, y: number, hit?: (petId: string) => boolean, slop = HOVER_SLOP): string | null {
  const byId = new Map(rects.map((r) => [r.id, r.rect]));
  for (const id of zOrder) {
    const r = byId.get(id);
    if (!r || !contains(r, x, y, slop)) continue;
    if (hit && !hit(id)) continue;
    return id;
  }
  return null;
}

export interface PointerOwner {
  petId: string | null;
  /** pressed: owned until up + 150 ms */
  pressed: boolean;
  releasedAt: number;
}

export function emptyOwner(): PointerOwner {
  return { petId: null, pressed: false, releasedAt: 0 };
}

/** A move: hover follows the router unless a pet owns the pointer. Exactly one pet (or none) is interactive. */
export function onMove(o: PointerOwner, routed: string | null, now: number): PointerOwner {
  if (o.pressed) return o;
  if (o.petId !== null && now - o.releasedAt < OWN_AFTER_UP_MS) return o;
  return { ...o, petId: routed };
}

export function onDown(o: PointerOwner, routed: string | null): PointerOwner {
  const petId = o.petId ?? routed;
  return { petId, pressed: petId !== null, releasedAt: 0 };
}

export function onUp(o: PointerOwner, now: number): PointerOwner {
  return { ...o, pressed: false, releasedAt: now };
}
