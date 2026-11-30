/**
 * Micro-idle scheduler, BEHAVIOUR_SPEC §9. Independent Poisson timers per
 * micro id (blink, glance, earFlick, ...). Pure; the renderer calls
 * `dueMicros` once per frame and plays whatever comes back additively.
 */
import type { MicroDef } from '../species/types.js';

export type { MicroDef, MicroId } from '../species/types.js';

export type Rng = () => number;

export interface MicroState {
  /** due time (ms) per micro id */
  next: Record<string, number>;
  /** time of the last fired micro, for the 400 ms stagger */
  lastFireAt: number;
}

export const MICRO_STAGGER_MS = 400;

export interface MicroCtx {
  asleep: boolean;
  reducedMotion: boolean;
  /** dragging or falling: nothing fires */
  busyBody: boolean;
}

/** Defaults when a species has no micro list (§9 table). */
export const DEFAULT_MICROS: MicroDef[] = [
  { id: 'blink', meanMs: 4500, sleepOk: false, recipe: 'Quick blink.' },
  { id: 'glance', meanMs: 9000, sleepOk: false, recipe: 'A 0.4 s look at the cursor, eyes before head.' },
];

export function defaultMicroState(): MicroState {
  return { next: {}, lastFireAt: -Infinity };
}

/** Exponential interval clamped to [0.4·mean, 3·mean]. */
export function nextInterval(meanMs: number, rng: Rng): number {
  const u = Math.min(0.999999, Math.max(0, rng()));
  const x = -meanMs * Math.log(1 - u);
  return Math.min(3 * meanMs, Math.max(0.4 * meanMs, x));
}

export function eligible(def: MicroDef, ctx: MicroCtx): boolean {
  if (ctx.busyBody) return false;
  if (ctx.reducedMotion && def.id !== 'blink') return false;
  if (ctx.asleep && !def.sleepOk) return false;
  return true;
}

/**
 * Returns the ids due at `now` and the advanced state. Suppressed: everything
 * except sleepOk ones when asleep; only blink under reduced motion; none
 * during drag/fall. At most 1 fires per 400 ms (stagger). Timers that are due
 * but suppressed are rescheduled so nothing bursts when the gate opens.
 */
export function dueMicros(s: MicroState, defs: MicroDef[], now: number, ctx: MicroCtx, rng: Rng): { state: MicroState; fire: string[] } {
  const next: Record<string, number> = { ...s.next };
  let lastFireAt = s.lastFireAt;
  const fire: string[] = [];
  let candidate: MicroDef | null = null;

  for (const def of defs) {
    if (next[def.id] === undefined) {
      next[def.id] = now + nextInterval(def.meanMs, rng);
      continue;
    }
    if (next[def.id] > now) continue;
    if (!eligible(def, ctx)) {
      next[def.id] = now + nextInterval(def.meanMs, rng);
      continue;
    }
    if (!candidate || next[def.id] < next[candidate.id]) candidate = def;
  }

  if (candidate && now - lastFireAt >= MICRO_STAGGER_MS) {
    fire.push(candidate.id);
    next[candidate.id] = now + nextInterval(candidate.meanMs, rng);
    lastFireAt = now;
  }
  return { state: { next, lastFireAt }, fire };
}
