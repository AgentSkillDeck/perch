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
        memory: isRecord(raw.memory) && Array.isArray(raw.memory.history) ? (raw.memory as BehaviourPersist['memory']) : null,
        faintTimes: Array.isArray(raw.faintTimes) ? raw.faintTimes.filter((t): t is number => typeof t === 'number') : [],
        budget: raw.budget ?? null,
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
