import { describe, expect, it } from 'vitest';
import { Watch, type WatchDeps } from '../../src/main/watch/index.js';
import { KeepwatchCli } from '../../src/main/watch/keepwatch-cli.js';
import type { PrivacyProvider, PrivacySample } from '../../src/main/watch/providers/types.js';
import { defaultWatchSettings, type WatchHostSettings, type WatchSettings } from '../../src/shared/watch/settings.js';
import type { Exec, PrivacyState, WatchEvent } from '../../src/shared/watch/types.js';
import { toDeviceUser } from '../../src/shared/watch/app-names.js';
import { mulberry32 } from '../helpers/rng.js';

const T0 = new Date('2026-12-01T10:00:00').getTime(); // local 10:00, outside quiet hours
const MIN = 60_000;

function host(over: Partial<WatchHostSettings> = {}, watch: Partial<WatchSettings> = {}): WatchHostSettings {
  return {
    petId: 'cat',
    kidMode: false,
    speechBubbles: true,
    dndUntil: null,
    quietHours: { enabled: true, start: '22:00', end: '08:00' },
    stretchReminders: false,
    petNames: {},
    watch: { ...defaultWatchSettings(), ...watch },
    ...over,
  };
}

function priv(mic: boolean, cam: boolean, at: number, micApp = 'us.zoom.xos', camApp = 'com.microsoft.teams2'): PrivacyState {
  return { micInUse: mic, cameraInUse: cam, micUsers: mic ? [toDeviceUser(micApp)] : [], cameraUsers: cam ? [toDeviceUser(camApp)] : [], micMuted: null, at };
}

class FakeProvider implements PrivacyProvider {
  name = 'fake';
  sample: PrivacySample = { state: priv(false, false, 0), availability: { kind: 'ok' } };
  apps: string[] | null = ['Zoom', 'Teams', 'Finder'];
  async probe(): Promise<PrivacySample> {
    return this.sample;
  }
  async runningApps(): Promise<string[] | null> {
    return this.apps;
  }
}

function make(over: Partial<WatchDeps> = {}, settings = host()) {
  let now = T0;
  const events: WatchEvent[] = [];
  const provider = new FakeProvider();
  let s = settings;
  const deps: WatchDeps = {
    getSettings: () => s,
    now: () => now,
    exec: async () => ({ stdout: '', stderr: '', code: null }),
    platform: 'darwin',
    provider,
    manualTicks: true,
    rng: mulberry32(1),
    idleSeconds: () => 30,
    exists: async () => true,
    ...over,
  };
  const w = new Watch(deps);
  w.onAny((e) => events.push(e));
  w.start();
  const setNow = (t: number) => (now = t);
  const setSettings = (n: WatchHostSettings) => (s = n);
  return { w, events, provider, setNow, setSettings, types: () => events.map((e) => e.type) };
}

async function poll(w: Watch, provider: FakeProvider, setNow: (t: number) => void, state: PrivacyState, at: number) {
  provider.sample = { ...provider.sample, state };
  setNow(at);
  await w.pollPrivacy();
}

