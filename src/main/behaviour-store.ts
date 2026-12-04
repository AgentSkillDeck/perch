/**
 * Persists the household's behaviour state to userData/behaviour-state.json, at most every 60 s and on quit.
 * Separate from settings.json on purpose: this changes constantly.
 *
 * Shape v2 (design/multi-pet/SPEC.md §6.1): `{ version: 2, savedAt, household: { budget, attention, director },
 * pets: { [petId]: per-pet state } }`. A v1 file (one pet: needs, memory, budget at the top level) migrates on load:
 * its pet becomes the lead's entry and its budget the household's. The budget is one for the household.
 */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { sanitizeIntroStage, type IntroStage } from '../shared/first-hello.js';

export interface BehaviourPersist {
  version: 1;
  /** v1 files only: the household budget now lives in `household.budget` */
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
  /** what is left of the first-run introduction (src/shared/first-hello.ts); missing = done (an older pet) */
  intro?: IntroStage;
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

/** Per-pet state from a v1 file or a v2 `pets[id]` entry; null when it is not one. */
export function parsePet(raw: unknown): BehaviourPersist | null {
  if (!isRecord(raw) || !isRecord(raw.needs)) return null;
  const needs: Record<string, number> = {};
  for (const [k, v] of Object.entries(raw.needs)) if (finite(v)) needs[k] = v;
  return {
    version: 1,
    savedAt: finite(raw.savedAt) ? raw.savedAt : 0,
    needs,
    ruffle: finite(raw.ruffle) ? Math.min(1, Math.max(0, raw.ruffle)) : 0,
    memory: loadMemory(raw.memory),
    faintTimes: Array.isArray(raw.faintTimes) ? raw.faintTimes.filter((t): t is number => finite(t)) : [],
    budget: loadBudget(raw.budget),
    cheekFill: finite(raw.cheekFill) ? raw.cheekFill : undefined,
    stash: finite(raw.stash) ? raw.stash : undefined,
    tapCount: finite(raw.tapCount) ? raw.tapCount : 0,
    tapDay: typeof raw.tapDay === 'string' ? raw.tapDay : '',
    lastMorningDay: typeof raw.lastMorningDay === 'string' ? raw.lastMorningDay : null,
    lastWelcomeBackAt: finite(raw.lastWelcomeBackAt) ? raw.lastWelcomeBackAt : 0,
    intro: sanitizeIntroStage(raw.intro),
  };
}

/** Household-wide state: one budget, the attention ladder / refresh / director memories (opaque here, sanitised by their owners). */
export interface HouseholdPersist {
  budget: unknown;
  attention?: unknown;
  director?: unknown;
}

export interface BehaviourFile {
  version: 2;
  savedAt: number;
  household: HouseholdPersist;
  pets: Record<string, BehaviourPersist>;
}

const PET_KEY_RE = /^p_[a-z0-9]{6}$/;

/**
 * Parse either shape. v1 (`version: 1`, one pet) becomes `{ household: { budget }, pets: { [leadId]: … } }`; v2 keeps
 * only well-formed pet entries under valid ids. Anything else is null (start fresh).
 */
export function parseBehaviourFile(raw: unknown, leadId: string): BehaviourFile | null {
  if (!isRecord(raw)) return null;
  if (raw.version === 1) {
    const pet = parsePet(raw);
    if (!pet) return null;
    return { version: 2, savedAt: pet.savedAt, household: { budget: pet.budget }, pets: { [leadId]: { ...pet, budget: null } } };
  }
  if (raw.version !== 2) return null;
  const pets: Record<string, BehaviourPersist> = {};
  if (isRecord(raw.pets)) {
    for (const [id, v] of Object.entries(raw.pets)) {
      if (!PET_KEY_RE.test(id)) continue;
      const p = parsePet(v);
      if (p) pets[id] = { ...p, budget: null };
    }
  }
  const h = isRecord(raw.household) ? raw.household : {};
  return {
    version: 2,
    savedAt: finite(raw.savedAt) ? raw.savedAt : 0,
    household: { budget: loadBudget(h.budget), attention: h.attention, director: h.director },
    pets,
  };
}

export class BehaviourStore {
  private lastSavedAt = 0;
  private data: BehaviourFile | null = null;
  private loaded = false;
  /** something changed since the last write */
  private pending: unknown = null;

  constructor(
    private readonly file: string,
    private readonly leadId = 'p_000000',
  ) {}

  /** The whole file, read once (v1 migrated in memory; written as v2 on the next save). */
  load(): BehaviourFile | null {
    if (this.loaded) return this.data;
    this.loaded = true;
    if (!this.file || !existsSync(this.file)) return null;
    try {
      this.data = parseBehaviourFile(JSON.parse(readFileSync(this.file, 'utf8')) as unknown, this.leadId);
    } catch (err) {
      console.warn('[perch] behaviour state unreadable, starting fresh:', (err as Error).message);
      this.data = null;
    }
    return this.data;
  }

  loadPet(id: string): BehaviourPersist | null {
    return this.load()?.pets[id] ?? null;
  }

  household(): HouseholdPersist | null {
    return this.load()?.household ?? null;
  }

  private ensure(now: number): BehaviourFile {
    this.load();
    this.data ??= { version: 2, savedAt: now, household: { budget: null }, pets: {} };
    return this.data;
  }

  savePet(id: string, state: BehaviourPersist, now: number): void {
    const d = this.ensure(now);
    d.pets[id] = { ...state, budget: null };
    this.touch(now);
  }

  saveHousehold(h: HouseholdPersist, now: number): void {
    this.ensure(now).household = h;
    this.touch(now);
  }

  /** Forget pets that are neither in the household nor in "Bring back". */
  prune(keep: readonly string[]): void {
    if (!this.data) return;
    for (const id of Object.keys(this.data.pets)) if (!keep.includes(id)) delete this.data.pets[id];
  }

  private touch(now: number): void {
    this.pending = true;
    if (now - this.lastSavedAt >= SAVE_INTERVAL_MS) this.flushSync();
  }

  flushSync(): void {
    if (!this.pending) return;
    this.pending = null;
    // no file (demo mode): memory only. Writing `${''}.<pid>.tmp` would drop a stray file into the cwd.
    if (!this.file || !this.data) return;
    try {
      this.data.savedAt = Date.now();
      mkdirSync(path.dirname(this.file), { recursive: true });
      const tmp = `${this.file}.${process.pid}.tmp`;
      writeFileSync(tmp, JSON.stringify(this.data));
      renameSync(tmp, this.file);
      this.lastSavedAt = Date.now();
    } catch (err) {
      console.warn('[perch] could not save behaviour state:', (err as Error).message);
    }
  }
}
