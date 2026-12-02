/**
 * The hand-written line style checks shared by pair banter (design/multi-pet/lines) and play lines
 * (design/attention/lines). Pure. The seed-line voice (design/prompts/seed-lines) is short, species-true and varied;
 * these checks catch the mechanical tells the old banter had and anything the safety filter would strip or block.
 */
import { MOODS, type Mood } from './behaviour/vocab.js';
import { emojiAllowlist } from './emoji.js';
import { fillSlots, wordCount, type Slots } from './lines.js';
import { clampOutput, filterOutput } from './safety.js';
import { getBible, getSpecies } from './species/index.js';

/** Stock cadences the rewrite removed. A line containing one fails. */
export const BANNED_CADENCES: readonly RegExp[] = [
  /,\s*though[.!?]*$/i,
  /\banyway\b/i,
  /^noted\b/i,
  /\blogged as\b/i,
  /^\.\.\.|^…/,
];

/** The longest default names (social.json defaultNames, species defaults) plus a two-word user name. */
export const LONG_TEST_NAMES = ['Barnaby', 'Winston', 'Juniper', 'Mister Pickles'] as const;

/** Kid mode caps a line at this many words (safety.ts). */
export const KID_WORDS = 16;
/** A template with a name slot stays at or under this, so a two-word name can't break the kid cap. */
export const SLOT_TEMPLATE_WORDS = 13;

export interface StyleIssue {
  where: string;
  problem: string;
}

/** Union of the given species' Banned lists (annotation stripped). */
export function bannedFor(species: readonly string[]): string[] {
  const out = new Set<string>();
  for (const s of species) for (const b of getBible(s)?.bannedMatch ?? []) out.add(b);
  return [...out];
}

export interface CheckLineInput {
  where: string;
  say: string;
  speaker: string;
  /** species whose Banned lists apply (the speaker's, plus the listener's for banter) */
  bannedSpecies: readonly string[];
  action?: string;
  mood?: string;
  emoji?: unknown;
  /** slots the runtime fills for this line */
  slotKeys?: readonly string[];
}

/**
 * Every check one line must pass: the template and every filled variant pass filterOutput in kid and adult mode,
 * clampOutput leaves the text unchanged, the word caps hold, the action is the speaker's, the mood is known, the
 * emoji are allowlisted (at most 2), and no stock cadence appears.
 */
export function checkLine(i: CheckLineInput): StyleIssue[] {
  const issues: StyleIssue[] = [];
  const bad = (problem: string) => issues.push({ where: i.where, problem });
  const sp = getSpecies(i.speaker);
  if (!sp) {
    bad(`unknown species ${i.speaker}`);
    return issues;
  }
  if (typeof i.say !== 'string' || !i.say.trim()) {
    bad('empty say');
    return issues;
  }
  const bannedMatch = bannedFor(i.bannedSpecies);
  const hasSlot = /\{[a-z_]+\}/i.test(i.say);
  for (const m of i.say.matchAll(/\{([a-z_]+)\}/gi)) {
    if (!(i.slotKeys ?? []).includes(m[1])) bad(`unknown slot {${m[1]}}`);
  }
  const words = wordCount(i.say);
  if (words > KID_WORDS) bad(`${words} words (max ${KID_WORDS})`);
  if (hasSlot && words > SLOT_TEMPLATE_WORDS) bad(`${words} words with a name slot (max ${SLOT_TEMPLATE_WORDS})`);
  if (clampOutput(i.say, { species: i.speaker }) !== i.say) bad(`clampOutput changes it: "${clampOutput(i.say, { species: i.speaker })}"`);
  for (const re of BANNED_CADENCES) if (re.test(i.say.trim())) bad(`stock cadence ${re}`);
  const variants = hasSlot ? LONG_TEST_NAMES.map((n) => fillSlots(i.say, slotsWith(n))) : [i.say];
  for (const text of variants) {
    for (const kidMode of [true, false]) {
      const r = filterOutput(text, { kidMode, bannedMatch, species: i.speaker });
      if (!r.ok) bad(`filterOutput(kid=${kidMode}) blocks "${text}": ${r.reason}`);
    }
    if (wordCount(text) > KID_WORDS) bad(`filled "${text}" is over ${KID_WORDS} words`);
  }
  if (i.action !== undefined && !(sp.actions as readonly string[]).includes(i.action)) bad(`action ${i.action} is not in ${i.speaker}'s actions`);
  if (i.mood !== undefined && !(MOODS as readonly string[]).includes(i.mood)) bad(`mood ${i.mood} is not a MOOD`);
  if (i.emoji !== undefined) {
    if (!Array.isArray(i.emoji)) bad('emoji must be an array');
    else {
      if (i.emoji.length > 2) bad('more than 2 emoji');
      const allow = emojiAllowlist(i.speaker);
      for (const e of i.emoji) if (!allow.includes(e as string)) bad(`emoji ${String(e)} is not allowlisted for ${i.speaker}`);
    }
  }
  return issues;
}

function slotsWith(name: string): Slots {
  return { name, other: name, tap_count: 3, time_of_day: 'afternoon' };
}

/** First word, lower-cased, letters only: the "opener" the variety checks count. */
export function opener(say: string): string {
  const w = say.trim().split(/\s+/)[0] ?? '';
  return w.toLowerCase().replace(/[^\p{L}\p{N}']/gu, '');
}

/** Word-set Jaccard similarity (slots and punctuation ignored). */
export function jaccard(a: string, b: string): number {
  const set = (s: string) => new Set(s.toLowerCase().replace(/\{[a-z_]+\}/g, ' ').replace(/[^\p{L}\p{N}' ]/gu, ' ').split(/\s+/).filter(Boolean));
  const A = set(a);
  const B = set(b);
  if (A.size === 0 && B.size === 0) return 1;
  let inter = 0;
  for (const w of A) if (B.has(w)) inter++;
  return inter / (A.size + B.size - inter);
}

export function isMoodId(x: unknown): x is Mood {
  return typeof x === 'string' && (MOODS as readonly string[]).includes(x);
}
