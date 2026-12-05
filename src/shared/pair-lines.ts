/**
 * Pair banter (design/multi-pet/SPEC.md §4). Pure: no Electron, no DOM, no timers.
 *
 * Seed exchanges live in design/multi-pet/lines/<a>-<b>.json (species ids sorted) and are embedded into
 * src/shared/species/social-generated.ts by scripts/gen-social.ts. `pickExchange` serves the least-recently-used
 * exchange for a context, never one of the pair's last 4; `fillExchange` resolves speakers and the `{name}` /
 * `{other}` slots. `checkPairFile` is the validator every seed file and every generated batch goes through.
 */
import type { Action, Mood } from './behaviour/vocab.js';
import { fillSlots } from './lines.js';
import { checkLine, jaccard, opener, type StyleIssue } from './line-style.js';
import { SPECIES_IDS } from './species/index.js';
import type { Rng } from './state-machine.js';

export const BANTER_CONTEXTS = ['greet', 'play', 'rest', 'contest', 'mimic', 'treat', 'agent', 'jealous', 'idle', 'special'] as const;
export type BanterContext = (typeof BANTER_CONTEXTS)[number];

/** Contexts every seed pair file must cover: the ones beta.4's joint behaviours and reactions ask for. */
export const REQUIRED_CONTEXTS: readonly BanterContext[] = ['greet', 'play', 'rest', 'contest', 'mimic', 'jealous', 'idle'];
export const MIN_EXCHANGES = 8;
/** `pickExchange` never returns one of the pair's last N exchanges. */
export const PAIR_RECENT_EXCLUDE = 4;

export interface PairTurn {
  by: 'a' | 'b';
  say: string;
  action: Action;
  mood: Mood;
  emoji?: string[];
}

export interface PairExchange {
  id: string;
  context: BanterContext;
  /** a social.json special id when the exchange belongs to that special, else null */
  special: string | null;
  turns: PairTurn[];
}

export interface PairFile {
  a: string;
  b: string;
  version: number;
  exchanges: PairExchange[];
}

/** Sorted species pair key used for line files: `cat-dog`, never `dog-cat`. */
export function pairSpecies(x: string, y: string): string {
  return x <= y ? `${x}-${y}` : `${y}-${x}`;
}

/** Special ids with the species they need (beta.4 Phase 1 ones; P2 specials may carry lines too). */
export interface SpecialSpecies {
  id: string;
  species: [string, string];
  /** 1 = plays in beta.4, so every pair it fits must have an exchange for it */
  phase: number;
  /** 'special' (the default): it has its own exchanges; any other context (e.g. 'play') borrows that context's lines */
  banter?: string | null;
}

/** Does a special's species pattern (`cat`, `*`, `cat|dog|duck`) match the pair (in either order)? */
export function specialMatches(pattern: [string, string], a: string, b: string): boolean {
  const ok = (p: string, s: string) => p === '*' || p.split('|').includes(s);
  return (ok(pattern[0], a) && ok(pattern[1], b)) || (ok(pattern[0], b) && ok(pattern[1], a));
}

// ---------------------------------------------------------------------------
// Validation
// ---------------------------------------------------------------------------

