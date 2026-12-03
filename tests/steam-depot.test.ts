/** Steam depot layout (scripts/steam/depot-layout.ts) and the CI wiring for the smoke tests and optional signing. */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { DEFAULT_ARCH, depotDir, forbiddenFiles, launchOption, platformFromNode, unpackedDir, validArch } from '../scripts/steam/depot-layout.js';

describe('depot layout', () => {
  it('maps Node platforms', () => {
    expect(platformFromNode('win32')).toBe('win');
    expect(platformFromNode('darwin')).toBe('mac');
    expect(platformFromNode('linux')).toBe('linux');
    expect(() => platformFromNode('freebsd')).toThrow();
  });
  it('knows where electron-builder puts the dir target', () => {
    expect(unpackedDir('win', 'x64')).toBe('win-unpacked');
    expect(unpackedDir('win', 'arm64')).toBe('win-arm64-unpacked');
    expect(unpackedDir('linux', 'x64')).toBe('linux-unpacked');
    expect(unpackedDir('mac', 'universal')).toBe('mac-universal');
    expect(unpackedDir('mac', 'arm64')).toBe('mac-arm64');
    expect(unpackedDir('mac', 'x64')).toBe('mac');
  });
  it('defaults: x64 on Windows and Linux, universal on macOS', () => {
    expect(DEFAULT_ARCH).toEqual({ win: 'x64', mac: 'universal', linux: 'x64' });
    expect(depotDir('win', 'x64')).toBe('win-x64');
    expect(validArch('win', 'universal')).toBe(false);
    expect(validArch('mac', 'universal')).toBe(true);
    expect(validArch('linux', 'ia32')).toBe(false);
  });
  it('Linux launches under XWayland', () => {
    expect(launchOption('linux')).toEqual({ executable: 'perch', args: '--ozone-platform=x11' });
    expect(launchOption('win').executable).toBe('Perch.exe');
  });
  it('flags the updater feed and steam_appid.txt anywhere in the depot', () => {
    expect(forbiddenFiles(['Perch.exe', 'resources/app.asar', 'resources/app-update.yml', 'steam_appid.txt', 'x/steam_appid.txt.bak'])).toEqual([
      'resources/app-update.yml',
      'steam_appid.txt',
    ]);
    expect(forbiddenFiles(['Perch.app/Contents/Resources/app.asar'])).toEqual([]);
  });
});

describe('workflows', () => {
  const ci = readFileSync('.github/workflows/ci.yml', 'utf8');
  const release = readFileSync('.github/workflows/release.yml', 'utf8');
  const steam = readFileSync('.github/workflows/steam-depots.yml', 'utf8');
  it('CI smoke-tests the packaged Windows and Linux apps', () => {
    expect(ci).toContain('scripts/smoke-test.sh dist/win-unpacked/Perch.exe');
    expect(ci).toMatch(/xvfb-run .*scripts\/smoke-test\.sh dist\/linux-unpacked\/perch --ozone-platform=x11/);
  });
  it('release signing is optional and never puts secrets in a run script', () => {
    expect(release).toContain('node scripts/release/win-signing.mjs plan');
    expect(release).toContain("steps.package.outputs.sign_mode != 'none'");
    for (const line of release.split(/\r?\n/).filter((l) => l.includes('secrets.') && !l.includes('GITHUB_TOKEN'))) {
      expect(line, line).toMatch(/^\s+PERCH_[A-Z_]+: \$\{\{ startsWith\(matrix\.name, 'win-'\) && secrets\.[A-Z_]+ \|\| '' \}\}$/);
    }
  });
  it('the Steam depots are smoke-tested as Steam builds', () => {
    expect(steam).toContain('npm run dist:steam');
    expect(steam.match(/SMOKE_EXPECT_DISTRIBUTION: steam/g)).toHaveLength(2);
  });
});
