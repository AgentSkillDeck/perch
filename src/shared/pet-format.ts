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

export const PET_TYPES = ['sprite', 'gltf', 'procedural'] as const;
export type PetType = (typeof PET_TYPES)[number];

/** Rig ids the app can build procedurally (no files). */
export const PROCEDURAL_MODELS = ['cat', 'slime', 'dog', 'dragon', 'duck', 'penguin', 'frog', 'bunny', 'hamster', 'guineapig', 'kangaroo', 'lyrebird', 'retriever', 'doodle', 'cockatoo'] as const;

/**
 * The order built-in pets are shown in pickers (the menu's "Change into" faces, the capture scripts). It names every
 * procedural model (tests/pet-picker.test.ts); a pet missing from it still shows, last.
 */
export const PET_ORDER: readonly (typeof PROCEDURAL_MODELS)[number][] = ['cat', 'dog', 'retriever', 'doodle', 'dragon', 'duck', 'penguin', 'frog', 'slime', 'bunny', 'hamster', 'guineapig', 'kangaroo', 'lyrebird', 'cockatoo'];

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export interface PetManifest {
  format: 1;
  id: string;
  name: string;
  author?: string;
  /** the art's licence as its maker wrote it (shown on the pet's card), e.g. "CC BY 4.0" */
  licence?: string;
  /** https link to where the pet came from (credit only; Perch never fetches it) */
  source?: string;
  /** where a converted pet came from, e.g. { kind: "codex", id: "pixel-duck--flamurmaliqi", version: 1 } */
  origin?: PackOrigin;
  /** default "sprite" */
  type: PetType;
  /** display scale multiplier, default 1 */
  scale: number;
  quips: string[];
  /**
   * Optional: one of Perch's built-in sounds (PACK_VOICES) for a pet that is not a built-in species, played on a tap,
   * a double tap, a throw and a squish release. Packs carry no audio files; this only picks a sound Perch already has.
   */
  voice?: PackVoice;

  // ---- type: sprite ----
  sheet?: string;
  /** sprite: draw scaled frames smoothly (painted art) instead of with crisp pixels (pixel art, the default) */
  smooth?: boolean;
  frameWidth?: number;
  frameHeight?: number;
  animations?: Record<string, AnimationDef>;

  // ---- type: gltf / procedural ----
  /** gltf: model file name (.glb/.gltf). procedural: rig id. */
  model?: string;
  /** gltf: Perch state → animation clip name */
  clips?: Record<string, string>;
  /** on-screen box in DIP for 3D pets (default 96×96) */
  width?: number;
  height?: number;
  offset?: Vec3;
  /** degrees */
  rotation?: Vec3;
}

/**
 * Built-in synth sounds a pack may name as its `voice` (all of them are SfxIds in src/renderer/voice/sfx.ts;
 * tests/pet-format.test.ts checks). Short, friendly ones only: no bonks, sneezes or fire.
 */
export const PACK_VOICES = ['jingle', 'chime', 'boing', 'pop', 'squeak', 'quack', 'woof', 'croak', 'snuffle', 'purr', 'thump'] as const;
export type PackVoice = (typeof PACK_VOICES)[number];

/** The touches a pack's `voice` answers. */
const PACK_VOICE_KEYS: readonly string[] = ['tap', 'doubleTap', 'throwAir', 'squishRelease'];

/**
 * The sound a pack's own `voice` makes for one touch reaction, or null. Used only where the species has no sound of its
 * own (an imported or gallery pet), so a built-in pet never changes.
 */
export function packVoiceFor(manifest: Pick<PetManifest, 'voice'>, key: string): PackVoice | null {
  return manifest.voice && PACK_VOICE_KEYS.includes(key) ? manifest.voice : null;
}

/** On-screen size of a pet before the user Size setting. */
export function petBox(m: PetManifest): { width: number; height: number } {
  if (m.type === 'sprite') return { width: (m.frameWidth ?? 64) * m.scale, height: (m.frameHeight ?? 64) * m.scale };
  return { width: (m.width ?? 96) * m.scale, height: (m.height ?? 96) * m.scale };
}

export interface PackOrigin {
  kind: 'codex';
  id: string;
  version: number;
}

export const MAX_LICENCE_LENGTH = 600;
export const MAX_SOURCE_LENGTH = 300;

export const MODEL_EXTENSIONS = ['.glb', '.gltf'];
export const DEFAULT_3D_SIZE = 96;

export type ValidationResult = { ok: true; manifest: PetManifest } | { ok: false; errors: string[] };

