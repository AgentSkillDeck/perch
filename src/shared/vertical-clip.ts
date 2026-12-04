/**
 * Vertical "Meet my Perch" clips (research/perch-next-level.md #2 and quick win 3): a 1080x1920, 10–15 s MP4 made
 * from a 🎬 clip in the Scrapbook, framed so the pet fills the frame, with a 1.5 s end card and a small, optional
 * "made with Perch" label. Made in the Den with WebCodecs (src/renderer/settings/vertical-clip.ts) and saved by main
 * (src/main/share). Everything stays on this computer. Pure: the framing maths, the timeline, the file name and the
 * opt-in photo rule live here so they can be tested.
 */
import { localDayKey } from './day-stats.js';

export const VERTICAL_W = 1080;
export const VERTICAL_H = 1920;
export const VERTICAL_FPS = 30;
/** the whole video: 10–15 s */
export const VERTICAL_MIN_MS = 10_000;
export const VERTICAL_MAX_MS = 15_000;
export const END_CARD_MS = 1500;
/** the real pet's photo, then the cut to its Perch twin */
export const PHOTO_INTRO_MS = 2500;
/** the pet takes up to this share of the frame's width, and of its height */
export const FILL_W = 0.82;
export const FILL_H = 0.5;
/** where the pet's feet sit (share of the height from the top): a little below the middle */
export const FEET_Y = 0.66;
/** biggest MP4 main accepts from the Den */
export const MAX_VIDEO_BYTES = 80 * 1024 * 1024;
export const PERCH_URL_TEXT = 'free at agentskilldeck.github.io/perch';
export const WATERMARK_TEXT = 'made with Perch';

export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Where to draw a source image on the 1080x1920 frame: scale `k`, then its top-left corner. */
export interface Placement {
  k: number;
  dx: number;
  dy: number;
  dw: number;
  dh: number;
}

/**
 * Frame the pet so it fills the frame: `content` is the pet's box inside the source image (`srcW` x `srcH`). The pet
 * is scaled up to FILL_W of the width or FILL_H of the height (whichever comes first), centred, feet at FEET_Y.
 */
export function framePet(content: Box, srcW: number, srcH: number, outW = VERTICAL_W, outH = VERTICAL_H): Placement {
  const cw = Math.max(1, content.width);
  const ch = Math.max(1, content.height);
  const k = Math.min((FILL_W * outW) / cw, (FILL_H * outH) / ch);
  const dx = outW / 2 - (content.x + cw / 2) * k;
  const dy = FEET_Y * outH - (content.y + ch) * k;
  return { k, dx, dy, dw: srcW * k, dh: srcH * k };
}

/**
 * The box of pixels that differ from the backdrop, over all frames (the pet, wherever it walked), looking only
 * `within` (default: everywhere); that whole area when nothing does. `frames` are RGBA. Small differences (GIF dither) are ignored.
 */
