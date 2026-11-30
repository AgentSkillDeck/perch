import { describe, it, expect } from 'vitest';
import { clampSayEmoji, emojiAllowlist, emojiForSeed, extractEmoji, graphemes, sanitizeEmojiList, SHARED_EMOJI, SPECIES_EMOJI } from '../src/shared/emoji.js';
import { batchSchema, replySchema, schemaForCli, validateLine, validateReply } from '../src/shared/brain-schema.js';
import { filterOutput } from '../src/shared/safety.js';
import { renderSystemPrompt } from '../src/shared/brain-prompt.js';
import { getSpecies, getSeedLines, SPECIES_IDS } from '../src/shared/species/index.js';

const cat = getSpecies('cat')!;

describe('emoji parsing', () => {
  it('counts grapheme clusters, not code units (ZWJ and skin tones)', () => {
    expect(graphemes('😵‍💫')).toHaveLength(1);
    expect(graphemes('👍🏽a')).toHaveLength(2);
    expect(extractEmoji('hi 😵‍💫 there 👍🏽!')).toEqual(['😵‍💫', '👍🏽']);
    expect(extractEmoji('plain text, no emoji.')).toEqual([]);
  });

  it('keeps only allowlisted emoji, at most 2, de-duplicated', () => {
    expect(sanitizeEmojiList(['🐟', '🚀', '😼'], 'cat')).toEqual(['🐟', '😼']);
    expect(sanitizeEmojiList(['🐟', '😼', '💤'], 'cat')).toEqual(['🐟', '😼']);
    expect(sanitizeEmojiList(['👍🏽', '🔫', 'text'], 'cat')).toEqual([]);
    expect(sanitizeEmojiList(['😵‍💫'], 'dog')).toEqual(['😵‍💫']);
    expect(sanitizeEmojiList(['✨', '✨'], 'frog')).toEqual(['✨']);
    expect(sanitizeEmojiList(['🐟🐟😼'], 'cat')).toEqual(['🐟', '😼']);
    expect(sanitizeEmojiList('🐟', 'cat')).toEqual([]);
    expect(sanitizeEmojiList(['❄'], 'penguin')).toEqual(['❄️']);
  });

  it('species allowlists only contain the species list plus the shared list', () => {
    for (const id of SPECIES_IDS) {
      const list = emojiAllowlist(id);
      for (const e of list) expect([...SPECIES_EMOJI[id], ...SHARED_EMOJI]).toContain(e);
      expect(list.length).toBe(new Set(list).size);
    }
    expect(emojiAllowlist()).toEqual([...SHARED_EMOJI]);
  });

  it('clamps emoji inside say: drops non-allowlisted, keeps at most 2', () => {
    expect(clampSayEmoji('Fish 🐟 is life 🚀 ok 😼 yes 💤', 'cat')).toBe('Fish 🐟 is life ok 😼 yes');
    expect(clampSayEmoji('no emoji here', 'cat')).toBe('no emoji here');
    expect(clampSayEmoji('dizzy 😵‍💫 now', 'dog')).toBe('dizzy 😵‍💫 now');
    expect(clampSayEmoji('👍🏽 nice', 'dog')).toBe('nice');
  });
});

describe('emoji in schema and validation', () => {
  it('reply and batch schemas require emoji with the species enum (strict-mode compatible)', () => {
    const s = schemaForCli(replySchema(cat)) as { required: string[]; properties: Record<string, { items?: { enum: string[] } }> };
    expect(s.required).toContain('emoji');
    expect(s.properties.emoji.items!.enum).toEqual(emojiAllowlist('cat'));
    const b = batchSchema(getSpecies('dog')!) as { properties: { lines: { items: { required: string[]; properties: Record<string, { items?: { enum: string[] } }> } } } };
    expect(b.properties.lines.items.required).toContain('emoji');
    expect(b.properties.lines.items.properties.emoji.items!.enum).toContain('🦴');
    expect(JSON.stringify(s)).not.toContain('minItems');
  });

  it('validateReply sanitises emoji and say', () => {
    const r = validateReply({ say: 'Fish 🐟 please 🚀 now', action: 'sit', mood: 'proud', sound: null, crisis: false, emoji: ['🐟', '🚀', '😼', '💤'] }, cat)!;
    expect(r.emoji).toEqual(['🐟', '😼']);
    expect(r.say).toBe('Fish 🐟 please now');
    const none = validateReply({ say: 'hi', action: 'sit', mood: 'proud', sound: null, crisis: false }, cat)!;
    expect(none.emoji).toEqual([]);
    const l = validateLine({ say: 'ok 😼', action: 'sit', mood: 'calm', emoji: ['😵‍💫'] }, cat)!;
    expect(l.emoji).toEqual(['😵‍💫']);
  });

  it('filterOutput keeps allowlisted emoji in say and drops the rest', () => {
    const f = filterOutput('Loaf time 😼 🚀', { kidMode: true, species: 'cat' });
    expect(f.ok).toBe(true);
    expect(f.text).toBe('Loaf time 😼');
    const g = filterOutput('Loaf time 🐟', { kidMode: true });
    expect(g.text).toBe('Loaf time');
  });

  it('system prompt lists the allowlist and includes an emoji example', () => {
    const s = renderSystemPrompt(cat, { kidMode: false });
    expect(s).toContain(emojiAllowlist('cat').join(' '));
    expect(s).toContain('"emoji":["😼"]');
    expect(s.endsWith('"emoji": array of 0 to 2 strings}')).toBe(true);
  });

  it('about 40% of seed lines carry one allowlisted emoji', () => {
    for (const id of SPECIES_IDS) {
      const lines = getSeedLines(id);
      const withEmoji = lines.filter((l) => l.emoji.length > 0);
      const ratio = withEmoji.length / lines.length;
      expect(ratio, id).toBeGreaterThan(0.25);
      expect(ratio, id).toBeLessThan(0.55);
      for (const l of withEmoji) {
        expect(l.emoji.length).toBe(1);
        expect(emojiAllowlist(id), `${l.id}`).toContain(l.emoji[0]);
      }
    }
    expect(emojiForSeed('cat-01', 'cat', 'tap')).toEqual(emojiForSeed('cat-01', 'cat', 'tap'));
  });
});
