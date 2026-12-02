/**
 * Fullscreen-app heuristic for the attention gates (design/attention/SPEC.md §1.5, §6). Pure.
 *
 * macOS gives no API for "the frontmost window fills the screen", and polling a helper process for window bounds
 * would cost a spawn every few seconds (perf/REPORT.md). What Electron does report for free is each display's work
 * area: when a native fullscreen app owns the active Space, the menu bar is hidden and the work area's top inset
 * drops to 0, and `display-metrics-changed` fires. So a display whose menu-bar inset was seen > 0 and is now 0 is
 * treated as showing a fullscreen app. A user with an auto-hiding menu bar never shows an inset, so the heuristic
 * stays off for them (false, never a false positive). Other platforms: always false (documented gap).
 */
export interface DisplayInsetInfo {
  id: number;
  bounds: { x: number; y: number; width: number; height: number };
  workArea: { x: number; y: number; width: number; height: number };
}

/** The menu bar's height on this display (work area top minus bounds top). */
export function menuBarInset(d: DisplayInsetInfo): number {
  return Math.max(0, d.workArea.y - d.bounds.y);
}

/** The largest inset ever seen per display: a launch inside a fullscreen Space learns the menu bar later. */
export function learnInsets(seen: Readonly<Record<number, number>>, displays: readonly DisplayInsetInfo[]): Record<number, number> {
  const out: Record<number, number> = { ...seen };
  for (const d of displays) out[d.id] = Math.max(out[d.id] ?? 0, menuBarInset(d));
  return out;
}

export function fullscreenLikely(seen: Readonly<Record<number, number>>, displays: readonly DisplayInsetInfo[], platform: string): boolean {
  if (platform !== 'darwin') return false;
  return displays.some((d) => (seen[d.id] ?? 0) > 0 && menuBarInset(d) === 0);
}
