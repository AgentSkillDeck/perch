/**
 * Local acceptance of a batch refill (design/prompts/batch.md §Local acceptance). Pure.
 * A failing line drops only that line, never the whole batch.
 */
import type { Mood, Trigger } from './behaviour/vocab.js';
import type { SpeciesDef } from './species/types.js';
import { getBible } from './species/index.js';
import type { Line } from './lines.js';
import { parseObjectWith, validateLine } from './brain-schema.js';
import { filterOutput } from './safety.js';

export const BATCH_MIN_ACCEPTED = 8;
export const JACCARD_MAX = 0.7;
export const FIRST_WORD_MAX = 2;
export const BONK_LEVELS = 5;

export interface AcceptOptions {
  kidMode: boolean;
  /** ms epoch used for `createdAt` and ids */
  now?: number;
  /** parenthetical stage directions the bible allows (default: cat gets "(slow blink)") */
  allowStage?: readonly string[];
}

export interface GeneratedLine extends Line {
  source: 'gen';
  createdAt: number;
}

export interface AcceptResult {
  lines: GeneratedLine[];
  rejected: { say: string; reason: string }[];
  /** fewer than 8 survivors (counts toward backoff) */
  failed: boolean;
}

export function normalizeText(s: string): string {
  return s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
}

export function wordSet(s: string): Set<string> {
  return new Set(
    s
      .toLowerCase()
      .split(/[^\p{L}\p{N}']+/u)
      .filter(Boolean),
  );
}

export function jaccard(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 && b.size === 0) return 1;
  let inter = 0;
  for (const w of a) if (b.has(w)) inter++;
  const union = a.size + b.size - inter;
  return union === 0 ? 0 : inter / union;
}

export function firstWordOf(s: string): string {
  const m = s.toLowerCase().match(/[\p{L}\p{N}']+/u);
  return m ? m[0] : '';
}

function hash(s: string): string {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(36);
}

const DEFAULT_ALLOW_STAGE: Record<string, readonly string[]> = { cat: ['(slow blink)'] };

/**
 * Parse a batch reply (string or already-parsed object), validate and filter each line,
 * dedupe against `pool` (the lines already in this species|trigger bucket), and return
 * the survivors as generated lines. `failed` is true when fewer than 8 survive.
 */
export function acceptBatch(raw: unknown, species: SpeciesDef, bucket: { trigger: Trigger; mood: Mood }, pool: readonly Line[], opts: AcceptOptions): AcceptResult {
  const now = opts.now ?? Date.now();
  const rejected: AcceptResult['rejected'] = [];
  const out: GeneratedLine[] = [];
  const obj = parseObjectWith(raw, 'lines');
  const items: unknown[] = obj && Array.isArray(obj.lines) ? obj.lines : [];
  if (items.length === 0) return { lines: [], rejected: [{ say: '', reason: 'no-lines' }], failed: true };

  const bannedMatch = getBible(species.id)?.bannedMatch ?? [];
  const allowStage = opts.allowStage ?? DEFAULT_ALLOW_STAGE[species.id] ?? [];
  const bucketPool = pool.filter((l) => l.trigger === bucket.trigger);
  const seenNorm = new Set(bucketPool.map((l) => normalizeText(l.say)));
  const sets = bucketPool.map((l) => wordSet(l.say));
  const firstWords = new Map<string, number>();
  for (const l of bucketPool) {
    const fw = firstWordOf(l.say);
    if (fw) firstWords.set(fw, (firstWords.get(fw) ?? 0) + 1);
  }

  let bonkIndex = 0;
  for (const item of items) {
    const stripped = typeof (item as { say?: unknown })?.say === 'string' ? { ...(item as Record<string, unknown>), say: (item as { say: string }).say.replace(/\*[^*\n]*\*/g, ' ') } : item;
    const v = validateLine(stripped, species);
    const rawSay = typeof (item as { say?: unknown })?.say === 'string' ? (item as { say: string }).say : '';
    if (!v) {
      rejected.push({ say: rawSay, reason: 'invalid' });
      continue;
    }
    const f = filterOutput(v.say, { kidMode: opts.kidMode, bannedMatch, allowStage, species: species.id });
    if (!f.ok) {
      rejected.push({ say: v.say, reason: f.reason ?? 'filtered' });
      continue;
    }
    const say = f.text;
    const norm = normalizeText(say);
    if (!norm || seenNorm.has(norm)) {
      rejected.push({ say, reason: 'duplicate' });
      continue;
    }
    const ws = wordSet(say);
    if (sets.some((s) => jaccard(s, ws) > JACCARD_MAX)) {
      rejected.push({ say, reason: 'similar' });
      continue;
    }
    const fw = firstWordOf(say);
    if (fw && (firstWords.get(fw) ?? 0) >= FIRST_WORD_MAX) {
      rejected.push({ say, reason: 'opener' });
      continue;
    }
    const line: GeneratedLine = {
      id: `gen-${species.id}-${bucket.trigger}-${hash(`${now}:${norm}`)}`,
      trigger: bucket.trigger,
      mood: v.mood,
      action: v.action,
      say,
      source: 'gen',
      usedCount: 0,
      lastUsedAt: 0,
      createdAt: now,
    };
    if (v.emoji.length) line.emoji = v.emoji;
    if (bucket.trigger === 'bonk') {
      line.level = (bonkIndex % BONK_LEVELS) + 1;
      bonkIndex++;
    }
    out.push(line);
    seenNorm.add(norm);
    sets.push(ws);
    if (fw) firstWords.set(fw, (firstWords.get(fw) ?? 0) + 1);
  }
  return { lines: out, rejected, failed: out.length < BATCH_MIN_ACCEPTED };
}
