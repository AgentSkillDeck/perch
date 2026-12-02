/**
 * Line serving (BEHAVIOUR_SPEC §11). Pure: no Electron, no DOM, no timers.
 *
 * A pool is seed lines (species packs) plus generated lines. `pickLine` is the
 * only selector: filter by trigger (and bonk level), skip the last 8 served,
 * prefer moods that fit the body mood, then least-recently-used, ties by rng.
 */
import type { Action, BodyMood, Mood, Trigger } from './behaviour/vocab.js';
import { MOOD_PREFERENCE } from './behaviour/vocab.js';
import type { SeedLine } from './species/types.js';
import { getSeedLines } from './species/index.js';
import type { Rng } from './state-machine.js';

export interface Line {
  id: string;
  trigger: Trigger;
  mood: Mood;
  action: Action;
  say: string;
  /** bonk level 1..5; foodComa 1 = coma, 2 = polite decline; absent for other triggers */
  level?: number;
  source: 'seed' | 'gen';
  usedCount: number;
  lastUsedAt: number;
  /** 0–2 allowlisted emoji */
  emoji?: string[];
}

/** Slot values substituted into `{name}` `{other}` `{tap_count}` `{time_of_day}` `{agent}`. */
export interface Slots {
  name: string;
  /** the listener's name in pair banter (design/multi-pet/SPEC.md §4.1); absent outside banter */
  other?: string;
  tap_count: number;
  time_of_day: string;
  /** display name of the coding agent (agent triggers only) */
  agent?: string;
}

export interface LineQuery {
  trigger: Trigger;
  level?: number;
  bodyMood: BodyMood;
  kidMode: boolean;
}

/** How many recently served ids are excluded. */
export const RECENT_EXCLUDE = 8;
/** Kid mode drops lines longer than this many words. */
export const KID_MAX_WORDS = 16;

export function seedToLine(seed: SeedLine): Line {
  const line: Line = {
    id: seed.id,
    trigger: seed.trigger,
    mood: seed.mood,
    action: seed.action,
    say: seed.say,
    source: 'seed',
    usedCount: 0,
    lastUsedAt: 0,
  };
  if (seed.level !== null && seed.level !== undefined) line.level = seed.level;
  if (seed.emoji && seed.emoji.length) line.emoji = [...seed.emoji];
  return line;
}

/** The shipped seed pool for a species (empty for an unknown id). */
export function linesForSpecies(speciesId: string): Line[] {
  return getSeedLines(speciesId).map(seedToLine);
}

export function wordCount(s: string): number {
  return s.trim().split(/\s+/).filter(Boolean).length;
}

/** Plain substitution; an unknown slot is removed (no braces left) and spacing is tidied. */
export function fillSlots(say: string, slots: Slots): string {
  const table = slots as unknown as Record<string, string | number | undefined>;
  const out = say.replace(/\{([a-zA-Z0-9_]+)\}/g, (_m, key: string) => {
    const v = table[key];
    return v === undefined || v === null ? '' : String(v);
  });
  return out.replace(/[ \t]{2,}/g, ' ').replace(/ +([,.!?])/g, '$1').trim();
}

/**
 * Pick the least-recently-used line for the trigger (and bonk level), preferring
 * moods compatible with `bodyMood`, never one of the last 8 served ids. Returns
 * a copy with `say` filled, or null when the bucket is empty. Never mutates.
 */
export function pickLine(pool: Line[], q: LineQuery, recent: string[], slots: Slots, rng: Rng): Line | null {
  const banned = new Set(recent.slice(-RECENT_EXCLUDE));
  let candidates = pool.filter((l) => l.trigger === q.trigger && !banned.has(l.id));
  // a level filter applies to any trigger that asks for one (bonk 1..5, foodComa 1 = coma, 2 = polite decline)
  if (q.level !== undefined) {
    candidates = candidates.filter((l) => l.level === q.level);
  }
  if (q.kidMode) candidates = candidates.filter((l) => wordCount(l.say) <= KID_MAX_WORDS);
  if (candidates.length === 0) return null;

  const prefer = MOOD_PREFERENCE[q.bodyMood] ?? [];
  const compatible = candidates.filter((l) => prefer.includes(l.mood));
  const set = compatible.length > 0 ? compatible : candidates;

  // least-recently-used: lastUsedAt, then usedCount; random among exact ties
  let best: Line[] = [];
  for (const l of set) {
    if (best.length === 0) {
      best = [l];
      continue;
    }
    const b = best[0];
    if (l.lastUsedAt < b.lastUsedAt || (l.lastUsedAt === b.lastUsedAt && l.usedCount < b.usedCount)) best = [l];
    else if (l.lastUsedAt === b.lastUsedAt && l.usedCount === b.usedCount) best.push(l);
  }
  const chosen = best[Math.min(best.length - 1, Math.floor(rng() * best.length))];
  return { ...chosen, say: fillSlots(chosen.say, slots) };
}

/** Bookkeeping after a line was served: returns a new pool with usage updated. */
export function markLineUsed(pool: Line[], id: string, now: number): Line[] {
  return pool.map((l) => (l.id === id ? { ...l, usedCount: l.usedCount + 1, lastUsedAt: now } : l));
}