/** a leading letter: an all-digit id would parse as an IPv4 host under perch-pet:// (review N2) */
export const PET_ID_RE = /^[a-z][a-z0-9_-]{0,63}$/;
export const SHEET_EXTENSIONS = ['.png', '.webp'];
export const MAX_FRAME_SIZE = 1024;
export const MIN_FRAME_SIZE = 8;
export const MAX_SHEET_BYTES = 16 * 1024 * 1024;
export const MAX_QUIPS = 64;
export const MAX_QUIP_LENGTH = 120;

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function isHttpsLink(v: unknown): v is string {
  if (typeof v !== 'string' || v.length > MAX_SOURCE_LENGTH) return false;
  try {
    const u = new URL(v);
    return u.protocol === 'https:' && !u.username && !u.password && !!u.hostname;
  } catch {
    return false;
  }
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

  let licence: string | undefined;
  if (input.licence !== undefined) {
    if (typeof input.licence !== 'string' || input.licence.trim().length === 0 || input.licence.length > MAX_LICENCE_LENGTH) {
      errors.push(`"licence" must be a short text (max ${MAX_LICENCE_LENGTH} chars), e.g. "CC BY 4.0"`);
    } else {
      licence = input.licence.replace(/[\u0000-\u001f\u007f]/g, ' ').trim();
    }
  }

  let source: string | undefined;
  if (input.source !== undefined) {
    if (!isHttpsLink(input.source)) errors.push(`"source" must be an https:// link (max ${MAX_SOURCE_LENGTH} chars)`);
    else source = input.source;
  }

  let origin: PackOrigin | undefined;
  if (input.origin !== undefined) {
    const o = input.origin;
    if (!isRecord(o) || o.kind !== 'codex' || typeof o.id !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(o.id) || !isInt(o.version) || o.version < 1 || o.version > 9) {
      errors.push('"origin" must be { "kind": "codex", "id": "<codex id>", "version": 1 or 2 }');
    } else {
      origin = { kind: 'codex', id: o.id, version: o.version };
    }
  }

  let smooth: boolean | undefined;
  if (input.smooth !== undefined) {
    if (typeof input.smooth !== 'boolean') errors.push('"smooth" must be true or false');
    else smooth = input.smooth;
  }

  let type: PetType = 'sprite';
  if (input.type !== undefined) {
    if (typeof input.type !== 'string' || !(PET_TYPES as readonly string[]).includes(input.type)) {
      errors.push(`"type" must be one of ${PET_TYPES.join(', ')}`);
    } else {
      type = input.type as PetType;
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
  let model: string | undefined;
  let clips: Record<string, string> | undefined;
  let width: number | undefined;
  let height: number | undefined;
  let offset: Vec3 | undefined;
  let rotation: Vec3 | undefined;

  if (type === 'sprite') {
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
  } else {
    // gltf / procedural
    if (typeof input.model !== 'string' || input.model.length === 0) {
      errors.push(type === 'gltf' ? '"model" must be a file name like "pet.glb"' : `"model" must be one of ${PROCEDURAL_MODELS.join(', ')}`);
    } else if (type === 'gltf') {
      const m = input.model;
      const lower = m.toLowerCase();
      if (m.includes('/') || m.includes('\\') || m.includes('..') || m.startsWith('.')) {
        errors.push('"model" must be a plain file name inside the pack folder (no paths)');
      } else if (!MODEL_EXTENSIONS.some((ext) => lower.endsWith(ext))) {
        errors.push(`"model" must end in ${MODEL_EXTENSIONS.join(' or ')}`);
      } else {
        model = m;
      }
    } else if (!(PROCEDURAL_MODELS as readonly string[]).includes(input.model)) {
      errors.push(`"model" must be one of ${PROCEDURAL_MODELS.join(', ')}`);
    } else {
      model = input.model;
    }

    if (type === 'gltf') {
      if (!isRecord(input.clips)) {
        errors.push('"clips" must map Perch states to animation clip names, e.g. { "idle": "Idle", "walk": "Walk" }');
      } else {
        clips = {};
        for (const [state, clip] of Object.entries(input.clips)) {
          if (!/^[a-z][a-z0-9_-]{0,31}$/.test(state)) {
            errors.push(`clips: state name "${state}" must be lowercase letters/digits/-/_`);
            continue;
          }
          if (typeof clip !== 'string' || clip.length === 0 || clip.length > 128) {
            errors.push(`clips.${state} must be a clip name (string)`);
            continue;
          }
          clips[state] = clip;
        }
        if (!clips.idle) errors.push('clips.idle is required');
        if (!clips.walk) errors.push('clips.walk is required');
      }
    }

    for (const key of ['width', 'height'] as const) {
      const v = input[key];
      if (v === undefined) continue;
      if (typeof v !== 'number' || !Number.isFinite(v) || v < 16 || v > 1024) {
        errors.push(`"${key}" must be a number between 16 and 1024 (DIP)`);
      } else if (key === 'width') width = v;
      else height = v;
    }
    for (const key of ['offset', 'rotation'] as const) {
      const v = input[key];
      if (v === undefined) continue;
      if (!isRecord(v) || !['x', 'y', 'z'].every((k) => typeof v[k] === 'number' && Number.isFinite(v[k] as number))) {
        errors.push(`"${key}" must be { x, y, z } numbers`);
      } else if (key === 'offset') offset = { x: v.x as number, y: v.y as number, z: v.z as number };
      else rotation = { x: v.x as number, y: v.y as number, z: v.z as number };
    }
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

  let voice: PackVoice | undefined;
  if (input.voice !== undefined) {
    if (typeof input.voice !== 'string' || !(PACK_VOICES as readonly string[]).includes(input.voice)) {
      errors.push(`"voice" must be one of ${PACK_VOICES.join(', ')}`);
    } else {
      voice = input.voice as PackVoice;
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
      ...(licence ? { licence } : {}),
      ...(source ? { source } : {}),
      ...(origin ? { origin } : {}),
      type,
      scale,
      quips,
      ...(voice ? { voice } : {}),
      ...(type === 'sprite'
        ? { sheet: input.sheet as string, frameWidth: input.frameWidth as number, frameHeight: input.frameHeight as number, animations, ...(smooth ? { smooth } : {}) }
        : { model, clips, width, height, offset, rotation }),
    },
  };
}

/** Check that every animation row fits on a sheet of the given pixel size. */
export function checkSheetFits(manifest: PetManifest, sheetWidth: number, sheetHeight: number): string[] {
  const errors: string[] = [];
  if (manifest.type !== 'sprite') return errors;
  const fw = manifest.frameWidth ?? 64;
  const fh = manifest.frameHeight ?? 64;
  const cols = Math.floor(sheetWidth / fw);
  const rows = Math.floor(sheetHeight / fh);
  if (cols < 1 || rows < 1) {
    errors.push(`sheet is ${sheetWidth}x${sheetHeight} but a single frame is ${fw}x${fh}`);
    return errors;
  }
  for (const [name, a] of Object.entries(manifest.animations ?? {})) {
    if (a.row >= rows) errors.push(`animations.${name}: row ${a.row} is past the last row (${rows - 1}) of the sheet`);
    if (a.frames > cols) errors.push(`animations.${name}: ${a.frames} frames do not fit in ${cols} columns`);
  }
  return errors;
}

/**
 * Animation fallback: run → walk → idle; everything else → idle.
 * Returns the name actually available in the pack.
 */
export function resolveAnimation(manifest: { animations?: Record<string, unknown> }, name: string): string {
  const a = manifest.animations ?? {};
  if (a[name]) return name;
  if (name === 'run' && a.walk) return 'walk';
  if ((name === 'dizzy' || name === 'faint' || name === 'squish' || name === 'breathe') && a.happy) return 'happy';
  return 'idle';
}

/** Same fallback rule for glTF clip maps. Returns the clip name. */
export function resolveClip(clips: Record<string, string>, state: string): string {
  if (clips[state]) return clips[state];
  if (state === 'run' && clips.walk) return clips.walk;
  if ((state === 'dizzy' || state === 'faint' || state === 'squish' || state === 'breathe') && clips.happy) return clips.happy;
  return clips.idle;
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

/** Width and height of a WebP from its first chunk (VP8, VP8L or VP8X), or null. `animated` is VP8X's animation flag. */
export function readWebpSize(b: Uint8Array): { width: number; height: number; animated: boolean } | null {
  if (b.length < 30) return null;
  const tag = (o: number) => String.fromCharCode(b[o], b[o + 1], b[o + 2], b[o + 3]);
  if (tag(0) !== 'RIFF' || tag(8) !== 'WEBP') return null;
  const chunk = tag(12);
  const u24 = (o: number) => b[o] | (b[o + 1] << 8) | (b[o + 2] << 16);
  if (chunk === 'VP8X') {
    return { width: 1 + u24(24), height: 1 + u24(27), animated: (b[20] & 0x02) !== 0 };
  }
  if (chunk === 'VP8L') {
    if (b[20] !== 0x2f) return null;
    const v = (b[21] | (b[22] << 8) | (b[23] << 16) | (b[24] << 24)) >>> 0;
    return { width: (v & 0x3fff) + 1, height: ((v >>> 14) & 0x3fff) + 1, animated: false };
  }
  if (chunk === 'VP8 ') {
    // frame tag (3 bytes) then the start code 9d 01 2a
    if (b[23] !== 0x9d || b[24] !== 0x01 || b[25] !== 0x2a) return null;
    return { width: (b[26] | (b[27] << 8)) & 0x3fff, height: (b[28] | (b[29] << 8)) & 0x3fff, animated: false };
  }
  return null;
}

/** Allowed file extensions inside a pack folder. Anything else is ignored on import. */
export const PACK_FILE_EXTENSIONS = ['.json', '.png', '.webp', '.jpg', '.jpeg', '.glb', '.gltf', '.bin'];
