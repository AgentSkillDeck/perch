/**
 * The one gate for anything the pet starts on its own to get the user's attention: ladder steps and refresh offers
 * (design/attention/SPEC.md §1.5). Pure.
 */
import type { Activity } from '../behaviour/activity.js';

export interface InterruptCtx {
  now: number;
  dnd: boolean;
  quietHours: boolean;
  /** the distress path's silence (budget.silentUntil) */
  silentUntil: number;
  shy: boolean;
  /** camera / mic / screen share in use (watch module) */
  meeting: boolean;
  /** a fullscreen app is frontmost (Phase 2 detector; false when unknown) */
  fullscreen: boolean;
  activity: Activity;
  paused: boolean;
}

export type InterruptBlock = 'dnd' | 'quietHours' | 'silenced' | 'shy' | 'meeting' | 'fullscreen' | 'typing' | 'away' | 'paused';

/** null when the pet may interrupt, else the first reason it may not. */
export function interruptBlock(c: InterruptCtx): InterruptBlock | null {
  if (c.paused) return 'paused';
  if (c.dnd) return 'dnd';
  if (c.quietHours) return 'quietHours';
  if (c.now < c.silentUntil) return 'silenced';
  if (c.shy) return 'shy';
  if (c.meeting) return 'meeting';
  if (c.fullscreen) return 'fullscreen';
  if (c.activity === 'active') return 'typing';
  if (c.activity === 'away') return 'away';
  return null;
}

export function mayInterrupt(c: InterruptCtx): boolean {
  return interruptBlock(c) === null;
}

/**
 * The hard gates only (everything but activity). A closed hard gate PAUSES the ladder (it resumes a full step gap
 * after reopening); activity (typing, away) only DEFERS a due step to the next quiet tick, so ordinary input every
 * minute or so never resets the climb.
 */
export function hardGatesOpen(c: InterruptCtx): boolean {
  const b = interruptBlock(c);
  return b === null || b === 'typing' || b === 'away';
}
