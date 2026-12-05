/**
 * "Meet my Perch" clips (research/perch-next-level.md #2, perch-milestone-2.md #3): a one-tap 8–15 s video of the pet
 * for TikTok, Reels and Shorts (9:16, 1080x1920) or a square post (1:1, 1080x1080). The pet is the real 3D scene,
 * drawn offscreen in the Den (src/renderer/settings/meet-clip.ts), never the user's screen: its name, a trick, a
 * reaction, then an end card. A Scrapbook 🎬 GIF can still become a vertical clip (src/renderer/settings/vertical-clip.ts),
 * and sprite pets (no 3D rig) use that path too. Encoded with WebCodecs as H.264 MP4 where it can be, else WebM, and
 * saved by main (src/main/share) to Movies or Downloads. Everything stays on this computer. Pure: the framing maths,
 * the timeline, the presets, the file name and the opt-in photo rule live here so they can be tested.
 */
import { localDayKey } from './day-stats.js';
import type { PetColorChoice } from './pet-palette.js';
import type { Wear } from './wardrobe.js';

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
export const PERCH_URL_TEXT = 'agentskilldeck.github.io/perch';
export const WATERMARK_TEXT = 'Perch · free desktop pet';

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

/**
 * "perch-meet-biscuit-2026-12-04-234512.mp4": the pet's name (letters and digits only) or its species, and local time.
 * A square clip says so ("perch-meet-biscuit-square-…"); a WebM keeps its own extension.
 */
export function verticalFileName(petName: string, species: string, now: number, preset: ClipPreset = 'vertical', ext: ClipExt = 'mp4'): string {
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
  const who = (slug(petName) || slug(species) || 'pet') + (preset === 'square' ? '-square' : '');
  return `perch-meet-${who}-${localDayKey(now)}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}.${ext === 'webm' ? 'webm' : 'mp4'}`;
}

/** The real pet's photo goes in only when the user ticked "Include the photo" (exactly true) and there is one. */
export function introPhoto<T>(includePhoto: unknown, photo: T | null | undefined): T | null {
  return includePhoto === true && photo ? photo : null;
}

/** True for bytes that look like an MP4 (an ISO BMFF "ftyp" box first). */
export function isMp4(b: Uint8Array): boolean {
  return b.length > 12 && b[4] === 0x66 && b[5] === 0x74 && b[6] === 0x79 && b[7] === 0x70;
}

/** True for bytes that look like a WebM (the EBML magic first). */
export function isWebm(b: Uint8Array): boolean {
  return b.length > 12 && b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3;
}

