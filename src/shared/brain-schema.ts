/**
 * Reply schema (prompts/schema.json), batch schema (prompts/batch.schema.json),
 * the CLI-safe variant, and our own validators. Pure; the enums derive from
 * behaviour/vocab.ts so nothing is retyped. No JSON imports (main is tsc
 * NodeNext, the renderer is Vite).
 */
import { ACTIONS, MOODS, SOUNDS, isMood, isSound, type Action, type Mood } from './behaviour/vocab.js';
import type { SpeciesDef } from './species/types.js';
import { SAY_MAX_CHARS, SAY_MAX_WORDS, type PerchReply } from './brain-types.js';
import { clampSayEmoji, emojiAllowlist, sanitizeEmojiList } from './emoji.js';

export type JsonSchema = Record<string, unknown>;

const SCHEMA_DRAFT = 'https://json-schema.org/draft/2020-12/schema';

/** prompts/schema.json with the GLOBAL action list. */
export const REPLY_SCHEMA: JsonSchema = {
  $schema: SCHEMA_DRAFT,
  $id: 'perch://prompts/schema.json',
  title: 'PerchReply',
  description:
    'Reply contract for every live brain call. Codex/OpenAI strict-mode compatible: every property is required, optional ones are nullable, additionalProperties is false, no length keywords (lengths are enforced locally by validateReply).',
  type: 'object',
  additionalProperties: false,
  required: ['say', 'action', 'mood', 'sound', 'crisis', 'emoji'],
  properties: {
    say: { type: 'string', description: 'What the pet says. 20 words max, usually 4 to 12. Plain text, at most 2 emoji. No markdown, links or hashtags.' },
    action: { type: 'string', enum: [...ACTIONS], description: 'One body action from the whitelist. Use none when unsure.' },
    mood: { type: 'string', enum: [...MOODS] },
    sound: { type: ['string', 'null'], enum: [...SOUNDS, null], description: "A sound id from the app's fixed library, or null for silence." },
    crisis: { type: 'boolean', description: 'true only if the user may be in serious distress or danger. The app then replaces the reply with fixed help text.' },
    emoji: { type: 'array', items: { type: 'string', enum: emojiAllowlist() }, description: '0 to 2 emoji from the allowed list that add to the joke. Usually empty.' },
  },
};

/** prompts/batch.schema.json with the GLOBAL action list. */
export const BATCH_SCHEMA: JsonSchema = {
  $schema: SCHEMA_DRAFT,
  $id: 'perch://prompts/batch.schema.json',
  title: 'PerchLineBatch',
  description:
    'Reply contract for background tap-line pre-generation. Strict-mode compatible. Count (24) is requested in the prompt and checked locally, not with minItems/maxItems.',
  type: 'object',
  additionalProperties: false,
  required: ['lines'],
  properties: {
    lines: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['say', 'action', 'mood', 'emoji'],
        properties: {
          say: { type: 'string' },
          action: { type: 'string', enum: [...ACTIONS] },
          mood: { type: 'string', enum: [...MOODS] },
          emoji: { type: 'array', items: { type: 'string', enum: emojiAllowlist() } },
        },
      },
    },
  },
};

type SpeciesPick = Pick<SpeciesDef, 'actions'> & { id?: string };

function withSpecies(props: Record<string, unknown>, sp: SpeciesPick): Record<string, unknown> {
  const action = props.action as Record<string, unknown>;
  const emoji = props.emoji as Record<string, unknown>;
  return {
    ...props,
    action: { ...action, enum: [...sp.actions] },
    emoji: { ...emoji, items: { type: 'string', enum: emojiAllowlist(sp.id) } },
  };
}

/** schema.json with action.enum = sp.actions and emoji.items.enum = the species allowlist. */
export function replySchema(sp: SpeciesPick): JsonSchema {
  return { ...REPLY_SCHEMA, properties: withSpecies(REPLY_SCHEMA.properties as Record<string, unknown>, sp) };
}

/** batch.schema.json with action.enum = sp.actions and the species emoji allowlist. */
export function batchSchema(sp: SpeciesPick): JsonSchema {
  const lines = (BATCH_SCHEMA.properties as { lines: Record<string, unknown> }).lines;
  const items = lines.items as Record<string, unknown>;
  return {
    ...BATCH_SCHEMA,
    properties: { lines: { ...lines, items: { ...items, properties: withSpecies(items.properties as Record<string, unknown>, sp) } } },
  };
}

/** Drops $schema, $id, title and the top-level description (claude --json-schema rejects the draft URL). */
export function schemaForCli(s: JsonSchema): JsonSchema {
  const { $schema: _a, $id: _b, title: _c, description: _d, ...rest } = s as JsonSchema & { $schema?: unknown; $id?: unknown; title?: unknown; description?: unknown };
  void _a;
  void _b;
  void _c;
  void _d;
  return rest;
}

// ---------------------------------------------------------------------------
// Tolerant parsing
// ---------------------------------------------------------------------------

// eslint-disable-next-line no-control-regex
const CONTROL_CHARS = /[\u0000-\u001f\u007f]/g;

