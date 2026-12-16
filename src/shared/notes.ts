/**
 * "Deliver a note" (pure, unit-tested): the pet fetches a sticky note from the edge of its screen, drags it onto the
 * desktop and drops it there. Only ever on request (the menu's Play section). The note stays until its ✕ is clicked,
 * across restarts (src/main/notes.ts keeps `notes.json`), and each note is its own small window (src/main/note-windows.ts),
 * so clicks anywhere else still reach the apps underneath.
 *
 * Coordinates are global DIP, like the pet's. A note's x / y is its window's top-left corner.
 */
import type { Rect } from './ipc.js';

/** a few notes at most: each is a small window of its own */
export const NOTES_MAX = 3;
export const NOTE_MAX_CHARS = 140;
export const NOTE_MAX_LINES = 4;
/** the note window, DIP */
export const NOTE_W = 180;
export const NOTE_H = 150;
/** how far above the floor (the bottom of the work area) a dropped note sits */
export const NOTE_FLOOR_GAP = 14;
/** room between two notes */
export const NOTE_GAP = 12;
/** the pet's signature on the note */
export const NOTE_FROM_MAX = 24;

export interface NoteColor {
  id: string;
  name: string;
  /** the paper */
  paper: string;
  /** the tape and the ✕ */
  ink: string;
}

export const NOTE_COLORS: readonly NoteColor[] = [
  { id: 'sun', name: 'Yellow', paper: '#fff1a6', ink: '#8a6d00' },
  { id: 'rose', name: 'Pink', paper: '#ffd6e0', ink: '#9c3656' },
  { id: 'sky', name: 'Blue', paper: '#d4ebff', ink: '#2f5f8f' },
  { id: 'mint', name: 'Green', paper: '#d3f5dc', ink: '#2e7046' },
];
export type NoteColorId = string;
export const DEFAULT_NOTE_COLOR = 'sun';

export function isNoteColor(v: unknown): v is NoteColorId {
  return typeof v === 'string' && NOTE_COLORS.some((c) => c.id === v);
}

export function noteColor(id: string): NoteColor {
  return NOTE_COLORS.find((c) => c.id === id) ?? NOTE_COLORS[0];
}

export interface DeskNote {
  id: string;
  text: string;
  color: NoteColorId;
  /** window top-left, global DIP */
  x: number;
  y: number;
  /** delivered at (ms epoch) */
  at: number;
  /** the pet that brought it ('' = none) */
  from: string;
}

// eslint-disable-next-line no-control-regex
const INVISIBLE = /[\u0000-\u0009\u000b-\u001f\u007f-\u009f​-‏‪-‮⁠-⁤⁦-⁩﻿]/g;