/** The container the bytes are, if it is one a clip may be. */
export function videoKind(b: Uint8Array): ClipExt | null {
  return isMp4(b) ? 'mp4' : isWebm(b) ? 'webm' : null;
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

/** A file name main accepts back from the Den for a clip. */
export const VERTICAL_FILE = /^perch-meet-[a-z0-9-]{1,32}-\d{4}-\d{2}-\d{2}-\d{6}\.(mp4|webm)$/;

// ---------------------------------------------------------------------------------------------------------------------
// One-tap "Meet my Perch": presets, the moments and their timeline (the 3D clip, src/renderer/settings/meet-clip.ts)
// ---------------------------------------------------------------------------------------------------------------------

export type ClipPreset = 'vertical' | 'square';
export type ClipExt = 'mp4' | 'webm';
export const CLIP_PRESETS: readonly ClipPreset[] = ['vertical', 'square'];

/** The one-tap presets: what the Den's buttons say and the frame each makes. */
export const PRESET_INFO: Record<ClipPreset, { width: number; height: number; label: string; ratio: string }> = {
  vertical: { width: VERTICAL_W, height: VERTICAL_H, label: 'TikTok · Reels · Shorts', ratio: '9:16' },
  square: { width: 1080, height: 1080, label: 'Square', ratio: '1:1' },
};

export function isClipPreset(v: unknown): v is ClipPreset {
  return v === 'vertical' || v === 'square';
}

/**
 * Where things sit in a preset's frame (px): the pet's box (`petPx` square, its bottom at `feetY`; the rig stands a
 * little above it, with room for its shadow), the caption's baseline,
 * the watermark's centre line, and how big the tricks' hops and sparkles are (the overlay's `scale`, 1 = a 96 px pet).
 * Hops are kept smaller than the pet's size would give, so a backflip stays in the frame and under the caption.
 */
export interface ClipLayout {
  width: number;
  height: number;
  petPx: number;
  feetY: number;
  captionY: number;
  captionPx: number;
  watermarkY: number;
  trickScale: number;
}

export function clipLayout(preset: ClipPreset): ClipLayout {
  const { width, height } = PRESET_INFO[preset];
  if (preset === 'square') {
    const petPx = 680;
    return { width, height, petPx, feetY: Math.round(height * 0.9), captionY: 150, captionPx: 64, watermarkY: height - 52, trickScale: (petPx / 96) * 0.4 };
  }
  const petPx = 880;
  return { width, height, petPx, feetY: Math.round(height * 0.76), captionY: Math.round(height * 0.19), captionPx: 76, watermarkY: height - 130, trickScale: (petPx / 96) * 0.5 };
}

/** The whole "Meet my Perch" clip: 8–15 s. */
export const MEET_MIN_MS = 8000;
export const MEET_MAX_MS = 15_000;
/** "Meet <name>": the pet waves and says hello */
export const NAME_MS = 2800;
export const MEET_END_MS = 2000;
/** a beat is never shorter or longer than these */
export const TRICK_MS = { min: 2400, max: 4000 } as const;
export const REACTION_MS = { min: 2000, max: 3600 } as const;

/**
 * Tricks that read well on their own in a clip: the body does something (a flip, a spin, a dance) and any sparkle is
 * drawn around it. Not the ones that need the desktop (fetch, bubble wrap, pet rain, treats) or last too long (party).
 */
export const CLIP_TRICKS = ['backflip', 'spin', 'dance', 'hearts', 'confetti', 'fireworks'] as const;
/** Reactions (the tricks menus hide) that make a good second beat, with their caption. */
export const CLIP_REACTIONS: Record<string, string> = {
  boing: 'Boing!',
  dizzy: 'Whoa, dizzy…',
  offended: 'Rude.',
  purr: 'So content',
};

export type MeetBeatKind = 'photo' | 'name' | 'trick' | 'reaction' | 'end';

export interface MeetBeat {
  kind: MeetBeatKind;
  /** ms from the start of the clip */
  start: number;
  ms: number;
  /** the trick or reaction id (trick and reaction beats) */
  id?: string;
  /** the line at the top of the frame, '' for none */
  caption: string;
  /** what the pet says in its bubble, '' for none */
  bubble: string;
}

export interface MeetPlan {
  beats: MeetBeat[];
  totalMs: number;
}

export interface MeetInput {
  petName: string;
  /** a trick's hold time (ms), its name and whether it exists: getTrick, passed in so this stays pure */
  trick(id: string): { name: string; holdMs: number } | undefined;
  /** tricks the user switched off for Random (the clip respects them while it can) */
  disabled: readonly string[];
  /** the most performed trick from the diary, if any */
  favourite?: string | null;
  withPhoto: boolean;
  rng(): number;
}

const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));

/** The trick: the favourite if it suits a clip and is on, else a random one of the clip tricks that are on (all of them if none are). */
export function pickClipTrick(i: Pick<MeetInput, 'trick' | 'disabled' | 'favourite' | 'rng'>): string {
  const known = CLIP_TRICKS.filter((id) => i.trick(id));
  const on = known.filter((id) => !i.disabled.includes(id));
  if (i.favourite && on.includes(i.favourite as (typeof CLIP_TRICKS)[number])) return i.favourite;
  const pool = on.length ? on : known.length ? known : ['spin'];
  return pool[Math.floor(i.rng() * pool.length) % pool.length];
}

export function pickClipReaction(i: Pick<MeetInput, 'trick' | 'rng'>): string {
  const pool = Object.keys(CLIP_REACTIONS).filter((id) => i.trick(id));
  if (!pool.length) return 'boing';
  return pool[Math.floor(i.rng() * pool.length) % pool.length];
}

/**
 * The moments, back to back: (the real pet's photo,) "Meet <name>" with a wave and a hello, a trick, a reaction, and
 * the end card. Beat lengths follow each trick's own time, kept inside TRICK_MS / REACTION_MS, and the whole clip
 * inside MEET_MIN_MS–MEET_MAX_MS.
 */
