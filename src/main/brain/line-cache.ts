/**
 * Pre-generated line cache for taps. Live CLI calls take 3-7 s (research/PROMPTS.md), far too
 * slow for a tap, so taps take a line from here synchronously and a background refill tops the
 * bucket up. Buckets are keyed by species|trigger; each line carries its own mood.
 * In memory plus an optional JSON file (debounced write). Seeds are never consumed.
 */
import { readFile as fsReadFile, writeFile as fsWriteFile, mkdir } from 'node:fs/promises';
import { dirname } from 'node:path';
import type { BrainEvent, Mood, ParsedReply } from '../../shared/brain-types.js';

export type CachedLine = ParsedReply;

export interface LineCacheOptions {
  /** JSON file to persist to; omit for memory only */
  file?: string;
  /** extra seeds keyed "species|trigger" or "*|trigger" */
  seeds?: Record<string, CachedLine[]>;
  /** refill when a bucket drops below this */
  lowWater?: number;
  maxPerBucket?: number;
  debounceMs?: number;
  readFile?: (file: string) => Promise<string>;
  writeFile?: (file: string, text: string) => Promise<void>;
  rng?: () => number;
}

interface FileShape {
  version: 1;
  buckets: Record<string, CachedLine[]>;
}

export const DEFAULT_LOW_WATER = 4;
export const DEFAULT_MAX_PER_BUCKET = 30;

export function bucketKey(species: string, trigger: string): string {
  return `${species}|${trigger}`;
}

const L = (say: string, action: string, mood: Mood): CachedLine => ({ say, action, mood });

/** Offline seeds; species-agnostic. Used when a bucket is empty so taps always have a line. */
export const SEED_LINES: Record<string, CachedLine[]> = {
  '*|tap': [
    L('Boop registered. Filing it under "best part of today".', 'wave', 'happy'),
    L('Tap me again and I legally become your emotional support blob.', 'spin', 'silly'),
    L('I was napping in my mind palace. Worth it.', 'none', 'sleepy'),
    L('Ah yes, the ceremonial poke. Carry on.', 'none', 'calm'),
  ],
  '*|squish': [
    L('I am 40% wider and 100% fine with it.', 'none', 'silly'),
    L('Squish accepted. Stress transferred. I will hold it for you.', 'breathe', 'calm'),
    L('Go on, squeeze. I have the structural integrity of a marshmallow.', 'none', 'dramatic'),
  ],
  '*|bonk': [
    L('Ow. Ow. Okay, I deserved one of those.', 'none', 'dramatic'),
    L('Bonk me all you want, I bounce back. Emotionally too.', 'spin', 'proud'),
    L('Rough day? The head is here. The head understands.', 'none', 'calm'),
  ],
  '*|idle': [
    L('Psst. Still here. Still cute. Still waiting.', 'wave', 'happy'),
    L('I counted the pixels. All of them. Twice.', 'none', 'sleepy'),
    L('Blink if you need a snack break. I will wait dramatically.', 'none', 'dramatic'),
  ],
  '*|morning': [
    L('Morning! Coffee first, world domination second.', 'dance', 'happy'),
    L('You are up. The sun is up. We are winning already.', 'wave', 'proud'),
    L('New day, same excellent pet. Let us go.', 'spin', 'silly'),
  ],
  '*|message': [L('I heard you. Mostly. Say it again with snacks?', 'none', 'silly')],
  '*|voice': [L('You talked! Out loud! To me! Best day.', 'dance', 'happy')],
};

export class LineCache {
  private buckets = new Map<string, CachedLine[]>();
  private readonly seeds: Record<string, CachedLine[]>;
  private readonly file?: string;
  private readonly lowWater: number;
  private readonly maxPerBucket: number;
  private readonly debounceMs: number;
  private readonly readFileFn: (file: string) => Promise<string>;
  private readonly writeFileFn: (file: string, text: string) => Promise<void>;
  private readonly rng: () => number;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private dirty = false;
  private recentSays = new Map<string, string[]>();