/** Every turn's checks plus the file-level shape and variety rules (spec §4.2 and A.3). */
export function checkPairFile(file: PairFile, name: string, specials: readonly SpecialSpecies[], opts: { seed: boolean } = { seed: true }): StyleIssue[] {
  const issues: StyleIssue[] = [];
  const bad = (where: string, problem: string) => issues.push({ where, problem });
  const { a, b } = file;
  if (!(SPECIES_IDS as readonly string[]).includes(a) || !(SPECIES_IDS as readonly string[]).includes(b)) bad(name, `unknown species ${a} / ${b}`);
  if (a > b) bad(name, 'a and b must be in alphabetical order');
  if (name !== `${a}-${b}`) bad(name, `file name must be ${a}-${b}`);
  if (!Array.isArray(file.exchanges)) {
    bad(name, 'no exchanges');
    return issues;
  }
  if (opts.seed && file.exchanges.length < MIN_EXCHANGES) bad(name, `${file.exchanges.length} exchanges (min ${MIN_EXCHANGES})`);
  const ids = new Set<string>();
  const allTurns: { where: string; say: string }[] = [];
  for (const [i, ex] of file.exchanges.entries()) {
    const where = `${name}#${ex.id ?? i}`;
    if (ids.has(ex.id)) bad(where, 'duplicate id');
    ids.add(ex.id);
    if (opts.seed && !new RegExp(`^${a}-${b}-\\d{2}$`).test(ex.id)) bad(where, `id must be ${a}-${b}-NN`);
    if (!(BANTER_CONTEXTS as readonly string[]).includes(ex.context)) bad(where, `unknown context ${ex.context}`);
    if (ex.special !== null) {
      const sp = specials.find((s) => s.id === ex.special);
      if (!sp) bad(where, `unknown special ${ex.special}`);
      else if (!specialMatches(sp.species, a, b)) bad(where, `special ${ex.special} does not fit ${a}+${b}`);
    }
    if (ex.context === 'special' && ex.special === null) bad(where, 'context special needs a special id');
    if (!Array.isArray(ex.turns) || ex.turns.length < 2 || ex.turns.length > 3) {
      bad(where, 'an exchange has 2 or 3 turns');
      continue;
    }
    let slotTurns = 0;
    for (const [t, turn] of ex.turns.entries()) {
      const tw = `${where}.${t}`;
      if (turn.by !== 'a' && turn.by !== 'b') bad(tw, 'by must be a or b');
      if (t > 0 && turn.by === ex.turns[t - 1].by) bad(tw, 'speakers must alternate');
      const speaker = turn.by === 'a' ? a : b;
      if (/\{(name|other)\}/.test(turn.say)) slotTurns++;
      issues.push(...checkLine({ where: tw, say: turn.say, speaker, bannedSpecies: [a, b], action: turn.action, mood: turn.mood, emoji: turn.emoji ?? [], slotKeys: ['name', 'other'] }));
      allTurns.push({ where: tw, say: turn.say });
    }
    if (slotTurns > 1) bad(where, 'at most one name slot per exchange');
  }
  if (opts.seed) {
    for (const c of REQUIRED_CONTEXTS) if (!file.exchanges.some((e) => e.context === c)) bad(name, `no ${c} exchange`);
    // P1 specials that fit this pair must each have an exchange
    for (const sp of specials) {
      if (sp.phase === 1 && (sp.banter ?? 'special') === 'special' && specialMatches(sp.species, a, b) && !file.exchanges.some((e) => e.special === sp.id)) bad(name, `no exchange for special ${sp.id}`);
    }
  }
  // variety inside the pair
  const openers = new Map<string, number>();
  for (const t of allTurns) openers.set(opener(t.say), (openers.get(opener(t.say)) ?? 0) + 1);
  for (const [w, n] of openers) if (n > 2) bad(name, `opener "${w}" used ${n} times (max 2)`);
  for (let i = 0; i < allTurns.length; i++) {
    for (let j = i + 1; j < allTurns.length; j++) {
      if (jaccard(allTurns[i].say, allTurns[j].say) > 0.7) bad(allTurns[j].where, `too close to ${allTurns[i].where}`);
    }
  }
  return issues;
}

/** Max times one opener may start a species' turns across all its pair files. */
export const MAX_SPECIES_OPENER = 6;

/** Cross-file variety: no turn text twice anywhere, and no opener overused by one speaking species. */
export function checkPairCorpus(files: readonly PairFile[]): StyleIssue[] {
  const issues: StyleIssue[] = [];
  const seen = new Map<string, string>();
  const openers = new Map<string, Map<string, number>>();
  for (const f of files) {
    for (const ex of f.exchanges) {
      for (const [t, turn] of ex.turns.entries()) {
        const where = `${f.a}-${f.b}#${ex.id}.${t}`;
        const norm = turn.say.toLowerCase().replace(/[^\p{L}\p{N} ]/gu, '').replace(/\s+/g, ' ').trim();
        const prev = seen.get(norm);
        if (prev) issues.push({ where, problem: `same turn as ${prev}` });
        else seen.set(norm, where);
        const sp = turn.by === 'a' ? f.a : f.b;
        const m = openers.get(sp) ?? new Map<string, number>();
        const w = opener(turn.say);
        m.set(w, (m.get(w) ?? 0) + 1);
        openers.set(sp, m);
      }
    }
  }
  for (const [sp, m] of openers) for (const [w, n] of m) if (n > MAX_SPECIES_OPENER) issues.push({ where: sp, problem: `${sp} opens ${n} turns with "${w}" across its pairs (max ${MAX_SPECIES_OPENER})` });
  return issues;
}

// ---------------------------------------------------------------------------
// Serving
// ---------------------------------------------------------------------------

export interface ExchangeUse {
  /** ms epoch the exchange was last served, 0 if never */
  lastUsedAt: number;
  usedCount: number;
}

export interface PickQuery {
  context: BanterContext;
  /** prefer exchanges for this special (falls back to the plain context) */
  special?: string | null;
}

/**
 * Least-recently-used exchange for the context (special first when asked), never one of `recent` (the pair's last
 * 4 served ids), falling back to `idle`. Null when nothing is left: the behaviour then plays silently.
 */
