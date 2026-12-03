/**
 * Where this copy of Perch came from. A Steam build must never run electron-updater: Steam updates it, and two
 * updaters fighting over one install folder corrupt it. design/steam/CHECKLIST.md describes the Steam build.
 *
 * Signals, strongest first:
 * - `perchDistribution: "steam"` in the packaged package.json. `npm run dist:steam` writes it through electron-builder's
 *   extraMetadata, so it sits inside the signed asar.
 * - `steam_appid.txt` next to the executable (the Steamworks convention for local testing; never shipped in a depot).
 * - The environment: PERCH_STEAM=1, or a real `SteamAppId` (a positive number) that the Steam client sets when it
 *   launches an app it owns. A GitHub build added to Steam as a "non-Steam game" gets SteamAppId 0 or none, so it
 *   keeps its own updater.
 */

export type Distribution = 'steam' | 'direct';

export interface DistributionProbe {
  /** `perchDistribution` from the app's package.json (anything; only the string "steam" counts). */
  packageDistribution: unknown;
  /** Does steam_appid.txt exist next to the executable (or in the app's resources)? */
  steamAppIdFile: boolean;
  env: Record<string, string | undefined>;
}

export const STEAM_UPDATES_REASON = 'Steam keeps this copy of Perch up to date.';

/** Why this looks like a Steam copy, or null for a direct (GitHub, website) download. */
export function steamSignal(p: DistributionProbe): 'package' | 'appid-file' | 'env' | null {
  if (p.packageDistribution === 'steam') return 'package';
  if (p.steamAppIdFile) return 'appid-file';
  if (p.env.PERCH_STEAM === '1') return 'env';
  const id = (p.env.SteamAppId ?? '').trim();
  if (/^[0-9]{1,10}$/.test(id) && Number(id) > 0) return 'env';
  return null;
}

export function distributionFor(p: DistributionProbe): Distribution {
  return steamSignal(p) ? 'steam' : 'direct';
}