  constructor(opts: LineCacheOptions = {}) {
    this.file = opts.file;
    this.seeds = { ...SEED_LINES, ...(opts.seeds ?? {}) };
    this.lowWater = opts.lowWater ?? DEFAULT_LOW_WATER;
    this.maxPerBucket = opts.maxPerBucket ?? DEFAULT_MAX_PER_BUCKET;
    this.debounceMs = opts.debounceMs ?? 1500;
    this.readFileFn = opts.readFile ?? ((f) => fsReadFile(f, 'utf8'));
    this.writeFileFn =
      opts.writeFile ??
      (async (f, text) => {
        await mkdir(dirname(f), { recursive: true }).catch(() => undefined);
        await fsWriteFile(f, text, 'utf8');
      });
    this.rng = opts.rng ?? Math.random;
  }

  /** Load the file if configured. Corrupt or missing files are ignored. */
  async load(): Promise<void> {
    if (!this.file) return;
    try {
      const data = JSON.parse(await this.readFileFn(this.file)) as Partial<FileShape>;
      if (data && typeof data === 'object' && data.buckets && typeof data.buckets === 'object') {
        for (const [key, lines] of Object.entries(data.buckets)) {
          if (!Array.isArray(lines)) continue;
          const ok = lines.filter((l): l is CachedLine => !!l && typeof l.say === 'string' && typeof l.action === 'string' && typeof l.mood === 'string');
          if (ok.length) this.buckets.set(key, ok.slice(0, this.maxPerBucket));
        }
      }
    } catch {
      /* start empty */
    }
  }

  count(species: string, trigger: string): number {
    return this.buckets.get(bucketKey(species, trigger))?.length ?? 0;
  }

  needsRefill(species: string, trigger: string): boolean {
    return this.count(species, trigger) < this.lowWater;
  }

  /** Last says handed out for this bucket (for a "do not repeat" list). */
  recent(species: string, trigger: string): string[] {
    return [...(this.recentSays.get(bucketKey(species, trigger)) ?? [])];
  }

  /**
   * Take a line: consumes a generated line if any, else returns a random seed (not consumed),
   * else null. If `mood` is given, prefers a line with that mood.
   */
  take(species: string, trigger: BrainEvent | string, mood?: Mood): CachedLine | null {
    const key = bucketKey(species, trigger);
    const bucket = this.buckets.get(key);
    let line: CachedLine | null = null;
    if (bucket && bucket.length) {
      let idx = mood ? bucket.findIndex((l) => l.mood === mood) : -1;
      if (idx === -1) idx = Math.floor(this.rng() * bucket.length) % bucket.length;
      line = bucket.splice(idx, 1)[0];
      if (bucket.length === 0) this.buckets.delete(key);
      this.scheduleWrite();
    } else {
      const seeds = this.seeds[key] ?? this.seeds[bucketKey('*', trigger)] ?? [];
      if (seeds.length === 0) return null;
      const recent = this.recentSays.get(key) ?? [];
      const fresh = seeds.filter((s) => !recent.includes(s.say));
      const pool = fresh.length ? fresh : seeds;
      line = pool[Math.floor(this.rng() * pool.length) % pool.length];
    }
    const recent = this.recentSays.get(key) ?? [];
    recent.push(line.say);
    while (recent.length > 8) recent.shift();
    this.recentSays.set(key, recent);
    return { ...line };
  }

  /** Add generated lines; dedupes by text; returns how many were kept. */
  add(species: string, trigger: string, lines: readonly CachedLine[]): number {
    const key = bucketKey(species, trigger);
    const bucket = this.buckets.get(key) ?? [];
    const seen = new Set(bucket.map((l) => l.say.toLowerCase()));
    let added = 0;
    for (const l of lines) {
      const k = l.say.toLowerCase();
      if (seen.has(k) || bucket.length >= this.maxPerBucket) continue;
      seen.add(k);
      bucket.push({ ...l });
      added++;
    }
    if (added) {
      this.buckets.set(key, bucket);
      this.scheduleWrite();
    }
    return added;
  }

  clear(): void {
    this.buckets.clear();
    this.scheduleWrite();
  }

  toJSON(): FileShape {
    return { version: 1, buckets: Object.fromEntries(this.buckets) };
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
