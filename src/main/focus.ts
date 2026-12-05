/**
 * Focus with your pet, main side (src/shared/focus.ts has the rules). Holds the one FocusData, saves it to
 * `focus.json` (tmp + rename, debounced), and runs ONE timer, only while a session or a pending cheer exists:
 * nothing at all runs when focus is not in use.
 *
 * While the focus phase runs, the household is quiet (focus-flag.ts: no unprompted bubbles, sounds, set pieces or
 * wandering; the pet sits and watches). When it ends, a treat is given at once and the pet cheers once, but only
 * after the user stops typing (dropped after CHEER_WAIT_MS), and never through shy, Quiet, quiet hours, a pause, full
 * screen or a recording (the pet decides that; the treat is given either way).
 */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import {
  CHEER_WAIT_MS,
  clearDone,
  emptyFocus,
  focusView,
  nextTickMs,
  parseFocus,
  setTodo,
  spendTreat,
  startFocus,
  stopFocus,
  tickFocus,
  toggleTodo,
  type FocusData,
  type FocusView,
} from '../shared/focus.js';
import { setFocusFlag } from './focus-flag.js';

/** idle seconds below this mean the user is typing or pointing right now: the cheer waits */
export const CHEER_TYPING_SEC = 5;

export interface FocusDeps {
  /** focus.json (undefined: memory only, e.g. demo mode and tests) */
  file?: string;
  /** powerMonitor.getSystemIdleTime() */
  idleSec(): number;
  now?(): number;
  /** the end-of-focus cheer on the lead pet; it checks its own quiet gates */
  cheer(): void;
  /** a ticked to-do line: a small silent happy reaction */
  todoTicked(): void;
  /** feed the pet its favourite (a spent focus treat) */
  feedTreat(): void;
  /** what the popover shows changed */
  onChange(): void;
  setTimeout?(fn: () => void, ms: number): unknown;
  clearTimeout?(h: unknown): void;
}

export class FocusKeeper {
  private data: FocusData;
  private timer: unknown = null;
  private saveTimer: NodeJS.Timeout | null = null;
  private locked = false;
  /** ms epoch a cheer has been waiting since, or null */
  private cheerSince: number | null = null;
  private lastSavedAt = 0;
  private readonly now: () => number;

  constructor(private readonly d: FocusDeps) {
    this.now = d.now ?? Date.now;
    let raw: unknown = null;
    if (d.file && existsSync(d.file)) {
      try {
        raw = JSON.parse(readFileSync(d.file, 'utf8'));
      } catch {
        /* a bad file starts fresh */
      }
    }
    this.data = raw === null ? emptyFocus(this.now()) : parseFocus(raw, this.now());
    // a session saved by the last run carries on (its gap is not counted)
    this.applyFlag();
    this.schedule();
  }

  view(): FocusView {
    return focusView(this.data, this.now());
  }

  /** for tests and the docs: the raw data (read-only) */
  snapshot(): Readonly<FocusData> {
    return this.data;
  }

  start(minutes: number): void {
    this.data = startFocus(this.data, minutes, this.now());
    this.cheerSince = null;
    this.changed(true);
  }

  stop(): void {
    this.data = stopFocus(this.data);
    this.changed(true);
  }

  setTodo(index: number, text: string): void {
    const next = setTodo(this.data, index, text);
    if (next === this.data) return;
    this.data = next;
    this.changed(true);
  }

  toggleTodo(index: number): void {
    const r = toggleTodo(this.data, index);
    if (r.data === this.data) return;
    this.data = r.data;
    if (r.ticked) this.d.todoTicked();
    this.changed(true);
  }

  clearDone(): void {
    this.data = clearDone(this.data);
    this.changed(true);
  }

  giveTreat(): boolean {
    const r = spendTreat(this.data);
    if (!r.ok) return false;
    this.data = r.data;
    this.d.feedTreat();
    this.changed(true);
    return true;
  }

  /** the screen locked / the system is going to sleep (true), or unlocked / resumed (false) */
  setLocked(on: boolean): void {
    if (this.locked === on) return;
    this.tick(); // count up to now with the old state
    this.locked = on;
    this.tick();
  }

  /** one step: advance the session, maybe cheer, reschedule */
  tick(): void {
    const now = this.now();
    let idle = 0;
    try {
      idle = this.d.idleSec();
    } catch {
      idle = 0;
    }
    if (this.data.session) {
      const before = this.data.session;
      const r = tickFocus(this.data, { now, idleSec: idle, locked: this.locked });
      this.data = r.data;
      if (r.event === 'focusDone') this.cheerSince = now;
      const flagChanged = (before.phase === 'focus') !== (r.data.session?.phase === 'focus') || before.away !== r.data.session?.away;
      this.changed(r.event !== null || flagChanged ? true : now - this.lastSavedAt >= 60_000, r.event !== null || flagChanged);
    }
    if (this.cheerSince !== null) {
      if (now - this.cheerSince > CHEER_WAIT_MS || now < this.cheerSince) this.cheerSince = null;
      else if (!this.locked && idle >= CHEER_TYPING_SEC) {
        this.cheerSince = null;
        this.d.cheer();
      }
    }
    this.schedule();
  }

  flush(): void {
    if (this.saveTimer) {
      clearTimeout(this.saveTimer);
      this.saveTimer = null;
    }
    this.write();
  }

  destroy(): void {
    this.clear();
    this.flush();
    setFocusFlag('off');
  }

  private changed(save: boolean, notify = true): void {
    this.applyFlag();
    if (save) this.save();
    this.schedule();
    if (notify) this.d.onChange();
  }

  private applyFlag(): void {
    const s = this.data.session;
    setFocusFlag(s && s.phase === 'focus' ? (s.away ? 'away' : 'on') : 'off');
  }

  private clear(): void {
    if (this.timer !== null) (this.d.clearTimeout ?? clearTimeout)(this.timer as NodeJS.Timeout);
    this.timer = null;
  }

  private schedule(): void {
    this.clear();
    const now = this.now();
    let ms = nextTickMs(this.data.session, now);
    if (this.cheerSince !== null) ms = Math.min(ms ?? 5000, 5000);
    if (ms === null) return;
    const set = this.d.setTimeout ?? ((fn: () => void, t: number) => setTimeout(fn, t).unref());
    this.timer = set(() => {
      this.timer = null;
      this.tick();
    }, ms);
  }

  private save(): void {
    this.lastSavedAt = this.now();
    if (!this.d.file || this.saveTimer) return;
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      this.write();
    }, 1000);
    this.saveTimer.unref?.();
  }

  private write(): void {
    if (!this.d.file) return;
    try {
      mkdirSync(path.dirname(this.d.file), { recursive: true });
      const tmp = `${this.d.file}.${process.pid}.tmp`;
      writeFileSync(tmp, JSON.stringify(this.data), 'utf8');
      renameSync(tmp, this.d.file);
    } catch {
      /* best effort */
    }
  }
}
