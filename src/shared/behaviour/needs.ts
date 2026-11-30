/**
 * Needs (BEHAVIOUR_SPEC §3). Four floats in [0, 1], 1 = urgent. Pure.
 *
 * Nothing here can become a crisis: every value is clamped, and the offline
 * catch-up is capped at 30 minutes (see `restoreNeeds`).
 */
import { NEEDS, type Need, type Needs } from './vocab.js';

export type { Needs };

export const NEED_CLAMP: Record<Need, [number, number]> = {
  tiredness: [0.05, 0.95],
  boredom: [0.0, 0.9],
  affection: [0.0, 0.8],
  curiosity: [0.0, 0.85],
};

export const DEFAULT_NEEDS: Needs = { tiredness: 0.2, boredom: 0.3, affection: 0.3, curiosity: 0.3 };

/** Drift per hour while awake (before the species `needRateMul`). */
export const AWAKE_DRIFT_PER_HOUR: Needs = { tiredness: 0.12, boredom: 0.25, affection: 0.15, curiosity: 0.2 };
/** Drift per hour while asleep (never multiplied). */
export const ASLEEP_DRIFT_PER_HOUR: Needs = { tiredness: -0.6, boredom: -0.1, affection: 0, curiosity: 0 };

/** Longest stretch of awake drift applied after the app was closed. */
export const OFFLINE_CAP_MS = 30 * 60_000;
/** Cursor-jump / display-change curiosity spike: at most once per this. */
export const CURIOSITY_SPIKE_GAP_MS = 30_000;

export const HOUR_MS = 3_600_000;

/** §3 interaction effect rows. `pettingPerSecond` is per second of petting. */
export const INTERACTION_EFFECTS = {
  tap: { boredom: -0.05, affection: -0.08 },
  doubleTap: { tiredness: 0.01, boredom: -0.08, affection: -0.06 },
  squish: { boredom: -0.05, affection: -0.12 },
  pettingPerSecond: { tiredness: 0.003, boredom: -0.004, affection: -0.02 },
  bonk: { boredom: -0.03 },
  throw: { tiredness: 0.02, boredom: -0.1 },
  fetchDone: { tiredness: 0.04, boredom: -0.3, affection: -0.1 },
  chat: { boredom: -0.1, affection: -0.15, curiosity: -0.05 },
  cursorJump: { curiosity: 0.15 },
} as const satisfies Record<string, Partial<Needs>>;

export type InteractionEffectKey = keyof typeof INTERACTION_EFFECTS;

function clampNeed(k: Need, v: number): number {
  const [lo, hi] = NEED_CLAMP[k];
  return Math.min(hi, Math.max(lo, v));
}

export function clampNeeds(n: Needs): Needs {
  const out = { ...n };
  for (const k of NEEDS) out[k] = clampNeed(k, out[k]);
  return out;
}

/**
 * Pure drift over `dtMs`. `asleep` selects the asleep column; `rateMul`
 * multiplies the awake drift only. Negative or NaN dt is treated as 0.
 *
 * Note: this applies the full `dtMs`. The 30-minute offline cap lives in
 * `restoreNeeds`, so that a real hour of awake time drifts a full hour
 * (spec tests 1 and 4 depend on that).
 */
export function driftNeeds(n: Needs, dtMs: number, asleep: boolean, rateMul: Partial<Needs>): Needs {
  const dt = Number.isFinite(dtMs) && dtMs > 0 ? dtMs : 0;
  const hours = dt / HOUR_MS;
  const out = { ...n };
  for (const k of NEEDS) {
    const perHour = asleep ? ASLEEP_DRIFT_PER_HOUR[k] : AWAKE_DRIFT_PER_HOUR[k] * (rateMul[k] ?? 1);
    out[k] = clampNeed(k, (n[k] ?? DEFAULT_NEEDS[k]) + perHour * hours);
  }
  return out;
}

/** Add deltas and clamp. Unknown keys are ignored. */
export function applyNeedEffects(n: Needs, fx: Partial<Needs>): Needs {
  const out = { ...n };
  for (const k of NEEDS) {
    const d = fx[k];
    if (d === undefined || !Number.isFinite(d)) {
      out[k] = clampNeed(k, out[k]);
      continue;
    }
    out[k] = clampNeed(k, out[k] + d);
  }
  return out;
}

/** Scale a needs delta (for pro-rata behaviour effects and per-second petting). */
export function scaleEffects(fx: Partial<Needs>, factor: number): Partial<Needs> {
  const out: Partial<Needs> = {};
  for (const k of NEEDS) {
    const v = fx[k];
    if (v !== undefined) out[k] = v * factor + 0; // + 0 normalises -0
  }
  return out;
}

/** Restore after the app was closed: awake drift for min(now − savedAt, 30 min). */
export function restoreNeeds(saved: Needs, savedAt: number, now: number, rateMul: Partial<Needs>): Needs {
  const dt = Math.max(0, Math.min(OFFLINE_CAP_MS, now - savedAt));
  return driftNeeds(saved, dt, false, rateMul);
}
