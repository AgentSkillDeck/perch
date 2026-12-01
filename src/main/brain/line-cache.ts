/**
 * Line pool for taps and other triggers (HANDOFF step 10, BRAIN_CALLS §5.3 Storage).
 * Taps never wait on a model: `quickLine` is sync and serves from the per-species seed pack
 * (src/shared/species, generated from design/prompts/seed-lines) plus generated lines kept
 * here. Only generated lines are persisted: one JSON file of `species|trigger` buckets
 * ({ version: 1, buckets }). Seeds are never stored, consumed or dropped.
 *
 * Selection is `pickLine` (src/shared/lines.ts): mood preference for the body mood, never
 * one of the last 8 served, LRU. A generated line used 3+ times is retired once a fresh one
 * exists. At the cap (60) the most-used generated lines go first.
 *
 * The last RECENT_KEEP served line ids per species are persisted in the same file (`recent`), so a relaunch
 * neither repeats the last few lines (pickLine bans the newest 8) nor serves the other recent ones before the
 * unused seeds (restored ids get a recent lastUsedAt, so LRU puts them last).
 */
import { readFile as fsReadFile, writeFile as fsWriteFile, mkdir, rename } from 'node:fs/promises';
import { dirname } from 'node:path';
import { MOODS, isAction, isMood, isTrigger, type BodyMood, type Mood, type Trigger } from '../../shared/behaviour/vocab.js';
import { linesForSpecies, pickLine, type Line, type Slots } from '../../shared/lines.js';
import type { Rng } from '../../shared/state-machine.js';

export type CachedLine = Line & { createdAt?: number };

export interface LineCacheOptions {
  /** JSON file to persist to; omit for memory only */
  file?: string;
  /** extra seed lines keyed "species|trigger" (tests) */
  seeds?: Record<string, Line[]>;
  /** refill when a (trigger, mood) bucket has fewer unused generated lines than this */
  lowWater?: number;
  maxPerBucket?: number;
  debounceMs?: number;
  readFile?: (file: string) => Promise<string>;
  writeFile?: (file: string, text: string) => Promise<void>;
  rng?: Rng;
  now?: () => number;
}

interface FileShape {
  version: 1;
  buckets: Record<string, CachedLine[]>;
  /** species → recently served line ids, newest last (optional: older files have none) */
  recent?: Record<string, string[]>;
}

export const DEFAULT_LOW_WATER = 10;
export const DEFAULT_MAX_PER_BUCKET = 60;
/** A generated line used this many times is retired once a fresh one exists. */
export const RETIRE_USED_COUNT = 3;
/** Recently served ids kept (and persisted) per species. Each pet has 280 seed lines, so 40 is a small slice. */
export const RECENT_KEEP = 40;
const LINE_ID = /^[\w.:|-]{1,128}$/;
const SPECIES_KEY = /^[a-z0-9][a-z0-9_-]{0,63}$/;

export function bucketKey(species: string, trigger: string): string {
  return `${species}|${trigger}`;
}

export interface QuickLineQuery {
  level?: number;
  bodyMood: BodyMood;
  kidMode: boolean;
  slots: Slots;
  /** recently served line ids (defaults to the cache's own memory) */
  recent?: string[];
  /** false = seeds only (smart replies off) */
  smartReplies?: boolean;
}

function normText(s: string): string {
  return s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
}

/** Coerce an on-disk entry (possibly from the pre-v4 {say, action, mood} shape) into a Line. */
function coerce(raw: unknown, key: string, idx: number): CachedLine | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.say !== 'string' || !r.say.trim()) return null;
  const trigger = key.split('|')[1];
  if (!isTrigger(trigger)) return null;
  const line: CachedLine = {
    id: typeof r.id === 'string' && r.id ? r.id : `gen-legacy-${key}-${idx}`,
    trigger,
    mood: isMood(r.mood) ? r.mood : 'calm',
    action: isAction(r.action) ? r.action : 'none',
    say: r.say,
    source: 'gen',
    usedCount: typeof r.usedCount === 'number' && r.usedCount >= 0 ? Math.floor(r.usedCount) : 0,
    lastUsedAt: typeof r.lastUsedAt === 'number' ? r.lastUsedAt : 0,
  };
  if (typeof r.level === 'number') line.level = r.level;
  if (typeof r.createdAt === 'number') line.createdAt = r.createdAt;
  if (Array.isArray(r.emoji)) line.emoji = r.emoji.filter((e): e is string => typeof e === 'string').slice(0, 2);
  return line;
}