export function pickExchange(file: PairFile | undefined, q: PickQuery, recent: readonly string[], use: Readonly<Record<string, ExchangeUse>>, rng: Rng): PairExchange | null {
  if (!file) return null;
  const banned = new Set(recent.slice(-PAIR_RECENT_EXCLUDE));
  const fresh = file.exchanges.filter((e) => !banned.has(e.id));
  const tiers: PairExchange[][] = [];
  if (q.special) tiers.push(fresh.filter((e) => e.special === q.special));
  tiers.push(fresh.filter((e) => e.context === q.context && (e.special === null || e.special === q.special)));
  if (q.context !== 'idle') tiers.push(fresh.filter((e) => e.context === 'idle'));
  for (const set of tiers) {
    if (set.length === 0) continue;
    let best: PairExchange[] = [];
    let key: [number, number] = [Infinity, Infinity];
    for (const e of set) {
      const u = use[e.id] ?? { lastUsedAt: 0, usedCount: 0 };
      if (u.lastUsedAt < key[0] || (u.lastUsedAt === key[0] && u.usedCount < key[1])) {
        best = [e];
        key = [u.lastUsedAt, u.usedCount];
      } else if (u.lastUsedAt === key[0] && u.usedCount === key[1]) best.push(e);
    }
    return best[Math.min(best.length - 1, Math.floor(rng() * best.length))];
  }
  return null;
}

export interface BanterPet {
  id: string;
  species: string;
  name: string;
}

export interface FilledTurn {
  petId: string;
  listenerId: string;
  text: string;
  action: Action;
  mood: Mood;
  emoji: string[];
}

/**
 * Resolve `by` to the two household pets (a = the pet whose species sorts first; same species: the first pet given)
 * and fill `{name}` (speaker) and `{other}` (listener).
 */
export function fillExchange(ex: PairExchange, file: PairFile, x: BanterPet, y: BanterPet): FilledTurn[] {
  const [pa, pb] = x.species === file.a && (y.species === file.b || file.a === file.b) ? [x, y] : [y, x];
  return ex.turns.map((t) => {
    const speaker = t.by === 'a' ? pa : pb;
    const listener = t.by === 'a' ? pb : pa;
    return {
      petId: speaker.id,
      listenerId: listener.id,
      text: fillSlots(t.say, { name: speaker.name, other: listener.name, tap_count: 0, time_of_day: '' }),
      action: t.action,
      mood: t.mood,
      emoji: [...(t.emoji ?? [])],
    };
  });
}

/** Bookkeeping after serving: the pair's recent list (last 4) and usage. Pure. */
export function markExchangeUsed(recent: readonly string[], use: Readonly<Record<string, ExchangeUse>>, id: string, now: number): { recent: string[]; use: Record<string, ExchangeUse> } {
  const prev = use[id] ?? { lastUsedAt: 0, usedCount: 0 };
  return { recent: [...recent, id].slice(-PAIR_RECENT_EXCLUDE), use: { ...use, [id]: { lastUsedAt: now, usedCount: prev.usedCount + 1 } } };
}

/** Time a banter turn stays up before the next one starts (spec §2.5): max(1800, 55 ms per char). */
export function turnMs(text: string): number {
  return Math.max(1800, 55 * text.length);
}

// ---------------------------------------------------------------------------
// Generated batches (spec §4.3, acceptPairBatch)
// ---------------------------------------------------------------------------

/**
 * Accept a model-written batch for a pair: every exchange must pass the same per-turn checks as seed lines, and must
 * not repeat a pool exchange (first turn equal, or Jaccard > 0.7 on the whole text). Failing exchanges are dropped;
 * fewer than 4 survivors fails the batch (counts toward backoff).
 */
export function acceptPairBatch(raw: unknown, pool: PairFile, context: BanterContext, specials: readonly SpecialSpecies[]): { ok: boolean; accepted: PairExchange[] } {
  const list = (raw as { exchanges?: unknown })?.exchanges;
  if (!Array.isArray(list)) return { ok: false, accepted: [] };
  const accepted: PairExchange[] = [];
  const seen = [...pool.exchanges];
  const flat = (e: PairExchange) => e.turns.map((t) => t.say).join(' ');
  for (const [i, item] of list.entries()) {
    const turns = (item as { turns?: unknown })?.turns;
    if (!Array.isArray(turns)) continue;
    const ex: PairExchange = { id: `${pool.a}-${pool.b}-g${Date.now().toString(36)}${i}`, context, special: null, turns: turns as PairTurn[] };
    const single: PairFile = { ...pool, exchanges: [ex] };
    if (checkPairFile(single, `${pool.a}-${pool.b}`, specials, { seed: false }).length > 0) continue;
    const first = ex.turns[0].say.trim().toLowerCase();
    if (seen.some((e) => e.turns[0].say.trim().toLowerCase() === first || jaccard(flat(e), flat(ex)) > 0.7)) continue;
    accepted.push(ex);
    seen.push(ex);
  }
  return { ok: accepted.length >= 4, accepted };
}
