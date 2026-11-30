import { describe, it, expect } from 'vitest';
import { MOODS, SAY_MAX_CHARS } from '../src/shared/brain-types.js';
import {
  batchSchema,
  firstJsonObject,
  mapActionForReducedMotion,
  parseObjectWith,
  replySchema,
  schemaForCli,
  validateLine,
  validateReply,
  REDUCED_MOTION_ACTION_MAP,
} from '../src/shared/brain-schema.js';
import { requireSpecies } from '../src/shared/species/index.js';
import { SOUNDS } from '../src/shared/behaviour/vocab.js';

const cat = requireSpecies('cat');
const parse = (raw: string) => validateReply(parseObjectWith(raw, 'say'), cat);

describe('MOODS', () => {
  it('has the 8 reply moods', () => {
    expect([...MOODS]).toEqual(['happy', 'silly', 'sleepy', 'proud', 'dramatic', 'calm', 'gentle', 'concerned']);
  });
});

describe('validateReply + parseObjectWith', () => {
  it('parses a good JSON object', () => {
    expect(parse('{"say":"hi there","action":"wave","mood":"silly","sound":"purr","crisis":false}')).toEqual({
      say: 'hi there',
      action: 'wave',
      mood: 'silly',
      sound: 'purr',
      crisis: false,
      emoji: [],
    });
  });

  it('handles ```json fences and prose around the JSON', () => {
    expect(parse('```json\n{"say":"fenced","action":"backflip","mood":"proud"}\n```')?.say).toBe('fenced');
    expect(parse('Sure! Here is my reply: {"say":"prose","action":"none","mood":"calm"} Hope that helps.')?.say).toBe('prose');
  });

  it("unwraps Claude's envelope and prefers structured_output", () => {
    const inner = JSON.stringify({ say: 'from claude', action: 'wave', mood: 'happy' });
    expect(parse(JSON.stringify({ type: 'result', is_error: false, result: inner }))?.say).toBe('from claude');
    expect(parse(JSON.stringify({ result: 'ignored', structured_output: { say: 'structured', action: 'wave', mood: 'happy' } }))?.say).toBe('structured');
    expect(parse(JSON.stringify({ response: inner }))?.say).toBe('from claude');
  });

  it('returns null for bad JSON or missing say', () => {
    expect(parse('not json at all')).toBeNull();
    expect(parse('{"say": }')).toBeNull();
    expect(parse('{"action":"wave","mood":"happy"}')).toBeNull();
    expect(parse('{"say":"   ","action":"wave","mood":"happy"}')).toBeNull();
    expect(parse('')).toBeNull();
    expect(parse('[1,2,3]')).toBeNull();
    expect(firstJsonObject(undefined as unknown as string)).toBeNull();
  });

  it('maps an unknown action to the species fallback and never to an unlisted one', () => {
    expect(parse('{"say":"x","action":"explode","mood":"happy"}')?.action).toBe(cat.actionFallback);
    expect(parse('{"say":"x","action":"rm -rf /","mood":"happy"}')?.action).toBe(cat.actionFallback);
    expect(parse('{"say":"x","action":42,"mood":"happy"}')?.action).toBe(cat.actionFallback);
    expect(parse('{"say":"x","action":"dance","mood":"happy"}')?.action).toBe(cat.actionFallback); // cat has no dance
  });

  it('clamps say: controls stripped, 20 words, 140 chars on a word boundary', () => {
    const withCtl = parse('{"say":"line1\\nline2\\u0000\\u001b[31mred\\u007f","action":"wave","mood":"happy"}');
    expect(withCtl?.say).toBe('line1 line2 [31mred');
    const long = parse(JSON.stringify({ say: 'word '.repeat(50), action: 'wave', mood: 'happy' }));
    expect(long?.say.split(' ')).toHaveLength(20);
    const longChars = parse(JSON.stringify({ say: Array.from({ length: 20 }, (_, i) => 'abcdefghij' + i).join(' '), action: 'wave', mood: 'happy' }));
    expect(longChars!.say.length).toBeLessThanOrEqual(SAY_MAX_CHARS);
    expect(longChars!.say.endsWith('abcdefghij')).toBe(false);
  });

  it('defaults mood, sound and crisis', () => {
    const r = parse('{"say":"x","action":"wave","mood":"furious","sound":"roar"}');
    expect(r).toEqual({ say: 'x', action: 'wave', mood: 'calm', sound: null, crisis: false, emoji: [] });
    expect(parse('{"say":"x","action":"wave","mood":"concerned","crisis":true}')?.crisis).toBe(true);
    expect(parse('{"say":"x","action":"wave","mood":"concerned","crisis":"yes"}')?.crisis).toBe(false);
  });
});

describe('validateLine', () => {
  it('rejects long lines and unknown moods, maps actions', () => {
    expect(validateLine({ say: 'ok line', action: 'wave', mood: 'happy' }, cat)).toEqual({ say: 'ok line', action: 'wave', mood: 'happy', emoji: [] });
    expect(validateLine({ say: 'w '.repeat(21), action: 'wave', mood: 'happy' }, cat)).toBeNull();
    expect(validateLine({ say: 'ok', action: 'wave', mood: 'nope' }, cat)).toBeNull();
    expect(validateLine({ say: 'ok', action: 'dance', mood: 'happy' }, cat)?.action).toBe(cat.actionFallback);
    expect(validateLine('x', cat)).toBeNull();
  });
});

describe('schemas', () => {
  it('schemaForCli(replySchema(cat)) requires every property and sound is ["string","null"]', () => {
    const s = schemaForCli(replySchema(cat));
    expect(s).not.toHaveProperty('$schema');
    expect(s).not.toHaveProperty('$id');
    expect(s).not.toHaveProperty('title');
    expect(s).not.toHaveProperty('description');
    const props = s.properties as Record<string, Record<string, unknown>>;
    expect([...(s.required as string[])].sort()).toEqual(Object.keys(props).sort());
    expect(props.sound.type).toEqual(['string', 'null']);
    expect(props.sound.enum).toEqual([...SOUNDS, null]);
    expect(props.action.enum).toEqual(cat.actions);
    expect(props.mood.enum).toEqual([...MOODS]);
    expect(s.additionalProperties).toBe(false);
    expect(JSON.stringify(s)).not.toMatch(/minItems|maxLength|minLength/);
  });

  it('batchSchema(cat) uses the species action list', () => {
    const b = schemaForCli(batchSchema(cat));
    const items = (b.properties as { lines: { items: { properties: Record<string, { enum: unknown }>; required: string[] } } }).lines.items;
    expect(items.properties.action.enum).toEqual(cat.actions);
    expect(items.required).toEqual(['say', 'action', 'mood', 'emoji']);
    expect(replySchema(cat)).toHaveProperty('$schema'); // the canonical one keeps it
  });
});

describe('reduced motion', () => {
  it('maps the travelling tricks to hearts', () => {
    for (const a of ['zoomies', 'fireworks', 'petrain', 'shake', 'confetti', 'backflip'] as const) {
      expect(REDUCED_MOTION_ACTION_MAP[a]).toBe('hearts');
      expect(mapActionForReducedMotion(a, true)).toBe('hearts');
      expect(mapActionForReducedMotion(a, false)).toBe(a);
    }
    expect(mapActionForReducedMotion('sit', true)).toBe('sit');
  });
});
