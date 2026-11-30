#!/usr/bin/env node
// Auto-update feed files for electron-updater (docs/integration/autoupdate.md).
//
//   node scripts/release/update-info.mjs mac   --version V --out DIR ZIP...   # latest-mac.yml + ZIP.blockmap per zip
//   node scripts/release/update-info.mjs merge --out FILE IN.yml...           # one yml from per-arch ymls (Windows)
//
// mac: run AFTER the app is stapled and the zip is made from the stapled app, so sha512 and size describe exactly
// the bytes that are uploaded. One yml lists every zip: MacUpdater picks the file with "arm64" in its name on Apple
// silicon and a file without it on Intel, so a split build (mac-arm64.zip + mac-x64.zip) needs both listed.
// merge: the win-x64 and win-arm64 jobs each write a latest.yml; NsisUpdater picks the file whose name contains
// process.arch, so the merged files[] keeps both and the top-level (legacy) path/sha512 is the x64 one.
import { createRequire } from 'node:module';
import { readFileSync, writeFileSync, statSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const require = createRequire(path.join(root, 'package.json'));
const yaml = require('js-yaml');

function die(msg) {
  console.error(`error: ${msg}`);
  process.exit(1);
}

function parseArgs(argv) {
  const out = { files: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--version') out.version = argv[++i];
    else if (a === '--out') out.out = argv[++i];
    else if (a.startsWith('--')) die(`unknown option ${a}`);
    else out.files.push(a);
  }
  return out;
}

/** The x64 entry first (legacy top-level fields), then the rest in a stable order. */
export function orderFiles(files) {
  const isX64 = (f) => /(^|[-_.])x64([-_.]|$)/.test(f.url) && !/arm64/.test(f.url);
  return [...files].sort((a, b) => Number(isX64(b)) - Number(isX64(a)) || a.url.localeCompare(b.url));
}

export function buildYml(version, files, releaseDate = new Date().toISOString()) {
  if (!files.length) die('no files');
  const ordered = orderFiles(files);
  return yaml.dump({ version, files: ordered, path: ordered[0].url, sha512: ordered[0].sha512, releaseDate }, { lineWidth: -1 });
}

async function mac({ version, out, files }) {
  if (!version || !/^\d+\.\d+\.\d+(-[0-9A-Za-z.]+)?$/.test(version)) die('--version must be semver');
  if (!out) die('--out DIR is required');
  if (!files.length) die('give at least one zip');
  const { buildBlockMap } = require('app-builder-lib/out/targets/blockmap/blockmap.js');
  const entries = [];
  for (const zip of files) {
    if (!zip.endsWith('.zip')) die(`not a zip: ${zip}`);
    const name = path.basename(zip);
    if (!name.includes(`-${version}-`)) die(`${name} does not carry version ${version}`);
    // gzip blockmap next to the zip (what electron-builder writes for its own zip target); the zip is not changed
    const info = await buildBlockMap(zip, 'gzip', `${zip}.blockmap`);
    if (info.size !== statSync(zip).size) die(`size mismatch for ${name}`);
    entries.push({ url: name, sha512: info.sha512, size: info.size });
    console.log(`${name}  size=${info.size}  sha512=${info.sha512.slice(0, 16)}…  + ${name}.blockmap`);
  }
  const file = path.join(out, 'latest-mac.yml');
  writeFileSync(file, buildYml(version, entries));
  console.log(`wrote ${file}`);
}

function merge({ out, files }) {
  if (!out) die('--out FILE is required');
  if (!files.length) die('give at least one yml');
  const docs = files.map((f) => yaml.load(readFileSync(f, 'utf8')));
  const version = docs[0].version;
  for (const [i, d] of docs.entries()) {
    if (!d || d.version !== version || !Array.isArray(d.files)) die(`${files[i]}: not an update yml for ${version}`);
  }
  const seen = new Map();
  for (const d of docs) for (const f of d.files) seen.set(f.url, f);
  const dates = docs.map((d) => d.releaseDate).filter(Boolean).sort();
  writeFileSync(out, buildYml(version, [...seen.values()], dates[dates.length - 1]));
  console.log(`wrote ${out} (${seen.size} files)`);
}

// realpath on both sides: /tmp is a symlink to /private/tmp on macOS, and a mismatch here silently skipped the feed
const realOrSelf = (p) => { try { return realpathSync(p); } catch { return path.resolve(p); } };
const isMain = !!process.argv[1] && realOrSelf(process.argv[1]) === realOrSelf(fileURLToPath(import.meta.url));
if (isMain) {
  const [cmd, ...rest] = process.argv.slice(2);
  const args = parseArgs(rest);
  if (cmd === 'mac') await mac(args);
  else if (cmd === 'merge') merge(args);
  else die('usage: update-info.mjs mac|merge …');
}
