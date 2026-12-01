/**
 * Watch line picking (pure). A small sibling of src/shared/lines.ts: the watch
 * has its own triggers (micOn, battery20…) that are not in the behaviour
 * vocabulary, so it keeps its own pool and picker. Species variants win over
 * 'any' lines half the time so the species flavour shows but does not repeat.
 */
import { WATCH_LINES } from './lines-data.js';
import type { PetMessage, WatchLine, WatchTrigger } from './types.js';

export type Rng = () => number;

/** Slot values for `{app}` `{name}` `{percent}` `{duration}` `{recap}` `{fact}` `{time}`. */
export type WatchSlots = Partial<Record<'app' | 'name' | 'percent' | 'duration' | 'recap' | 'fact' | 'time', string | number>>;

export const WATCH_RECENT_EXCLUDE = 6;

export function fillWatchSlots(say: string, slots: WatchSlots): string {
  const table = slots as Record<string, string | number | undefined>;
  return say
    .replace(/\{([a-zA-Z0-9_]+)\}/g, (_m, key: string) => {
      const v = table[key];
      return v === undefined || v === null ? '' : String(v);
    })
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/ +([,.!?])/g, '$1')
    .trim();
}

export function linesFor(trigger: WatchTrigger, species: string, pool: WatchLine[] = WATCH_LINES): { own: WatchLine[]; any: WatchLine[] } {
  const own = pool.filter((l) => l.trigger === trigger && l.species === species);
  const any = pool.filter((l) => l.trigger === trigger && l.species === 'any');
  return { own, any };
}

/**
 * Pick a line for the trigger. Species lines are preferred with probability
 * 0.5 when present; the last `WATCH_RECENT_EXCLUDE` ids are skipped unless that
 * empties the bucket. Returns null for an empty trigger.
 */
export function pickWatchLine(trigger: WatchTrigger, species: string, recent: string[], slots: WatchSlots, rng: Rng, pool: WatchLine[] = WATCH_LINES): (PetMessage & { id: string }) | null {
  const { own, any } = linesFor(trigger, species, pool);
  const total = own.length + any.length;
  if (total === 0) return null;
  // Never ban every line: with n lines, at most n-1 recent ids are excluded, so consecutive picks differ.
  const banned = new Set(recent.slice(-Math.min(WATCH_RECENT_EXCLUDE, total - 1)));
  const freshOwn = own.filter((l) => !banned.has(l.id));
  const freshAny = any.filter((l) => !banned.has(l.id));
  let bucket: WatchLine[];
  if (freshOwn.length && freshAny.length) bucket = rng() < 0.5 ? freshOwn : freshAny;
  else bucket = freshOwn.length ? freshOwn : freshAny;
  if (bucket.length === 0) bucket = [...own, ...any];
  const l = bucket[Math.min(bucket.length - 1, Math.floor(rng() * bucket.length))];
  const out: PetMessage & { id: string } = { id: l.id, text: fillWatchSlots(l.say, slots) };
  if (l.action) out.action = l.action;
  if (l.emoji && l.emoji.length) out.emoji = [...l.emoji];
  return out;
}
