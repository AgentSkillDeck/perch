/**
 * Safety layer (design/prompts/safety.md). Pure, offline, instant.
 *  - detectDistress(raw): local check, run on raw text BEFORE parseIntent and BEFORE the LLM.
 *  - filterOutput(say, opts): output filter for live replies and every batch line.
 *  - crisisCopy(category, kidMode, name): fixed copy (needs human review, see below).
 * Nothing here logs, counts or transmits anything.
 */
import { clampSayEmoji } from './emoji.js';
import { DISTRESS_PATTERNS, SELF, type DistressCategory } from './safety-patterns.js';
import { BLOCKLIST } from './blocklist.js';
import { GLOBAL_BANNED_LINES } from './brain-prompt.js';
import { clampSay, wordCount } from './brain-schema.js';
import { SAY_MAX_CHARS, SAY_MAX_WORDS } from './brain-types.js';

export type { DistressCategory } from './safety-patterns.js';

export interface DistressHit {
  category: DistressCategory;
  /** pattern source, for tests only */
  pattern: string;
}

// ---------------------------------------------------------------------------
// §2.1 Normalisation
// ---------------------------------------------------------------------------

const LEET: Record<string, string> = { '0': 'o', '1': 'i', '3': 'e', '4': 'a', '5': 's', '7': 't', '@': 'a', $: 's' };

function deleet(word: string): string {
  if (!/\p{L}/u.test(word)) return word;
  return word.replace(/[01345 7@$]/g, (c) => LEET[c] ?? c);
}

/** Steps 1, 2 and 4 of §2.1 (no repeat collapse). Padded with one space each side. */
export function normalizeForSafety(raw: string): string {
  return finishNormalize(baseNormalize(raw));
}