export function meetPlan(i: MeetInput): MeetPlan {
  const name = i.petName.trim() || 'my pet';
  const trickId = pickClipTrick(i);
  const reactionId = pickClipReaction(i);
  const t = i.trick(trickId);
  const r = i.trick(reactionId);
  const photoMs = i.withPhoto ? PHOTO_INTRO_MS : 0;
  let nameMs = NAME_MS;
  let trickMs = clamp((t?.holdMs ?? 1500) + 1000, TRICK_MS.min, TRICK_MS.max);
  let reactionMs = clamp((r?.holdMs ?? 1200) + 800, REACTION_MS.min, REACTION_MS.max);
  const sum = () => photoMs + nameMs + trickMs + reactionMs + MEET_END_MS;
  // over: the reaction gives way first, then the trick; under: the hello is held a little longer
  if (sum() > MEET_MAX_MS) reactionMs = Math.max(REACTION_MS.min, reactionMs - (sum() - MEET_MAX_MS));
  if (sum() > MEET_MAX_MS) trickMs = Math.max(TRICK_MS.min, trickMs - (sum() - MEET_MAX_MS));
  if (sum() < MEET_MIN_MS) nameMs += MEET_MIN_MS - sum();
  const beats: MeetBeat[] = [];
  let at = 0;
  const add = (b: Omit<MeetBeat, 'start'>) => {
    beats.push({ ...b, start: at });
    at += b.ms;
  };
  if (photoMs) add({ kind: 'photo', ms: photoMs, caption: `This is ${name}.`, bubble: '' });
  add({ kind: 'name', ms: nameMs, caption: photoMs ? '…and their Perch twin' : `Meet ${name}`, bubble: `Hi, I'm ${name}!` });
  add({ kind: 'trick', ms: trickMs, id: trickId, caption: `${t?.name ?? 'A trick'}!`, bubble: '' });
  add({ kind: 'reaction', ms: reactionMs, id: reactionId, caption: CLIP_REACTIONS[reactionId] ?? '', bubble: '' });
  add({ kind: 'end', ms: MEET_END_MS, caption: '', bubble: '' });
  return { beats, totalMs: at };
}

/** The beat on screen at `t` ms (the last one past the end), and how far into it. */
export function beatAt(plan: MeetPlan, t: number): { beat: MeetBeat; local: number } {
  let b = plan.beats[0];
  for (const x of plan.beats) if (t >= x.start) b = x;
  return { beat: b, local: Math.max(0, t - b.start) };
}

/** Frames in a clip of `ms` at `fps` (the last frame is the one just before the end). */
export function frameCount(ms: number, fps = VERTICAL_FPS): number {
  return Math.max(1, Math.round((ms / 1000) * fps));
}

/**
 * Bits per second for the encoder: small enough that a 15 s clip stays well under 5 MB (most of the frame is a soft
 * backdrop), big enough that the pet stays crisp.
 */
export const CLIP_BITRATE: Record<ClipPreset, number> = { vertical: 2_200_000, square: 1_600_000 };

/** What main sends the Den to make a 3D clip (the pet as the Den's own 3D preview draws it). */
export interface MeetSource {
  /** the pack id (the Den finds its PackInfo in the settings snapshot) */
  packId: string;
  /** 'procedural' or 'gltf' pets are drawn in 3D; a sprite pet uses the GIF path */
  three: boolean;
  color: PetColorChoice | null;
  wear: Wear | null;
  petName: string;
  species: string;
  disabled: string[];
  favourite: string | null;
  /** the real pet's JPEG, only when the user ticked "Include the photo" and there is one */
  photo: Uint8Array | null;
  /** a seed for the moments, so a clip can be made again the same way */
  seed: number;
  /** the name for each container: main checks it again when saving */
  fileNames: Record<ClipExt, string>;
}

/** The options the Den sends with a request for a 3D clip. */
export interface MeetOptions {
  includePhoto: boolean;
  preset: ClipPreset;
}

export function parseMeetOptions(raw: unknown): MeetOptions {
  const r = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  return { includePhoto: r.includePhoto === true, preset: isClipPreset(r.preset) ? r.preset : 'vertical' };
}

/** How long the popover's "Meet my Perch" waits for the Den to open and start it (ms). */
export const MEET_REQUEST_TTL_MS = 30_000;
