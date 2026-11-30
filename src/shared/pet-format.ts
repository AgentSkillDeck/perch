/**
 * Pet pack format (format 1): a folder with pet.json + one sprite sheet.
 * Pure TS, no Node or DOM, so it can be unit-tested and used from any process.
 */

export const PET_FORMAT_VERSION = 1;

export const KNOWN_ANIMATIONS = ['idle', 'walk', 'run', 'sit', 'sleep', 'drag', 'fall', 'happy'] as const;
export type AnimationName = (typeof KNOWN_ANIMATIONS)[number];

export interface AnimationDef {
  row: number;
  frames: number;
  fps: number;
  loop?: boolean;
}

export interface PetManifest {
  format: 1;
  id: string;
  name: string;
  author?: string;
  sheet: string;
  frameWidth: number;
  frameHeight: number;
  scale: number;
  animations: Record<string, AnimationDef>;
  quips: string[];
}

export type ValidationResult = { ok: true; manifest: PetManifest } | { ok: false; errors: string[] };

export const PET_ID_RE = /^[a-z0-9][a-z0-9_-]{0,63}$/;
export const SHEET_EXTENSIONS = ['.png', '.webp'];
export const MAX_FRAME_SIZE = 1024;
export const MIN_FRAME_SIZE = 8;
export const MAX_SHEET_BYTES = 16 * 1024 * 1024;
export const MAX_QUIPS = 64;
export const MAX_QUIP_LENGTH = 120;

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function isInt(v: unknown): v is number {
  return typeof v === 'number' && Number.isInteger(v);
}

/** Validate a parsed pet.json. Returns a normalised manifest or a list of human-readable errors. */
export function validateManifest(input: unknown): ValidationResult {
  const errors: string[] = [];
  if (!isRecord(input)) {
    return { ok: false, errors: ['pet.json must be a JSON object'] };
  }

  if (input.format !== PET_FORMAT_VERSION) {
    errors.push(`"format" must be ${PET_FORMAT_VERSION} (got ${JSON.stringify(input.format)})`);
  }

  if (typeof input.id !== 'string' || !PET_ID_RE.test(input.id)) {
    errors.push('"id" must be lowercase letters, digits, "-" or "_", 1-64 chars, e.g. "pixel-cat"');
  }

  if (typeof input.name !== 'string' || input.name.trim().length === 0 || input.name.length > 64) {
    errors.push('"name" must be a non-empty string (max 64 chars)');
  }

  if (input.author !== undefined && (typeof input.author !== 'string' || input.author.length > 128)) {
    errors.push('"author" must be a string if present');
  }

  if (typeof input.sheet !== 'string') {
    errors.push('"sheet" must be a file name like "sheet.png"');
  } else {
    const sheet = input.sheet;
    const lower = sheet.toLowerCase();
    if (sheet.includes('/') || sheet.includes('\\') || sheet.includes('..') || sheet.startsWith('.')) {
      errors.push('"sheet" must be a plain file name inside the pack folder (no paths)');
    } else if (!SHEET_EXTENSIONS.some((ext) => lower.endsWith(ext))) {
      errors.push(`"sheet" must end in ${SHEET_EXTENSIONS.join(' or ')}`);
    }
  }

  for (const key of ['frameWidth', 'frameHeight'] as const) {
    const v = input[key];
    if (!isInt(v) || v < MIN_FRAME_SIZE || v > MAX_FRAME_SIZE) {
      errors.push(`"${key}" must be an integer between ${MIN_FRAME_SIZE} and ${MAX_FRAME_SIZE}`);
    }
  }

  let scale = 1;
  if (input.scale !== undefined) {
    if (typeof input.scale !== 'number' || !Number.isFinite(input.scale) || input.scale < 0.1 || input.scale > 8) {
      errors.push('"scale" must be a number between 0.1 and 8');
    } else {
      scale = input.scale;
    }
  }

  const animations: Record<string, AnimationDef> = {};
  if (!isRecord(input.animations)) {
    errors.push('"animations" must be an object with at least "idle" and "walk"');
  } else {
    for (const [name, def] of Object.entries(input.animations)) {
      if (!/^[a-z][a-z0-9_-]{0,31}$/.test(name)) {
        errors.push(`animation name "${name}" must be lowercase letters/digits/-/_`);
        continue;
      }
      if (!isRecord(def)) {
        errors.push(`animations.${name} must be an object { row, frames, fps }`);
        continue;
      }
      const problems: string[] = [];
      if (!isInt(def.row) || def.row < 0 || def.row > 255) problems.push('row must be an integer >= 0');
      if (!isInt(def.frames) || def.frames < 1 || def.frames > 256) problems.push('frames must be an integer >= 1');
      if (typeof def.fps !== 'number' || !Number.isFinite(def.fps) || def.fps < 0.5 || def.fps > 60) {
        problems.push('fps must be a number between 0.5 and 60');
      }
      if (def.loop !== undefined && typeof def.loop !== 'boolean') problems.push('loop must be true or false');
      if (problems.length) {
        errors.push(`animations.${name}: ${problems.join('; ')}`);
        continue;
      }
      const a: AnimationDef = { row: def.row as number, frames: def.frames as number, fps: def.fps as number };
      if (def.loop !== undefined) a.loop = def.loop as boolean;
      animations[name] = a;
    }
    if (!animations.idle) errors.push('animations.idle is required');
    if (!animations.walk) errors.push('animations.walk is required');
  }

  let quips: string[] = [];
  if (input.quips !== undefined) {
    if (!Array.isArray(input.quips) || !input.quips.every((q) => typeof q === 'string')) {
      errors.push('"quips" must be an array of strings');
    } else {
      quips = (input.quips as string[])
        .map((q) => q.trim())
        .filter((q) => q.length > 0)
        .slice(0, MAX_QUIPS)
        .map((q) => q.slice(0, MAX_QUIP_LENGTH));
    }
  }

  if (errors.length) return { ok: false, errors };

  return {
    ok: true,
    manifest: {
      format: 1,
      id: input.id as string,
      name: (input.name as string).trim(),
      author: typeof input.author === 'string' ? input.author : undefined,
      sheet: input.sheet as string,
      frameWidth: input.frameWidth as number,
      frameHeight: input.frameHeight as number,
      scale,
      animations,
      quips,
    },
  };
}

