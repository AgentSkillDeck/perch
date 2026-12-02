/**
 * Pet instance ids and pair keys (design/multi-pet/SPEC.md §1.2, §3.1). Pure.
 */
import type { Rng } from '../state-machine.js';

export const PET_ID_RE = /^p_[a-z0-9]{6}$/;

/** 'p_' + 6 base36 chars. Ids are never reused: pass the ids already taken (pets and petsAway). */
export function newPetId(rng: Rng, taken: Iterable<string> = []): string {
  const used = new Set(taken);
  for (let attempt = 0; attempt < 64; attempt++) {
    let s = '';
    for (let i = 0; i < 6; i++) s += Math.min(35, Math.floor(rng() * 36)).toString(36);
    const id = `p_${s}`;
    if (!used.has(id)) return id;
  }
  // a broken rng: fall back to a counter that cannot collide with the taken set
  for (let n = 0; ; n++) {
    const id = `p_${n.toString(36).padStart(6, '0')}`;
    if (!used.has(id)) return id;
  }
}

export function isPetId(v: unknown): v is string {
  return typeof v === 'string' && PET_ID_RE.test(v);
}

/** Relationship row key: the two instance ids sorted, joined with '|'. */
export function pairKey(a: string, b: string): string {
  return a <= b ? `${a}|${b}` : `${b}|${a}`;
}

export function pairOf(key: string): [string, string] {
  const [a, b] = key.split('|');
  return [a, b];
}
