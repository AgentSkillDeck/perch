/**
 * Play lines: the attention ladder, games and refresh moments (design/attention/SPEC.md §4). Pure.
 *
 * These triggers are deliberately NOT in vocab.TRIGGERS, so the LLM batch refill never spends calls on them. The
 * shipped pool (design/attention/lines/<species>.json, embedded by scripts/gen-social.ts) is the only source.
 */
import type { Action, BodyMood, Mood } from '../behaviour/vocab.js';
import { MOOD_PREFERENCE } from '../behaviour/vocab.js';
import { checkLine, jaccard, opener, type StyleIssue } from '../line-style.js';
import { fillSlots, wordCount, KID_MAX_WORDS, type Slots } from '../lines.js';
import type { Rng } from '../state-machine.js';
import { PLAY_LINES } from './generated.js';

/** The shipped play pool for a species (empty for an unknown id). */
export function playPool(species: string): PlayLine[] {
  return PLAY_LINES[species]?.lines ?? [];
}

export const PLAY_TRIGGERS = [
  'ladder1', 'ladder2', 'ladder3', 'ladder4', 'ladder5', 'ladder6',
  'delighted', 'sulk', 'forgive',
  'fetchDone', 'laserDone', 'tugWin', 'tugLose', 'hideFound', 'hideTimeout',
  'refreshStretch', 'refreshBreathe', 'refreshPlay', 'refreshWater', 'refreshAccept', 'refreshDecline',
  'playApart',
] as const;
export type PlayTrigger = (typeof PLAY_TRIGGERS)[number];

/** Triggers only some species use. */
export const PLAY_TRIGGER_SPECIES: Partial<Record<PlayTrigger, readonly string[]>> = {
  laserDone: ['cat'],
  tugWin: ['dog', 'retriever', 'doodle'],
  tugLose: ['dog', 'retriever', 'doodle'],
};
export const MIN_PER_TRIGGER = 3;
export const PLAY_RECENT_EXCLUDE = 3;

export interface PlayLine {
  id: string;
  trigger: PlayTrigger;
  mood: Mood;
  action: Action;
  say: string;
  emoji: string[];
}

export interface PlayLineFile {
  species: string;
  version: number;
  lines: PlayLine[];
}

export function triggersFor(species: string): PlayTrigger[] {
  return PLAY_TRIGGERS.filter((t) => {
    const only = PLAY_TRIGGER_SPECIES[t];
    return !only || only.includes(species);
  });
}

/** Validator for one species file: every line passes checkLine; coverage and in-bucket variety. */
export function checkPlayFile(file: PlayLineFile, name: string): StyleIssue[] {
  const issues: StyleIssue[] = [];
  const bad = (where: string, problem: string) => issues.push({ where, problem });
  if (file.species !== name) bad(name, `species must be ${name}`);
  const ids = new Set<string>();
  const byTrigger = new Map<string, PlayLine[]>();
  for (const [i, l] of (file.lines ?? []).entries()) {
    const where = `${name}#${l.id ?? i}`;
    if (ids.has(l.id)) bad(where, 'duplicate id');
    ids.add(l.id);
    if (!new RegExp(`^${name}-play-\\d{3}$`).test(l.id)) bad(where, `id must be ${name}-play-NNN`);
    if (!(PLAY_TRIGGERS as readonly string[]).includes(l.trigger)) bad(where, `unknown trigger ${l.trigger}`);
    else if (!triggersFor(name).includes(l.trigger)) bad(where, `${l.trigger} is not for ${name}`);
    issues.push(...checkLine({ where, say: l.say, speaker: name, bannedSpecies: [name], action: l.action, mood: l.mood, emoji: l.emoji ?? [], slotKeys: ['name'] }));
    const list = byTrigger.get(l.trigger) ?? [];
    list.push(l);
    byTrigger.set(l.trigger, list);
  }
  for (const t of triggersFor(name)) {
    const n = byTrigger.get(t)?.length ?? 0;
    if (n < MIN_PER_TRIGGER) bad(name, `${t}: ${n} lines (min ${MIN_PER_TRIGGER})`);
  }
  // variety: within a trigger no opener twice, and no near-duplicates anywhere in the file
  for (const [t, list] of byTrigger) {
    const seen = new Map<string, string>();
    for (const l of list) {
      const w = opener(l.say);
      if (seen.has(w)) bad(`${name}#${l.id}`, `${t}: opener "${w}" also starts ${seen.get(w)}`);
      else seen.set(w, l.id);
    }
  }
  const all = file.lines ?? [];
  for (let i = 0; i < all.length; i++) for (let j = i + 1; j < all.length; j++) {
    if (jaccard(all[i].say, all[j].say) > 0.7) bad(`${name}#${all[j].id}`, `too close to ${all[i].id}`);
  }
  return issues;
}

export interface PlayLineUse {
  lastUsedAt: number;
  usedCount: number;
}

/**
 * Least-recently-used line for the trigger, preferring moods that fit the body mood, never one of the last 3 served.
 * Returns a filled copy, or null when the bucket is empty.
 */
export function pickPlayLine(
  pool: readonly PlayLine[],
  q: { trigger: PlayTrigger; bodyMood: BodyMood; kidMode: boolean },
  recent: readonly string[],
  use: Readonly<Record<string, PlayLineUse>>,
  slots: Slots,
  rng: Rng,
): PlayLine | null {
  const bucket = pool.filter((l) => l.trigger === q.trigger);
  // skip the bucket's last 3 served, but always leave at least one line (buckets of 3 still rotate)
  const ids = new Set(bucket.map((l) => l.id));
  const mine = recent.filter((id) => ids.has(id));
  const banned = new Set(mine.slice(-Math.min(PLAY_RECENT_EXCLUDE, Math.max(0, bucket.length - 1))));
  let c = bucket.filter((l) => !banned.has(l.id));
  if (q.kidMode) c = c.filter((l) => wordCount(l.say) <= KID_MAX_WORDS);
  if (c.length === 0) return null;
  const prefer = MOOD_PREFERENCE[q.bodyMood] ?? [];
  const fit = c.filter((l) => prefer.includes(l.mood));
  const set = fit.length ? fit : c;
  let best: PlayLine[] = [];
  let key: [number, number] = [Infinity, Infinity];
  for (const l of set) {
    const u = use[l.id] ?? { lastUsedAt: 0, usedCount: 0 };
    if (u.lastUsedAt < key[0] || (u.lastUsedAt === key[0] && u.usedCount < key[1])) {
      best = [l];
      key = [u.lastUsedAt, u.usedCount];
    } else if (u.lastUsedAt === key[0] && u.usedCount === key[1]) best.push(l);
  }
  const chosen = best[Math.min(best.length - 1, Math.floor(rng() * best.length))];
  return { ...chosen, say: fillSlots(chosen.say, slots), emoji: [...chosen.emoji] };
}
