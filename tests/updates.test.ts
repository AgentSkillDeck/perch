import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  allowPrereleaseFor,
  checkSkipReason,
  CHECK_INTERVAL_MS,
  CHECK_JITTER_MS,
  friendlyUpdateError,
  isAllowedUpdateUrl,
  menuUpdateFrom,
  nextCheckDelay,
  parseCodesignTeam,
  parsePmsetBatt,
  parsePmsetLowPower,
  releasePageUrl,
  sanitizeReleaseNotes,
  updateMessage,
  updateModeFor,
  UPDATES_CH,
  type SkipContext,
  type UpdateState,
} from '../src/shared/updates.js';
import { defaultSettings, migrate, pickIpcWritable, sanitizeSettings, SETTINGS_VERSION } from '../src/shared/settings.js';

describe('update settings and migration', () => {
  it('defaults: stable channel, auto check and download on, notification off', () => {
    const s = defaultSettings();
    expect(SETTINGS_VERSION).toBe(11);
    expect(s.updateChannel).toBe('stable');
    expect(s.updateChannelTouched).toBe(false);
    expect(s.autoCheckUpdates).toBe(true);
    expect(s.autoDownloadUpdates).toBe(true);
    expect(s.updateNotify).toBe(false);
    expect(s.updateBubbleShownFor).toBeNull();
  });

  it('migrates a v6 file to v8 with the updater defaults and keeps the rest', () => {
    const s = migrate({ version: 6, petId: 'dog', sounds: false, soundsTouched: true, soundVolume: 0.3 });
    expect(s.version).toBe(SETTINGS_VERSION);
    expect(s.petId).toBe('dog');
    expect(s.sounds).toBe(false);
    expect(s.soundVolume).toBe(0.3);
    expect(s).toMatchObject({ updateChannel: 'stable', autoCheckUpdates: true, autoDownloadUpdates: true, updateNotify: false, updateBubbleShownFor: null });
  });

  it('migrates a v7 file and keeps explicit updater choices', () => {
    const s = migrate({ version: 7, petId: 'cat', updateChannel: 'stable', autoCheckUpdates: false, autoDownloadUpdates: false, updateNotify: true });
    expect(s).toMatchObject({ version: SETTINGS_VERSION, updateChannel: 'stable', autoCheckUpdates: false, autoDownloadUpdates: false, updateNotify: true });
  });

  it('migrates the oldest shape all the way', () => {
    const s = migrate({ pet: 'slime', size: 'large' });
    expect(s.version).toBe(SETTINGS_VERSION);
    expect(s.petId).toBe('slime');
    expect(s.updateChannel).toBe('stable');
  });

  it('a v8 file round-trips', () => {
    const v8 = { ...defaultSettings(), updateChannel: 'stable' as const, updateBubbleShownFor: '0.1.1' };
    expect(migrate(JSON.parse(JSON.stringify(v8)))).toEqual(v8);
  });

  it('sanitizes bad values', () => {
    const s = sanitizeSettings({ updateChannel: 'nightly', autoCheckUpdates: 'yes', updateBubbleShownFor: '<script>', updateChannelTouched: 'yes' });
    expect(s.updateChannel).toBe('stable');
    expect(s.updateChannelTouched).toBe(false);
    expect(s.autoCheckUpdates).toBe(true);
    expect(s.updateBubbleShownFor).toBeNull();
  });

  it('a renderer can change the channel and toggles but not the bubble bookkeeping', () => {
    const p = pickIpcWritable({ updateChannel: 'stable', autoDownloadUpdates: false, updateNotify: true, updateBubbleShownFor: '9.9.9', updateChannelTouched: true });
    expect(p).toEqual({ updateChannel: 'stable', autoDownloadUpdates: false, updateNotify: true });
  });
});