describe('Watch: privacy events', () => {
  it('micOn / micOff with app name, recording light, notifications off by default', async () => {
    const { w, events, provider, setNow } = make();
    await poll(w, provider, setNow, priv(true, false, T0), T0);
    await poll(w, provider, setNow, priv(true, false, T0), T0 + 4000);
    const mic = events.find((e) => e.type === 'micOn');
    expect(mic && mic.type === 'micOn' && mic.app).toBe('Zoom');
    expect(mic && mic.type === 'micOn' && mic.message.text).toContain('Zoom');
    expect(mic && mic.type === 'micOn' && mic.notify).toBeNull();
    expect(events.some((e) => e.type === 'recordingLight' && e.on)).toBe(true);
    await poll(w, provider, setNow, priv(false, false, T0), T0 + 8000);
    await poll(w, provider, setNow, priv(false, false, T0), T0 + 12000);
    expect(events.map((e) => e.type)).toContain('micOff');
    expect(events.filter((e) => e.type === 'recordingLight').map((e) => (e as { on: boolean }).on)).toEqual([true, false]);
    w.stop();
  });

  it('cameraOn uses the kid line in kid mode and raises a system notification when enabled', async () => {
    const notified: string[] = [];
    const { w, events, provider, setNow } = make({ notify: (p) => notified.push(p.settingsUrl) }, host({ kidMode: true }, { systemNotifications: true }));
    await poll(w, provider, setNow, priv(false, true, T0), T0);
    await poll(w, provider, setNow, priv(false, true, T0), T0 + 4000);
    const cam = events.find((e) => e.type === 'cameraOn');
    expect(cam && cam.type === 'cameraOn' && cam.app).toBe('Teams');
    expect(cam && cam.type === 'cameraOn' && cam.notify?.actionLabel).toBe('Open privacy settings');
    expect(notified).toEqual(['x-apple.systempreferences:com.apple.preference.security?Privacy_Camera']);
    const text = cam && cam.type === 'cameraOn' ? cam.message.text : '';
    expect(/smile|wave|say hi/.test(text)).toBe(true);
    w.stop();
  });

  it('screenShareLikely + shy: hide, then come back after the delay; nothing while shy', async () => {
    const { w, events, provider, setNow, types } = make();
    await poll(w, provider, setNow, priv(true, true, T0), T0);
    await poll(w, provider, setNow, priv(true, true, T0), T0 + 4000);
    await new Promise((r) => setTimeout(r, 0)); // updateShare is async
    expect(types()).toContain('screenShareLikely');
    expect(events.find((e) => e.type === 'shy')).toEqual({ type: 'shy', on: true, reason: expect.stringMatching(/camera|screenShare/) });
    expect(w.isShy()).toBe(true);
    // Devices off: returning, still shy; after 20 s the pet is shown again.
    await poll(w, provider, setNow, priv(false, false, T0), T0 + 8000);
    await poll(w, provider, setNow, priv(false, false, T0), T0 + 12000);
    expect(w.isShy()).toBe(true);
    setNow(T0 + 12000 + 21_000);
    await w.tick();
    expect(w.isShy()).toBe(false);
    expect(events.filter((e) => e.type === 'shy').map((e) => (e as { on: boolean }).on)).toEqual([true, false]);
    w.stop();
  });

  it('shyInMeetings off: camera on does not hide the pet', async () => {
    const { w, events, provider, setNow } = make({}, host({}, { shyInMeetings: false }));
    await poll(w, provider, setNow, priv(false, true, T0), T0);
    await poll(w, provider, setNow, priv(false, true, T0), T0 + 4000);
    expect(events.some((e) => e.type === 'shy')).toBe(false);
    expect(events.some((e) => e.type === 'cameraOn')).toBe(true);
    w.stop();
  });

  it('privacy setting off: no polling and state resets', async () => {
    const { w, events, provider, setNow } = make({}, host({}, { privacy: false }));
    await poll(w, provider, setNow, priv(true, true, T0), T0);
    await poll(w, provider, setNow, priv(true, true, T0), T0 + 4000);
    expect(events.filter((e) => e.type !== 'privacyStatus')).toEqual([]);
    w.stop();
  });

  it('review M20: three probes without a state drop stale mic/camera edges and the recording light', async () => {
    const { w, events, provider, setNow, types } = make();
    // an edge needs two consistent samples (debounce), as in the micOn test above
    await poll(w, provider, setNow, priv(true, false, T0), T0);
    await poll(w, provider, setNow, priv(true, false, T0), T0 + 4000);
    expect(types()).toContain('micOn');
    expect(events.some((e) => e.type === 'recordingLight' && e.on)).toBe(true);
    provider.sample = { state: null, availability: { kind: 'unavailable', reason: 'error', detail: 'timed out' } };
    for (let i = 2; i <= 3; i++) {
      setNow(T0 + i * 4000);
      await w.pollPrivacy();
    }
    expect(events.filter((e) => e.type === 'recordingLight').map((e) => (e as { on: boolean }).on)).toEqual([true]);
    setNow(T0 + 4 * 4000);
    await w.pollPrivacy();
    expect(events.filter((e) => e.type === 'recordingLight').map((e) => (e as { on: boolean }).on)).toEqual([true, false]);
    // a later real sample with the mic still on is a fresh edge again
    await poll(w, provider, setNow, priv(true, false, T0 + 40_000), T0 + 40_000);
    await poll(w, provider, setNow, priv(true, false, T0 + 40_000), T0 + 44_000);
    expect(types().filter((t) => t === 'micOn')).toHaveLength(2);
    w.stop();
  });

  it('no keepwatch on mac: one-time tip and "unavailable" status', async () => {
    const patches: unknown[] = [];
    const { w, events, provider, setNow } = make({ patchWatchSettings: (p) => patches.push(p) });
    provider.sample = { state: null, availability: { kind: 'unavailable', reason: 'no-keepwatch' } };
    setNow(T0);
    await w.pollPrivacy();
    await w.pollPrivacy();
    expect(events.filter((e) => e.type === 'tip')).toHaveLength(1);
    const tip = events.find((e) => e.type === 'tip');
    expect(tip && tip.type === 'tip' && tip.url).toBe('https://github.com/AgentSkillDeck/keepwatch');
    expect(patches).toEqual([{ keepwatchTipShown: true }]);
    expect(events.filter((e) => e.type === 'privacyStatus')).toHaveLength(1);
    w.stop();
  });
});