export class LineCache {
  private buckets = new Map<string, CachedLine[]>();
  private seedPools = new Map<string, Line[]>();
  private readonly extraSeeds: Record<string, Line[]>;
  private readonly file?: string;
  private readonly lowWater: number;
  private readonly maxPerBucket: number;
  private readonly debounceMs: number;
  private readonly readFileFn: (file: string) => Promise<string>;
  private readonly writeFileFn: (file: string, text: string) => Promise<void>;
  private readonly rng: Rng;
  private readonly now: () => number;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private dirty = false;
  private recentIds = new Map<string, string[]>();
  private recentSays = new Map<string, string[]>();

  constructor(opts: LineCacheOptions = {}) {
    this.file = opts.file;
    this.extraSeeds = opts.seeds ?? {};
    this.lowWater = opts.lowWater ?? DEFAULT_LOW_WATER;
    this.maxPerBucket = opts.maxPerBucket ?? DEFAULT_MAX_PER_BUCKET;
    this.debounceMs = opts.debounceMs ?? 1500;
    this.readFileFn = opts.readFile ?? ((f) => fsReadFile(f, 'utf8'));
    this.writeFileFn =
      opts.writeFile ??
      (async (f, text) => {
        await mkdir(dirname(f), { recursive: true }).catch(() => undefined);
        // tmp + rename: a crash mid-write must not leave a truncated cache (review L3)
        const tmp = `${f}.${process.pid}.tmp`;
        await fsWriteFile(tmp, text, 'utf8');
        await rename(tmp, f);
      });
    this.rng = opts.rng ?? Math.random;
    this.now = opts.now ?? (() => Date.now());
  }

  /** Load the file if configured. Corrupt or missing files are ignored. */
  async load(): Promise<void> {
    if (!this.file) return;
    try {
      const data = JSON.parse(await this.readFileFn(this.file)) as Partial<FileShape>;
      if (data && typeof data === 'object' && data.buckets && typeof data.buckets === 'object') {
        for (const [key, lines] of Object.entries(data.buckets)) {
          if (!Array.isArray(lines)) continue;
          const ok = lines.map((l, i) => coerce(l, key, i)).filter((l): l is CachedLine => l !== null);
          if (ok.length) this.buckets.set(key, ok.slice(0, this.maxPerBucket));
        }
      }
      if (data && typeof data === 'object' && data.recent && typeof data.recent === 'object' && !Array.isArray(data.recent)) {
        for (const [species, ids] of Object.entries(data.recent)) {
          if (!SPECIES_KEY.test(species) || !Array.isArray(ids)) continue;
          const ok = ids.filter((x): x is string => typeof x === 'string' && LINE_ID.test(x)).slice(-RECENT_KEEP);
          if (!ok.length) continue;
          this.recentIds.set(species, ok);
          this.seedPools.delete(species); // rebuilt with the restored recency
        }
      }
    } catch {
      /* start empty */
    }
  }

  // ---- pools -------------------------------------------------------------