describe('settings v10: stable by default, an explicit beta stays beta', () => {
  it('a v7 file never saw a channel, so it gets stable (untouched)', () => {
    const s = migrate({ version: 7, petId: 'cat' });
    expect(s).toMatchObject({ version: SETTINGS_VERSION, updateChannel: 'stable', updateChannelTouched: false });
  });

  it('a v9 file on beta stays on beta (it may have been picked; v9 never recorded it)', () => {
    const s = migrate({ ...defaultSettings(), version: 9, updateChannel: 'beta', updateChannelTouched: undefined });
    expect(s).toMatchObject({ version: SETTINGS_VERSION, updateChannel: 'beta', updateChannelTouched: false });
  });

  it('a v9 file on stable picked it (beta was the default then) and is marked touched', () => {
    const s = migrate({ ...defaultSettings(), version: 9, updateChannel: 'stable', updateChannelTouched: undefined });
    expect(s).toMatchObject({ updateChannel: 'stable', updateChannelTouched: true });
  });

  it('a touched beta choice survives every later load', () => {
    const v10 = { ...defaultSettings(), updateChannel: 'beta' as const, updateChannelTouched: true };
    expect(migrate(JSON.parse(JSON.stringify(v10)))).toEqual(v10);
  });
});

describe('channel → allowPrerelease', () => {
  it('beta takes pre-releases, stable does not', () => {
    expect(allowPrereleaseFor('beta')).toBe(true);
    expect(allowPrereleaseFor('stable')).toBe(false);
  });
});

describe('skip conditions for automatic checks', () => {
  const ok: SkipContext = { onBattery: false, batteryPercent: null, lowPowerMode: false, dnd: false, shy: false };
  it('runs on mains power', () => expect(checkSkipReason(ok)).toBeNull());
  it('runs on battery at 20% or more', () => {
    expect(checkSkipReason({ ...ok, onBattery: true, batteryPercent: 20 })).toBeNull();
    expect(checkSkipReason({ ...ok, onBattery: true, batteryPercent: 85 })).toBeNull();
  });
  it('skips on battery below 20%', () => expect(checkSkipReason({ ...ok, onBattery: true, batteryPercent: 19 })).toBe('low-battery'));
  it('a low reading while charging does not skip', () => expect(checkSkipReason({ ...ok, onBattery: false, batteryPercent: 5 })).toBeNull());
  it('an unknown level never skips', () => expect(checkSkipReason({ ...ok, onBattery: true, batteryPercent: null })).toBeNull());
  it('skips in Low Power Mode', () => expect(checkSkipReason({ ...ok, lowPowerMode: true })).toBe('low-power-mode'));
  it('skips in Quiet (DND)', () => expect(checkSkipReason({ ...ok, dnd: true })).toBe('quiet'));
  it('skips while shy', () => expect(checkSkipReason({ ...ok, shy: true, dnd: true })).toBe('shy'));
});

describe('schedule', () => {
  it('stays within 6 h ± 30 min', () => {
    for (const r of [0, 0.25, 0.5, 0.999, -1, 2, NaN]) {
      const d = nextCheckDelay(r);
      expect(d).toBeGreaterThanOrEqual(CHECK_INTERVAL_MS - CHECK_JITTER_MS);
      expect(d).toBeLessThanOrEqual(CHECK_INTERVAL_MS + CHECK_JITTER_MS);
    }
    expect(nextCheckDelay(0.5)).toBe(CHECK_INTERVAL_MS);
  });
});

describe('release-note sanitizing', () => {
  it('turns GitHub HTML into plain lines', () => {
    const html = '<h2>What&#39;s new</h2><ul><li>Cats <b>purr</b> louder</li><li>Fix &amp; polish</li></ul>';
    expect(sanitizeReleaseNotes(html)).toBe("What's new\n• Cats purr louder\n• Fix & polish");
  });
  it('drops scripts, styles, event handlers and links', () => {
    const html = '<p onclick="x()">Hi</p><script>alert(1)</script><style>p{}</style><a href="https://evil.example/">click</a> <img src=x onerror=alert(1)>';
    const out = sanitizeReleaseNotes(html)!;
    expect(out).toBe('Hi\nclick');
    expect(out).not.toMatch(/[<>]|alert|evil|https?:/);
  });
  it('does not let encoded markup through', () => {
    const out = sanitizeReleaseNotes('&lt;script&gt;alert(1)&lt;/script&gt; ok')!;
    expect(out).not.toMatch(/[<>]/);
    expect(out).toContain('ok');
  });
  it('handles markdown and strips URLs, bidi and control characters', () => {
    const md = '## Perch 0.1.1\n- **Faster** start ([#12](https://github.com/x/y/pull/12))\n- see https://example.com/x\n‮evil\u0007';
    const out = sanitizeReleaseNotes(md)!;
    expect(out.split('\n')[0]).toBe('Perch 0.1.1');
    expect(out).toContain('• Faster start (#12)');
    expect(out).not.toMatch(/https?:|‮|\u0007|\*\*/);
  });
  it('keeps the first lines and caps the length', () => {
    const many = Array.from({ length: 20 }, (_, i) => `<p>line ${i}</p>`).join('');
    const out = sanitizeReleaseNotes(many, { maxLines: 3 })!;
    expect(out).toBe('line 0\nline 1\nline 2\n…');
    expect(sanitizeReleaseNotes('x'.repeat(5000), { maxChars: 100 })!.length).toBe(100);
  });
  it('accepts the {version, note}[] form and rejects junk', () => {
    expect(sanitizeReleaseNotes([{ version: '0.1.1', note: '<p>A</p>' }, { version: '0.1.0', note: null }])).toBe('A');
    expect(sanitizeReleaseNotes(null)).toBeNull();
    expect(sanitizeReleaseNotes(42)).toBeNull();
    expect(sanitizeReleaseNotes('<p> </p>')).toBeNull();
  });
});

