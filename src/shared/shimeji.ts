/**
 * Shimeji-ee image sets → a Perch sprite pack (docs/PET_FORMAT.md, "2D pet").
 *
 * A Shimeji character is a folder of numbered frames (shime1.png … shime46.png, usually 128×128, facing left, feet
 * at the bottom centre) plus an optional conf/actions.xml that says which frames each action uses. Perch wants one
 * sheet, one row per animation, facing right. This module is pure (no Node, no DOM): it picks the image set, maps
 * frames to Perch animations and copies pixels. Decoding and encoding PNGs is done by Electron in
 * src/main/shimeji-import.ts.
 *
 * actions.xml is read as text with narrow patterns for the Image and Duration attributes only. Shimeji conditions
 * and scripts (Condition="#{…}") are never evaluated.
 */
import { KNOWN_ANIMATIONS, type AnimationDef, type AnimationName } from './pet-format.js';

export const SHIMEJI_FRAME_RE = /^shime(\d{1,3})\.png$/i;
/** Most frames read into one animation row. */
export const SHIMEJI_MAX_ROW_FRAMES = 16;
/** Shimeji runs at 25 ticks per second (a Pose's Duration is in ticks). */
const SHIMEJI_TICKS_PER_SECOND = 25;

export function shimejiFrameNumber(fileName: string): number | null {
  const m = SHIMEJI_FRAME_RE.exec(fileName);
  return m ? Number(m[1]) : null;
}

export function shimejiFileName(n: number): string {
  return `shime${n}.png`;
}

/**
 * The standard Shimeji-ee numbering, as used by the default actions.xml. Each animation lists candidate sequences in
 * order; the first one whose frames are all present wins, otherwise the first one with any frames present (missing
 * frames dropped). An animation with no frames at all is left out, and Perch falls back to idle for it.
 */
export const SHIMEJI_STANDARD: Readonly<Record<AnimationName, { candidates: number[][]; fps: number }>> = {
  idle: { candidates: [[1]], fps: 1 }, // Stand
  walk: { candidates: [[1, 2, 1, 3]], fps: 6 }, // Walk
  run: { candidates: [[1, 2, 1, 3]], fps: 12 }, // Run / Dash
  sit: { candidates: [[11]], fps: 1 }, // Sit
  sleep: { candidates: [[21], [20]], fps: 1 }, // Sprawl (lying down), Creep
  drag: { candidates: [[5, 6, 5, 7], [5]], fps: 6 }, // Pinched (dangling from the cursor)
  fall: { candidates: [[4]], fps: 1 }, // Falling / Thrown
  happy: { candidates: [[22, 1], [18, 19]], fps: 4 }, // Jumping, Bouncing
};

/** actions.xml action names to look for, per Perch animation, in order of preference. */
export const SHIMEJI_ACTION_NAMES: Readonly<Record<AnimationName, readonly string[]>> = {
  idle: ['Stand'],
  walk: ['Walk'],
  run: ['Run', 'Dash'],
  sit: ['Sit'],
  sleep: ['Sprawl', 'Sleep', 'Lie'],
  drag: ['Pinched', 'Dragged', 'Resisting'],
  fall: ['Falling', 'Thrown'],
  happy: ['Jumping', 'Bouncing'],
};

export interface ShimejiAction {
  /** image file names (basename, lower case) in play order */
  images: string[];
  /** frames per second derived from the Pose durations */
  fps: number;
}

function attrs(tag: string): Record<string, string> {
  const out: Record<string, string> = {};
  const re = /([A-Za-z_][\w-]*)\s*=\s*"([^"]*)"/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(tag))) out[m[1]] = m[2];
  return out;
}

function baseName(p: string): string {
  const parts = p.split(/[\\/]/);
  return (parts[parts.length - 1] ?? '').toLowerCase();
}

function clampFps(fps: number): number {
  if (!Number.isFinite(fps)) return 1;
  return Math.min(30, Math.max(0.5, Math.round(fps * 10) / 10));
}

/**
 * Read the simple Pose actions from a Shimeji-ee actions.xml (English tag names). For each named Action, the last
 * <Animation> block is used: earlier blocks are usually conditional variants (Pinched swings left or right) and the
 * last one is the default. Anything that is not a plain Image/Duration attribute is ignored.
 */
