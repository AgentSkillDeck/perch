/**
 * Season lines (design/seasons/lines/<species>.json, embedded by scripts/gen-seasons.ts). Pure.
 *
 * Like the play lines, these are hand-written and never sent to the LLM batch: the shipped pool is the only source.
 * Each line belongs to one event's set (winter, festive, christmas, newyear, halloween, birthday) and one moment:
 * - greet: the first hello of an event day
 * - idle: an occasional aside while the pet sits around
 * - trick: said while doing the event's trick
 */
import type { Action, BodyMood, Mood } from '../behaviour/vocab.js';
import { MOOD_PREFERENCE } from '../behaviour/vocab.js';
import { checkLine, jaccard, opener, type StyleIssue } from '../line-style.js';
import { fillSlots, wordCount, KID_MAX_WORDS, type Slots } from '../lines.js';
import type { Rng } from '../state-machine.js';
import { SEASON_SETS, type SeasonSet } from './events.js';
import { SEASON_LINES } from './generated.js';

export const SEASON_TRIGGERS = ['greet', 'idle', 'trick'] as const;
export type SeasonTrigger = (typeof SEASON_TRIGGERS)[number];

/** The moments each set must cover, at least MIN_SEASON_LINES lines each. */
export const SET_TRIGGERS: Readonly<Record<SeasonSet, readonly SeasonTrigger[]>> = {
  winter: ['greet', 'idle', 'trick'],
  festive: ['greet', 'idle', 'trick'],
  christmas: ['greet', 'trick'],
  newyear: ['greet', 'trick'],
  halloween: ['greet', 'trick'],
  birthday: ['greet', 'trick'],
};
export const MIN_SEASON_LINES = 3;

export interface SeasonLine {
  id: string;
  set: SeasonSet;
  trigger: SeasonTrigger;
  mood: Mood;
  action: Action;
  say: string;
  emoji: string[];
}

export interface SeasonLineFile {
  species: string;
  version: number;
  lines: SeasonLine[];
}

/** The shipped season pool for a species (empty for an unknown id or a custom pack). */
export function seasonPool(species: string): SeasonLine[] {
  return SEASON_LINES[species]?.lines ?? [];
}

/**
 * Validator for one species file: every line passes checkLine (safety in kid and adult mode, word caps, the species'
 * actions, moods and emoji), ids, coverage per set and moment, no opener twice in a bucket, no near-duplicates.
 */
export function checkSeasonFile(file: SeasonLineFile, name: string): StyleIssue[] {
  const issues: StyleIssue[] = [];
  const bad = (where: string, problem: string) => issues.push({ where, problem });
  if (file.species !== name) bad(name, `species must be ${name}`);
  const ids = new Set<string>();
  const buckets = new Map<string, SeasonLine[]>();
  for (const [i, l] of (file.lines ?? []).entries()) {
    const where = `${name}#${l.id ?? i}`;
    if (ids.has(l.id)) bad(where, 'duplicate id');
    ids.add(l.id);
    if (!new RegExp(`^${name}-season-\\d{3}$`).test(l.id)) bad(where, `id must be ${name}-season-NNN`);
    if (!(SEASON_SETS as readonly string[]).includes(l.set)) bad(where, `unknown set ${l.set}`);
    if (!(SEASON_TRIGGERS as readonly string[]).includes(l.trigger)) bad(where, `unknown trigger ${l.trigger}`);
    issues.push(...checkLine({ where, say: l.say, speaker: name, bannedSpecies: [name], action: l.action, mood: l.mood, emoji: l.emoji ?? [], slotKeys: ['name'] }));
    const k = `${l.set}/${l.trigger}`;
    const list = buckets.get(k) ?? [];
    list.push(l);
    buckets.set(k, list);
  }
  for (const set of SEASON_SETS) {
    for (const t of SET_TRIGGERS[set]) {
      const n = buckets.get(`${set}/${t}`)?.length ?? 0;
      if (n < MIN_SEASON_LINES) bad(name, `${set}/${t}: ${n} lines (min ${MIN_SEASON_LINES})`);
    }
  }
  for (const [k, list] of buckets) {
    const seen = new Map<string, string>();
    for (const l of list) {
      const w = opener(l.say);
      if (seen.has(w)) bad(`${name}#${l.id}`, `${k}: opener "${w}" also starts ${seen.get(w)}`);
      else seen.set(w, l.id);
    }
  }
  const all = file.lines ?? [];
  for (let i = 0; i < all.length; i++) {
    for (let j = i + 1; j < all.length; j++) {
      if (jaccard(all[i].say, all[j].say) > 0.6) bad(`${name}#${all[j].id}`, `too close to ${all[i].id}`);
    }
  }
  return issues;
}

/** Across species files: no line is said word for word by two species. */
export function checkSeasonCorpus(files: readonly SeasonLineFile[]): StyleIssue[] {
  const issues: StyleIssue[] = [];
  const seen = new Map<string, string>();
  for (const f of files) {
    for (const l of f.lines ?? []) {
      const k = l.say.toLowerCase().replace(/[^\p{L}\p{N} ]/gu, '').replace(/\s+/g, ' ').trim();
      const prev = seen.get(k);
      if (prev) issues.push({ where: `${f.species}#${l.id}`, problem: `same words as ${prev}` });
      else seen.set(k, `${f.species}#${l.id}`);
    }
  }
  return issues;
}

export interface SeasonLineQuery {
  sets: readonly SeasonSet[];
  trigger: SeasonTrigger;
  bodyMood: BodyMood;
  kidMode: boolean;
}

/**
 * A line for the moment from any of the active sets: one not in `recent` while any is left (never the last one
 * said), preferring moods that fit the body mood, then a random pick. Returns a filled copy, or null when there is nothing to say.
 */
export function pickSeasonLine(pool: readonly SeasonLine[], q: SeasonLineQuery, recent: readonly string[], slots: Slots, rng: Rng): SeasonLine | null {
  const bucket = pool.filter((l) => l.trigger === q.trigger && q.sets.includes(l.set));
  // anything not said lately; when the whole bucket was said, anything but the last one
  const said = new Set(recent);
  let c = bucket.filter((l) => !said.has(l.id));
  if (c.length === 0) {
    const last = [...recent].reverse().find((id) => bucket.some((l) => l.id === id));
    c = bucket.filter((l) => l.id !== last);
  }
  if (q.kidMode) c = c.filter((l) => wordCount(l.say) <= KID_MAX_WORDS);
  if (c.length === 0) return null;
  const prefer = MOOD_PREFERENCE[q.bodyMood] ?? [];
  const fit = c.filter((l) => prefer.includes(l.mood));
  const set = fit.length ? fit : c;
  const chosen = set[Math.min(set.length - 1, Math.floor(rng() * set.length))];
  return { ...chosen, say: fillSlots(chosen.say, slots), emoji: [...chosen.emoji] };
}