  /** The seed lines for a species (usage tracked in memory only). */
  seeds(species: string): Line[] {
    let pool = this.seedPools.get(species);
    if (!pool) {
      pool = [...linesForSpecies(species)];
      for (const [key, lines] of Object.entries(this.extraSeeds)) {
        if (key.startsWith(`${species}|`) || key.startsWith('*|')) pool.push(...lines.map((l) => ({ ...l, source: 'seed' as const })));
      }
      // restored recent ids (from the last run) count as just used, oldest first, so LRU serves unused seeds first
      const recent = this.recentIds.get(species);
      if (recent?.length) {
        const t = this.now();
        const at = new Map(recent.map((id, i) => [id, t - (recent.length - i)]));
        pool = pool.map((l) => (at.has(l.id) && l.lastUsedAt === 0 ? { ...l, lastUsedAt: at.get(l.id)!, usedCount: Math.max(1, l.usedCount) } : l));
      }
      this.seedPools.set(species, pool);
    }
    return pool;
  }

  /** Generated lines in a species|trigger bucket (live array). */
  generated(species: string, trigger: string): CachedLine[] {
    return this.buckets.get(bucketKey(species, trigger)) ?? [];
  }

  /** Seeds for the trigger plus (when smart replies are on) the generated lines. */
  pool(species: string, trigger: Trigger, smartReplies = true): Line[] {
    const seeds = this.seeds(species).filter((l) => l.trigger === trigger);
    return smartReplies ? [...seeds, ...this.generated(species, trigger)] : seeds;
  }

  /** Every say in the bucket (seed + generated), for the batch prompt's <avoid> block. */
  existingSays(species: string, trigger: Trigger): string[] {
    return this.pool(species, trigger, true).map((l) => l.say);
  }

  // ---- counts ------------------------------------------------------------

  /** Number of generated lines in the bucket. */
  count(species: string, trigger: string): number {
    return this.generated(species, trigger).length;
  }

  /** Generated lines never served yet (optionally for one mood). */
  unusedCount(species: string, trigger: string, mood?: Mood): number {
    return this.generated(species, trigger).filter((l) => l.usedCount === 0 && (mood === undefined || l.mood === mood)).length;
  }

  isFull(species: string, trigger: string): boolean {
    return this.count(species, trigger) >= this.maxPerBucket;
  }

  /** A (trigger[, mood]) bucket needs a refill when it has fewer than `lowWater` unused generated lines and room for more. */
  needsRefill(species: string, trigger: string, mood?: Mood): boolean {
    return this.unusedCount(species, trigger, mood) < this.lowWater && !this.isFull(species, trigger);
  }

  /** Last says handed out for this bucket (for a "do not repeat" list). */
  recent(species: string, trigger: string): string[] {
    return [...(this.recentSays.get(bucketKey(species, trigger)) ?? [])];
  }

  /** Recently served line ids for the species (newest last). */
  recentLineIds(species: string): string[] {
    return [...(this.recentIds.get(species) ?? [])];
  }

  // ---- serving -----------------------------------------------------------

  /**
   * Sync: pick a line for the trigger via pickLine (mood preference, never the last 8, LRU),
   * with slots filled. Bookkeeping: usedCount/lastUsedAt, recent ids, retirement.
   * Returns null when the species has no line for the trigger.
   */
  quickLine(species: string, trigger: Trigger, q: QuickLineQuery): Line | null {
    const smart = q.smartReplies ?? true;
    const pool = this.pool(species, trigger, smart);
    const recent = q.recent ?? this.recentLineIds(species);
    const query = { trigger, level: q.level, bodyMood: q.bodyMood, kidMode: q.kidMode };
    let line = pickLine(pool, query, recent, q.slots, this.rng);
    if (!line && q.level !== undefined) line = pickLine(pool, { ...query, level: undefined }, recent, q.slots, this.rng);
    if (!line && recent.length) line = pickLine(pool, query, [], q.slots, this.rng);
    if (!line) return null;
    this.markUsed(species, trigger, line.id);
    const ids = this.recentIds.get(species) ?? [];
    ids.push(line.id);
    while (ids.length > RECENT_KEEP) ids.shift();
    this.recentIds.set(species, ids);
    this.scheduleWrite(); // the recent ids survive a relaunch
    const key = bucketKey(species, trigger);
    const says = this.recentSays.get(key) ?? [];
    says.push(line.say);
    while (says.length > 8) says.shift();
    this.recentSays.set(key, says);
    return line;
  }

