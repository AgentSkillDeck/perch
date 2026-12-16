import { describe, expect, it } from 'vitest';
import {
  cleanNoteText,
  deliveryWaitMs,
  isNoteColor,
  NOTE_COLORS,
  NOTE_H,
  NOTE_MAX_CHARS,
  NOTE_MAX_LINES,
  NOTE_W,
  NOTES_MAX,
  noteColor,
  noteRefusal,
  notesView,
  parseNotes,
  placeNote,
  planDelivery,
  restoreNote,
  type DeskNote,
} from '../src/shared/notes.js';

const area = { x: 0, y: 25, width: 1440, height: 850 }; // floor at 875
const note = (over: Partial<DeskNote> = {}): DeskNote => ({ id: 'n_abc123', text: 'Hi', color: 'sun', x: 100, y: 600, at: 1, from: 'Pip', ...over });
const overlaps = (a: { x: number; y: number }, b: { x: number; y: number }) => a.x < b.x + NOTE_W && b.x < a.x + NOTE_W && a.y < b.y + NOTE_H && b.y < a.y + NOTE_H;

describe('cleanNoteText', () => {
  it('trims, collapses spaces and keeps a few short lines', () => {
    expect(cleanNoteText('  buy   milk  ')).toBe('buy milk');
    expect(cleanNoteText('one\r\ntwo\n\n\n\nthree')).toBe('one\ntwo\nthree');
    expect(cleanNoteText('a\nb\nc\nd\ne\nf')!.split('\n')).toHaveLength(NOTE_MAX_LINES);
  });
  it('drops control characters and caps the length', () => {
    expect(cleanNoteText('hi\u0007 there‮')).toBe('hi there');
    expect(cleanNoteText('x'.repeat(500))!.length).toBe(NOTE_MAX_CHARS);
  });
  it('gives null for nothing to say or junk', () => {
    expect(cleanNoteText('   \n  ')).toBeNull();
    expect(cleanNoteText(42)).toBeNull();
    expect(cleanNoteText(undefined)).toBeNull();
  });
});

