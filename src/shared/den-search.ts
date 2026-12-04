/**
 * The Den's search (src/renderer/settings/main.ts): which rows a query finds. Pure, so it can be tested.
 *
 * A row matches when every word of the query starts a word in the row (so "hat" finds hats, not "what" or "that"),
 * or the query appears as a phrase, or one of its synonyms does. A synonym is a phrase: all its words must start
 * words in the row, so "launch at login" does not find every row with a word starting "at".
 */

/** Other words people type for the same thing: each is a list of phrases the query also finds. */
export const SEARCH_SYNONYMS: Readonly<Record<string, readonly string[]>> = {
  delete: ['send home', 'remove'],
  remove: ['send home'],
  hotkey: ['shortcut'],
  keyboard: ['shortcut'],
  donate: ['ko-fi', 'support', 'coffee'],
  donation: ['ko-fi', 'support', 'coffee'],
  tip: ['ko-fi', 'support'],
  coffee: ['ko-fi'],
  christmas: ['seasonal events'],
  xmas: ['seasonal events'],
  halloween: ['seasonal events'],
  birthday: ['seasonal events'],
  holiday: ['seasonal events'],
  color: ['colour'],
  colors: ['colour'],
  favorite: ['favourite'],
  behavior: ['behaviour', 'personality'],
  mute: ['sounds', 'quiet'],
  silent: ['quiet', 'sounds'],
  dnd: ['quiet'],
  bug: ['report'],
  feedback: ['report'],
  login: ['launch at login'],
  startup: ['launch at login'],
  kids: ['kid'],
  child: ['children', 'kid'],
  bigger: ['size'],
  smaller: ['size'],
  died: ['no longer with us', 'memorial'],
  dead: ['no longer with us', 'memorial'],
  deceased: ['no longer with us', 'memorial'],
  rip: ['no longer with us', 'memorial'],
};

function words(text: string): string[] {
  return text.split(/[^a-z0-9À-ɏ-]+/).filter(Boolean);
}

/** `text` is the row's keywords, label and help, lower-cased; `query` is trimmed and lower-cased. */
export function rowMatches(text: string, query: string): boolean {
  if (!query) return true;
  const ws = words(text);
  const startsAWord = (q: string) => ws.some((w) => w.startsWith(q) || w.split('-').some((part) => part.startsWith(q)));
  const phrase = (p: string) => {
    const qs = p.split(/\s+/).filter(Boolean);
    return qs.length > 0 && qs.every(startsAWord);
  };
  if (phrase(query)) return true;
  if (query.length > 3 && text.includes(query)) return true;
  return (SEARCH_SYNONYMS[query] ?? []).some(phrase);
}
