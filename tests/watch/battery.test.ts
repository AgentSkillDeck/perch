import { describe, expect, it } from 'vitest';
import { defaultBatteryTrack, stepBattery } from '../../src/shared/watch/battery.js';
import type { BatteryInfo } from '../../src/shared/watch/types.js';

function b(percent: number | null, onBattery: boolean, thermal: BatteryInfo['thermal'] = 'nominal'): BatteryInfo {
  return { percent, charging: !onBattery, onBattery, thermal };
}

describe('battery thresholds', () => {
  it('fires 20 once, then 10 once, while discharging', () => {
    let s = defaultBatteryTrack();
    let r = stepBattery(s, b(25, true));
    expect(r.alerts).toEqual([]);
    r = stepBattery(r.state, b(19, true));
    expect(r.alerts.map((a) => a.alert)).toEqual(['battery20']);
    r = stepBattery(r.state, b(15, true));
    expect(r.alerts).toEqual([]);
    r = stepBattery(r.state, b(9, true));
    expect(r.alerts.map((a) => a.alert)).toEqual(['battery10']);
    r = stepBattery(r.state, b(5, true));
    expect(r.alerts).toEqual([]);
    s = r.state;
    // plug in above 20 → re-armed
    r = stepBattery(s, b(40, false));
    expect(r.alerts).toEqual([]);
    r = stepBattery(r.state, b(18, true));
    expect(r.alerts.map((a) => a.alert)).toEqual(['battery20']);
  });

  it('a jump straight to 8% fires only the 10% alert', () => {
    const r = stepBattery(defaultBatteryTrack(), b(8, true));
    expect(r.alerts.map((a) => a.alert)).toEqual(['battery10']);
  });

  it('no low alert while charging at 15%', () => {
    expect(stepBattery(defaultBatteryTrack(), b(15, false)).alerts).toEqual([]);
  });

  it('fully charged once per charge cycle', () => {
    let r = stepBattery(defaultBatteryTrack(), b(100, false));
    expect(r.alerts.map((a) => a.alert)).toEqual(['batteryFull']);
    r = stepBattery(r.state, b(100, false));
    expect(r.alerts).toEqual([]);
    r = stepBattery(r.state, b(97, true)); // unplugged briefly, still above the reset line
    r = stepBattery(r.state, b(100, false));
    expect(r.alerts).toEqual([]);
    r = stepBattery(r.state, b(60, true));
    r = stepBattery(r.state, b(100, false));
    expect(r.alerts.map((a) => a.alert)).toEqual(['batteryFull']);
  });

  it('thermal fires on serious, again on critical, not on repeats; desktops (no percent) still get thermal', () => {
    let r = stepBattery(defaultBatteryTrack(), b(null, false, 'fair'));
    expect(r.alerts).toEqual([]);
    r = stepBattery(r.state, b(null, false, 'serious'));
    expect(r.alerts).toEqual([{ alert: 'thermal', percent: null, thermal: 'serious' }]);
    r = stepBattery(r.state, b(null, false, 'serious'));
    expect(r.alerts).toEqual([]);
    r = stepBattery(r.state, b(null, false, 'critical'));
    expect(r.alerts.map((a) => a.alert)).toEqual(['thermal']);
    r = stepBattery(r.state, b(null, false, 'nominal'));
    r = stepBattery(r.state, b(null, false, 'serious'));
    expect(r.alerts.map((a) => a.alert)).toEqual(['thermal']);
  });

  it('onBattery unknown: charging=false counts as discharging', () => {
    const r = stepBattery(defaultBatteryTrack(), { percent: 12, charging: false, onBattery: null, thermal: 'unknown' });
    expect(r.alerts.map((a) => a.alert)).toEqual(['battery20']);
  });
});
