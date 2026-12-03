/**
 * Pure layout rules for the Steam depots (scripts/steam/build-depot.ts, design/steam/CHECKLIST.md). Tested in
 * tests/steam-depot.test.ts.
 */

export type SteamPlatform = 'win' | 'mac' | 'linux';
export type SteamArch = 'x64' | 'arm64' | 'universal';

export const DEFAULT_ARCH: Record<SteamPlatform, SteamArch> = { win: 'x64', mac: 'universal', linux: 'x64' };

export function platformFromNode(p: string): SteamPlatform {
  if (p === 'win32') return 'win';
  if (p === 'darwin') return 'mac';
  if (p === 'linux') return 'linux';
  throw new Error(`no Steam depot for ${p}`);
}

export function validArch(platform: SteamPlatform, arch: string): arch is SteamArch {
  if (platform === 'mac') return arch === 'universal' || arch === 'arm64' || arch === 'x64';
  return arch === 'x64' || arch === 'arm64';
}

/** The folder electron-builder's `dir` target writes (relative to directories.output). */
export function unpackedDir(platform: SteamPlatform, arch: SteamArch): string {
  if (platform === 'mac') return arch === 'x64' ? 'mac' : `mac-${arch}`;
  return arch === 'x64' ? `${platform}-unpacked` : `${platform}-${arch}-unpacked`;
}

/** The depot folder under dist-steam/depots/ (one Steam depot per OS; the name says what is inside). */
export function depotDir(platform: SteamPlatform, arch: SteamArch): string {
  return `${platform}-${arch}`;
}

/** What Steamworks › Installation › General › Launch Options should point at, relative to the depot root. */
export function launchOption(platform: SteamPlatform): { executable: string; args: string } {
  if (platform === 'win') return { executable: 'Perch.exe', args: '' };
  if (platform === 'mac') return { executable: 'Perch.app', args: '' };
  // the .desktop file passes this for the AppImage and .deb; Steam needs it in the launch options (no Wayland
  // always-on-top or click-through forwarding)
  return { executable: 'perch', args: '--ozone-platform=x11' };
}

/** Files that must never be in a depot: electron-updater's feed config and the local-testing app id file. */
export const FORBIDDEN_IN_DEPOT = ['app-update.yml', 'steam_appid.txt'] as const;

export function forbiddenFiles(paths: readonly string[]): string[] {
  return paths.filter((p) => (FORBIDDEN_IN_DEPOT as readonly string[]).includes(p.split(/[\\/]/).pop() ?? ''));
}
