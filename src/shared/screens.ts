/**
 * "Choose a screen" (Den › Behaviour › On screen): which displays the pet may live on. Pure, unit-tested
 * (tests/screens.test.ts).
 *
 * Everything the pet does goes through one list of displays (OverlayManager.displays()), so filtering that list is
 * the whole feature: walls, floors, throws, Bring here, window ledges and the household all see only the allowed
 * screens. The overlay windows themselves still cover every display (sync() uses the full list), so a drag that
 * starts on one screen keeps its window.
 *
 * Geometry is in DIP (Electron's global space), the same on a 1×, 1.5× or 2× display, so nothing here looks at
 * `scaleFactor`.
 */
import type { Rect } from './state-machine.js';

/** All screens, the main screen, or one display (its id, plus its name to match it again when ids change). */
export type ScreenChoice = 'all' | 'main' | { id: number; label: string };

/** A display as the Den lists it. */
export interface ScreenOption {
  id: number;
  label: string;
  primary: boolean;
}

export function sanitizeScreenChoice(v: unknown): ScreenChoice | null {
  if (v === 'all' || v === 'main') return v;
  if (typeof v === 'object' && v !== null) {
    const o = v as Record<string, unknown>;
    if (typeof o.id === 'number' && Number.isFinite(o.id)) {
      return { id: o.id, label: typeof o.label === 'string' ? o.label.slice(0, 80) : '' };
    }
  }
  return null;
}

/** The chosen display, by id first, then by name (Windows can hand a monitor a new id after a reconnect). */
export function chosenDisplay<D extends { id: number; label?: string }>(all: readonly D[], choice: { id: number; label: string }): D | undefined {
  return all.find((d) => d.id === choice.id) ?? (choice.label ? all.find((d) => d.label === choice.label) : undefined);
}

/**
 * The displays the pet may use, primary first. Never empty while any display exists: "Main screen" with no primary
 * known is the first display, and a chosen display that is unplugged falls back to the main screen until it is back
 * (the choice itself is kept, so the pet goes home to it).
 */
export function allowedDisplays<D extends { id: number; label?: string }>(all: readonly D[], choice: ScreenChoice, primaryId?: number): D[] {
  if (all.length === 0) return [];
  const primary = (primaryId !== undefined ? all.find((d) => d.id === primaryId) : undefined) ?? all[0];
  if (choice === 'all') return [primary, ...all.filter((d) => d !== primary)];
  if (choice === 'main') return [primary];
  return [chosenDisplay(all, choice) ?? primary];
}

/** The Den's list: every display with a readable name (the platform's, else "Screen 2"), main first. */
export function screenOptions(all: readonly { id: number; label?: string; bounds: Rect }[], primaryId?: number): ScreenOption[] {
  const sorted = [...all].sort((a, b) => (a.id === primaryId ? -1 : b.id === primaryId ? 1 : a.bounds.x - b.bounds.x || a.bounds.y - b.bounds.y));
  const seen = new Map<string, number>();
  return sorted.map((d, i) => {
    let label = (d.label ?? '').trim() || `Screen ${i + 1}`;
    const n = (seen.get(label) ?? 0) + 1;
    seen.set(label, n);
    if (n > 1) label = `${label} (${n})`;
    return { id: d.id, label, primary: d.id === primaryId };
  });
}

/** What Den › On screen › Screen shows: its options, the selected value, a one-line help, and whether to show it. */
export interface ScreenSelect {
  options: { value: string; label: string }[];
  value: string;
  help: string;
  hidden: boolean;
}

const DISPLAY_PREFIX = 'display:';

export function screenSelect(choice: ScreenChoice, screens: readonly ScreenOption[]): ScreenSelect {
  const options = [
    { value: 'all', label: 'All screens' },
    { value: 'main', label: 'Main screen' },
    ...screens.map((d) => ({ value: `${DISPLAY_PREFIX}${d.id}`, label: d.primary ? `${d.label} (main)` : d.label })),
  ];
  if (choice === 'all') return { options, value: 'all', help: 'Drag your pet across to another screen.', hidden: screens.length < 2 };
  if (choice === 'main') return { options, value: 'main', help: 'Stays on your main screen.', hidden: screens.length < 2 };
  const here = chosenDisplay(screens, choice);
  if (here) return { options, value: `${DISPLAY_PREFIX}${here.id}`, help: 'Stays on this screen.', hidden: false };
  // unplugged: keep the choice (the pet goes home to it when it is back) and say where the pet is meanwhile
  const value = `${DISPLAY_PREFIX}${choice.id}`;
  const label = `${choice.label || 'Your screen'} (not connected)`;
  return { options: [...options, { value, label }], value, help: 'Not connected; your pet waits on the main screen.', hidden: false };
}

/** The select's value back to a choice; null for anything unknown. */
export function screenFromValue(value: string, screens: readonly ScreenOption[]): ScreenChoice | null {
  if (value === 'all' || value === 'main') return value;
  if (!value.startsWith(DISPLAY_PREFIX)) return null;
  const id = Number(value.slice(DISPLAY_PREFIX.length));
  const d = screens.find((s) => s.id === id);
  return d ? { id: d.id, label: d.label } : null;
}
