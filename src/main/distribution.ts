/** Is this the Steam build? The Electron side of src/shared/distribution.ts (read once, at startup). */
import { app } from 'electron';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { distributionFor, steamSignal, type Distribution, type DistributionProbe } from '../shared/distribution.js';

function packageDistribution(): unknown {
  try {
    return (JSON.parse(readFileSync(path.join(app.getAppPath(), 'package.json'), 'utf8')) as { perchDistribution?: unknown }).perchDistribution;
  } catch {
    return undefined;
  }
}

function appIdFileExists(): boolean {
  const dirs = [path.dirname(app.getPath('exe'))];
  if (app.isPackaged) dirs.push(process.resourcesPath);
  return dirs.some((d) => existsSync(path.join(d, 'steam_appid.txt')));
}

let cached: { distribution: Distribution; signal: ReturnType<typeof steamSignal> } | null = null;

export function distribution(): { distribution: Distribution; signal: ReturnType<typeof steamSignal> } {
  if (!cached) {
    const probe: DistributionProbe = { packageDistribution: packageDistribution(), steamAppIdFile: appIdFileExists(), env: process.env };
    cached = { distribution: distributionFor(probe), signal: steamSignal(probe) };
  }
  return cached;
}

export function isSteamBuild(): boolean {
  return distribution().distribution === 'steam';
}
