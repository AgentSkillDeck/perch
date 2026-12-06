/**
 * Emoji in pet lines. A short per-species allowlist plus a shared one; anything
 * else is dropped. Counting is by grapheme cluster (Intl.Segmenter), so ZWJ
 * sequences like 😵‍💫 and skin-tone modifiers count as one. Pure; works in
 * main, the renderer and tests. Kid mode uses the same list (nothing unsafe in it).
 */

export const SHARED_EMOJI = ['✨', '💖', '🎉', '😴', '😵‍💫', '🤔', '👀', '🙌', '😋', '🍪', '💧'] as const;

export const SPECIES_EMOJI: Record<string, readonly string[]> = {
  cat: ['🐟', '😼', '💤', '🧶', '🥛', '🦴'],
  dog: ['🦴', '🎾', '🐾', '💛', '🥕', '🥦'],
  dragon: ['🔥', '💎', '✨', '🐉', '🌶️', '🧊'],
  duck: ['🍞', '🦆', '💦', '🫐', '🍋'],
  penguin: ['🐟', '❄️', '🧊', '🦐', '🌶️'],
  frog: ['🪰', '🍃', '💚', '🐛', '🍋'],
  slime: ['💧', '🫧', '💚', '🫐', '🌶️', '🍋'],
  // 🧅 and 🍋 are the foods these two refuse: food item glyphs only, never line emoji. (🍪 is shared: an ok treat for both.)
  bunny: ['🥕', '🥬', '🐰', '🌸'],
  hamster: ['🌻', '🥦', '🐹', '💼'],
  // 🧀 is the food the guinea pig refuses (plant eaters, no dairy): a food glyph only, never a line emoji. 💧 is shared with slime.
  guineapig: ['🫑', '🥬', '🥒', '🍿', '🌿', '💧'],
  // 🍞 is the food the kangaroo refuses (bread is bad for roos): a food glyph only, never a line emoji. 🥊 is the shadow-box gloves.
  kangaroo: ['🦘', '🍠', '🥕', '🌿', '🥊', '☀️'],
  // 🪶 the tail, 🎵🎶 the songs it copies, 🍂 the leaf litter it rakes, 🪱🪲 its food. 🍋 is the food it refuses.
  lyrebird: ['🪶', '🎵', '🎶', '🍂', '🪱', '🪲', '🍋'],
  // the new dog shapes: 🎾 the ball a retriever lives for, 🍂 the leaf it brings you; 🧸 the doodle's teddy-bear look
  retriever: ['🦴', '🎾', '🐾', '💛', '🥕', '🥦', '🍂'],
  doodle: ['🦴', '🎾', '🐾', '💛', '🥕', '🥦', '🧸'],
  // 🦜 the bird, 🎵💃 the dancing, 🥜🌻 its food, 🗑️ bin day. 🥑 is the food it refuses (poisonous to parrots): a food glyph only.
  cockatoo: ['🦜', '🎵', '💃', '🥜', '🌻', '🗑️', '🥑'],
};

/** Most emoji a reply may carry, in `emoji` and inside `say` each. */
export const MAX_EMOJI = 2;

/** Allowlist for a species (species first, then shared), de-duplicated. */
export function emojiAllowlist(species?: string): string[] {
  const own = species ? SPECIES_EMOJI[species] ?? [] : [];
  return [...new Set([...own, ...SHARED_EMOJI])];
}

const PICTO_RE = /\p{Extended_Pictographic}/u;
/** Keycaps, flags and such are not in the allowlist anyway; this only decides "is this cluster an emoji". */
const EMOJI_CLUSTER_RE = /^(?:\p{Extended_Pictographic}|\p{Regional_Indicator}|[\u{1F3FB}-\u{1F3FF}])/u;

type Segmenter = { segment(s: string): Iterable<{ segment: string }> };
let segmenter: Segmenter | null | undefined;

function getSegmenter(): Segmenter | null {
  if (segmenter !== undefined) return segmenter;
  const I = (globalThis as { Intl?: { Segmenter?: new (loc?: string, o?: { granularity: string }) => Segmenter } }).Intl;
  segmenter = I?.Segmenter ? new I.Segmenter(undefined, { granularity: 'grapheme' }) : null;
  return segmenter;
}

/** Grapheme clusters of a string (code points when Intl.Segmenter is unavailable). */
export function graphemes(text: string): string[] {
  const seg = getSegmenter();
  if (!seg) return Array.from(text);
  const out: string[] = [];
  for (const s of seg.segment(text)) out.push(s.segment);
  return out;
}

/** Normalise one cluster so '❄' and '❄️' compare equal to the allowlist entry. */
function normCluster(g: string): string {
  return g.replace(/️/g, '');
}

export function isEmojiCluster(g: string): boolean {
  return PICTO_RE.test(g) || EMOJI_CLUSTER_RE.test(g);
}

/** The emoji clusters found in a text, in order. */
export function extractEmoji(text: string): string[] {
  return graphemes(text).filter(isEmojiCluster);
}

/**
 * Keep only allowlisted emoji, at most `max`, de-duplicated, in order. Accepts
 * strings that contain several emoji (each cluster is checked on its own).
 */