export function parseShimejiActions(xml: string): Map<string, ShimejiAction> {
  const out = new Map<string, ShimejiAction>();
  if (typeof xml !== 'string' || xml.length > 2 * 1024 * 1024) return out;
  const text = xml.replace(/<!--[\s\S]*?-->/g, '');
  const actionRe = /<Action\b([^>]*)>([\s\S]*?)<\/Action>/g;
  let m: RegExpExecArray | null;
  while ((m = actionRe.exec(text))) {
    const name = attrs(m[1]).Name;
    if (!name || out.has(name)) continue;
    const blocks = m[2].split(/<Animation\b/).slice(1);
    for (let i = blocks.length - 1; i >= 0; i--) {
      const poses = [...blocks[i].matchAll(/<Pose\b([^>]*?)\/?>/g)].map((p) => attrs(p[1]));
      const images = poses.map((a) => (a.Image ? baseName(a.Image) : '')).filter((s) => s.endsWith('.png'));
      if (!images.length) continue;
      const durations = poses.map((a) => Number(a.Duration)).filter((d) => Number.isFinite(d) && d > 0);
      const avg = durations.length ? durations.reduce((s, d) => s + d, 0) / durations.length : SHIMEJI_TICKS_PER_SECOND;
      out.set(name, { images: images.slice(0, SHIMEJI_MAX_ROW_FRAMES), fps: clampFps(SHIMEJI_TICKS_PER_SECOND / avg) });
      break;
    }
  }
  return out;
}

export interface ShimejiRow {
  anim: AnimationName;
  /** image file names (lower case) for each column */
  images: string[];
  fps: number;
  /** where the frames came from */
  from: 'actions.xml' | 'standard';
}

export type ShimejiPlan = { ok: true; rows: ShimejiRow[]; columns: number } | { ok: false; error: string };

/**
 * Which frames go in which row. `available`: the image file names in the set (any case). `actions`: the parsed
 * actions.xml, if there was one. idle and walk always end up with frames (walk borrows idle's) or the plan fails.
 */
export function planShimejiSheet(available: Iterable<string>, actions?: Map<string, ShimejiAction>): ShimejiPlan {
  const have = new Set([...available].map((s) => s.toLowerCase()));
  const rows: ShimejiRow[] = [];
  for (const anim of KNOWN_ANIMATIONS) {
    let row: ShimejiRow | null = null;
    for (const actionName of SHIMEJI_ACTION_NAMES[anim]) {
      const a = actions?.get(actionName);
      if (!a) continue;
      const images = a.images.filter((f) => have.has(f));
      if (images.length) {
        row = { anim, images, fps: a.fps, from: 'actions.xml' };
        break;
      }
    }
    if (!row) {
      const std = SHIMEJI_STANDARD[anim];
      const present = (seq: number[]) => seq.map(shimejiFileName).filter((f) => have.has(f));
      const full = std.candidates.find((seq) => present(seq).length === seq.length);
      const images = full ? present(full) : std.candidates.map(present).find((p) => p.length) ?? [];
      if (images.length) row = { anim, images, fps: std.fps, from: 'standard' };
    }
    if (!row && anim === 'walk') {
      const idle = rows.find((r) => r.anim === 'idle');
      if (idle) row = { ...idle, anim: 'walk' };
    }
    if (!row) {
      if (anim === 'idle') return { ok: false, error: 'No shime1.png found. Pick the folder (or .zip) with the shime1.png … shime46.png images.' };
      continue;
    }
    rows.push({ ...row, images: row.images.slice(0, SHIMEJI_MAX_ROW_FRAMES) });
  }
  return { ok: true, rows, columns: Math.max(...rows.map((r) => r.images.length)) };
}

/** The pet.json for a planned sheet. Frames are drawn into cells of frameWidth × frameHeight. */
export function shimejiManifest(opts: { id: string; name: string; frameWidth: number; frameHeight: number; rows: ShimejiRow[] }): Record<string, unknown> {
  const animations: Record<string, AnimationDef> = {};
  opts.rows.forEach((r, i) => {
    animations[r.anim] = { row: i, frames: r.images.length, fps: r.fps };
  });
  return {
    format: 1,
    id: opts.id,
    name: opts.name,
    author: 'Imported from Shimeji',
    type: 'sprite',
    sheet: 'sheet.png',
    frameWidth: opts.frameWidth,
    frameHeight: opts.frameHeight,
    scale: 1,
    animations,
    quips: [],
  };
}

