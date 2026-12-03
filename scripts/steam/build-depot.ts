/**
 * Build a Steam-depot-ready folder for one OS: `npm run dist:steam -- [--platform win|mac|linux] [--arch x64|arm64|universal]`.
 *
 * - Same app as the GitHub build, packaged with electron-builder's `dir` target (no installer: Steam installs it).
 * - `publish: null`, so there is no app-update.yml, and `perchDistribution: "steam"` in the packaged package.json, so
 *   Perch never starts electron-updater (src/shared/distribution.ts). Steam does the updating.
 * - Output: dist-steam/depots/<platform>-<arch>/ ready for steamcmd's ContentRoot (design/steam/CHECKLIST.md).
 *
 * Build each OS on that OS (CI: .github/workflows/steam-depots.yml). macOS signing follows the usual electron-builder
 * env (CSC_LINK / CSC_NAME, APPLE_* for notarization); without it the mac depot is unsigned and only for testing.
 * Expects `npm run build` to have run (the npm script does it).
 */
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { Arch, build, Platform } from 'electron-builder';
import { extractFile } from '@electron/asar';
import { DEFAULT_ARCH, depotDir, forbiddenFiles, launchOption, platformFromNode, unpackedDir, validArch, type SteamPlatform } from './depot-layout.js';

const root = path.resolve(__dirname, '../..');
const out = path.join(root, 'dist-steam');

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

function walk(dir: string, rel = ''): string[] {
  const files: string[] = [];
  for (const name of readdirSync(dir)) {
    const p = path.join(dir, name);
    const r = rel ? `${rel}/${name}` : name;
    const st = statSync(p, { throwIfNoEntry: false });
    if (st?.isDirectory()) files.push(...walk(p, r));
    else files.push(r);
  }
  return files;
}

async function main(): Promise<void> {
  const platform = (arg('--platform') as SteamPlatform | undefined) ?? platformFromNode(process.platform);
  if (!['win', 'mac', 'linux'].includes(platform)) throw new Error(`--platform must be win, mac or linux (got ${platform})`);
  const arch = arg('--arch') ?? DEFAULT_ARCH[platform];
  if (!validArch(platform, arch)) throw new Error(`--arch ${arch} is not valid for ${platform}`);
  if (!existsSync(path.join(root, 'out', 'main', 'index.js'))) throw new Error('out/ is missing: run `npm run build` first (npm run dist:steam does)');

  const buildOut = path.join(out, 'build', `${platform}-${arch}`);
  rmSync(buildOut, { recursive: true, force: true });
  const target = { win: Platform.WINDOWS, mac: Platform.MAC, linux: Platform.LINUX }[platform];
  console.log(`[steam] packaging ${platform}-${arch} (dir target, no updater feed)`);
  await build({
    projectDir: root,
    targets: target.createTarget(['dir'], Arch[arch]),
    publish: 'never',
    config: {
      publish: null,
      extraMetadata: { perchDistribution: 'steam' },
      directories: { output: buildOut },
    },
  });

  const unpacked = path.join(buildOut, unpackedDir(platform, arch));
  if (!existsSync(unpacked)) throw new Error(`expected ${unpacked}`);
  const depot = path.join(out, 'depots', depotDir(platform, arch));
  rmSync(depot, { recursive: true, force: true });
  // verbatimSymlinks keeps the .app's framework symlinks intact (a resolved copy breaks the code signature)
  cpSync(unpacked, depot, { recursive: true, verbatimSymlinks: true });

  // An unsigned arm64 .app is killed on launch (electron-builder's fuse edits break Electron's ad-hoc signature).
  // Without a Developer ID, ad-hoc sign it so it runs locally. That is for testing only: ship a signed, notarized build.
  if (platform === 'mac') {
    const app = path.join(depot, 'Perch.app');
    try {
      execFileSync('codesign', ['--verify', '--deep', '--strict', app], { stdio: 'ignore' });
    } catch {
      console.warn('[steam] WARNING: Perch.app is not signed. Ad-hoc signing it for local testing; do not upload this depot.');
      execFileSync('codesign', ['--force', '--deep', '--sign', '-', app], { stdio: 'inherit' });
    }
  }

  // checks: no updater feed, no steam_appid.txt, and the Steam marker inside the asar
  const files = walk(depot);
  const bad = forbiddenFiles(files);
  if (bad.length) throw new Error(`these must not ship in a Steam depot: ${bad.join(', ')}`);
  const asarPath = files.find((f) => f.endsWith('resources/app.asar') || f.endsWith('Resources/app.asar'));
  if (!asarPath) throw new Error('no app.asar in the depot');
  const pkg = JSON.parse(extractFile(path.join(depot, asarPath), 'package.json').toString('utf8')) as { perchDistribution?: string; version?: string };
  if (pkg.perchDistribution !== 'steam') throw new Error('the packaged package.json has no perchDistribution: "steam"');

  const launch = launchOption(platform);
  writeFileSync(
    path.join(out, 'depots', `${depotDir(platform, arch)}.txt`),
    [
      `Perch ${pkg.version} Steam depot for ${platform}-${arch}`,
      `Folder: depots/${depotDir(platform, arch)} (point the depot's ContentRoot here)`,
      `Launch option executable: ${launch.executable}`,
      `Launch option arguments: ${launch.args || '(none)'}`,
      'Auto-update: off (perchDistribution "steam"; no app-update.yml)',
      `Files: ${files.length}`,
      '',
    ].join('\n'),
  );
  console.log(`[steam] depot ready: ${path.relative(root, depot)} (${files.length} files); launch ${launch.executable} ${launch.args}`.trim());
}

main().catch((err) => {
  console.error('[steam] failed:', (err as Error).message ?? err);
  process.exit(1);
});
