/** perf REPORT fix 7: the power-profile mapping and the watcher that reports it. */
import { EventEmitter } from 'node:events';
import { describe, expect, it } from 'vitest';
import { PowerWatcher } from '../src/main/power.js';
import { capFps, effectiveQuality, POWER_LIMITS, powerProfileFor, type PowerProfile, type ThermalState } from '../src/shared/power.js';
import { agentPollInterval, POLL_IDLE_MS, POLL_INTERVAL_MS } from '../src/main/agents/poller.js';

const base = { onBattery: false, lowPowerMode: null, thermal: 'nominal' as ThermalState, speedLimit: null };

describe('powerProfileFor', () => {
  it('maps AC / battery / Low Power Mode / thermal / speed limit', () => {
    expect(powerProfileFor(base)).toBe('normal');
    expect(powerProfileFor({ ...base, thermal: 'fair' })).toBe('normal');
    expect(powerProfileFor({ ...base, onBattery: true })).toBe('battery');
    expect(powerProfileFor({ ...base, onBattery: true, lowPowerMode: false })).toBe('battery');
    expect(powerProfileFor({ ...base, lowPowerMode: true })).toBe('low'); // Low Power Mode can be on while plugged in
    expect(powerProfileFor({ ...base, onBattery: true, lowPowerMode: true })).toBe('low'); // the user's Mac right now
    expect(powerProfileFor({ ...base, thermal: 'serious' })).toBe('low');
    expect(powerProfileFor({ ...base, onBattery: true, thermal: 'critical' })).toBe('low');
    expect(powerProfileFor({ ...base, speedLimit: 40 })).toBe('low');
    expect(powerProfileFor({ ...base, speedLimit: 80 })).toBe('normal');
    expect(powerProfileFor({ ...base, thermal: 'unknown' })).toBe('normal');
  });

  it('limits: battery 20 fps / Low / x2, low 12 fps / Low / x3, normal untouched', () => {
    expect(POWER_LIMITS.normal).toEqual({ fpsCap: null, quality: null, pollMultiplier: 1 });
    expect(POWER_LIMITS.battery).toEqual({ fpsCap: 20, quality: 'low', pollMultiplier: 2 });
    expect(POWER_LIMITS.low).toEqual({ fpsCap: 12, quality: 'low', pollMultiplier: 3 });
    expect(capFps(30, 'battery')).toBe(20);
    expect(capFps(30, 'low')).toBe(12);
    expect(capFps(6, 'low')).toBe(6);
    expect(capFps(0, 'low')).toBe(0);
    expect(capFps(30, undefined)).toBe(30);
    expect(effectiveQuality('high', 'battery')).toBe('low');
    expect(effectiveQuality('high', 'normal')).toBe('high');
    expect(effectiveQuality('high', undefined)).toBe('high');
  });

  it('poll intervals follow the multiplier (agents: 5/30 s → 10/60 s on battery, 15/90 s low)', () => {
    const profiles: PowerProfile[] = ['normal', 'battery', 'low'];
    expect(profiles.map((p) => agentPollInterval([], POWER_LIMITS[p].pollMultiplier))).toEqual([POLL_IDLE_MS, 60_000, 90_000]);
    expect(POLL_INTERVAL_MS * POWER_LIMITS.low.pollMultiplier).toBe(15_000);
  });
});

class FakeMonitor extends EventEmitter {
  battery = false;
  thermal: ThermalState = 'nominal';
  isOnBatteryPower(): boolean {
    return this.battery;
  }
  getCurrentThermalState(): ThermalState {
    return this.thermal;
  }
}

describe('PowerWatcher', () => {
  it('reads the initial state and reports only real changes', () => {
    const m = new FakeMonitor();
    m.battery = true;
    const seen: PowerProfile[] = [];
    const w = new PowerWatcher(m, (p) => seen.push(p));
    expect(w.profile).toBe('battery');
    w.setLowPowerMode(true);
    w.setLowPowerMode(true); // same → no event
    m.emit('on-ac');
    expect(w.profile).toBe('low'); // still Low Power Mode
    w.setLowPowerMode(false);
    expect(w.profile).toBe('normal');
    m.emit('thermal-state-change', { state: 'serious' });
    m.emit('thermal-state-change', { state: 'nominal' });
    m.emit('on-battery');
    m.emit('speed-limit-change', { limit: 30 });
    m.emit('speed-limit-change', { limit: 100 });
    expect(seen).toEqual(['low', 'normal', 'low', 'normal', 'battery', 'low', 'battery']);
  });

  it('survives a monitor without thermal support and a throwing listener', () => {
    const m = new FakeMonitor() as FakeMonitor & { getCurrentThermalState?: () => ThermalState };
    m.getCurrentThermalState = () => {
      throw new Error('not on this platform');
    };
    const w = new PowerWatcher(m, () => {
      throw new Error('listener bug');
    });
    expect(w.snapshot().thermal).toBe('unknown');
    expect(() => m.emit('on-battery')).not.toThrow();
    expect(w.profile).toBe('battery');
  });
});