/** A pet id from the folder or zip name: "shimeji-<slug>". Never collides with a built-in pet. */
export function shimejiPackId(label: string): string {
  const slug = label
    .normalize('NFKD')
    .toLowerCase()
    .replace(/\.zip$/, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 50)
    .replace(/-+$/, '');
  return `shimeji-${slug || 'pet'}`;
}

/** A display name from the folder or zip name. */
export function shimejiPetName(label: string): string {
  const n = label
    .replace(/\.zip$/i, '')
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 64);
  return n || 'Shimeji';
}

export interface ShimejiSet {
  /** directory (relative, "" for the root) that holds the frames */
  dir: string;
  /** lower-case file name → relative path */
  frames: Map<string, string>;
  /** relative path of the actions.xml to use, if any */
  actionsXml?: string;
}

function dirOf(rel: string): string {
  const i = rel.lastIndexOf('/');
  return i < 0 ? '' : rel.slice(0, i);
}

/**
 * Find the image set among a folder's or zip's files (relative paths with "/"). Exactly one directory may hold
 * shime*.png; a whole Shimeji-ee download with several characters asks the user to pick one character's folder.
 * actions.xml: the set's own conf/ first, then the nearest conf/ above it (Shimeji-ee keeps a shared one at the top).
 */
export function pickShimejiSet(paths: readonly string[]): { ok: true; set: ShimejiSet } | { ok: false; error: string } {
  const byDir = new Map<string, Map<string, string>>();
  const confs = new Set<string>();
  for (const raw of paths) {
    const rel = raw.replace(/\\/g, '/').replace(/^\/+/, '');
    if (rel.startsWith('__MACOSX/') || rel.split('/').some((p) => p.startsWith('._'))) continue;
    const name = rel.slice(rel.lastIndexOf('/') + 1);
    if (shimejiFrameNumber(name) !== null) {
      const d = dirOf(rel);
      if (!byDir.has(d)) byDir.set(d, new Map());
      byDir.get(d)!.set(name.toLowerCase(), rel);
    } else if (name.toLowerCase() === 'actions.xml') {
      confs.add(rel);
    }
  }
  const dirs = [...byDir.keys()].filter((d) => byDir.get(d)!.has('shime1.png'));
  if (dirs.length === 0) return { ok: false, error: 'No shime1.png found. Pick the folder (or .zip) with the shime1.png … shime46.png images.' };
  if (dirs.length > 1) {
    const names = dirs.map((d) => d || '(top)').slice(0, 4).join(', ');
    return { ok: false, error: `This has more than one Shimeji (${names}). Pick one character's image folder.` };
  }
  const dir = dirs[0];
  const set: ShimejiSet = { dir, frames: byDir.get(dir)! };
  const lower = new Map([...confs].map((c) => [c.toLowerCase(), c]));
  let d: string | null = dir;
  while (d !== null) {
    const want = (d ? `${d}/conf/actions.xml` : 'conf/actions.xml').toLowerCase();
    const flat = (d ? `${d}/actions.xml` : 'actions.xml').toLowerCase();
    const hit = lower.get(want) ?? lower.get(flat);
    if (hit) {
      set.actionsXml = hit;
      break;
    }
    d = d === '' ? null : dirOf(d);
  }
  return { ok: true, set };
}

/**
 * Copy a w×h block of 4-byte pixels from `src` into `dst` (row stride `dstWidth` pixels) at (dx, dy), optionally
 * mirrored left-right. Channel order does not matter (bytes are copied as they are).
 */
export function blitPixels(dst: Uint8Array, dstWidth: number, src: Uint8Array, w: number, h: number, dx: number, dy: number, mirror: boolean): void {
  for (let y = 0; y < h; y++) {
    const srcRow = y * w * 4;
    const dstRow = ((dy + y) * dstWidth + dx) * 4;
    for (let x = 0; x < w; x++) {
      const sx = mirror ? w - 1 - x : x;
      const s = srcRow + sx * 4;
      const t = dstRow + x * 4;
      dst[t] = src[s];
      dst[t + 1] = src[s + 1];
      dst[t + 2] = src[s + 2];
      dst[t + 3] = src[s + 3];
    }
  }
}

/** Where a w×h frame goes inside its cell: bottom centre (Shimeji anchors the feet there). */
export function cellOffset(cellW: number, cellH: number, w: number, h: number): { x: number; y: number } {
  return { x: Math.floor((cellW - w) / 2), y: cellH - h };
}
