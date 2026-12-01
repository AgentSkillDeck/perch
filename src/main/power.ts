/**
 * Power watcher (perf REPORT fix 7): follows powerMonitor's on-battery / on-ac / thermal-state-change /
 * speed-limit-change events plus macOS Low Power Mode (fed from the shared `keepwatch status --json`, since
 * Electron has no API for it) and reports a PowerProfile whenever it CHANGES.
 */
import { powerProfileFor, type PowerInputs, type PowerProfile, type ThermalState } from '../shared/power.js';

/** The subset of Electron's powerMonitor used here (injectable for tests). */
export interface PowerMonitorLike {
  isOnBatteryPower(): boolean;
  getCurrentThermalState?(): ThermalState;
  on(event: 'on-battery' | 'on-ac', cb: () => void): unknown;
  on(event: 'thermal-state-change', cb: (details: { state: ThermalState }) => void): unknown;
  on(event: 'speed-limit-change', cb: (details: { limit: number }) => void): unknown;
}

export class PowerWatcher {
  private inputs: PowerInputs;
  private current: PowerProfile;

  constructor(
    private readonly monitor: PowerMonitorLike,
    private readonly onChange: (profile: PowerProfile, inputs: Readonly<PowerInputs>) => void,
  ) {
    this.inputs = { onBattery: this.readBattery(), lowPowerMode: null, thermal: this.readThermal(), speedLimit: null };
    this.current = powerProfileFor(this.inputs);
    monitor.on('on-battery', () => this.update({ onBattery: true }));
    monitor.on('on-ac', () => this.update({ onBattery: false }));
    monitor.on('thermal-state-change', (d) => this.update({ thermal: d?.state ?? this.readThermal() }));
    monitor.on('speed-limit-change', (d) => this.update({ speedLimit: typeof d?.limit === 'number' ? d.limit : null }));
  }

  get profile(): PowerProfile {
    return this.current;
  }

  snapshot(): Readonly<PowerInputs> {
    return { ...this.inputs };
  }

  /** From the shared keepwatch status (macOS). null = unknown (not low). */
  setLowPowerMode(on: boolean | null): void {
    this.update({ lowPowerMode: on });
  }

  /** Re-read battery and thermal state (after resume, for example). */
  refresh(): void {
    this.update({ onBattery: this.readBattery(), thermal: this.readThermal() });
  }

  private update(patch: Partial<PowerInputs>): void {
    this.inputs = { ...this.inputs, ...patch };
    const next = powerProfileFor(this.inputs);
    if (next === this.current) return;
    this.current = next;
    try {
      this.onChange(next, { ...this.inputs });
    } catch (err) {
      console.warn('[perch power] listener failed:', (err as Error).message);
    }
  }

  private readBattery(): boolean {
    try {
      return this.monitor.isOnBatteryPower();
    } catch {
      return false;
    }
  }

  private readThermal(): ThermalState {
    try {
      return this.monitor.getCurrentThermalState?.() ?? 'unknown';
    } catch {
      return 'unknown';
    }
  }
}