describe('colours', () => {
  it('has a few paper colours with names and a default', () => {
    expect(NOTE_COLORS.length).toBeGreaterThanOrEqual(3);
    expect(isNoteColor('sun')).toBe(true);
    expect(isNoteColor('plaid')).toBe(false);
    expect(noteColor('nope').id).toBe('sun');
    for (const c of NOTE_COLORS) expect(c.paper).toMatch(/^#[0-9a-f]{6}$/i);
  });
  it('uses Australian/British spelling in the names', () => {
    expect(NOTE_COLORS.map((c) => c.name).join(' ')).not.toMatch(/color/i);
  });
});

describe('parseNotes', () => {
  it('keeps good notes and drops junk, up to the cap', () => {
    const raw = { notes: [note(), { id: 'bad id', text: 'x' }, note({ id: 'n_def456', text: '  hello  ', color: 'plaid' as never }), note({ id: 'n_ghi789' }), note({ id: 'n_jkl012' })] };
    const out = parseNotes(raw);
    expect(out.map((n) => n.id)).toEqual(['n_abc123', 'n_def456', 'n_ghi789'].slice(0, NOTES_MAX));
    expect(out[1].text).toBe('hello');
    expect(out[1].color).toBe('sun');
  });
  it('drops repeated ids and non-finite positions', () => {
    expect(parseNotes({ notes: [note(), note()] })).toHaveLength(1);
    expect(parseNotes({ notes: [note({ x: Number.NaN })] })).toHaveLength(0);
    expect(parseNotes(null)).toEqual([]);
    expect(parseNotes({ notes: 'x' })).toEqual([]);
  });
  it('cleans the signature', () => {
    expect(parseNotes({ notes: [note({ from: '  Pip\n  the   frog ' })] })[0].from).toBe('Pip the frog');
    expect(parseNotes({ notes: [note({ from: 3 as never })] })[0].from).toBe('');
  });
});

describe('placeNote', () => {
  it('sits on the floor of the work area, centred on the wanted x', () => {
    const p = placeNote(area, [], 700);
    expect(p.x + NOTE_W / 2).toBe(700);
    expect(p.y + NOTE_H).toBeLessThanOrEqual(area.y + area.height);
    expect(p.y + NOTE_H).toBeGreaterThan(area.y + area.height - 60);
  });
  it('stays inside the work area near the edges', () => {
    expect(placeNote(area, [], -50).x).toBeGreaterThanOrEqual(area.x);
    const r = placeNote(area, [], 5000);
    expect(r.x + NOTE_W).toBeLessThanOrEqual(area.x + area.width);
  });
  it('never covers a note that is already there', () => {
    const first = placeNote(area, [], 700);
    const second = placeNote(area, [first], 700);
    expect(overlaps(first, second)).toBe(false);
    const third = placeNote(area, [first, second], 700);
    expect(overlaps(third, first) || overlaps(third, second)).toBe(false);
    // the nearest free spot, not the far side of the screen
    expect(Math.abs(second.x + NOTE_W / 2 - 700)).toBeLessThan(NOTE_W * 2);
  });
  it('stacks upwards on a screen too narrow for a row', () => {
    const tiny = { x: 0, y: 0, width: NOTE_W + 10, height: 800 };
    const a = placeNote(tiny, [], 50);
    const b = placeNote(tiny, [a], 50);
    expect(overlaps(a, b)).toBe(false);
    expect(b.y).toBeLessThan(a.y);
  });
  it('works on a display left of or above the primary (negative coordinates)', () => {
    const left = { x: -1920, y: -200, width: 1920, height: 1080 };
    const p = placeNote(left, [], -900);
    expect(p.x).toBeGreaterThanOrEqual(-1920);
    expect(p.x + NOTE_W).toBeLessThanOrEqual(0);
    expect(p.y + NOTE_H).toBeLessThanOrEqual(880);
  });
});

describe('planDelivery', () => {
  const pet = { x: 400, width: 90 };
  it('goes to the nearer edge, then brings the note back towards where it was', () => {
    const p = planDelivery(area, pet, []);
    expect(p.side).toBe('left');
    expect(p.edgeX).toBe(area.x);
    // the pet drags the note in front of it, walking away from the edge
    expect(p.dropX).toBeLessThan(p.note.x + NOTE_W / 2);
    expect(p.dropX).toBeGreaterThan(p.edgeX);
    const r = planDelivery(area, { x: 1300, width: 90 }, []);
    expect(r.side).toBe('right');
    expect(r.edgeX).toBe(area.x + area.width);
    expect(r.dropX).toBeGreaterThan(r.note.x + NOTE_W / 2);
  });
  it('puts the note where no other note is', () => {
    const first = planDelivery(area, pet, []).note;
    const second = planDelivery(area, pet, [first]).note;
    expect(overlaps(first, second)).toBe(false);
  });
  it('keeps the note in the work area when the pet stands at the very edge', () => {
    const p = planDelivery(area, { x: 30, width: 90 }, []);
    expect(p.note.x).toBeGreaterThanOrEqual(area.x);
  });
});

describe('deliveryWaitMs', () => {
  it('covers both walks with room to spare, within sane bounds', () => {
    const ms = deliveryWaitMs(400, 0, 300, 100);
    expect(ms).toBeGreaterThan(((400 + 300) / 100) * 1000);
    expect(deliveryWaitMs(0, 0, 0, 100)).toBeGreaterThanOrEqual(6000);
    expect(deliveryWaitMs(0, 100_000, 0, 10)).toBeLessThanOrEqual(45_000);
    expect(deliveryWaitMs(0, 400, 0, 0)).toBeLessThanOrEqual(45_000);
  });
});

describe('restoreNote', () => {
  const primary = { x: 0, y: 25, width: 1440, height: 850 };
  it('leaves a note that is still on a screen where it was', () => {
    const n = note({ x: 200, y: 300 });
    expect(restoreNote(n, [primary])).toEqual(n);
  });
  it('brings a note back from a screen that went away', () => {
    const n = note({ x: 3000, y: 300 });
    const r = restoreNote(n, [primary]);
    expect(r.x + NOTE_W).toBeLessThanOrEqual(primary.x + primary.width);
    expect(r.x).toBeGreaterThanOrEqual(primary.x);
    expect(r.y).toBe(300);
  });
  it('pulls a note that hangs half off a screen fully onto it', () => {
    const r = restoreNote(note({ x: 1400, y: 860 }), [primary]);
    expect(r.x + NOTE_W).toBeLessThanOrEqual(1440);
    expect(r.y + NOTE_H).toBeLessThanOrEqual(875);
  });
});

describe('notesView and refusals', () => {
  it('says how many there are and whether one more fits', () => {
    expect(notesView([])).toMatchObject({ count: 0, max: NOTES_MAX, full: false });
    const full = Array.from({ length: NOTES_MAX }, (_, i) => note({ id: `n_abc12${i}` }));
    expect(notesView(full).full).toBe(true);
    expect(notesView([], true).busy).toBe(true);
  });
  it('has short, warm refusals', () => {
    expect(noteRefusal('full', 'Pip')).toMatch(/✕/);
    expect(noteRefusal('busy', 'Pip')).toMatch(/Pip/);
    for (const r of ['full', 'busy', 'empty'] as const) expect(noteRefusal(r, 'Pip').length).toBeLessThan(80);
  });
});

// ---------------------------------------------------------------------------------------------------------------
// The menu action
// ---------------------------------------------------------------------------------------------------------------

import { HOME_ACTION_TYPES, MENU_ACTION_TYPES, parseMenuAction } from '../src/shared/popover.js';

describe('deliverNote menu action', () => {
  it('is on the popover allow-list and not the Den one', () => {
    expect(MENU_ACTION_TYPES).toContain('deliverNote');
    expect(HOME_ACTION_TYPES as readonly string[]).not.toContain('deliverNote');
  });
  it('validates text and colour', () => {
    expect(parseMenuAction({ type: 'deliverNote', text: '  hi  ', color: 'rose' })).toEqual({ type: 'deliverNote', text: 'hi', color: 'rose' });
    expect(parseMenuAction({ type: 'deliverNote', text: 'hi' })).toEqual({ type: 'deliverNote', text: 'hi', color: 'sun' });
    expect(parseMenuAction({ type: 'deliverNote', text: 'hi', color: 'plaid' })).toEqual({ type: 'deliverNote', text: 'hi', color: 'sun' });
    expect(parseMenuAction({ type: 'deliverNote', text: '   ' })).toBeNull();
    expect(parseMenuAction({ type: 'deliverNote', text: 7 })).toBeNull();
    expect(parseMenuAction({ type: 'deliverNote', text: 'hi' }, HOME_ACTION_TYPES)).toBeNull();
  });
});

// ---------------------------------------------------------------------------------------------------------------
// NoteKeeper (main): notes.json, the errand and its fallback, windows
// ---------------------------------------------------------------------------------------------------------------

import { mkdtempSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { NoteKeeper, type NotePet } from '../src/main/notes.js';

function rig(opts: { file?: string; pet?: Partial<NotePet> | null; errand?: boolean; areas?: { x: number; y: number; width: number; height: number }[] } = {}) {
  let now = 1_000_000;
  const timers: { fn: () => void; at: number; id: number }[] = [];
  let tid = 0;
  const calls = { open: [] as { id: string; fresh: boolean; x: number; y: number }[], close: [] as string[], move: [] as string[], carry: [] as unknown[], cheer: [] as string[], say: [] as string[], hidden: [] as boolean[], change: 0 };
  let hooks: { picked(): void; dropped(): void } | null = null;
  let plan: { edgeX: number; dropX: number } | null = null;
  const pet: NotePet | null = opts.pet === null ? null : { petId: 'p_aaaaaa', name: 'Pip', x: 400, width: 90, walkSpeed: 100, area, canWalk: true, ...opts.pet };
  const k = new NoteKeeper({
    file: opts.file,
    now: () => now,
    rand: () => 0.5,
    pet: () => pet,
    workAreas: () => opts.areas ?? [area],
    errand: (petId, p, h) => {
      if (opts.errand === false) return false;
      hooks = h;
      plan = p;
      return true;
    },
    carry: (v) => calls.carry.push(v),
    cheer: (id) => calls.cheer.push(id),
    say: (_id, text) => calls.say.push(text),
    windows: {
      open: (n, fresh) => calls.open.push({ id: n.id, fresh, x: n.x, y: n.y }),
      close: (id) => calls.close.push(id),
      move: (n) => calls.move.push(n.id),
      setHidden: (on) => calls.hidden.push(on),
    },
    onChange: () => calls.change++,
    setTimeout: (fn, ms) => {
      timers.push({ fn, at: now + ms, id: ++tid });
      return tid;
    },
    clearTimeout: (h) => {
      const i = timers.findIndex((t) => t.id === h);
      if (i >= 0) timers.splice(i, 1);
    },
  });
  const advance = (ms: number) => {
    now += ms;
    for (;;) {
      const due = timers.filter((t) => t.at <= now).sort((a, b) => a.at - b.at)[0];
      if (!due) break;
      timers.splice(timers.indexOf(due), 1);
      due.fn();
    }
  };
  return { k, calls, advance, timers, hooks: () => hooks, plan: () => plan };
}

describe('NoteKeeper', () => {
  it('sends the pet on the errand: carry at the edge, then the note lands with a cheer', () => {
    const r = rig();
    expect(r.k.deliver('Stretch!', 'mint')).toBe('ok');
    expect(r.plan()).toMatchObject({ edgeX: 0 });
    expect(r.k.view().busy).toBe(true);
    expect(r.calls.open).toHaveLength(0);
    r.hooks()!.picked();
    expect(r.calls.carry.at(-1)).toEqual({ petId: 'p_aaaaaa', color: 'mint' });
    r.hooks()!.dropped();
    expect(r.calls.carry.at(-1)).toBeNull();
    expect(r.calls.open).toHaveLength(1);
    expect(r.calls.open[0].fresh).toBe(true);
    expect(r.calls.cheer).toEqual(['p_aaaaaa']);
    expect(r.k.list()[0]).toMatchObject({ text: 'Stretch!', color: 'mint', from: 'Pip' });
    expect(r.k.view()).toMatchObject({ count: 1, busy: false });
    expect(r.timers).toHaveLength(0);
  });

  it('puts the note down anyway when the errand stalls (the pet was grabbed)', () => {
    const r = rig();
    r.k.deliver('hi', 'sun');
    r.hooks()!.picked();
    r.advance(46_000);
    expect(r.calls.open).toHaveLength(1);
    expect(r.calls.carry.at(-1)).toBeNull();
    // a late drop from the old errand does nothing
    r.hooks()!.dropped();
    expect(r.calls.open).toHaveLength(1);
    expect(r.k.list()).toHaveLength(1);
  });

  it('places the note at once when the pet cannot walk (paused or hiding): no cheer', () => {
    const r = rig({ pet: { canWalk: false } });
    expect(r.k.deliver('hi', 'sun')).toBe('ok');
    expect(r.plan()).toBeNull();
    expect(r.calls.open).toHaveLength(1);
    expect(r.calls.cheer).toEqual([]);
  });

  it('places the note at once when there is no errand runner, and with no pet at all', () => {
    const a = rig({ errand: false });
    a.k.deliver('hi', 'sun');
    expect(a.calls.open).toHaveLength(1);
    const b = rig({ pet: null });
    expect(b.k.deliver('hi', 'sun')).toBe('ok');
    expect(b.calls.open).toHaveLength(1);
    expect(b.k.list()[0].from).toBe('');
  });

  it('refuses empty notes, a second errand and more than the cap, with a short line', () => {
    const r = rig({ errand: false });
    expect(r.k.deliver('   ', 'sun')).toBe('empty');
    for (let i = 0; i < NOTES_MAX; i++) expect(r.k.deliver(`n${i}`, 'sun')).toBe('ok');
    expect(r.k.deliver('one more', 'sun')).toBe('full');
    expect(r.calls.say.at(-1)).toMatch(/✕/);
    const b = rig();
    b.k.deliver('a', 'sun');
    expect(b.k.deliver('b', 'sun')).toBe('busy');
    expect(b.calls.say.at(-1)).toMatch(/Pip/);
  });

  it('never stacks notes on top of each other', () => {
    const r = rig({ errand: false });
    r.k.deliver('a', 'sun');
    r.k.deliver('b', 'sun');
    const [a, b] = r.k.list();
    expect(overlaps(a, b)).toBe(false);
  });

  it('dismisses a note: closes its window and forgets it', () => {
    const r = rig({ errand: false });
    r.k.deliver('a', 'sun');
    const id = r.k.list()[0].id;
    r.k.dismiss(id);
    expect(r.calls.close).toEqual([id]);
    expect(r.k.list()).toEqual([]);
    r.k.dismiss('n_nothere'); // unknown: nothing happens
    expect(r.calls.close).toHaveLength(1);
  });

  it('remembers where a note was dragged, kept on a screen', () => {
    const r = rig({ errand: false });
    r.k.deliver('a', 'sun');
    const id = r.k.list()[0].id;
    r.k.moved(id, 300, 200);
    expect(r.k.list()[0]).toMatchObject({ x: 300, y: 200 });
    r.k.moved(id, 99_999, 200);
    expect(r.k.list()[0].x).toBe(area.x + area.width - NOTE_W);
    expect(r.calls.move).toContain(id); // the window is put back on the screen
  });

  it('saves to notes.json and brings the notes back after a restart, without the wobble', () => {
    const dir = mkdtempSync(join(tmpdir(), 'perch-notes-'));
    const file = join(dir, 'notes.json');
    const a = rig({ file, errand: false });
    a.k.deliver('keep me', 'sky');
    a.k.flush();
    expect(existsSync(file)).toBe(true);
    expect(JSON.parse(readFileSync(file, 'utf8')).notes[0].text).toBe('keep me');
    const b = rig({ file });
    b.k.start();
    expect(b.k.list()).toHaveLength(1);
    expect(b.calls.open).toEqual([expect.objectContaining({ fresh: false })]);
  });

  it('starts empty from a broken file, and moves notes off a screen that went away', () => {
    const dir = mkdtempSync(join(tmpdir(), 'perch-notes-'));
    const bad = join(dir, 'bad.json');
    writeFileSync(bad, '{nope', 'utf8');
    expect(rig({ file: bad }).k.list()).toEqual([]);
    const gone = join(dir, 'gone.json');
    writeFileSync(gone, JSON.stringify({ notes: [note({ x: 3000, y: 300 })] }), 'utf8');
    const r = rig({ file: gone });
    r.k.start();
    expect(r.calls.open[0].x).toBeLessThanOrEqual(area.x + area.width - NOTE_W);
  });

  it('re-homes the notes when the screens change', () => {
    const second = { x: 1440, y: 0, width: 1920, height: 1080 };
    const areas = [area, second];
    const r = rig({ errand: false, areas });
    r.k.deliver('a', 'sun');
    r.k.moved(r.k.list()[0].id, 1600, 300); // on the second screen
    expect(r.k.list()[0].x).toBe(1600);
    areas.pop(); // it was unplugged
    r.k.displaysChanged();
    expect(r.calls.move).toHaveLength(1);
    expect(r.k.list()[0].x).toBeLessThanOrEqual(area.x + area.width - NOTE_W);
    r.k.displaysChanged(); // nothing to do the second time
    expect(r.calls.move).toHaveLength(1);
  });

  it('keeps a note that was still on its way when Perch quits, without opening a window then', () => {
    const dir = mkdtempSync(join(tmpdir(), 'perch-notes-'));
    const file = join(dir, 'notes.json');
    const a = rig({ file });
    a.k.deliver('mid-errand', 'sun');
    a.k.destroy();
    expect(a.calls.open).toHaveLength(0);
    expect(a.timers).toHaveLength(0);
    expect(JSON.parse(readFileSync(file, 'utf8')).notes[0].text).toBe('mid-errand');
  });

  it('hides every note while shy mode is on (screen shares, meetings) and shows them again after', () => {
    const r = rig({ errand: false });
    r.k.deliver('private', 'sun');
    r.k.setHidden(true);
    r.k.setHidden(true); // no repeat
    expect(r.calls.hidden).toEqual([true]);
    expect(r.k.list()).toHaveLength(1); // hidden, not forgotten
    r.k.setHidden(false);
    expect(r.calls.hidden).toEqual([true, false]);
  });

  it('the lead pet reports shy on and off, main wires it to the notes, and a hidden set opens new notes hidden', () => {
    const pc = readFileSync(join(__dirname, '../src/main/pet-controller.ts'), 'utf8');
    expect(pc).toMatch(/this\.onShyChange\?\.\(true\)/);
    expect(pc).toMatch(/this\.onShyChange\?\.\(false\)/);
    const idx = readFileSync(join(__dirname, '../src/main/index.ts'), 'utf8');
    expect(idx).toMatch(/onShyChange = \(on\) => noteKeeper\.setHidden\(on\)/);
    expect(idx).toMatch(/noteKeeper\.setHidden\(leadPet\.isShy\(\)\)/);
    const win = readFileSync(join(__dirname, '../src/main/note-windows.ts'), 'utf8');
    expect(win).toMatch(/if \(!this\.hidden\) win\.showInactive\(\)/);
  });

  it('runs no timer while idle', () => {
    const r = rig({ errand: false });
    r.k.deliver('a', 'sun');
    r.k.flush();
    expect(r.timers).toHaveLength(0);
  });
});

import { errandSteps, CARRIED_NOTE_PX } from '../src/shared/notes.js';

describe('the errand script', () => {
  it('walks to the edge, looks, picks up, walks back and drops: in that order, each walk asked twice (a line on the way ends a scripted walk)', () => {
    const s = errandSteps({ edgeX: 0, dropX: 300 });
    expect(s.map((x) => x.type)).toEqual(['goTo', 'goTo', 'anim', 'picked', 'goTo', 'goTo', 'dropped']);
    // keen on the way out, careful on the way back with the note
    expect(s[0]).toMatchObject({ x: 0, run: true });
    expect(s[1]).toMatchObject({ x: 0, run: true });
    expect(s[4]).toMatchObject({ x: 300, run: false });
    expect(s[5]).toMatchObject({ x: 300, run: false });
    const look = s[2] as { anim: string; holdMs: number };
    expect(look.holdMs).toBeGreaterThan(200);
    expect(look.holdMs).toBeLessThan(2000);
  });
  it('the carried note is small enough for a mouth', () => {
    expect(CARRIED_NOTE_PX).toBeGreaterThan(14);
    expect(CARRIED_NOTE_PX).toBeLessThan(40);
  });
  it('main wires the errand through the household queue and the overlay draws the carried note at the mouth', () => {
    const hh = readFileSync(join(__dirname, '../src/main/household.ts'), 'utf8');
    expect(hh).toMatch(/deliverNoteErrand\(/);
    expect(hh).toMatch(/errandSteps\(/);
    const overlay = readFileSync(join(__dirname, '../src/renderer/overlay/main.ts'), 'utf8');
    expect(overlay).toMatch(/carrierMouth\(v\.note\.petId\)|carrierMouth\(note\.petId\)/);
  });
});

import { NOTE_CH } from '../src/shared/notes.js';
import { noteWindowOptions } from '../src/main/note-windows.js';

describe('the note window', () => {
  const ROOT = join(__dirname, '..');
  it('the preload uses exactly the channels main registers, and nothing else', () => {
    const preload = readFileSync(join(ROOT, 'src/preload/note.ts'), 'utf8');
    const used = new Set([...preload.matchAll(/ipcRenderer\.(?:on|send|invoke)\('([^']+)'/g)].map((m) => m[1]));
    expect([...used].sort()).toEqual(Object.values(NOTE_CH).sort());
    expect(preload).not.toMatch(/require\(|process\.|shell/);
    const main = readFileSync(join(ROOT, 'src/main/note-windows.ts'), 'utf8');
    expect(main).toContain('ipcMain.on(NOTE_CH.dismiss');
    expect(main).toContain('ipcMain.on(NOTE_CH.move');
    expect(main).toContain('NOTE_CH.show');
  });
  it('is built and shipped like the popover', () => {
    expect(readFileSync(join(ROOT, 'vite.config.ts'), 'utf8')).toMatch(/note: resolve\(__dirname, 'src\/renderer\/note\/index\.html'\)/);
    const html = readFileSync(join(ROOT, 'src/renderer/note/index.html'), 'utf8');
    expect(html).toMatch(/Content-Security-Policy/);
    expect(html).toMatch(/connect-src 'none'/);
  });
  it('costs nothing while it sits there: no timers, no animation frames, text only', () => {
    const page = readFileSync(join(ROOT, 'src/renderer/note/main.ts'), 'utf8');
    expect(page).not.toMatch(/setInterval|requestAnimationFrame|setTimeout/);
    expect(page).not.toMatch(/innerHTML/);
    const css = readFileSync(join(ROOT, 'src/renderer/note/note.css'), 'utf8');
    expect(css).not.toMatch(/animation-iteration-count:\s*infinite|infinite/);
  });
  it('never takes focus, sits below the pet, stays off the taskbar and keeps to itself', () => {
    const o = noteWindowOptions({ preload: '/x/note.js', x: 10, y: 20, mac: true });
    expect(o).toMatchObject({ x: 10, y: 20, width: NOTE_W, height: NOTE_H, frame: false, focusable: false, skipTaskbar: true, show: false, resizable: false, transparent: true, acceptFirstMouse: true, type: 'panel' });
    expect(noteWindowOptions({ preload: 'p', x: 0, y: 0, mac: false }).type).toBeUndefined();
    expect(o.webPreferences).toMatchObject({ sandbox: true, contextIsolation: true, nodeIntegration: false, preload: '/x/note.js', backgroundThrottling: true });
    const main = readFileSync(join(ROOT, 'src/main/note-windows.ts'), 'utf8');
    expect(main).toMatch(/showInactive\(\)/);
    expect(main).toMatch(/setAlwaysOnTop\(true, 'floating'\)/);
  });
});

import { draftAfterState, crashReopen, NOTE_CRASH_MAX } from '../src/shared/notes.js';

describe('a note never blocks clicks outside its paper', () => {
  const ROOT = join(__dirname, '..');
  const css = readFileSync(join(ROOT, 'src/renderer/note/note.css'), 'utf8');
  const rule = (sel: string) => {
    const m = css.match(new RegExp(`(^|\\n)${sel.replace('.', '\\.')} \\{([^}]*)\\}`));
    return m ? m[2] : '';
  };
  it('the paper fills the whole window: no transparent margin, no tilt that leaves corners empty', () => {
    expect(rule('.paper')).toMatch(/inset: 0;/);
    expect(rule('.paper')).not.toMatch(/rotate\(/);
    // the landing wobble stays inside the window too (no translate or tilt past its edges)
    const land = css.slice(css.indexOf('@keyframes land'), css.indexOf('}\n}', css.indexOf('@keyframes land')));
    expect(land).not.toMatch(/rotate\(|translate/);
    expect(land).not.toMatch(/scale\(1\.[0-9]*[1-9]/);
    // nothing reaches past the paper (the tape used to stick out above it)
    expect(rule('.tape')).not.toMatch(/top: -/);
  });
  it('the shadow comes from the system (macOS), not from a margin in the page', () => {
    expect(noteWindowOptions({ preload: 'p', x: 0, y: 0, mac: true }).hasShadow).toBe(true);
    expect(rule('.paper')).not.toMatch(/box-shadow/);
  });
});

describe('the typed note survives a refusal', () => {
  it('stays in the box until main shows it was taken (on its way, or one more on the desktop)', () => {
    const sent = { text: 'buy milk', sentText: 'buy milk', countAtSend: 1 };
    // refused (full, busy): nothing changed, the words stay
    expect(draftAfterState(sent, { count: 1, busy: false })).toEqual(sent);
    // taken: the errand is on its way
    expect(draftAfterState(sent, { count: 1, busy: true })).toEqual({ text: '', sentText: null, countAtSend: 0 });
    // taken and already down (paused: put straight down)
    expect(draftAfterState(sent, { count: 2, busy: false })).toEqual({ text: '', sentText: null, countAtSend: 0 });
    // the user typed something new meanwhile: keep the new words
    expect(draftAfterState({ ...sent, text: 'buy milk and eggs' }, { count: 2, busy: false }).text).toBe('buy milk and eggs');
    // nothing sent: nothing to do
    const idle = { text: 'draft', sentText: null, countAtSend: 0 };
    expect(draftAfterState(idle, { count: 3, busy: true })).toBe(idle);
  });
  it('the form no longer clears the words when Deliver is pressed', () => {
    const src = readFileSync(join(__dirname, '../src/renderer/popover/main.ts'), 'utf8');
    const deliver = src.slice(src.indexOf('const deliver = () =>'), src.indexOf("form.addEventListener('submit'"));
    expect(deliver).not.toMatch(/noteDraft = ''/);
    expect(deliver).not.toMatch(/input\.value = ''/);
    expect(src).toMatch(/draftAfterState\(/);
  });
});

describe('a crashed note comes back', () => {
  it('is reopened from the saved note, a few times a minute at most', () => {
    let times: number[] = [];
    for (let i = 0; i < NOTE_CRASH_MAX; i++) {
      const r = crashReopen(times, 1000 + i);
      expect(r.reopen).toBe(true);
      times = r.times;
    }
    expect(crashReopen(times, 2000).reopen).toBe(false);
    // a minute later it may try again
    expect(crashReopen(times, 1000 + 61_000).reopen).toBe(true);
  });
  it('main destroys the gone window (never an invisible rectangle) and opens it again', () => {
    const win = readFileSync(join(__dirname, '../src/main/note-windows.ts'), 'utf8');
    expect(win).toMatch(/'render-process-gone'/);
    const handler = win.slice(win.indexOf("'render-process-gone'"));
    expect(handler.slice(0, 600)).toMatch(/destroy\(\)/);
    expect(handler.slice(0, 600)).toMatch(/crashReopen\(/);
    expect(handler.slice(0, 600)).toMatch(/this\.open\(/);
  });
});