export function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/** Find and parse the first balanced JSON object in a string. Never throws. */
export function firstJsonObject(text: string): Record<string, unknown> | null {
  if (typeof text !== 'string') return null;
  let start = text.indexOf('{');
  while (start !== -1) {
    let depth = 0;
    let inStr = false;
    let esc = false;
    for (let i = start; i < text.length; i++) {
      const ch = text[i];
      if (inStr) {
        if (esc) esc = false;
        else if (ch === '\\') esc = true;
        else if (ch === '"') inStr = false;
        continue;
      }
      if (ch === '"') inStr = true;
      else if (ch === '{') depth++;
      else if (ch === '}') {
        depth--;
        if (depth === 0) {
          try {
            const parsed: unknown = JSON.parse(text.slice(start, i + 1));
            if (isRecord(parsed)) return parsed;
          } catch {
            /* try the next candidate */
          }
          break;
        }
      }
    }
    start = text.indexOf('{', start + 1);
  }
  return null;
}

/**
 * Unwrap CLI envelopes until we reach an object with `key`:
 *  - Claude `--output-format json`: {"result": "<text>", "structured_output": {...}}
 *  - Gemini `-o json`: {"response": "<text>"}
 */
export function unwrapEnvelope(obj: Record<string, unknown>, key: string, depth = 0): Record<string, unknown> | null {
  if (depth > 3) return null;
  if (key in obj) return obj;
  if (isRecord(obj.structured_output) && key in obj.structured_output) return obj.structured_output;
  for (const k of ['result', 'response', 'message', 'content'] as const) {
    const v = obj[k];
    if (typeof v === 'string') {
      const inner = firstJsonObject(v);
      if (inner) return unwrapEnvelope(inner, key, depth + 1);
    } else if (isRecord(v)) {
      const r = unwrapEnvelope(v, key, depth + 1);
      if (r) return r;
    }
  }
  return null;
}

/** Parse raw provider text into the object that holds `key` ('say' or 'lines'). */
export function parseObjectWith(raw: unknown, key: string): Record<string, unknown> | null {
  if (isRecord(raw)) return unwrapEnvelope(raw, key);
  if (typeof raw !== 'string') return null;
  const outer = firstJsonObject(raw);
  return outer ? unwrapEnvelope(outer, key) : null;
}

// ---------------------------------------------------------------------------
// Validation (ours; never trust the CLI)
// ---------------------------------------------------------------------------

export function wordCount(s: string): number {
  return s.trim().split(/\s+/).filter(Boolean).length;
}

export function cleanSay(v: unknown): string {
  if (typeof v !== 'string') return '';
  return v.replace(CONTROL_CHARS, ' ').replace(/\s+/g, ' ').trim();
}

/** Trim to `maxWords`, then to `maxChars` on a word boundary. */
export function clampSay(say: string, maxWords = SAY_MAX_WORDS, maxChars = SAY_MAX_CHARS): string {
  let out = say.trim();
  const words = out.split(/\s+/).filter(Boolean);
  if (words.length > maxWords) out = words.slice(0, maxWords).join(' ');
  if (out.length > maxChars) {
    const cut = out.slice(0, maxChars);
    const sp = cut.lastIndexOf(' ');
    out = (sp > maxChars / 2 ? cut.slice(0, sp) : cut).trimEnd();
  }
  return out;
}

export function mapAction(v: unknown, sp: Pick<SpeciesDef, 'actions' | 'actionFallback'>): Action {
  return typeof v === 'string' && (sp.actions as readonly string[]).includes(v) ? (v as Action) : sp.actionFallback;
}

/**
 * Live reply: say cleaned and clamped (≤ 20 words, ≤ 140 chars), action mapped to the
 * species set (else actionFallback), mood in MOODS (else 'calm'), sound in SOUNDS or null,
 * crisis boolean (default false). Returns null when there is no usable say.
 */
type ValidateSpecies = Pick<SpeciesDef, 'actions' | 'actionFallback'> & { id?: string };

export function validateReply(o: unknown, sp: ValidateSpecies): PerchReply | null {
  if (!isRecord(o)) return null;
  const say = clampSay(clampSayEmoji(cleanSay(o.say), sp.id));
  if (!say) return null;
  const mood: Mood = isMood(o.mood) ? o.mood : 'calm';
  return {
    say,
    action: mapAction(o.action, sp),
    mood,
    sound: isSound(o.sound) ? o.sound : null,
    crisis: o.crisis === true,
    emoji: sanitizeEmojiList(o.emoji, sp.id),
  };
}

export interface BatchLine {
  say: string;
  action: Action;
  mood: Mood;
  emoji: string[];
}

/** Batch line: rejects (null) when the say is over 20 words / 140 chars or the mood is unknown. */
export function validateLine(o: unknown, sp: ValidateSpecies): BatchLine | null {
  if (!isRecord(o)) return null;
  const say = clampSayEmoji(cleanSay(o.say), sp.id);
  if (!say || wordCount(say) > SAY_MAX_WORDS || say.length > SAY_MAX_CHARS) return null;
  if (!isMood(o.mood)) return null;
  return { say, action: mapAction(o.action, sp), mood: o.mood, emoji: sanitizeEmojiList(o.emoji, sp.id) };
}

// ---------------------------------------------------------------------------
// Reduced motion (BEHAVIOUR_SPEC §7.3)
// ---------------------------------------------------------------------------

export const REDUCED_MOTION_ACTION_MAP: Readonly<Partial<Record<Action, Action>>> = {
  zoomies: 'hearts',
  fireworks: 'hearts',
  petrain: 'hearts',
  shake: 'hearts',
  confetti: 'hearts',
  backflip: 'hearts',
};

export function mapActionForReducedMotion(action: Action, reducedMotion: boolean): Action {
  if (!reducedMotion) return action;
  return REDUCED_MOTION_ACTION_MAP[action] ?? action;
}