describe('Watch: btw', () => {
  it('battery 20 → one btw through the gate; gate refusal requeues', async () => {
    let pct = 50;
    let allow = false;
    const { w, events, setNow } = make({ battery: async () => ({ percent: pct, charging: false, onBattery: true, thermal: 'nominal' }), gate: () => allow });
    setNow(T0 + MIN);
    await w.tick();
    pct = 18;
    setNow(T0 + 2 * MIN);
    await w.tick();
    expect(events.filter((e) => e.type === 'btw')).toHaveLength(0);
    expect(w.snapshot().scheduler.queue).toHaveLength(1);
    allow = true;
    setNow(T0 + 3 * MIN);
    await w.tick();
    const btw = events.find((e) => e.type === 'btw');
    expect(btw && btw.type === 'btw' && btw.kind).toBe('battery');
    expect(btw && btw.type === 'btw' && btw.message.text).toContain('18%');
    w.stop();
  });

  it('never while typing, in DND, or in quiet hours', async () => {
    let idle = 0;
    const noFacts = { btw: { ...defaultWatchSettings().btw, facts: false } };
    const { w, events, setNow, setSettings } = make({ battery: async () => ({ percent: 9, charging: false, onBattery: true, thermal: 'nominal' }), idleSeconds: () => idle }, host({}, noFacts));
    setNow(T0 + MIN);
    await w.tick(); // typing → queued, not shown
    expect(events.filter((e) => e.type === 'btw')).toHaveLength(0);
    expect(w.snapshot().scheduler.queue).toHaveLength(1);
    idle = 30;
    setSettings(host({ dndUntil: T0 + 60 * MIN }, noFacts));
    setNow(T0 + 2 * MIN);
    await w.tick();
    expect(events.filter((e) => e.type === 'btw')).toHaveLength(0);
    setSettings(host({ quietHours: { enabled: true, start: '09:00', end: '12:00' } }, noFacts)); // covers 10:0x
    setNow(T0 + 3 * MIN);
    await w.tick();
    expect(events.filter((e) => e.type === 'btw')).toHaveLength(0);
    setSettings(host({}, noFacts));
    setNow(T0 + 4 * MIN);
    await w.tick();
    expect(events.filter((e) => e.type === 'btw')).toHaveLength(1);
    w.stop();
  });

  it('long session nudges after 90 min of activity, not when the host stretch reminder is on', async () => {
    const noFacts = { btw: { ...defaultWatchSettings().btw, facts: false } };
    const { w, events, setNow } = make({ idleSeconds: () => 20 }, host({}, noFacts));
    for (let m = 1; m <= 95; m += 1) {
      setNow(T0 + m * MIN);
      await w.tick();
    }
    const long = events.filter((e) => e.type === 'btw' && e.kind === 'longSession');
    expect(long).toHaveLength(1);
    expect(long[0].type === 'btw' && long[0].message.text).toMatch(/1h 3\dm/);
    w.stop();

    const b = make({ idleSeconds: () => 20 }, host({ stretchReminders: true }, noFacts));
    for (let m = 1; m <= 95; m += 1) {
      b.setNow(T0 + m * MIN);
      await b.w.tick();
    }
    expect(b.events.filter((e) => e.type === 'btw' && e.kind === 'longSession')).toHaveLength(0);
    b.w.stop();
  });

  it('agent recap after 30 quiet minutes, text names the agent and duration', async () => {
    let working = true;
    // longSession off: 90 min of activity would otherwise take the 45-min slot in the same tick as the recap.
    const { w, events, setNow } = make({ agents: async () => [{ agent: 'Claude Code', pid: 1, activity: working ? 'working' : 'idle' }] }, host({}, { btw: { ...defaultWatchSettings().btw, facts: false, longSession: false } }));
    for (let m = 1; m <= 60; m += 1) {
      setNow(T0 + m * MIN);
      await w.tick();
    }
    working = false;
    for (let m = 61; m <= 100; m += 1) {
      setNow(T0 + m * MIN);
      await w.tick();
    }
    const recap = events.find((e) => e.type === 'btw' && e.kind === 'agentRecap');
    expect(recap && recap.type === 'btw' && recap.message.text).toMatch(/Claude Code worked for (\d+m|1h \d\dm)/);
    w.stop();
  });

  it('security nudge (mac): firewall off → at most once a week, persisted', async () => {
    const patches: Partial<WatchSettings>[] = [];
    const exec: Exec = async (cmd, args) => {
      if (args.join(' ').includes('command -v')) return { stdout: '/opt/homebrew/bin/keepwatch\n', stderr: '', code: 0 };
      if (args[0] === 'security') return { stdout: '[{"check":"firewall","ok":false,"state":"Off"}]', stderr: '', code: 0 };
      if (args[0] === 'agents') return { stdout: '[]', stderr: '', code: 0 };
      return { stdout: '{}', stderr: '', code: 0 };
    };
    const cli = new KeepwatchCli({ exec, exists: async () => true });
    expect(await cli.path()).toBe('/opt/homebrew/bin/keepwatch');
    const noFacts = { btw: { ...defaultWatchSettings().btw, facts: false } };
    const { w, events, setNow } = make({ exec, patchWatchSettings: (p) => patches.push(p), battery: async () => null }, host({}, noFacts));
    setNow(T0 + MIN);
    await w.tick();
    const sec = events.filter((e) => e.type === 'btw' && e.kind === 'security');
    expect(sec).toHaveLength(1);
    expect(sec[0].type === 'btw' && sec[0].message.text).toContain('firewall');
    expect(sec[0].type === 'btw' && sec[0].url).toMatch(/^x-apple\.systempreferences:/);
    expect(patches.some((p) => typeof p.lastSecurityNudgeAt === 'number')).toBe(true);
    w.stop();

    // Nudged 3 days ago → nothing this week.
    const recent = make({ exec, battery: async () => null }, host({}, { ...noFacts, lastSecurityNudgeAt: T0 - 3 * 24 * 60 * MIN }));
    recent.setNow(T0 + MIN);
    await recent.w.tick();
    expect(recent.events.filter((e) => e.type === 'btw')).toHaveLength(0);
    recent.w.stop();
  });

  it('facts: queued only after 1.5× the gap, respects per-type toggle and frequency off', async () => {
    const { w, events, setNow } = make({ rng: () => 0.01 }); // always "roll" a fact, never a tip (0.01 < 0.25 → tip!)
    setNow(T0 + MIN);
    await w.tick();
    expect(events.filter((e) => e.type === 'btw')).toHaveLength(1); // lastBtwAt = 0 → eligible at once
    setNow(T0 + 30 * MIN);
    await w.tick();
    expect(events.filter((e) => e.type === 'btw')).toHaveLength(1);
    setNow(T0 + 70 * MIN);
    await w.tick();
    expect(events.filter((e) => e.type === 'btw')).toHaveLength(2);
    w.stop();

    const off = make({ rng: () => 0.01 }, host({}, { btw: { ...defaultWatchSettings().btw, facts: false } }));
    off.setNow(T0 + MIN);
    await off.w.tick();
    expect(off.events.filter((e) => e.type === 'btw')).toHaveLength(0);
    off.w.stop();

    const never = make({ rng: () => 0.01 }, host({}, { btwFrequency: 'off' }));
    never.setNow(T0 + MIN);
    await never.w.tick();
    expect(never.events.filter((e) => e.type === 'btw')).toHaveLength(0);
    never.w.stop();
  });

  it('time of day (opt-in): morning at workday start, wrap-up at the end, once per day', async () => {
    const { w, events, setNow } = make({}, host({}, { btw: { ...defaultWatchSettings().btw, timeOfDay: true, facts: false, longSession: false }, workdayStart: '09:00', workdayEnd: '17:30', btwFrequency: 'normal' }));
    // All after T0 (10:00 on 1 Dec): an earlier `now` would read as "just typed".
    setNow(new Date('2026-12-02T09:10:00').getTime());
    await w.tick();
    setNow(new Date('2026-12-02T09:20:00').getTime());
    await w.tick();
    setNow(new Date('2026-12-02T17:40:00').getTime());
    await w.tick();
    const tod = events.filter((e) => e.type === 'btw' && e.kind === 'timeOfDay');
    expect(tod.map((e) => (e as { trigger: string }).trigger)).toEqual(['morning', 'wrapUp']);
    w.stop();
  });
});
