/**
 * The desk notes' windows ("Deliver a note"; src/main/notes.ts keeps the notes). One small frameless window per note
 * (at most NOTES_MAX), so a click anywhere but on a note reaches the app underneath: no click-through bookkeeping, no
 * display-sized window. Each is a non-activating panel that never takes focus, sits below the pet's overlay (the pet
 * walks in front of its notes), stays off the taskbar and follows the user across Spaces like the pet.
 *
 * IPC (sender-checked: only a note window's own top frame):
 *   note:show     main → note   what to draw (NoteShow)
 *   note:dismiss  note → main   the ✕
 *   note:move     note → main   dragged to x, y (window top-left, global DIP); `done` on release
 */
import { app, BrowserWindow, ipcMain, type BrowserWindowConstructorOptions, type IpcMainEvent } from 'electron';
import { crashReopen, NOTE_CH, NOTE_H, NOTE_W, noteColor, type DeskNote, type NoteShow } from '../shared/notes.js';
import type { NoteWindows } from './notes.js';

export function noteWindowOptions(o: { preload: string; x: number; y: number; mac: boolean; devTools?: boolean }): BrowserWindowConstructorOptions {
  return {
    x: Math.round(o.x),
    y: Math.round(o.y),
    width: NOTE_W,
    height: NOTE_H,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    // the paper fills the window edge to edge (no transparent margin that would take clicks): macOS draws its shadow
    hasShadow: o.mac,
    focusable: false,
    skipTaskbar: true,
    resizable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    alwaysOnTop: true,
    show: false,
    roundedCorners: false,
    acceptFirstMouse: true,
    title: 'Perch note',
    ...(o.mac ? { type: 'panel' as const } : {}),
    webPreferences: {
      preload: o.preload,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
      devTools: o.devTools === true,
      backgroundThrottling: true,
    },
  };
}

/** a dragged note never leaves the desktop by more than this (the keeper pulls it fully onto a screen on release) */
const MAX_COORD = 100_000;

export class NoteWindowSet implements NoteWindows {
  private wins = new Map<string, BrowserWindow>();
  /** shy mode: every note is hidden (and a new one opens hidden) until it ends */
  private hidden = false;
  /** the notes as last opened or moved (a crashed window is reopened from these) and their recent crashes */
  private notes = new Map<string, DeskNote>();
  private crashes = new Map<string, number[]>();
  private readonly onDismiss: (e: IpcMainEvent) => void;
  private readonly onMove: (e: IpcMainEvent, x: unknown, y: unknown, done: unknown) => void;

  constructor(private readonly d: { preload: string; html: string; dismissed(id: string): void; moved(id: string, x: number, y: number): void }) {
    this.onDismiss = (e) => {
      const id = this.idOf(e);
      if (id) this.d.dismissed(id);
    };
    this.onMove = (e, x, y, done) => {
      const id = this.idOf(e);
      const win = id ? this.wins.get(id) : null;
      if (!id || !win || typeof x !== 'number' || typeof y !== 'number' || !Number.isFinite(x) || !Number.isFinite(y)) return;
      const nx = Math.round(Math.min(MAX_COORD, Math.max(-MAX_COORD, x)));
      const ny = Math.round(Math.min(MAX_COORD, Math.max(-MAX_COORD, y)));
      win.setBounds({ x: nx, y: ny, width: NOTE_W, height: NOTE_H });
      if (done !== true) return;
      const n = this.notes.get(id);
      if (n) this.notes.set(id, { ...n, x: nx, y: ny });
      this.d.moved(id, nx, ny);
    };
    ipcMain.on(NOTE_CH.dismiss, this.onDismiss);
    ipcMain.on(NOTE_CH.move, this.onMove);
  }

  open(n: DeskNote, fresh: boolean): void {
    if (this.wins.has(n.id)) return;
    const mac = process.platform === 'darwin';
    const win = new BrowserWindow(noteWindowOptions({ preload: this.d.preload, x: n.x, y: n.y, mac, devTools: !app.isPackaged }));
    win.setMenu(null);
    // below the pet's overlay ('screen-saver'): the pet walks in front of the notes it brought
    win.setAlwaysOnTop(true, 'floating');
    if (mac) {
      win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: false, skipTransformProcessType: true });
      win.setHiddenInMissionControl(true);
    } else if (process.platform === 'linux') {
      win.setVisibleOnAllWorkspaces(true);
    }
    // Windows, mixed DPI: set the bounds again once it exists (as the overlay does)
    if (process.platform === 'win32') win.setBounds({ x: Math.round(n.x), y: Math.round(n.y), width: NOTE_W, height: NOTE_H });
    this.wins.set(n.id, win);
    this.notes.set(n.id, n);
    const c = noteColor(n.color);
    const show: NoteShow = { text: n.text, paper: c.paper, ink: c.ink, from: n.from, fresh };
    win.webContents.once('did-finish-load', () => {
      if (win.isDestroyed()) return;
      win.webContents.send(NOTE_CH.show, show);
      if (!this.hidden) win.showInactive();
    });
    win.on('closed', () => {
      if (this.wins.get(n.id) === win) this.wins.delete(n.id);
    });
    // a crashed page would leave an empty window that still takes clicks: destroy it at once and open the note again
    // from what is saved (a few times a minute at most; after that it stays closed until the next launch)
    win.webContents.on('render-process-gone', (_e, details) => {
      if (this.wins.get(n.id) !== win) return;
      this.wins.delete(n.id);
      if (!win.isDestroyed()) win.destroy();
      const note = this.notes.get(n.id);
      const r = crashReopen(this.crashes.get(n.id) ?? [], Date.now());
      this.crashes.set(n.id, r.times);
      console.warn(`[perch] note window gone (${details.reason})${note && r.reopen ? ', reopening' : ''}`);
      if (note && r.reopen) setTimeout(() => this.notes.has(n.id) && !this.wins.has(n.id) && this.open(note, false), 300);
    });
    void win.loadFile(this.d.html).catch(() => {
      /* a failed load leaves no window up: the note stays saved */
    });
  }

  close(id: string): void {
    const win = this.wins.get(id);
    this.wins.delete(id);
    this.notes.delete(id);
    this.crashes.delete(id);
    if (win && !win.isDestroyed()) win.destroy();
  }

  move(n: DeskNote): void {
    if (this.notes.has(n.id)) this.notes.set(n.id, n);
    const win = this.wins.get(n.id);
    if (win && !win.isDestroyed()) win.setBounds({ x: Math.round(n.x), y: Math.round(n.y), width: NOTE_W, height: NOTE_H });
  }

  setHidden(on: boolean): void {
    this.hidden = on;
    for (const win of this.wins.values()) {
      if (win.isDestroyed() || win.webContents.isLoading()) continue;
      if (on) win.hide();
      else win.showInactive();
    }
  }

  /** Perch is quitting. */
  destroy(): void {
    ipcMain.removeListener(NOTE_CH.dismiss, this.onDismiss);
    ipcMain.removeListener(NOTE_CH.move, this.onMove);
    for (const id of [...this.wins.keys()]) this.close(id);
  }

  /** the note whose window's top frame sent this, or null */
  private idOf(e: IpcMainEvent): string | null {
    if (!e.senderFrame || e.senderFrame !== e.sender.mainFrame || e.sender.isDestroyed()) return null;
    for (const [id, win] of this.wins) if (!win.isDestroyed() && win.webContents === e.sender) return id;
    return null;
  }
}
