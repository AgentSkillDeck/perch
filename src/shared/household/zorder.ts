/**
 * Draw order of the pets inside one overlay (design/multi-pet/SPEC.md §2.4, A.1). Pure. Topmost first:
 * 1. the dragged pet; 2. the pet the pointer is on; 3. the JointRun's front role (chaser over runner, leader over
 * follower); 4. the most recently interacted-with pet; 5. stable order (pets[] index).
 */

export interface ZInput {
  /** pets[] order */
  pets: readonly string[];
  dragged: string | null;
  pointer: string | null;
  /** pet ids holding a front role in a live JointRun */
  front: readonly string[];
  /** pet id → ms epoch of the last interaction */
  lastInteraction: Readonly<Record<string, number>>;
}

export function zRank(i: ZInput): string[] {
  const idx = new Map(i.pets.map((id, n) => [id, n]));
  const key = (id: string): number[] => [
    id === i.dragged ? 0 : 1,
    id === i.pointer ? 0 : 1,
    i.front.includes(id) ? 0 : 1,
    -(i.lastInteraction[id] ?? 0),
    idx.get(id) ?? 99,
  ];
  return [...i.pets].sort((a, b) => {
    const ka = key(a);
    const kb = key(b);
    for (let n = 0; n < ka.length; n++) if (ka[n] !== kb[n]) return ka[n] - kb[n];
    return 0;
  });
}

export function zOrderChanged(prev: readonly string[], next: readonly string[]): boolean {
  return prev.length !== next.length || prev.some((id, n) => next[n] !== id);
}
