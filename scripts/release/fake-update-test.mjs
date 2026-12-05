#!/usr/bin/env node
// Local auto-update test without a real release (docs/integration/autoupdate.md). macOS dev build only.
//
//   npm run build && node scripts/release/fake-update-test.mjs            # check, download, ready
//   npm run build && node scripts/release/fake-update-test.mjs --blocked  # feed on a non-GitHub host is refused
//
// 1. Makes a temp dir with an unsigned Perch.app zip and a latest-mac.yml for version 0.1.10 (higher than package.json).
// 2. Serves it on http://127.0.0.1:<port>/ and writes a dev-app-update.yml (generic provider) pointing there.
// 3. Starts the real app (`electron .`) with PERCH_UPDATE_TEST_FEED, opens the Settings/Den window through a second
//    launch, and drives window.perchUpdates over CDP: state → check → wait for "ready" → restart (which, in test mode,
//    logs and stops before the install step: Squirrel.Mac would need a signed build).
// 4. Kills everything it started and removes the temp dir and the updater cache.
import { spawn, execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream, existsSync, mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync, readFileSync } from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
if (process.platform !== 'darwin') {
  console.error('macOS only (the zip + latest-mac.yml path).');
  process.exit(2);
}
if (!existsSync(path.join(root, 'out/main/index.js'))) {
  console.error('run npm run build first');
  process.exit(2);
}

const NEW = '0.1.10';
const BLOCKED = process.argv.includes('--blocked');
const tmp = mkdtempSync(path.join(os.tmpdir(), 'perch-fake-update-'));
const srv = path.join(tmp, 'srv');
const userData = path.join(tmp, 'user-data');
const cacheName = `perch-updater-fake-${process.pid}`;
mkdirSync(srv);
mkdirSync(path.join(tmp, 'build/Perch.app/Contents/MacOS'), { recursive: true });
writeFileSync(path.join(tmp, 'build/Perch.app/Contents/MacOS/Perch'), '#!/bin/sh\n');
writeFileSync(path.join(tmp, 'build/Perch.app/Contents/MacOS/blob'), Buffer.alloc(2_000_000, 7));
const zipName = `Perch-${NEW}-mac-arm64.zip`;
execFileSync('ditto', ['-c', '-k', '--keepParent', path.join(tmp, 'build/Perch.app'), path.join(srv, zipName)]);
const zipBytes = readFileSync(path.join(srv, zipName));
const sha512 = createHash('sha512').update(zipBytes).digest('base64');
writeFileSync(
  path.join(srv, 'latest-mac.yml'),
  [
    `version: ${NEW}`,
    'files:',
    `  - url: ${zipName}`,
    `    sha512: ${sha512}`,
    `    size: ${statSync(path.join(srv, zipName)).size}`,
    `path: ${zipName}`,
    `sha512: ${sha512}`,
    "releaseDate: '2026-12-01T20:00:00.000Z'",
    "releaseNotes: '<h2>What&#39;s new</h2><ul><li>Cats <b>purr</b></li><li><a href=\"https://evil.example\">x</a><script>alert(1)</script></li></ul>'",
    '',
  ].join('\n'),
);

const requests = [];
const server = http.createServer((req, res) => {
  const f = path.join(srv, decodeURIComponent((req.url ?? '/').split('?')[0]));
  requests.push(`GET ${req.url}`);
  if (!f.startsWith(srv) || !existsSync(f) || statSync(f).isDirectory()) return void res.writeHead(404).end();
  res.writeHead(200, { 'Content-Length': statSync(f).size });
  createReadStream(f).pipe(res);
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const port = server.address().port;
const feed = path.join(tmp, 'dev-app-update.yml');
const feedUrl = BLOCKED ? 'https://example.com/perch/' : `http://127.0.0.1:${port}/`;
writeFileSync(feed, `provider: generic\nurl: ${feedUrl}\nupdaterCacheDirName: ${cacheName}\n`);

const electron = path.join(root, 'node_modules/.bin/electron');
const env = { ...process.env, PERCH_UPDATE_TEST_FEED: feed };
const cdpPort = 9300 + Math.floor(Math.random() * 400);
const logs = [];
const app = spawn(electron, ['.', `--user-data-dir=${userData}`, `--remote-debugging-port=${cdpPort}`], { cwd: root, env });
app.stdout.on('data', (d) => logs.push(...String(d).split('\n')));
app.stderr.on('data', (d) => logs.push(...String(d).split('\n')));
let second = null;
let failed = false;

try {
  await sleep(6000);
  second = spawn(electron, ['.', `--user-data-dir=${userData}`], { cwd: root, env, stdio: 'ignore' }); // opens Settings
  let target = null;
  for (let i = 0; i < 40 && !target; i++) {
    await sleep(500);
    try {
      const list = await (await fetch(`http://127.0.0.1:${cdpPort}/json`)).json();
      target = list.find((t) => t.url.includes('settings/index.html')) ?? null;
    } catch {
      /* not up yet */
    }
  }
  if (!target) throw new Error('the Settings window did not open');
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((r) => ws.addEventListener('open', r));
  let id = 0;
  const pending = new Map();
  ws.addEventListener('message', (m) => {
    const d = JSON.parse(String(m.data));
    if (d.id && pending.has(d.id)) pending.get(d.id)(d), pending.delete(d.id);
  });
  const ev = (expression) =>
    new Promise((r) => {
      const i = ++id;
      pending.set(i, (d) => r(d.result?.result?.value));
      ws.send(JSON.stringify({ id: i, method: 'Runtime.evaluate', params: { expression, awaitPromise: true, returnByValue: true } }));
    });
  await sleep(800);
  await ev(`window.__upd = []; perchUpdates.onChanged((s) => window.__upd.push(s.status + (s.progress != null ? ' ' + Math.round(s.progress) + '%' : ''))); 1`);
  const before = await ev('perchUpdates.state()');
  console.log('state before :', before.status, '|', before.message);
  const afterCheck = await ev('perchUpdates.check()');
  console.log('check()      :', afterCheck.status, '|', afterCheck.message);
  let st = afterCheck;
  for (let i = 0; i < 40 && st.status !== 'ready' && st.status !== 'error'; i++) {
    await sleep(500);
    st = await ev('perchUpdates.state()');
  }
  console.log('final state  :', JSON.stringify(st, null, 2));
  console.log('pushed       :', (await ev('window.__upd')).join(' → '));
  await ev('perchUpdates.restart(); 1');
  await sleep(1500);
  ws.close();
  if (BLOCKED) {
    if (st.status !== 'error' || !logs.some((l) => l.includes('blocked host: https://example.com/'))) failed = true;
  } else {
    if (st.status !== 'ready' || st.availableVersion !== NEW) failed = true;
    if (/evil|<|alert/.test(st.releaseNotes ?? '')) failed = true;
  }
} catch (err) {
  console.error('error:', err.message);
  failed = true;
} finally {
  app.kill();
  second?.kill();
  await sleep(1500);
  try {
    execFileSync('pkill', ['-f', `user-data-dir=${userData}`]);
  } catch {
    /* none left */
  }
  server.close();
  console.log('server log   :', requests.join(', '));
  console.log('app log      :\n  ' + logs.filter((l) => l.includes('[perch updates]')).join('\n  '));
  rmSync(tmp, { recursive: true, force: true });
  rmSync(path.join(os.homedir(), 'Library/Caches', cacheName), { recursive: true, force: true });
}
console.log(failed ? 'FAIL' : BLOCKED ? 'PASS: a feed on a non-GitHub host was refused' : 'PASS: check, download and "ready" work; stopped before the install step');
process.exit(failed ? 1 : 0);