describe('network allow-list', () => {
  it('allows GitHub release hosts over https only', () => {
    expect(isAllowedUpdateUrl('https://github.com/AgentSkillDeck/perch/releases.atom')).toBe(true);
    expect(isAllowedUpdateUrl('https://objects.githubusercontent.com/github-production-release-asset/1')).toBe(true);
    expect(isAllowedUpdateUrl('https://release-assets.githubusercontent.com/x')).toBe(true);
    expect(isAllowedUpdateUrl('http://github.com/x')).toBe(false);
    expect(isAllowedUpdateUrl('https://api.github.com/repos/x')).toBe(false);
    expect(isAllowedUpdateUrl('https://github.com.evil.example/x')).toBe(false);
    expect(isAllowedUpdateUrl('https://user:pw@github.com/x')).toBe(false);
    expect(isAllowedUpdateUrl('https://github.com:8443/x')).toBe(false);
    expect(isAllowedUpdateUrl('not a url')).toBe(false);
  });
  it('allows loopback only for the dev test', () => {
    expect(isAllowedUpdateUrl('http://127.0.0.1:8765/latest-mac.yml')).toBe(false);
    expect(isAllowedUpdateUrl('http://127.0.0.1:8765/latest-mac.yml', { allowLoopback: true })).toBe(true);
    expect(isAllowedUpdateUrl('http://10.0.0.1/x', { allowLoopback: true })).toBe(false);
  });
  it('builds release page URLs only from versions', () => {
    expect(releasePageUrl('0.1.1-beta.2')).toBe('https://github.com/AgentSkillDeck/perch/releases/tag/v0.1.1-beta.2');
    expect(releasePageUrl('../../evil')).toBe('https://github.com/AgentSkillDeck/perch/releases');
    expect(releasePageUrl(null)).toBe('https://github.com/AgentSkillDeck/perch/releases');
  });
});

describe('platform mode', () => {
  const base = { platform: 'darwin', packaged: true, appImage: false, macTeamId: 'S99G3X6RPM', testFeed: false };
  it('dev builds are off', () => expect(updateModeFor({ ...base, packaged: false }).mode).toBe('disabled'));
  it('signed mac builds update; unsigned or another team do not', () => {
    expect(updateModeFor(base).mode).toBe('auto');
    expect(updateModeFor({ ...base, macTeamId: null }).mode).toBe('disabled');
    expect(updateModeFor({ ...base, macTeamId: 'ABCDE12345' }).mode).toBe('disabled');
  });
  it('the dev fake-server test runs in auto mode', () => expect(updateModeFor({ ...base, packaged: false, macTeamId: null, testFeed: true }).mode).toBe('auto'));
  it('Windows auto, AppImage auto, deb notify', () => {
    expect(updateModeFor({ ...base, platform: 'win32', macTeamId: null }).mode).toBe('auto');
    expect(updateModeFor({ ...base, platform: 'linux', appImage: true }).mode).toBe('auto');
    expect(updateModeFor({ ...base, platform: 'linux', appImage: false }).mode).toBe('notify');
  });
});

