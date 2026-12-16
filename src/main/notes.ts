/**
 * "Deliver a note", main side (src/shared/notes.ts has the rules). Holds the notes on the desktop, saves them to
 * `notes.json` (tmp + rename, debounced) and runs the one delivery errand:
 *
 *   the menu's Deliver → the pet walks to the nearer edge of its screen → picks the note up (the overlay draws it in its
 *   mouth) → drags it back → drops it with a small happy hop → the note's own window appears where it landed.
 *
 * Only ever on request. A paused or hiding pet (shy) does not walk: the note is simply put down, silently. Quiet and
 * quiet hours keep the hop silent (the controller's own sound gate). If the errand stalls (the pet is grabbed, a walk
 * never ends), the note is put down anyway after deliveryWaitMs. No timer runs unless an errand or a save is pending.
 *
 * No Electron imports: src/main/index.ts supplies everything, and tests/notes.test.ts drives it with fakes.
 */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { Rect } from '../shared/ipc.js';
import {
  cleanNoteText,
  deliveryWaitMs,
  isNoteColor,
  DEFAULT_NOTE_COLOR,
  newNoteId,
  noteRefusal,
  notesView,
  NOTES_MAX,
  NOTE_H,
  NOTE_W,
  parseNotes,
  placeNote,
  planDelivery,
  restoreNote,
  sanitizeFrom,
  type DeskNote,
  type NoteRefusal,
  type NotesView,
} from '../shared/notes.js';

/** The pet the menu's actions are for, as the errand needs it. */
export interface NotePet {
  petId: string;
  name: string;
  /** feet x, global DIP */
  x: number;
  width: number;
  /** DIP/s */
  walkSpeed: number;
  /** the work area of the pet's display */
  area: Rect;
  /** awake enough to walk: not paused, not hiding (shy) */
  canWalk: boolean;
}

export interface NoteWindows {
  open(n: DeskNote, fresh: boolean): void;
  close(id: string): void;
  /** put an open note's window where the note now is */
  move(n: DeskNote): void;
  /** shy mode (screen share, meeting): hide every note, or show them again */
  setHidden(on: boolean): void;
}

export interface NoteDeps {
  /** notes.json (undefined: memory only, e.g. demo mode and tests) */
  file?: string;
  now?(): number;
  rand?(): number;
  /** the pet the menu's actions are for (null: the lead) */
  pet(petId: string | null): NotePet | null;
  /** every display's work area (the first is the primary) */
  workAreas(): Rect[];
  /** start the errand on the household's script queue; false = it can't (then the note is put down at once) */
  errand(petId: string, plan: { edgeX: number; dropX: number }, hooks: { picked(): void; dropped(): void }): boolean;
  /** the note in the pet's mouth (null: nothing carried) */
  carry(v: { petId: string; color: string } | null): void;
  /** the happy hop after the drop; the pet's own gates keep it silent in Quiet */
  cheer(petId: string): void;
  /** a short line from the pet (a refusal) */
  say(petId: string, text: string): void;
  windows: NoteWindows;
  /** what the menu shows changed */
  onChange(): void;
  setTimeout?(fn: () => void, ms: number): unknown;
  clearTimeout?(h: unknown): void;
}

const SAVE_DEBOUNCE_MS = 800;

export class NoteKeeper {
  private notes: DeskNote[];
  private pending: { note: DeskNote; petId: string; timer: unknown } | null = null;
  private saveTimer: unknown = null;
  private hidden = false;
  private readonly now: () => number;

  constructor(private readonly d: NoteDeps) {
    this.now = d.now ?? Date.now;
    let raw: unknown = null;
    if (d.file && existsSync(d.file)) {
      try {
        raw = JSON.parse(readFileSync(d.file, 'utf8'));
      } catch {
        /* a bad file starts with a clean desk */
      }
    }
    this.notes = parseNotes(raw);
  }

  /** Open the saved notes' windows (once the app is ready), on today's screens. */
  start(): void {
    const areas = this.d.workAreas();
    this.notes = this.notes.map((n) => restoreNote(n, areas));
    for (const n of this.notes) this.d.windows.open(n, false);
  }

  list(): readonly DeskNote[] {
    return this.notes;
  }

  view(): NotesView {
    return notesView(this.notes, this.pending !== null);
  }

  /** The menu's Deliver, for the pet the menu is on. 'ok' = on its way (or already down); otherwise the pet says why not. */
  deliver(rawText: string, rawColor: string, forPet: string | null = null): 'ok' | NoteRefusal {
    const pet = this.d.pet(forPet);
    const name = pet?.name || 'Your pet';
    const text = cleanNoteText(rawText);
    const refuse = (r: NoteRefusal): NoteRefusal => {
      if (pet) this.d.say(pet.petId, noteRefusal(r, name));
      return r;
    };
    if (!text) return refuse('empty');
    if (this.pending) return refuse('busy');
    if (this.notes.length >= NOTES_MAX) return refuse('full');
    const color = isNoteColor(rawColor) ? rawColor : DEFAULT_NOTE_COLOR;
    const area = pet?.area ?? this.d.workAreas()[0] ?? { x: 0, y: 0, width: 1280, height: 800 };
    const startX = pet?.x ?? area.x + area.width / 2;
    const plan = planDelivery(area, { x: startX, width: pet?.width ?? 0 }, this.notes);
    const note: DeskNote = { id: this.freshId(), text, color, x: plan.note.x, y: plan.note.y, at: this.now(), from: sanitizeFrom(pet?.name ?? '') };
    if (!pet || !pet.canWalk) {
      this.land(note, null);
      return 'ok';
    }
    const petId = pet.petId;
    const errand = {
      picked: () => {
        if (this.pending?.note === note) this.d.carry({ petId, color });
      },
      dropped: () => {
        if (this.pending?.note === note) this.land(note, petId);
      },
    };
    const set = this.d.setTimeout ?? ((fn: () => void, ms: number) => setTimeout(fn, ms));
    this.pending = { note, petId, timer: null };
    if (!this.d.errand(petId, { edgeX: plan.edgeX, dropX: plan.dropX }, errand)) {
      this.pending = null;
      this.land(note, null);
      return 'ok';
    }
    // the errand may have finished in the same tick (a pet already at both spots)
    if (this.pending?.note === note) {
      this.pending.timer = set(() => {
        if (this.pending?.note === note) {
          this.pending.timer = null;
          this.land(note, null);
        }
      }, deliveryWaitMs(startX, plan.edgeX, plan.dropX, pet.walkSpeed));
      this.d.onChange();
    }
    return 'ok';
  }

