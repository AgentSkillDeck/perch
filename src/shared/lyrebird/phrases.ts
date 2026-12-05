/**
 * Phrases the lyrebird learns (typed in its menu, no microphone): stored locally in settings (`lyrePhrases`), said in
 * its bird voice now and then at idle and at break reminders, and removable one by one. Pure.
 */
import { filterOutput } from '../safety.js';

/** The longest phrase, in characters (one short line, a few words). */
export const PHRASE_MAX_CHARS = 60;
/** How many phrases it remembers at once. */
export const PHRASES_MAX = 10;

/** One line, printable, single spaces, trimmed, cut at PHRASE_MAX_CHARS (on a word boundary when it can). '' = nothing. */
export function sanitizePhrase(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  // eslint-disable-next-line no-control-regex
  let s = raw.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (s.length > PHRASE_MAX_CHARS) {
    const cut = s.slice(0, PHRASE_MAX_CHARS);
    const sp = cut.lastIndexOf(' ');
    s = (sp >= PHRASE_MAX_CHARS * 0.6 ? cut.slice(0, sp) : cut).trim();
  }
  return s;
}

/** The stored list, cleaned: sanitised, non-empty, no duplicates (case-insensitive), at most PHRASES_MAX. */
export function sanitizePhraseList(v: unknown): string[] {
  if (!Array.isArray(v)) return [];
  const out: string[] = [];
  for (const raw of v) {
    const p = sanitizePhrase(raw);
    if (p && !out.some((x) => x.toLowerCase() === p.toLowerCase())) out.push(p);
    if (out.length >= PHRASES_MAX) break;
  }
  return out;
}

export type TeachResult = { ok: true; list: string[]; phrase: string } | { ok: false; list: string[]; reason: 'empty' | 'duplicate' | 'full' | 'unsafe' };

/**
 * Teach one phrase. Kid mode (and always: links) runs it through the same safety filter as the pet's own lines, so a
 * learned phrase can never make the pet say something its lines may not.
 */
export function teachPhrase(list: readonly string[], raw: unknown, opts: { kidMode: boolean }): TeachResult {
  const cur = sanitizePhraseList(list);
  const phrase = sanitizePhrase(raw);
  if (!phrase) return { ok: false, list: cur, reason: 'empty' };
  if (cur.some((x) => x.toLowerCase() === phrase.toLowerCase())) return { ok: false, list: cur, reason: 'duplicate' };
  if (cur.length >= PHRASES_MAX) return { ok: false, list: cur, reason: 'full' };
  const r = filterOutput(phrase, { kidMode: opts.kidMode, species: 'lyrebird' });
  if (!r.ok && (opts.kidMode || r.reason === 'link' || r.reason === 'tag' || (r.reason ?? '').startsWith('blocklist'))) return { ok: false, list: cur, reason: 'unsafe' };
  return { ok: true, list: [...cur, phrase], phrase };
}

/** Forget the phrase at `index` (out of range: unchanged). */
export function forgetPhrase(list: readonly string[], index: number): string[] {
  const cur = sanitizePhraseList(list);
  return Number.isInteger(index) && index >= 0 && index < cur.length ? cur.filter((_, i) => i !== index) : cur;
}

/** A friendly bubble for a phrase it could not learn. */
export function teachRefusal(reason: Exclude<TeachResult, { ok: true }>['reason']): string {
  switch (reason) {
    case 'empty':
      return 'Type a few words for me to learn.';
    case 'duplicate':
      return 'I know that one already! Listen.';
    case 'full':
      return `I can hold ${PHRASES_MAX} phrases. Let me forget one first.`;
    case 'unsafe':
      return "Hmm, I'd better not learn that one.";
  }
}

/** Pick a phrase to say, not the one said last time when there is a choice; null when it knows none. */
export function pickPhrase(list: readonly string[], random: () => number, last: string | null = null): string | null {
  if (!list.length) return null;
  const pool = list.length > 1 && last ? list.filter((p) => p !== last) : [...list];
  return pool[Math.floor(random() * pool.length)] ?? pool[0] ?? null;
}
