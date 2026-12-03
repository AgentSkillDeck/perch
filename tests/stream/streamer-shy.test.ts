import { describe, expect, it } from 'vitest';
import { Watch } from '../../src/main/watch/index.js';
import type { PrivacyProvider, PrivacySample } from '../../src/main/watch/providers/types.js';
import { defaultWatchSettings, type WatchHostSettings } from '../../src/shared/watch/settings.js';
import type { PrivacyState, WatchEvent } from '../../src/shared/watch/types.js';
import { toDeviceUser } from '../../src/shared/watch/app-names.js';
import { mulberry32 } from '../helpers/rng.js';

const T0 = new Date('2026-12-01T10:00:00').getTime();

function host(streamerMode: boolean): WatchHostSettings {
  return { petId: 'cat', kidMode: false, speechBubbles: true, dndUntil: null, quietHours: { enabled: true, start: '22:00', end: '08:00' }, stretchReminders: false, petNames: {}, watch: defaultWatchSettings(), streamerMode };
}
const camOn = (at: number): PrivacyState => ({ micInUse: false, cameraInUse: true, micUsers: [], cameraUsers: [toDeviceUser('com.obsproject.obs-studio')], micMuted: null, at });

class Fake implements PrivacyProvider {
  name = 'fake';
  sample: PrivacySample = { state: camOn(T0), availability: { kind: 'ok' } };
  async probe() {
    return this.sample;
  }
  async runningApps() {
    return ['OBS'];
  }
}

describe('streamer mode overrides shy mode', () => {
  it('the camera on while streaming never hides the pet; switching streamer mode off lets shy work again at once', async () => {
    let now = T0;
    let s = host(true);
    const provider = new Fake();
    const events: WatchEvent[] = [];
    const w = new Watch({ getSettings: () => s, now: () => now, exec: async () => ({ stdout: '', stderr: '', code: null }), platform: 'darwin', provider, manualTicks: true, rng: mulberry32(1), idleSeconds: () => 30, exists: async () => true });
    w.onAny((e) => events.push(e));
    w.start();
    await w.pollPrivacy();
    now += 4000;
    await w.pollPrivacy();
    expect(events.some((e) => e.type === 'shy')).toBe(false);
    expect(w.isShy()).toBe(false);

    s = host(false);
    w.reevaluateShy();
    expect(w.isShy()).toBe(true);
    expect(events.filter((e) => e.type === 'shy').map((e) => (e as { on: boolean }).on)).toEqual([true]);

    // and back on mid-hide: the pet returns straight away, no 20 s wait
    s = host(true);
    w.reevaluateShy();
    expect(w.isShy()).toBe(false);
    expect(events.filter((e) => e.type === 'shy').map((e) => (e as { on: boolean }).on)).toEqual([true, false]);
    w.stop();
  });
});
