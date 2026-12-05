/**
 * The popover's folds: "Change look", "Change <pet> into" (inside it) and the lyrebird's "Phrases". Each open of the
 * panel starts with all of them folded, so the panel opens short and the same every time. Play's "More" is not one
 * of these: it stays as the owner left it (a localStorage pref in main.ts).
 */
export const FOLD_IDS = ['look', 'into', 'phrases'] as const;
export type FoldId = (typeof FOLD_IDS)[number];

/** an older build kept "Change look" open across opens in localStorage; it is no longer read */
export const OLD_LOOK_PREF = 'perch.popover.lookOpen';

export class Folds {
  private open = new Set<FoldId>();

  isOpen(id: FoldId): boolean {
    return this.open.has(id);
  }

  set(id: FoldId, on: boolean): void {
    if (on) this.open.add(id);
    else this.open.delete(id);
    // "Change <pet> into" lives inside "Change look": folding the outer one folds both
    if (id === 'look' && !on) this.open.delete('into');
  }

  toggle(id: FoldId): boolean {
    this.set(id, !this.open.has(id));
    return this.open.has(id);
  }

  /** the panel closed (or is about to open): everything folds. True when anything was open. */
  reset(): boolean {
    const had = this.open.size > 0;
    this.open.clear();
    return had;
  }
}