export function contentBox(
  frames: readonly Uint8Array[] | readonly Uint8ClampedArray[],
  w: number,
  h: number,
  bg: { r: number; g: number; b: number },
  tol = 24,
  within: Box = { x: 0, y: 0, width: w, height: h },
): Box {
  let x0 = w;
  let y0 = h;
  let x1 = -1;
  let y1 = -1;
  const ya = Math.max(0, within.y);
  const yb = Math.min(h, within.y + within.height);
  const xa = Math.max(0, within.x);
  const xb = Math.min(w, within.x + within.width);
  for (const f of frames) {
    for (let y = ya; y < yb; y++) {
      for (let x = xa; x < xb; x++) {
        const i = (y * w + x) * 4;
        if (f[i + 3] < 16) continue;
        if (Math.abs(f[i] - bg.r) + Math.abs(f[i + 1] - bg.g) + Math.abs(f[i + 2] - bg.b) <= tol) continue;
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
    }
  }
  if (x1 < 0) return { x: xa, y: ya, width: xb - xa, height: yb - ya };
  return { x: x0, y: y0, width: x1 - x0 + 1, height: y1 - y0 + 1 };
}

/**
 * Where the pet is in a 🎬 clip: the clip's box is the pet's box plus fixed room (src/main/share captureRect, roomy:
 * 0.6 of its width each side, 0.9 of its height above, 0.12 below), grown a little sideways and more upwards (ears, hops). Looking only
 * here keeps the season's string lights and other overlay bits out of the framing.
 */
export const CLIP_ROOM = { side: 0.6, top: 0.9, bottom: 0.12 } as const;
export function clipPetRegion(w: number, h: number, grow = 0.1): Box {
  const pw = w / (1 + 2 * CLIP_ROOM.side);
  const ph = h / (1 + CLIP_ROOM.top + CLIP_ROOM.bottom);
  const x0 = Math.max(0, Math.floor(CLIP_ROOM.side * pw - grow * pw));
  const x1 = Math.min(w, Math.ceil(CLIP_ROOM.side * pw + pw + grow * pw));
  const y0 = Math.max(0, Math.floor(CLIP_ROOM.top * ph - 3 * grow * ph));
  const y1 = Math.min(h, Math.ceil(CLIP_ROOM.top * ph + ph));
  return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
}

/** The clip's backdrop as it came out of the GIF (its palette can shift it a shade): the commonest colour of the top row. */
export function backdropOf(rgba: Uint8Array | Uint8ClampedArray, w: number, fallback: { r: number; g: number; b: number }): { r: number; g: number; b: number } {
  const counts = new Map<number, number>();
  for (let x = 0; x < w; x++) {
    const i = x * 4;
    if (rgba[i + 3] < 250) continue;
    const key = (rgba[i] << 16) | (rgba[i + 1] << 8) | rgba[i + 2];
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  let best = -1;
  let n = 0;
  for (const [k, c] of counts) if (c > n) [best, n] = [k, c];
  return best < 0 || n < w / 4 ? fallback : { r: (best >> 16) & 255, g: (best >> 8) & 255, b: best & 255 };
}

export interface ClipPlan {
  /** the real pet's photo first (ms), 0 when there is none */
  introMs: number;
  /** how many times the clip plays */
  loops: number;
  petMs: number;
  endMs: number;
  totalMs: number;
}

/**
 * The timeline: the photo (if any), the clip looped to fill the time, then the end card; 10–15 s in all. A long
 * clip is cut short rather than going over 15 s.
 */
export function clipPlan(clipMs: number, withPhoto: boolean): ClipPlan {
  const introMs = withPhoto ? PHOTO_INTRO_MS : 0;
  const one = Math.max(200, Math.round(clipMs) || 0);
  const need = VERTICAL_MIN_MS - introMs - END_CARD_MS;
  const room = VERTICAL_MAX_MS - introMs - END_CARD_MS;
  const loops = Math.max(1, Math.ceil(need / one));
  const petMs = Math.min(room, loops * one);
  return { introMs, loops, petMs, endMs: END_CARD_MS, totalMs: introMs + petMs + END_CARD_MS };
}

/** "perch-meet-biscuit-2026-12-04-234512.mp4": the pet's name (letters and digits only) or its species, and local time. */
export function verticalFileName(petName: string, species: string, now: number): string {
  const d = new Date(now);
  const p = (n: number) => String(n).padStart(2, '0');
  const slug = (s: string) =>
    s
      .normalize('NFKD')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 24)
      .replace(/-+$/g, '');
  const who = slug(petName) || slug(species) || 'pet';
  return `perch-meet-${who}-${localDayKey(now)}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}.mp4`;
}

/** The real pet's photo goes in only when the user ticked "Include the photo" (exactly true) and there is one. */
export function introPhoto<T>(includePhoto: unknown, photo: T | null | undefined): T | null {
  return includePhoto === true && photo ? photo : null;
}

/** True for bytes that look like an MP4 (an ISO BMFF "ftyp" box first). */
export function isMp4(b: Uint8Array): boolean {
  return b.length > 12 && b[4] === 0x66 && b[5] === 0x74 && b[6] === 0x79 && b[7] === 0x70;
}

/** What the Den needs to make a vertical clip (main sends it; the GIF and photo as bytes, so nothing is fetched). */
export interface VerticalSource {
  gif: Uint8Array;
  petName: string;
  species: string;
  /** the real pet's JPEG, only when the user ticked "Include the photo" and there is one */
  photo: Uint8Array | null;
  /** suggested file name (verticalFileName) */
  fileName: string;
}

/** The options the Den sends with a request. */
export interface VerticalOptions {
  includePhoto: boolean;
}

/** The species id in a capture's file name ("perch-cat-2026-12-03-153012.gif" → "cat"), or null. */
export function speciesOfCapture(name: string): string | null {
  const m = /^perch-([a-z0-9-]{1,40}?)-\d{4}-\d{2}-\d{2}(-\d{6})?(-\d+)?\.(png|gif)$/.exec(name);
  return m ? m[1] : null;
}

/** Whose clip is it? The lead pet if it is that kind, else the first pet of that kind, else the lead. */
export function petForCapture<P extends { species(): string }>(name: string, lead: P, pets: readonly P[]): P {
  const sp = speciesOfCapture(name);
  if (!sp || lead.species() === sp) return lead;
  return pets.find((p) => p.species() === sp) ?? lead;
}

/** A file name main accepts back from the Den for a vertical clip. */
export const VERTICAL_FILE = /^perch-meet-[a-z0-9-]{1,30}-\d{4}-\d{2}-\d{2}-\d{6}\.mp4$/;