  /**
   * Shy mode is on (a screen share, the camera): the notes are private text, so they hide too, and come back when it
   * ends. Notes delivered meanwhile are kept and appear then.
   */
  setHidden(on: boolean): void {
    if (this.hidden === on) return;
    this.hidden = on;
    this.d.windows.setHidden(on);
  }

  /** The note's ✕. */
  dismiss(id: string): void {
    const i = this.notes.findIndex((n) => n.id === id);
    if (i < 0) return;
    this.notes = this.notes.filter((n) => n.id !== id);
    this.d.windows.close(id);
    this.save();
    this.d.onChange();
  }

  /** A note window was dragged: remember where (kept on a screen; the window is put back if it was not). */
  moved(id: string, x: number, y: number): void {
    const n = this.notes.find((v) => v.id === id);
    if (!n || !Number.isFinite(x) || !Number.isFinite(y)) return;
    const moved = { ...n, x: Math.round(x), y: Math.round(y) };
    const kept = restoreNote(moved, this.d.workAreas());
    this.notes = this.notes.map((v) => (v.id === id ? kept : v));
    if (kept !== moved) this.d.windows.move(kept);
    this.save();
  }

  /** Screens were added, removed or rearranged: bring every note onto one. */
  displaysChanged(): void {
    const areas = this.d.workAreas();
    let changed = false;
    this.notes = this.notes.map((n) => {
      const r = restoreNote(n, areas);
      if (r !== n) {
        changed = true;
        this.d.windows.move(r);
      }
      return r;
    });
    if (changed) this.save();
  }

  flush(): void {
    if (this.saveTimer !== null) {
      (this.d.clearTimeout ?? clearTimeout)(this.saveTimer as NodeJS.Timeout);
      this.saveTimer = null;
    }
    this.write();
  }

  /** On quit: an errand still on its way is saved where it was going (its window opens on the next launch). */
  destroy(): void {
    const p = this.pending;
    if (p) {
      if (p.timer !== null) (this.d.clearTimeout ?? clearTimeout)(p.timer as NodeJS.Timeout);
      this.pending = null;
      if (this.notes.length < NOTES_MAX) this.notes = [...this.notes, p.note];
    }
    this.flush();
  }

  private land(note: DeskNote, cheerFor: string | null): void {
    if (this.pending?.note === note) {
      if (this.pending.timer !== null) (this.d.clearTimeout ?? clearTimeout)(this.pending.timer as NodeJS.Timeout);
      this.pending = null;
      this.d.carry(null);
    }
    if (this.notes.length >= NOTES_MAX) return;
    // the planned spot, unless a note was dragged onto it meanwhile
    let n = note;
    if (this.notes.some((o) => overlapping(o, note))) {
      const areas = this.d.workAreas();
      const area = areas.find((a) => inside(a, note)) ?? areas[0];
      if (area) n = { ...note, ...placeNote(area, this.notes, note.x + NOTE_W / 2) };
    }
    this.notes = [...this.notes, n];
    this.d.windows.open(n, true);
    if (cheerFor) this.d.cheer(cheerFor);
    this.save();
    this.d.onChange();
  }

  private freshId(): string {
    const taken = (id: string) => this.notes.some((n) => n.id === id);
    for (let i = 0; i < 5; i++) {
      const id = newNoteId(this.d.rand);
      if (!taken(id)) return id;
    }
    // a random source that keeps repeating itself (tests): count up from the clock instead
    for (let k = 0; ; k++) {
      const id = `n_${(this.now() + k).toString(36).slice(-8).padStart(6, '0')}`;
      if (!taken(id)) return id;
    }
  }

  private save(): void {
    if (!this.d.file || this.saveTimer !== null) return;
    const set = this.d.setTimeout ?? ((fn: () => void, ms: number) => setTimeout(fn, ms).unref());
    this.saveTimer = set(() => {
      this.saveTimer = null;
      this.write();
    }, SAVE_DEBOUNCE_MS);
  }

  private write(): void {
    if (!this.d.file) return;
    try {
      mkdirSync(path.dirname(this.d.file), { recursive: true });
      const tmp = `${this.d.file}.${process.pid}.tmp`;
      writeFileSync(tmp, JSON.stringify({ version: 1, notes: this.notes }), 'utf8');
      renameSync(tmp, this.d.file);
    } catch {
      /* best effort */
    }
  }
}

function inside(a: Rect, n: { x: number; y: number }): boolean {
  return n.x >= a.x && n.x < a.x + a.width && n.y >= a.y && n.y < a.y + a.height;
}

function overlapping(a: { x: number; y: number }, b: { x: number; y: number }): boolean {
  return Math.abs(a.x - b.x) < NOTE_W && Math.abs(a.y - b.y) < NOTE_H;
}