describe('parsers', () => {
  it('codesign team id', () => {
    expect(parseCodesignTeam('Identifier=dev.jkl404.perch\nTeamIdentifier=S99G3X6RPM\nSealed Resources version=2')).toBe('S99G3X6RPM');
    expect(parseCodesignTeam('Signature=adhoc\nTeamIdentifier=not set\n')).toBeNull();
    expect(parseCodesignTeam('code object is not signed at all')).toBeNull();
  });
  it('pmset battery', () => {
    const batt = "Now drawing from 'Battery Power'\n -InternalBattery-0 (id=123)\t17%; discharging; 1:02 remaining present: true\n";
    expect(parsePmsetBatt(batt)).toEqual({ onBattery: true, percent: 17 });
    expect(parsePmsetBatt("Now drawing from 'AC Power'\n -InternalBattery-0 (id=1)\t100%; charged; 0:00 remaining")).toEqual({ onBattery: false, percent: 100 });
    expect(parsePmsetBatt("Now drawing from 'AC Power'\n")).toEqual({ onBattery: false, percent: null });
  });
  it('pmset Low Power Mode', () => {
    expect(parsePmsetLowPower('System-wide power settings:\n lowpowermode         1\n sleep 1')).toBe(true);
    expect(parsePmsetLowPower(' lowpowermode         0\n')).toBe(false);
    expect(parsePmsetLowPower(' sleep 1\n')).toBe(false);
    expect(parsePmsetLowPower(' powermode            1\n')).toBe(true);
    expect(parsePmsetLowPower(' powermode            2\n')).toBe(false);
    expect(parsePmsetLowPower(' highpowermode        1\n')).toBe(false);
  });
});

describe('status text and errors', () => {
  const s = { status: 'ready' as const, availableVersion: '0.1.1', progress: null, error: null, disabledReason: null, currentVersion: '0.1.0', mode: 'auto' as const };
  it('has a line per status', () => {
    expect(updateMessage(s)).toBe('Perch 0.1.1 is ready. It installs when Perch quits.');
    expect(updateMessage({ ...s, status: 'downloading', progress: 42.4 })).toBe('Downloading Perch 0.1.1… 42%');
    expect(updateMessage({ ...s, status: 'up-to-date' })).toBe('You have the latest version (0.1.0).');
  });
  it('never shows raw library errors', () => {
    const e = Object.assign(new Error('Unable to find latest version on GitHub (https://github.com/…), please ensure…\n<feed>…'), { code: 'ERR_UPDATER_LATEST_VERSION_NOT_FOUND' });
    expect(friendlyUpdateError(e)).toBe('No release on this channel yet.');
    expect(friendlyUpdateError(new Error('sha512 checksum mismatch, expected x, got y'))).toBe("The download doesn't match the release's checksum.");
    expect(friendlyUpdateError(new Error('net::ERR_INTERNET_DISCONNECTED'))).toBe("Couldn't reach GitHub. Try again later.");
  });
});

describe('preload channel names', () => {
  it('the settings preload uses the UPDATES_CH names (sandboxed preloads cannot import them)', () => {
    const src = readFileSync('src/preload/settings.ts', 'utf8');
    for (const ch of Object.values(UPDATES_CH)) expect(src).toContain(`'${ch}'`);
  });
});

describe('popover banner slice', () => {
  const st: UpdateState = {
    status: 'ready', mode: 'auto', disabledReason: null, currentVersion: '0.1.0', channel: 'beta', availableVersion: '0.1.1',
    progress: null, releaseNotes: 'Cats purr', releaseUrl: null, error: null, lastCheckedAt: 1, message: '',
  };
  it('shows Restart when ready, Download in notify mode, nothing otherwise', () => {
    expect(menuUpdateFrom(st, null)).toEqual({ version: '0.1.1', notes: 'Cats purr', ready: true });
    expect(menuUpdateFrom({ ...st, status: 'available', mode: 'notify' }, null)).toEqual({ version: '0.1.1', notes: 'Cats purr', ready: false });
    expect(menuUpdateFrom({ ...st, status: 'downloading' }, null)).toBeUndefined();
    expect(menuUpdateFrom({ ...st, status: 'available', mode: 'auto' }, null)).toBeUndefined();
    expect(menuUpdateFrom({ ...st, status: 'up-to-date', availableVersion: null }, null)).toBeUndefined();
  });
  it('"Later" hides it for that version only', () => {
    expect(menuUpdateFrom(st, '0.1.1')).toBeUndefined();
    expect(menuUpdateFrom({ ...st, availableVersion: '0.1.2' }, '0.1.1')).toBeDefined();
  });
});
