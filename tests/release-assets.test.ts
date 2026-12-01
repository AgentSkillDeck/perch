/**
 * Release asset names: what publish.sh requires (scripts/release/lib.sh) must be what mac.sh and release.yml produce,
 * and the update feeds must point at those names (electron-updater downloads files by the name in latest*.yml).
 */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const bash = (script: string) => execFileSync('bash', ['-c', `source scripts/release/lib.sh; ${script}`], { encoding: 'utf8' }).trim().split('\n');
const V = '0.1.0-beta.1';

describe.skipIf(process.platform === 'win32')('publish.sh expected assets', () => {
  it('split mac build (the default) plus Windows and Linux, with update feeds and blockmaps', () => {
    expect(bash(`required_assets ${V}`)).toEqual([
      `Perch-${V}-mac-arm64.dmg`, `Perch-${V}-mac-arm64.zip`, `Perch-${V}-mac-arm64.zip.blockmap`,
      `Perch-${V}-mac-x64.dmg`, `Perch-${V}-mac-x64.zip`, `Perch-${V}-mac-x64.zip.blockmap`,
      'latest-mac.yml',
      `Perch-${V}-win-x64.exe`, `Perch-${V}-win-x64.exe.blockmap`, 'latest.yml',
      `Perch-${V}-linux-x86_64.AppImage`, `Perch-${V}-linux-amd64.deb`, 'latest-linux.yml',
      'SHA256SUMS',
    ]);
  });
  it('universal mac build (mac.sh --universal)', () => {
    const a = bash(`required_assets ${V} universal`);
    expect(a.slice(0, 4)).toEqual([`Perch-${V}-mac-universal.dmg`, `Perch-${V}-mac-universal.zip`, `Perch-${V}-mac-universal.zip.blockmap`, 'latest-mac.yml']);
    expect(a.some((n) => n.includes('mac-arm64'))).toBe(false);
  });
  it('optional arm64 assets', () => {
    expect(bash(`optional_assets ${V}`)).toEqual([
      `Perch-${V}-win-arm64.exe`, `Perch-${V}-win-arm64.exe.blockmap`,
      `Perch-${V}-linux-arm64.AppImage`, `Perch-${V}-linux-arm64.deb`, 'latest-linux-arm64.yml',
    ]);
  });
  it('publish.sh uses the shared lists and checks the feeds', () => {
    const src = readFileSync('scripts/release/publish.sh', 'utf8');
    expect(src).toContain('required_assets "$VERSION" "$layout"');
    expect(src).toContain('optional_assets "$VERSION"');
    expect(src).toMatch(/for y in latest-mac\.yml latest\.yml latest-linux\.yml latest-linux-arm64\.yml/);
  });
});

describe('producers agree with the expected names', () => {
  it('every build uses the Perch-${version}-${os}-${arch}.${ext} scheme', () => {
    expect(readFileSync('electron-builder.yml', 'utf8')).toContain('artifactName: "Perch-${version}-${os}-${arch}.${ext}"');
    expect(readFileSync('.github/workflows/release.yml', 'utf8')).toContain("-c.artifactName='Perch-${version}-${os}-${arch}.${ext}'");
  });
  it('mac.sh names its dmg/zip per arch, defaults to split and uploads the feed and blockmaps', () => {
    const src = readFileSync('scripts/release/mac.sh', 'utf8');
    expect(src).toContain('SPLIT=1;');
    expect(src).toContain('ZIP="$OUT/Perch-$VERSION-mac-$arch.zip"; DMG="$OUT/Perch-$VERSION-mac-$arch.dmg"');
    expect(src).toContain('ASSETS+=(latest-mac.yml)');
    expect(src).toContain('ASSETS+=("$(basename "$z").blockmap")');
    expect(src).toContain('npx electron-builder --mac zip');
    // the feed is generated after the arch loop, i.e. after stapling
    expect(src.indexOf('update-info.mjs" mac')).toBeGreaterThan(src.indexOf('xcrun stapler staple "$APP"'));
  });
  it('release.yml collects blockmaps and feeds and merges the Windows ymls', () => {
    const src = readFileSync('.github/workflows/release.yml', 'utf8');
    expect(src).toContain("-name '*.blockmap'");
    expect(src).toContain("-name 'latest-linux*.yml'");
    expect(src).toContain('latest.${{ matrix.name }}.part.yml');
    expect(src).toContain('update-info.mjs merge --out release-assets/latest.yml');
    expect(src).toContain('find release-assets -maxdepth 1 -type f');
  });
  it('the app is configured for the GitHub feed', () => {
    const y = readFileSync('electron-builder.yml', 'utf8');
    expect(y).toMatch(/publish:\n {2}provider: github\n {2}owner: AgentSkillDeck\n {2}repo: perch\n {2}releaseType: draft/);
  });
});

describe('update-info.mjs', () => {
  it('lists every zip with x64 first and the legacy fields from it', async () => {
    const { buildYml } = await import('../scripts/release/update-info.mjs');
    const yml = buildYml('0.1.1', [
      { url: 'Perch-0.1.1-mac-arm64.zip', sha512: 'A', size: 1 },
      { url: 'Perch-0.1.1-mac-x64.zip', sha512: 'B', size: 2 },
    ], '2026-12-01T20:00:00.000Z');
    expect(yml).toBe(
      "version: 0.1.1\nfiles:\n  - url: Perch-0.1.1-mac-x64.zip\n    sha512: B\n    size: 2\n  - url: Perch-0.1.1-mac-arm64.zip\n    sha512: A\n    size: 1\npath: Perch-0.1.1-mac-x64.zip\nsha512: B\nreleaseDate: '2026-12-01T20:00:00.000Z'\n",
    );
  });
});