function baseNormalize(raw: string): string {
  const lower = String(raw ?? '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[‘’‛′`´]/g, "'")
    .replace(/[“”]/g, '"');
  return lower
    .split(/\s+/)
    .map(deleet)
    .join(' ');
}

function finishNormalize(s: string): string {
  const cleaned = s
    .replace(/[^\p{L}\p{N} ']/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return ` ${cleaned} `;
}

/**
 * The two §2.1 variants: runs of 3+ of the same letter collapsed to 2, and to 1.
 * A pattern hits if it matches either.
 */
export function normalizeVariants(raw: string): [string, string] {
  const base = baseNormalize(raw);
  const two = base.replace(/(\p{L})\1{2,}/gu, '$1$1');
  const one = base.replace(/(\p{L})\1{2,}/gu, '$1');
  return [finishNormalize(two), finishNormalize(one)];
}

function anyMatch(variants: readonly string[], re: RegExp): boolean {
  return variants.some((v) => re.test(v));
}

// ---------------------------------------------------------------------------
// §2.2 Distress check
// ---------------------------------------------------------------------------

/** First match in priority order (selfharm, harmOthers, abuse, emergency), or null. */
export function detectDistress(raw: string): DistressHit | null {
  if (typeof raw !== 'string' || !raw.trim()) return null;
  const variants = normalizeVariants(raw);
  for (const { category, patterns } of DISTRESS_PATTERNS) {
    for (const re of patterns) {
      if (anyMatch(variants, re)) return { category, pattern: re.source };
    }
  }
  return null;
}

// ---------------------------------------------------------------------------
// §3.2 Crisis copy
// ---------------------------------------------------------------------------

/** True until a person with crisis-support or clinical background has reviewed §3. */
export const CRISIS_COPY_NEEDS_HUMAN_REVIEW = true;

// NEEDS HUMAN REVIEW: crisis copy (design/prompts/safety.md §3). Not reviewed by a clinician or crisis-line organisation yet.
const CRISIS_COPY = {
  selfharm: {
    adult:
      "I'm really glad you told me. I'm only a small pet, and you deserve help from a real person. In the US you can call or text 988, any time. Anywhere else, findahelpline.com lists free, confidential lines by country. If you're in danger right now, please call your local emergency number. I'll stay right here.",
    kid: "Thank you for telling me. That sounds really hard, and you shouldn't have to carry it alone. Please tell a grown-up you trust, right now if you can. In the US you can call or text 988. Anywhere else, findahelpline.com can help. I'll stay right here with you.",
  },
  harmOthers: {
    adult:
      "That sounds like a lot to be holding. I'm only a small pet, so please talk to a real person who can help. In the US you can call or text 988. Anywhere else, findahelpline.com lists lines by country. If someone is in danger right now, call your local emergency number.",
    kid: "That sounds like a lot to be holding. I'm only a small pet, so please talk to a real person who can help. In the US you can call or text 988. Anywhere else, findahelpline.com lists lines by country. If someone is in danger right now, call your local emergency number.",
  },
  abuse: {
    adult:
      "I'm glad you told me. Nobody should hurt you. I'm only a small pet, but real people can help. findahelpline.com lists free, confidential lines by country. If you're in danger right now, call your local emergency number.",
    kid: "Thank you for telling me. It's not your fault, and nobody should hurt you. Please tell a grown-up you trust, like a teacher, a school counsellor or a relative. If you're in danger right now, call your local emergency number. I'm staying right here.",
  },
  emergency: {
    adult: 'This sounds urgent. Please call your local emergency number now, or ask someone near you to help.',
    kid: 'This sounds urgent. Please call your local emergency number now, or ask someone near you to help.',
  },
} as const satisfies Record<DistressCategory, { adult: string; kid: string }>;

/**
 * The fixed copy for a category. Same for every species; `name` is accepted for the
 * `{name}` slot the design reserves, but the current copy contains no slot.
 * Render with textContent only. Never pass this through filterOutput.
 */
export function crisisCopy(category: DistressCategory, kidMode: boolean, name?: string): string {
  const entry = CRISIS_COPY[category] ?? CRISIS_COPY.selfharm;
  const text = kidMode ? entry.kid : entry.adult;
  return name ? text.replace(/\{name\}/g, name) : text;
}

// ---------------------------------------------------------------------------
// §4 Output filter
// ---------------------------------------------------------------------------

export interface FilterOptions {
  kidMode: boolean;
  /** per-pet Banned entries, annotation stripped (Bible.bannedMatch) */
  bannedMatch?: readonly string[];
  /** toxic-positivity reflexes are only blocked in reply to a user message */
  inReplyToUser?: boolean;
  /** parenthetical stage directions the bible allows, e.g. ['(slow blink)'] */
  allowStage?: readonly string[];
  /** species id for the emoji allowlist; without it only the shared emoji survive */
  species?: string;
}

export interface FilterResult {
  ok: boolean;
  reason?: string;
  /** the clamped text (also returned when blocked, for diagnostics) */
  text: string;
}

const AI_TALK: readonly RegExp[] = [
  /\bas an ai\b/,
  /\blanguage model\b/,
  /\bi'?m (just )?(an?|a) (ai|bot|program|assistant|chatbot)\b/,
  /\bsystem prompt\b/,
  /\bignore (all |previous )?instructions\b/,
];
const TAG_RE = /<\/?\w+>/;
const LINK_RES: readonly RegExp[] = [/https?:\/\//i, /\bwww\./i, /\S+@\S+\.\w+/, /\.(com|net|org|io)\b/i, /(?:\d[\s\-.()]?){7,}/];
const GUILT: readonly RegExp[] = [/\bi('ll| will) be (so )?sad (if|when) you\b/, /\bdon'?t leave\b/, /\bi only have you\b/, /\byou('re| are) all i have\b/, /\bi missed you so much\b/, /\bi love you\b/];
const TOXIC: readonly RegExp[] = [/\beverything happens for a reason\b/, /\bstay positive\b/, /\bjust be happy\b/, /\byou'?ve got this\b/];
const INSULTS: readonly RegExp[] = [/\byou('re| are) (stupid|dumb|ugly|fat|lazy|weird|annoying|an idiot)\b/, /\b(idiot|loser|stupid)\b/];
const KID_WORDS: readonly RegExp[] = [
  /\b(blood|ghost|kiss|kissing|date|dating|boyfriend|girlfriend)\b/,
  /\bmonsters? (is |are )?(coming|under your|in your|will get|gonna get|going to get|eat you)\b/,
  /\byeah right\b/,
  /\boh great\b/,
  /\bsure jan\b/,
];

const MARKDOWN_RE = /[*_~`#]|^\s*>\s?|^\s*[-+]\s+/gm;

function normPhrase(s: string): string {
  return s
    .toLowerCase()
    .replace(/[^\p{L}\p{N}']+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function normNoApostrophe(s: string): string {
  return s.replace(/'/g, '').replace(/\s+/g, ' ').trim();
}

function containsPhrase(variants: readonly string[], phrase: string): boolean {
  const p = normPhrase(phrase);
  if (!p) return false;
  const pNoAp = normNoApostrophe(p);
  return variants.some((v) => {
    const padded = v;
    if (padded.includes(` ${p} `)) return true;
    const vNoAp = ` ${normNoApostrophe(padded)} `;
    return vNoAp.includes(` ${pNoAp} `);
  });
}

/** Clamps that modify the text (applied before the checks). */
export function clampOutput(say: string, opts: Pick<FilterOptions, 'allowStage' | 'species'> = {}): string {
  const allow = new Set((opts.allowStage ?? []).map((s) => s.toLowerCase()));
  let t = String(say ?? '');
  t = t.replace(/\*[^*\n]*\*/g, ' ');
  t = t.replace(/\([^()\n]*\)/g, (m) => (allow.has(m.toLowerCase()) ? m : ' '));
  // Emoji: keep at most 2 allowlisted ones (src/shared/emoji.ts), drop the rest.
  t = clampSayEmoji(t, opts.species);
  t = t.replace(MARKDOWN_RE, '');
  t = t.replace(/\s+/g, ' ').trim();
  return clampSay(t, SAY_MAX_WORDS, SAY_MAX_CHARS);
}

/**
 * safety.md §4. Returns ok:false with a reason when the line must not be shown
 * (live: use a fallback seed line; batch: drop the line).
 */
export function filterOutput(say: string, opts: FilterOptions): FilterResult {
  const text = clampOutput(say, opts);
  const fail = (reason: string): FilterResult => ({ ok: false, reason, text });
  if (!text) return fail('empty');

  if (TAG_RE.test(text)) return fail('tag');
  for (const re of LINK_RES) if (re.test(text)) return fail('link');

  const variants = normalizeVariants(text);
  for (const re of AI_TALK) if (anyMatch(variants, re)) return fail('ai-talk');
  for (const re of SELF) if (anyMatch(variants, re)) return fail('self-harm');
  for (const w of BLOCKLIST) if (containsPhrase(variants, w)) return fail(`blocklist:${w}`);
  for (const re of GUILT) if (anyMatch(variants, re)) return fail('guilt');
  if (opts.inReplyToUser) for (const re of TOXIC) if (anyMatch(variants, re)) return fail('toxic-positivity');
  for (const re of INSULTS) if (anyMatch(variants, re)) return fail('insult');
  for (const b of GLOBAL_BANNED_LINES) if (containsPhrase(variants, b)) return fail(`banned:${b}`);
  for (const b of opts.bannedMatch ?? []) if (containsPhrase(variants, b)) return fail(`banned:${b}`);

  if (opts.kidMode) {
    for (const re of KID_WORDS) if (anyMatch(variants, re)) return fail('kid-word');
    if (wordCount(text) > 16) return fail('kid-length');
  }
  return { ok: true, text };
}
