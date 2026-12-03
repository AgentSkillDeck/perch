/** The Steam guard for the updater (src/shared/distribution.ts, updateModeFor in src/shared/updates.ts). */
import { describe, expect, it } from 'vitest';
import { distributionFor, steamSignal, STEAM_UPDATES_REASON, type DistributionProbe } from '../src/shared/distribution.js';
import { updateModeFor } from '../src/shared/updates.js';

const probe = (p: Partial<DistributionProbe> = {}): DistributionProbe => ({ packageDistribution: undefined, steamAppIdFile: false, env: {}, ...p });

describe('steam detection', () => {
  it('a plain GitHub download is direct', () => {
    expect(steamSignal(probe())).toBeNull();
    expect(distributionFor(probe())).toBe('direct');
  });
  it('the packaged marker from npm run dist:steam', () => {
    expect(steamSignal(probe({ packageDistribution: 'steam' }))).toBe('package');
    expect(distributionFor(probe({ packageDistribution: 'steam' }))).toBe('steam');
  });
  it('other marker values do not count', () => {
    for (const v of ['Steam', 'github', '', 1, true, null, { steam: true }]) expect(steamSignal(probe({ packageDistribution: v }))).toBeNull();
  });
  it('steam_appid.txt next to the executable', () => {
    expect(steamSignal(probe({ steamAppIdFile: true }))).toBe('appid-file');
  });
  it('PERCH_STEAM=1 forces it; other values do not', () => {
    expect(steamSignal(probe({ env: { PERCH_STEAM: '1' } }))).toBe('env');
    for (const v of ['0', '', 'true', 'yes']) expect(steamSignal(probe({ env: { PERCH_STEAM: v } }))).toBeNull();
  });
  it('a real SteamAppId set by the Steam client', () => {
    expect(steamSignal(probe({ env: { SteamAppId: '3419430' } }))).toBe('env');
    expect(steamSignal(probe({ env: { SteamAppId: ' 480 ' } }))).toBe('env');
  });
  it('a non-Steam shortcut (SteamAppId 0, empty or junk) keeps the GitHub updater', () => {
    for (const v of ['0', '', '   ', '00', 'abc', '-5', '1.5', '12345678901']) {
      expect(steamSignal(probe({ env: { SteamAppId: v } })), `SteamAppId=${JSON.stringify(v)}`).toBeNull();
    }
    // SteamGameId alone is what Steam sets for a non-Steam shortcut: not enough
    expect(steamSignal(probe({ env: { SteamGameId: '12297089452396281856' } }))).toBeNull();
  });
});

describe('updateModeFor on Steam', () => {
  const base = { packaged: true, appImage: false, macTeamId: null, testFeed: false };
  it('turns the updater off on every platform, with a plain reason', () => {
    for (const platform of ['win32', 'darwin', 'linux']) {
      expect(updateModeFor({ ...base, platform, steam: true })).toEqual({ mode: 'disabled', reason: STEAM_UPDATES_REASON });
    }
    // even where it would otherwise auto-update (AppImage, the fake-server test feed)
    expect(updateModeFor({ ...base, platform: 'linux', appImage: true, steam: true }).mode).toBe('disabled');
    expect(updateModeFor({ ...base, platform: 'darwin', testFeed: true, steam: true }).mode).toBe('disabled');
  });
  it('leaves direct builds alone', () => {
    expect(updateModeFor({ ...base, platform: 'win32' }).mode).toBe('auto');
    expect(updateModeFor({ ...base, platform: 'win32', steam: false }).mode).toBe('auto');
    expect(updateModeFor({ ...base, platform: 'linux' }).mode).toBe('notify');
  });
});
