/**
 * Persists the pet's behaviour state (needs, chooser memory, faint times,
 * budget) to userData/behaviour-state.json, at most every 60 s and on quit.
 * Separate from settings.json on purpose: this changes constantly.
 */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';

export interface BehaviourPersist {
  version: 1;
  savedAt: number;
  needs: Record<string, number>;
  ruffle: number;
  memory: { history: string[]; lastPlayed: Record<string, number>; playsToday: Record<string, number>; day: string } | null;
  faintTimes: number[];
  budget: unknown;
  tapCount: number;
  tapDay: string;
  lastMorningDay: string | null;
  lastWelcomeBackAt: number;
  /** hamster cheek fill 0..3 and stash pile 0..4 (kept through sleep; reset by hoard / food coma) */
  cheekFill?: number;
  stash?: number;
}

export const SAVE_INTERVAL_MS = 60_000;

const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** Chooser memory, field by field: a hand-edited file must not feed non-strings or NaN into the chooser (review L12). */
export function loadMemory(raw: unknown): BehaviourPersist['memory'] {
  if (!isRecord(raw) || !Array.isArray(raw.history)) return null;
  const nums = (o: unknown): Record<string, number> => {
    const out: Record<string, number> = {};
    if (isRecord(o)) for (const [k, v] of Object.entries(o)) if (finite(v)) out[k] = v;
    return out;
  };
  return {
    history: raw.history.filter((h): h is string => typeof h === 'string').slice(-64),
    lastPlayed: nums(raw.lastPlayed),
    playsToday: nums(raw.playsToday),
    day: typeof raw.day === 'string' ? raw.day : '',
  };
}

/** Budget tokens must be finite numbers; anything else means "no saved budget" (fresh default) (review L12). */
export function loadBudget(raw: unknown): BehaviourPersist['budget'] {
  if (!isRecord(raw) || !isRecord(raw.tokens) || !finite(raw.updatedAt)) return null;
  const tokens: Record<string, number> = {};
  for (const [k, v] of Object.entries(raw.tokens)) {
    if (!finite(v)) return null;
    tokens[k] = v;
  }
  return {
    ...raw,
    tokens,
    updatedAt: raw.updatedAt,
    silentUntil: finite(raw.silentUntil) ? raw.silentUntil : 0,
    declines: finite(raw.declines) ? raw.declines : 0,
    invitePausedUntil: finite(raw.invitePausedUntil) ? raw.invitePausedUntil : 0,
  } as BehaviourPersist['budget'];
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

export class BehaviourStore {
  private lastSavedAt = 0;
  private pending: BehaviourPersist | null = null;

  constructor(private readonly file: string) {}

  load(): BehaviourPersist | null {
    if (!existsSync(this.file)) return null;
    try {
      const raw = JSON.parse(readFileSync(this.file, 'utf8')) as unknown;
      if (!isRecord(raw) || raw.version !== 1 || !isRecord(raw.needs)) return null;
      const needs: Record<string, number> = {};
      for (const [k, v] of Object.entries(raw.needs)) if (typeof v === 'number' && Number.isFinite(v)) needs[k] = v;
      return {
        version: 1,
        savedAt: typeof raw.savedAt === 'number' ? raw.savedAt : 0,
        needs,
        ruffle: typeof raw.ruffle === 'number' ? Math.min(1, Math.max(0, raw.ruffle)) : 0,
        memory: loadMemory(raw.memory),
        faintTimes: Array.isArray(raw.faintTimes) ? raw.faintTimes.filter((t): t is number => typeof t === 'number') : [],
        budget: loadBudget(raw.budget),
        cheekFill: typeof raw.cheekFill === 'number' && Number.isFinite(raw.cheekFill) ? raw.cheekFill : undefined,
        stash: typeof raw.stash === 'number' && Number.isFinite(raw.stash) ? raw.stash : undefined,
        tapCount: typeof raw.tapCount === 'number' ? raw.tapCount : 0,
        tapDay: typeof raw.tapDay === 'string' ? raw.tapDay : '',
        lastMorningDay: typeof raw.lastMorningDay === 'string' ? raw.lastMorningDay : null,
        lastWelcomeBackAt: typeof raw.lastWelcomeBackAt === 'number' ? raw.lastWelcomeBackAt : 0,
      };
    } catch (err) {
      console.warn('[perch] behaviour state unreadable, starting fresh:', (err as Error).message);
      return null;
    }
  }

  /** Save if the last write was over SAVE_INTERVAL_MS ago; otherwise remember it for flush(). */
  maybeSave(state: BehaviourPersist, now: number): void {
    this.pending = state;
    if (now - this.lastSavedAt >= SAVE_INTERVAL_MS) this.flushSync();
  }

  flushSync(): void {
    if (!this.pending) return;
    // no file (demo mode): memory only. Writing `${''}.<pid>.tmp` would drop a stray file into the cwd.
    if (!this.file) {
      this.pending = null;
      return;
    }
    const data = this.pending;
    this.pending = null;
    try {
      mkdirSync(path.dirname(this.file), { recursive: true });
      const tmp = `${this.file}.${process.pid}.tmp`;
      writeFileSync(tmp, JSON.stringify(data));
      renameSync(tmp, this.file);
      this.lastSavedAt = Date.now();
    } catch (err) {
      console.warn('[perch] could not save behaviour state:', (err as Error).message);
    }
  }
}