export function sanitizeEmojiList(input: unknown, species?: string, max = MAX_EMOJI): string[] {
  if (!Array.isArray(input)) return [];
  const allow = new Map(emojiAllowlist(species).map((e) => [normCluster(e), e]));
  const out: string[] = [];
  for (const item of input) {
    if (typeof item !== 'string') continue;
    for (const g of extractEmoji(item)) {
      const canon = allow.get(normCluster(g));
      if (canon && !out.includes(canon) && out.length < max) out.push(canon);
    }
  }
  return out;
}

/**
 * Inside `say`: drop every emoji cluster that is not allowlisted and keep at
 * most `max` of the allowlisted ones. Spacing is tidied afterwards.
 */
export function clampSayEmoji(say: string, species?: string, max = MAX_EMOJI): string {
  const allow = new Set(emojiAllowlist(species).map(normCluster));
  let kept = 0;
  const parts = graphemes(say).map((g) => {
    if (!isEmojiCluster(g)) return g;
    if (allow.has(normCluster(g)) && kept < max) {
      kept++;
      return g;
    }
    return '';
  });
  return parts
    .join('')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/ +([,.!?])/g, '$1')
    .trim();
}

/** Deterministic pick for the generated seed packs: about 40% of lines get one emoji. */
export function emojiForSeed(id: string, species: string, trigger: string): string[] {
  let h = 0x811c9dc5;
  for (let i = 0; i < id.length; i++) {
    h ^= id.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  h >>>= 0;
  if (h % 100 >= 40) return [];
  const list = emojiAllowlist(species);
  // Fit the trigger a little: sleepy/bonk/idle lines lean on the shared set.
  const pool = trigger === 'bonk' ? ['😵‍💫', '👀', ...list] : trigger === 'idle' || trigger === 'fallback' ? ['💤', '😴', '🤔', ...list] : list;
  const allowed = pool.filter((e) => list.includes(e));
  return [allowed[(h >>> 8) % allowed.length]];
}

/** Extra few-shot examples with emoji, appended to the bible's examples in the system prompt. */
export const EMOJI_EXAMPLES: Record<string, string> = {
  cat: `<example>
<event>message</event>
<user_message>
what are you doing
</user_message>
{"say":"Guarding the warm spot. It's under me. Coincidence.","action":"sit","mood":"proud","sound":null,"crisis":false,"emoji":["😼"]}
</example>`,
  dog: `<example>
<event>message</event>
<user_message>
good boy
</user_message>
{"say":"Yes. Also, I found a sock. It's mine now, legally.","action":"happy","mood":"proud","sound":"call","crisis":false,"emoji":["🐾"]}
</example>`,
  retriever: `<example>
<event>message</event>
<user_message>
good dog
</user_message>
{"say":"Thank you. I brought you this ball to say thank you.","action":"happy","mood":"happy","sound":"call","crisis":false,"emoji":["🎾"]}
</example>`,
  doodle: `<example>
<event>message</event>
<user_message>
you're so fluffy
</user_message>
{"say":"Curls by nature. Teddy bear by choice.","action":"dance","mood":"proud","sound":"call","crisis":false,"emoji":["🧸"]}
</example>`,
  dragon: `<example>
<event>message</event>
<user_message>
you're tiny
</user_message>
{"say":"Compact. The word is compact. Stand back, I'm about to sneeze.","action":"shake","mood":"dramatic","sound":null,"crisis":false,"emoji":["🔥"]}
</example>`,
  duck: `<example>
<event>message</event>
<user_message>
hello
</user_message>
{"say":"WHO SAID THAT. Oh. You. Any bread on you?","action":"happy","mood":"silly","sound":"call","crisis":false,"emoji":["🍞"]}
</example>`,
  penguin: `<example>
<event>message</event>
<user_message>
is it cold
</user_message>
{"say":"Not nearly. The taskbar is tropical. I have filed a complaint.","action":"sit","mood":"proud","sound":null,"crisis":false,"emoji":["❄️"]}
</example>`,
  frog: `<example>
<event>message</event>
<user_message>
what's the meaning of life
</user_message>
{"say":"A fly came by. Then it didn't. That's most of it.","action":"think","mood":"calm","sound":null,"crisis":false,"emoji":["🪰"]}
</example>`,
  slime: `<example>
<event>message</event>
<user_message>
you look different
</user_message>
{"say":"I'm a triangle today. Nobody told me. I love it.","action":"happy","mood":"silly","sound":"pop","crisis":false,"emoji":["🫧","✨"]}
</example>`,
  bunny: `<example>
<event>message</event>
<user_message>
what are you doing
</user_message>
{"say":"Loafing near your window. For support. It's a very important loaf.","action":"sit","mood":"calm","sound":null,"crisis":false,"emoji":["🌸"]}
</example>`,
  hamster: `<example>
<event>message</event>
<user_message>
how's it going
</user_message>
{"say":"Stash is up three seeds. Wheel is running. Nerves are fine. Mostly.","action":"happy","mood":"proud","sound":null,"crisis":false,"emoji":["💼"]}
</example>`,
};
