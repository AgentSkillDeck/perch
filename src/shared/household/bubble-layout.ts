/**
 * Bubbles never overlap (design/multi-pet/SPEC.md §2.5, A.1). Pure.
 *
 * Turn-taking: at most one unprompted bubble household-wide (chooser lines, agent lines, banter turns, btw notes); a
 * direct reply may coexist with one fading unprompted bubble and cuts its remaining time to 600 ms.
 * Placement: the side away from the nearest other pet, then the other side, then up, stacked above anything it would
 * hit. A bubble never covers another pet's face (the top 45 % of its box) and never another bubble.
 */

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface BubblePet {
  id: string;
  /** the pet's box (global DIP) */
  box: Rect;
}

export type BubbleSide = 'left' | 'right' | 'up';

export interface Placement {
  side: BubbleSide;
  rect: Rect;
}

export const BUBBLE_GAP = 6;
export const FACE_SHARE = 0.45;

export function intersects(a: Rect, b: Rect): boolean {
  return a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
}

function faceRect(p: BubblePet): Rect {
  return { x: p.box.x, y: p.box.y, width: p.box.width, height: p.box.height * FACE_SHARE };
}

function candidate(side: BubbleSide, speaker: Rect, size: { width: number; height: number }, lift: number): Rect {
  const top = speaker.y - size.height * 0.35 - lift;
  switch (side) {
    case 'right':
      return { x: speaker.x + speaker.width + BUBBLE_GAP, y: top, width: size.width, height: size.height };
    case 'left':
      return { x: speaker.x - BUBBLE_GAP - size.width, y: top, width: size.width, height: size.height };
    case 'up':
      return { x: speaker.x + speaker.width / 2 - size.width / 2, y: speaker.y - BUBBLE_GAP - size.height - lift, width: size.width, height: size.height };
  }
}

function inside(r: Rect, area: Rect): boolean {
  return r.x >= area.x && r.y >= area.y && r.x + r.width <= area.x + area.width && r.y + r.height <= area.y + area.height;
}

/**
 * Where the speaker's bubble goes. `visible` are the bubbles already showing; `display` is the speaker's display.
 * Always returns a placement; the last resort stacks `up` as high as needed (clamped to the display top).
 */
export function placeBubble(speakerId: string, pets: readonly BubblePet[], visible: readonly Rect[], size: { width: number; height: number }, display: Rect): Placement {
  const speaker = pets.find((p) => p.id === speakerId);
  if (!speaker) return { side: 'up', rect: candidate('up', display, size, 0) };
  const others = pets.filter((p) => p.id !== speakerId);
  const faces = others.map(faceRect);
  let nearest: BubblePet | null = null;
  for (const o of others) if (!nearest || Math.abs(o.box.x - speaker.box.x) < Math.abs(nearest.box.x - speaker.box.x)) nearest = o;
  const away: BubbleSide = nearest && nearest.box.x > speaker.box.x ? 'left' : 'right';
  const order: BubbleSide[] = [away, away === 'left' ? 'right' : 'left'];
  const blocked = (r: Rect) => faces.some((f) => intersects(r, f)) || visible.some((v) => intersects(r, v)) || others.some((o) => intersects(r, o.box));
  for (const side of order) {
    const r = candidate(side, speaker.box, size, 0);
    if (inside(r, display) && !blocked(r)) return { side, rect: r };
  }
  // up, lifted above anything it would hit
  let lift = 0;
  for (let i = 0; i < 40; i++) {
    const r = candidate('up', speaker.box, size, lift);
    const clamped = { ...r, x: Math.min(display.x + display.width - r.width, Math.max(display.x, r.x)) };
    if (!blocked(clamped) || clamped.y <= display.y) return { side: 'up', rect: { ...clamped, y: Math.max(display.y, clamped.y) } };
    lift += size.height / 2;
  }
  return { side: 'up', rect: candidate('up', speaker.box, size, lift) };
}

// ---------------------------------------------------------------------------
// Turn-taking
// ---------------------------------------------------------------------------

export interface BubbleLane {
  /** the one unprompted bubble household-wide */
  unprompted: { petId: string; until: number } | null;
  /** direct replies currently showing (per pet) */
  direct: Record<string, number>;
}

export function emptyBubbleLane(): BubbleLane {
  return { unprompted: null, direct: {} };
}

export const DIRECT_CUTS_TO_MS = 600;

/** May an unprompted bubble start now? (A chat box open on any pet also blocks it: pass `chatOpen`.) */
export function canShowUnprompted(l: BubbleLane, now: number, chatOpen = false): boolean {
  if (chatOpen) return false;
  if (l.unprompted && l.unprompted.until > now) return false;
  return !Object.values(l.direct).some((until) => until > now);
}

export function showUnprompted(l: BubbleLane, petId: string, durMs: number, now: number): BubbleLane {
  return { ...l, unprompted: { petId, until: now + durMs } };
}

/** A direct reply starts: it may coexist with the unprompted bubble, whose remaining time drops to 600 ms. */
export function showDirect(l: BubbleLane, petId: string, durMs: number, now: number): BubbleLane {
  const unprompted = l.unprompted && l.unprompted.until > now ? { ...l.unprompted, until: Math.min(l.unprompted.until, now + DIRECT_CUTS_TO_MS) } : null;
  return { unprompted, direct: { ...l.direct, [petId]: now + durMs } };
}

/** Bubbles visible right now: at most one unprompted. */
export function visibleBubbles(l: BubbleLane, now: number): { petId: string; kind: 'unprompted' | 'direct' }[] {
  const out: { petId: string; kind: 'unprompted' | 'direct' }[] = [];
  if (l.unprompted && l.unprompted.until > now) out.push({ petId: l.unprompted.petId, kind: 'unprompted' });
  for (const [petId, until] of Object.entries(l.direct)) if (until > now) out.push({ petId, kind: 'direct' });
  return out;
}
