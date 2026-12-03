/**
 * The Supporters credits list (resources/supporters.json, shipped with each release). Names only, never amounts,
 * and only people who said yes on Ko-fi. Pure: the Den parses the bundled file through here and renders names as
 * plain text.
 *
 * The file is a JSON array. Each entry is a name string, or `{ "name": "…" }`.
 */

export const SUPPORTER_NAME_MAX = 40;
export const SUPPORTERS_MAX = 2000;

/** One display name: trimmed, single-spaced, no control or invisible characters, at most 40 characters. */
export function cleanSupporterName(v: unknown): string {
  if (typeof v !== 'string') return '';
  return [...v.normalize('NFKC').replace(/\s+/g, ' ').replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, '').trim()]
    .slice(0, SUPPORTER_NAME_MAX)
    .join('')
    .trim();
}

/** Untrusted file contents to a list of names, in file order, duplicates dropped. Junk gives []. */
export function parseSupporters(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (out.length >= SUPPORTERS_MAX) break;
    const name = cleanSupporterName(typeof item === 'object' && item !== null ? (item as Record<string, unknown>).name : item);
    const key = name.toLocaleLowerCase();
    if (!name || seen.has(key)) continue;
    seen.add(key);
    out.push(name);
  }
  return out;
}

export const SUPPORTERS_EMPTY = 'Be the first name here.';