  private markUsed(species: string, trigger: Trigger, id: string): void {
    const t = this.now();
    const seedPool = this.seeds(species);
    const si = seedPool.findIndex((l) => l.id === id);
    if (si !== -1) {
      seedPool[si] = { ...seedPool[si], usedCount: seedPool[si].usedCount + 1, lastUsedAt: t };
      return;
    }
    const key = bucketKey(species, trigger);
    const bucket = this.buckets.get(key);
    if (!bucket) return;
    const gi = bucket.findIndex((l) => l.id === id);
    if (gi === -1) return;
    bucket[gi] = { ...bucket[gi], usedCount: bucket[gi].usedCount + 1, lastUsedAt: t };
    this.retire(bucket);
    if (bucket.length === 0) this.buckets.delete(key);
    this.scheduleWrite();
  }

  /** Remove generated lines used ≥ RETIRE_USED_COUNT times while a fresh (unused) one exists. Mutates. */
  private retire(bucket: CachedLine[]): void {
    const fresh = bucket.filter((l) => l.usedCount === 0).length;
    if (fresh === 0) return;
    for (let i = bucket.length - 1; i >= 0; i--) {
      if (bucket[i].usedCount >= RETIRE_USED_COUNT) bucket.splice(i, 1);
    }
  }

  // ---- storing -----------------------------------------------------------

  /**
   * Add generated lines. Dedupes by normalised text against seeds and the bucket. At the cap,
   * the most-used generated lines are dropped first; unused ones are kept. Returns how many were added.
   */
  add(species: string, trigger: Trigger | string, lines: readonly (Line | CachedLine)[]): number {
    const key = bucketKey(species, trigger);
    const bucket = this.buckets.get(key) ?? [];
    const seen = new Set([...this.seeds(species).filter((l) => l.trigger === trigger), ...bucket].map((l) => normText(l.say)));
    let added = 0;
    for (const l of lines) {
      const k = normText(l.say);
      if (!k || seen.has(k)) continue;
      if (bucket.length >= this.maxPerBucket && !this.evictOne(bucket)) break;
      seen.add(k);
      bucket.push({ ...l, source: 'gen', usedCount: l.usedCount ?? 0, lastUsedAt: l.lastUsedAt ?? 0, createdAt: (l as CachedLine).createdAt ?? this.now() });
      added++;
    }
    if (added) {
      this.retire(bucket);
      this.buckets.set(key, bucket);
      this.scheduleWrite();
    }
    return added;
  }

  /** Drop the most-used generated line (never an unused one). Returns false when nothing can go. */
  private evictOne(bucket: CachedLine[]): boolean {
    let idx = -1;
    for (let i = 0; i < bucket.length; i++) {
      if (bucket[i].usedCount === 0) continue;
      if (idx === -1 || bucket[i].usedCount > bucket[idx].usedCount || (bucket[i].usedCount === bucket[idx].usedCount && bucket[i].lastUsedAt < bucket[idx].lastUsedAt)) idx = i;
    }
    if (idx === -1) return false;
    bucket.splice(idx, 1);
    return true;
  }

  clear(): void {
    this.buckets.clear();
    this.scheduleWrite();
  }

  toJSON(): FileShape {
    const recent = Object.fromEntries([...this.recentIds].filter(([, ids]) => ids.length));
    return { version: 1, buckets: Object.fromEntries(this.buckets), ...(Object.keys(recent).length ? { recent } : {}) };
  }

  private scheduleWrite(): void {
    if (!this.file) return;
    this.dirty = true;
    if (this.timer) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.flush();
    }, this.debounceMs);
    (this.timer as { unref?: () => void }).unref?.();
  }

  /** Write now if dirty. */
  async flush(): Promise<void> {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    if (!this.file || !this.dirty) return;
    this.dirty = false;
    try {
      await this.writeFileFn(this.file, JSON.stringify(this.toJSON()));
    } catch {
      this.dirty = true;
    }
  }
}

export { MOODS };