/** A typed note: a few short lines, no invisible characters, capped; null when nothing is left. */
export function cleanNoteText(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const lines = raw
    .replace(/\r\n?/g, '\n')
    .replace(INVISIBLE, '')
    .split('\n')
    .map((l) => l.replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .slice(0, NOTE_MAX_LINES);
  const text = lines.join('\n').slice(0, NOTE_MAX_CHARS).trim();
  return text ? text : null;
}

function cleanFrom(v: unknown): string {
  if (typeof v !== 'string') return '';
  return v.replace(INVISIBLE, '').replace(/\s+/g, ' ').trim().slice(0, NOTE_FROM_MAX);
}

const NOTE_ID = /^n_[a-z0-9]{6,12}$/;

export function newNoteId(rand: () => number = Math.random): string {
  let s = '';
  for (let i = 0; i < 8; i++) s += Math.floor(rand() * 36).toString(36);
  return `n_${s}`;
}

/** notes.json (`{ notes: [...] }`), validated: good notes only, no repeats, at most NOTES_MAX. */
export function parseNotes(raw: unknown): DeskNote[] {
  if (typeof raw !== 'object' || raw === null) return [];
  const list = (raw as { notes?: unknown }).notes;
  if (!Array.isArray(list)) return [];
  const out: DeskNote[] = [];
  const seen = new Set<string>();
  for (const v of list) {
    if (out.length >= NOTES_MAX) break;
    if (typeof v !== 'object' || v === null) continue;
    const r = v as Record<string, unknown>;
    if (typeof r.id !== 'string' || !NOTE_ID.test(r.id) || seen.has(r.id)) continue;
    const text = cleanNoteText(r.text);
    if (!text) continue;
    if (typeof r.x !== 'number' || !Number.isFinite(r.x) || typeof r.y !== 'number' || !Number.isFinite(r.y)) continue;
    seen.add(r.id);
    out.push({
      id: r.id,
      text,
      color: isNoteColor(r.color) ? r.color : DEFAULT_NOTE_COLOR,
      x: Math.round(r.x),
      y: Math.round(r.y),
      at: typeof r.at === 'number' && Number.isFinite(r.at) ? r.at : 0,
      from: cleanFrom(r.from),
    });
  }
  return out;
}

export function sanitizeFrom(name: string): string {
  return cleanFrom(name);
}

interface Spot {
  x: number;
  y: number;
}

function hits(a: Spot, b: Spot): boolean {
  return a.x < b.x + NOTE_W + NOTE_GAP && b.x < a.x + NOTE_W + NOTE_GAP && a.y < b.y + NOTE_H + NOTE_GAP && b.y < a.y + NOTE_H + NOTE_GAP;
}

const clamp = (v: number, lo: number, hi: number) => Math.min(Math.max(v, lo), Math.max(lo, hi));

/**
 * Where a new note goes on a work area: standing on the floor, centred on `wantX` (global), clear of the notes already
 * there. A taken spot moves sideways to the nearest free one, then a row up; a full screen cascades a little.
 */
export function placeNote(area: Rect, existing: readonly Spot[], wantX: number): Spot {
  const minX = area.x;
  const maxX = area.x + area.width - NOTE_W;
  const base = Math.round(clamp(wantX - NOTE_W / 2, minX, maxX));
  const floorY = Math.round(area.y + area.height - NOTE_H - NOTE_FLOOR_GAP);
  const step = NOTE_W + NOTE_GAP;
  const free = (s: Spot) => !existing.some((e) => hits(s, e));
  for (let row = 0; ; row++) {
    const y = floorY - row * (NOTE_H + NOTE_GAP);
    if (y < area.y) break;
    const xs = [base];
    for (let k = 1; base - k * step >= minX || base + k * step <= maxX; k++) {
      if (base + k * step <= maxX) xs.push(base + k * step);
      if (base - k * step >= minX) xs.push(base - k * step);
    }
    xs.push(minX, Math.round(Math.max(minX, maxX)));
    xs.sort((a, b) => Math.abs(a - base) - Math.abs(b - base));
    for (const x of xs) if (free({ x, y })) return { x, y };
  }
  const n = existing.length;
  return { x: Math.round(clamp(base + 24 * n, minX, maxX)), y: Math.round(clamp(floorY - 24 * n, area.y, floorY)) };
}

export interface DeliveryPlan {
  /** the nearer side of the screen */
  side: 'left' | 'right';
  /** where the pet goes to pick the note up (the controller keeps it inside its walls) */
  edgeX: number;
  /** where the pet stops to drop it (its feet) */
  dropX: number;
  /** where the note lands */
  note: Spot;
}

/**
 * The errand: walk to the nearer edge of the pet's screen, pick the note up there, drag it back towards where the pet
 * was and drop it in front of it, on the floor, clear of the other notes.
 */
export function planDelivery(area: Rect, pet: { x: number; width: number }, existing: readonly Spot[]): DeliveryPlan {
  const left = pet.x - area.x <= area.x + area.width - pet.x;
  const dir = left ? 1 : -1;
  const reach = pet.width * 0.5 + NOTE_W * 0.35;
  const note = placeNote(area, existing, pet.x + dir * (pet.width * 0.5 + NOTE_W * 0.5));
  const centre = note.x + NOTE_W / 2;
  const dropX = Math.round(clamp(centre - dir * reach, area.x + pet.width / 2, area.x + area.width - pet.width / 2));
  return { side: left ? 'left' : 'right', edgeX: left ? area.x : area.x + area.width, dropX, note };
}

/** How long to wait for the errand before the note is simply put down (a grab, a stuck walk). */
export function deliveryWaitMs(startX: number, edgeX: number, dropX: number, walkSpeed: number): number {
  const speed = Number.isFinite(walkSpeed) && walkSpeed > 20 ? walkSpeed : 60;
  const ms = ((Math.abs(startX - edgeX) + Math.abs(edgeX - dropX)) / speed) * 1000 + 6000;
  return Math.round(Math.min(45_000, Math.max(6000, ms)));
}

/**
 * A saved note on today's screens: kept where it was when it is still on one (pulled fully onto it), else brought to
 * the nearest screen (a display that went away), keeping its height where it fits.
 */
export function restoreNote(n: DeskNote, areas: readonly Rect[]): DeskNote {
  if (areas.length === 0) return n;
  const cx = n.x + NOTE_W / 2;
  const cy = n.y + NOTE_H / 2;
  let best = areas[0];
  let bestD = Infinity;
  for (const a of areas) {
    const dx = Math.max(a.x - cx, 0, cx - (a.x + a.width));
    const dy = Math.max(a.y - cy, 0, cy - (a.y + a.height));
    const d = dx * dx + dy * dy;
    if (d < bestD) [best, bestD] = [a, d];
  }
  const x = Math.round(clamp(n.x, best.x, best.x + best.width - NOTE_W));
  const y = Math.round(clamp(n.y, best.y, best.y + best.height - NOTE_H));
  return x === n.x && y === n.y ? n : { ...n, x, y };
}

/** What the menu shows about notes. */
export interface NotesView {
  count: number;
  max: number;
  full: boolean;
  /** a delivery is on its way */
  busy: boolean;
  colors: { id: string; name: string; paper: string }[];
  maxChars: number;
}

export function notesView(notes: readonly DeskNote[], busy = false): NotesView {
  return {
    count: notes.length,
    max: NOTES_MAX,
    full: notes.length >= NOTES_MAX,
    busy,
    colors: NOTE_COLORS.map((c) => ({ id: c.id, name: c.name, paper: c.paper })),
    maxChars: NOTE_MAX_CHARS,
  };
}

export type NoteRefusal = 'full' | 'busy' | 'empty';

export function noteRefusal(r: NoteRefusal, name: string): string {
  if (r === 'full') return `${NOTES_MAX} notes is plenty. Tap ✕ on one first.`;
  if (r === 'busy') return `${name} is still delivering the last one.`;
  return 'Write a few words first.';
}

/** IPC channels of a note window (preload ↔ main). Main registers exactly these; tests check both sides. */
export const NOTE_CH = {
  /** main → note: what to draw */
  show: 'note:show',
  /** note → main: the ✕ */
  dismiss: 'note:dismiss',
  /** note → main: dragged to (window top-left, global DIP); `done` on the release, which saves it */
  move: 'note:move',
} as const;

/** What a note window draws. */
export interface NoteShow {
  text: string;
  paper: string;
  ink: string;
  from: string;
  /** play the little landing wobble (a fresh delivery, not a restart) */
  fresh: boolean;
}

/** Preload API exposed to a note window as window.perchNote */
export interface NoteApi {
  onShow(cb: (s: NoteShow) => void): void;
  dismiss(): void;
  move(x: number, y: number, done: boolean): void;
}

/** The carried note in the pet's mouth, CSS px (the overlay draws it; the window note is NOTE_W wide). */
export const CARRIED_NOTE_PX = 26;

export type ErrandStep =
  | { type: 'goTo'; x: number; run: boolean }
  | { type: 'anim'; anim: string; holdMs: number }
  | { type: 'picked' }
  | { type: 'dropped' };

/**
 * The errand as household script steps: to the edge, a look at the note, pick it up, back, drop it. Each walk is asked
 * twice: a line the pet says on the way (its hello, a reaction) holds an anim that ends a scripted walk, and the queue
 * then moves on; the second ask finishes the walk, and does nothing when the pet already got there.
 */
export function errandSteps(plan: { edgeX: number; dropX: number }): ErrandStep[] {
  return [
    // off to fetch it at a run, back with it at a walk
    { type: 'goTo', x: plan.edgeX, run: true },
    { type: 'goTo', x: plan.edgeX, run: true },
    { type: 'anim', anim: 'stare', holdMs: 700 },
    { type: 'picked' },
    { type: 'goTo', x: plan.dropX, run: false },
    { type: 'goTo', x: plan.dropX, run: false },
    { type: 'dropped' },
  ];
}

/** The menu's typed note: kept until main shows the note was taken, so a refusal (busy, full) never loses the words. */
export interface NoteDraft {
  text: string;
  /** what Deliver sent, waiting for an answer (null: nothing sent) */
  sentText: string | null;
  /** how many notes there were when it was sent */
  countAtSend: number;
}

/** A fresh menu state arrived: clear the box if the sent note was taken (on its way, or one more on the desktop). */
export function draftAfterState(d: NoteDraft, v: { count: number; busy: boolean }): NoteDraft {
  if (d.sentText === null) return d;
  if (!v.busy && v.count <= d.countAtSend) return d;
  // the user may have typed on meanwhile: only the words that were sent are cleared
  return { text: d.text.trim() === d.sentText.trim() ? '' : d.text, sentText: null, countAtSend: 0 };
}

/** A note window's renderer crashed: reopen it from the saved note, at most this many times a minute. */
export const NOTE_CRASH_MAX = 3;
export const NOTE_CRASH_WINDOW_MS = 60_000;

export function crashReopen(times: readonly number[], now: number): { reopen: boolean; times: number[] } {
  const recent = times.filter((t) => now - t < NOTE_CRASH_WINDOW_MS);
  if (recent.length >= NOTE_CRASH_MAX) return { reopen: false, times: recent };
  return { reopen: true, times: [...recent, now] };
}
