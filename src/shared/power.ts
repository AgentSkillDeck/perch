/**
 * Power awareness (perf REPORT fix 7), pure. Main resolves a `PowerProfile` from powerMonitor (battery, thermal
 * state, CPU speed limit) and macOS Low Power Mode (read from the shared `keepwatch status --json`), sends it to
 * the overlay in RuntimeConfig.powerProfile, and stretches its own poll intervals by `pollMultiplier`.
 *
 *  - normal:  no change
 *  - battery: on battery power. 20 fps cap, Low quality, poll intervals doubled
 *  - low:     Low Power Mode on, thermal state serious/critical, or the CPU speed limited to under half.
 *             10 fps cap, Low quality, poll intervals tripled
 */
export type PowerProfile = 'normal' | 'battery' | 'low';

export type ThermalState = 'unknown' | 'nominal' | 'fair' | 'serious' | 'critical';

export interface PowerInputs {
  onBattery: boolean;
  /** macOS Low Power Mode; null when unknown (no Keepwatch, other platforms) */
  lowPowerMode: boolean | null;
  thermal: ThermalState;
  /** powerMonitor 'speed-limit-change' percent (100 = unthrottled); null before the first event */
  speedLimit?: number | null;
}

/** A CPU speed limit below this percent counts as thermal throttling ('low'). */
export const SPEED_LIMIT_LOW_PCT = 50;

export interface PowerLimits {
  /** upper bound for the overlay's targetFps; null = no cap */
  fpsCap: number | null;
  /** render as if quality were this (never written to settings); null = the user's setting */
  quality: 'low' | null;
  /** multiplier for the main-process poll intervals (agents poller, quiet/away privacy poll) */
  pollMultiplier: number;
}

export const POWER_LIMITS: Readonly<Record<PowerProfile, Readonly<PowerLimits>>> = {
  normal: { fpsCap: null, quality: null, pollMultiplier: 1 },
  battery: { fpsCap: 20, quality: 'low', pollMultiplier: 2 },
  low: { fpsCap: 10, quality: 'low', pollMultiplier: 3 },
};

export function powerProfileFor(i: PowerInputs): PowerProfile {
  if (i.lowPowerMode === true) return 'low';
  if (i.thermal === 'serious' || i.thermal === 'critical') return 'low';
  if (typeof i.speedLimit === 'number' && Number.isFinite(i.speedLimit) && i.speedLimit < SPEED_LIMIT_LOW_PCT) return 'low';
  if (i.onBattery) return 'battery';
  return 'normal';
}

/** The fps the overlay should use: its own tier, capped by the profile. 0 (hidden/paused) stays 0. */
export function capFps(tierFps: number, profile: PowerProfile | undefined): number {
  const cap = POWER_LIMITS[profile ?? 'normal'].fpsCap;
  return cap === null ? tierFps : Math.min(tierFps, cap);
}

/** The quality to render with: the profile's override, else the user's setting. */
export function effectiveQuality<Q extends string>(userQuality: Q, profile: PowerProfile | undefined): Q | 'low' {
  return POWER_LIMITS[profile ?? 'normal'].quality ?? userQuality;
}
