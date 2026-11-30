/**
 * Battery and thermal threshold crossings (pure). Fires once per crossing:
 * low at 20 % and 10 % while discharging, "fully charged" once per plug-in,
 * thermal `serious` / `critical` once per episode.
 */
import type { BatteryInfo } from './types.js';

export type BatteryAlert = 'battery20' | 'battery10' | 'batteryFull' | 'thermal';

export interface BatteryTrackState {
  /** last alert level fired while on battery: 0 none, 20, 10 */
  firedLow: 0 | 20 | 10;
  /** "fully charged" already said for this charge cycle */
  saidFull: boolean;
  lastThermal: BatteryInfo['thermal'];
  /** previous sample's percent, for edge detection */
  lastPercent: number | null;
}

export const LOW_THRESHOLDS = [20, 10] as const;
export const FULL_PERCENT = 100;
/** A re-plug below this resets the "fully charged" latch. */
export const FULL_RESET_BELOW = 95;

export function defaultBatteryTrack(): BatteryTrackState {
  return { firedLow: 0, saidFull: false, lastThermal: 'unknown', lastPercent: null };
}

export interface BatteryStep {
  state: BatteryTrackState;
  alerts: Array<{ alert: BatteryAlert; percent: number | null; thermal: BatteryInfo['thermal'] }>;
}

export function stepBattery(prev: BatteryTrackState, b: BatteryInfo): BatteryStep {
  const state: BatteryTrackState = { ...prev };
  const alerts: BatteryStep['alerts'] = [];
  const pct = b.percent;
  const discharging = b.onBattery === true || (b.onBattery === null && b.charging === false);

  if (pct !== null) {
    if (discharging) {
      // Fire the deepest threshold crossed that is not yet fired (one at a time: 20 then 10).
      if (pct <= 10 && state.firedLow !== 10) {
        state.firedLow = 10;
        alerts.push({ alert: 'battery10', percent: pct, thermal: b.thermal });
      } else if (pct <= 20 && state.firedLow === 0) {
        state.firedLow = 20;
        alerts.push({ alert: 'battery20', percent: pct, thermal: b.thermal });
      }
      if (pct < FULL_RESET_BELOW) state.saidFull = false;
    } else {
      // charging or plugged in
      if (pct > 20) state.firedLow = 0;
      else if (pct > 10 && state.firedLow === 10) state.firedLow = 20;
      if (pct >= FULL_PERCENT && !state.saidFull) {
        state.saidFull = true;
        alerts.push({ alert: 'batteryFull', percent: pct, thermal: b.thermal });
      }
    }
    state.lastPercent = pct;
  }

  const hot = b.thermal === 'serious' || b.thermal === 'critical';
  const wasHot = prev.lastThermal === 'serious' || prev.lastThermal === 'critical';
  // Fire on entering a hot state, and again when it escalates serious → critical.
  if (hot && (!wasHot || (b.thermal === 'critical' && prev.lastThermal === 'serious'))) alerts.push({ alert: 'thermal', percent: pct, thermal: b.thermal });
  if (b.thermal !== 'unknown') state.lastThermal = b.thermal;

  return { state, alerts };
}