/** Check that every animation row fits on a sheet of the given pixel size. */
export function checkSheetFits(manifest: PetManifest, sheetWidth: number, sheetHeight: number): string[] {
  const errors: string[] = [];
  const cols = Math.floor(sheetWidth / manifest.frameWidth);
  const rows = Math.floor(sheetHeight / manifest.frameHeight);
  if (cols < 1 || rows < 1) {
    errors.push(
      `sheet is ${sheetWidth}x${sheetHeight} but a single frame is ${manifest.frameWidth}x${manifest.frameHeight}`,
    );
    return errors;
  }
  for (const [name, a] of Object.entries(manifest.animations)) {
    if (a.row >= rows) errors.push(`animations.${name}: row ${a.row} is past the last row (${rows - 1}) of the sheet`);
    if (a.frames > cols) errors.push(`animations.${name}: ${a.frames} frames do not fit in ${cols} columns`);
  }
  return errors;
}

/**
 * Animation fallback: run → walk → idle; everything else → idle.
 * Returns the name actually available in the pack.
 */
export function resolveAnimation(manifest: Pick<PetManifest, 'animations'>, name: string): string {
  if (manifest.animations[name]) return name;
  if (name === 'run' && manifest.animations.walk) return 'walk';
  return 'idle';
}

/** Width and height of a PNG from its IHDR chunk, or null if the buffer is not a PNG. */
export function readPngSize(bytes: Uint8Array): { width: number; height: number } | null {
  const sig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (bytes.length < 24) return null;
  for (let i = 0; i < 8; i++) if (bytes[i] !== sig[i]) return null;
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  // bytes 12..15 should be "IHDR"
  if (String.fromCharCode(bytes[12], bytes[13], bytes[14], bytes[15]) !== 'IHDR') return null;
  return { width: dv.getUint32(16), height: dv.getUint32(20) };
}

/** Allowed file extensions inside a pack folder. Anything else is ignored on import. */
export const PACK_FILE_EXTENSIONS = ['.json', '.png', '.webp'];
