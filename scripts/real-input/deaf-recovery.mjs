#!/usr/bin/env node
/**
 * Real-event check (macOS): a deaf overlay page is rebuilt, and the new page hears real pointer events.
 *
 * In v0.1.9 a user's overlay page stopped receiving mouse input altogether (PR "deaf overlay"); its trigger is not
 * known, so this check SIMULATES the deafness: Chromium is told to ignore the page's input (Input.setIgnoreInputEvents).
 * Everything else is real: mouse moves are real macOS events posted to the test copy's process (CGEventPostToPid),
 * so they go through AppKit and Chromium's input path exactly like the user's. They never move the real cursor, and
 * the poster refuses to post if the real cursor sits at the target point.
 *
 *   npm run build && node scripts/real-input/deaf-recovery.mjs
 *
 * Passes when: (1) the healthy page hears the posted moves; (2) once deaf, main rebuilds the overlay window within a
 * few seconds of the moves; (3) the rebuilt window's page hears the posted moves and shows the pet.
 * Note: posted CLICKS never reach the page even in a healthy app (AppKit routes them differently), so real-event
 * checks cover hearing and the hit request, not taps.
 *
 * Test-copy rules (Perch's shared Mac): one copy at a time (/tmp/perch-testcopy.lock), hidden (wrap/wrap.js: opacity 0,
 * click-through, unfocusable, muted), its own profile and port, killed after at most 150 s.
 */
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { connect, sleep, targets } from './cdp.mjs';

if (process.platform !== 'darwin') {
  console.log('macOS only');
  process.exit(0);
}
// a locked screen delivers no events to any app: the check would fail for the wrong reason
if (/"CGSSessionScreenIsLocked"=Yes/.test(execFileSync('ioreg', ['-n', 'Root', '-d1']).toString())) {
  console.log('SKIP the screen is locked: macOS delivers no mouse events to apps until it is unlocked');
  process.exit(2);
}
const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../..');
const PORT = 9481;
const INSPECT = 9482;
const LOCK = '/tmp/perch-testcopy.lock';
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'perch-real-input-'));
const bin = (n) => path.join(work, n);
for (const n of ['post1', 'wlpid']) execFileSync('swiftc', ['-O', '-o', bin(n), path.join(here, `${n}.swift`)]);

const profile = path.join(work, 'profile');
fs.mkdirSync(profile);
const pet = { id: 'p_check', species: 'cat', color: null, name: '', size: null, position: { x: 700, y: 99999, displayId: 0 }, addedAt: 0 };
if (process.env.PERCH_CHECK_PROFILE) fs.cpSync(process.env.PERCH_CHECK_PROFILE, profile, { recursive: true });
else fs.writeFileSync(path.join(profile, 'settings.json'), JSON.stringify({ version: 10, petId: 'cat', pets: [pet], walkAround: false, chaseCursor: false, sounds: false, agentsEnabled: false, autoCheckUpdates: false, autoDownloadUpdates: false, launchAtLogin: false, watch: { btwFrequency: 'off' }, social: { enabled: false } }));

for (let i = 0; ; i++) {
  try {
    fs.mkdirSync(LOCK);
    break;
  } catch {
    if (i > 60) throw new Error(`${LOCK} is held: another test copy is running`);
    await sleep(15_000);
  }
}
const log = path.join(work, 'app.log');
const out = fs.openSync(log, 'w');
const electron = path.join(root, 'node_modules/.bin/electron');
const copy = spawn(electron, [path.join(here, 'wrap'), `--user-data-dir=${profile}`, `--remote-debugging-port=${PORT}`, `--inspect=${INSPECT}`], { env: { ...process.env, PERCH_ROOT: root }, stdio: ['ignore', out, out] });
const hardKill = setTimeout(() => finish('timed out after 150 s', false), 150_000);
let failed = false;
function finish(msg, ok) {
  clearTimeout(hardKill);
  try { copy.kill('SIGTERM'); } catch {}
  try { execFileSync('pkill', ['-f', `user-data-dir=${profile}`]); } catch {}
  try { fs.rmdirSync(LOCK); } catch {}
  console.log(ok ? `PASS ${msg}` : `FAIL ${msg}`);
  if (!ok) console.log(fs.readFileSync(log, 'utf8').split('\n').filter((l) => l.includes('[perch')).slice(-20).join('\n'));
  process.exit(ok ? 0 : 1);
}
const check = (cond, msg) => {
  console.log(`${cond ? 'ok  ' : 'FAIL'} ${msg}`);
  if (!cond) failed = true;
};

try {
  const overlay = async (not) => {
    for (let i = 0; i < 80; i++) {
      const t = (await targets(PORT)).find((x) => x.type === 'page' && /overlay/.test(x.url) && x.id !== not);
      if (t) return t;
      await sleep(250);
    }
    throw new Error('no overlay page');
  };
  let t = await overlay();
  let page = await connect(t.webSocketDebuggerUrl);
  const mt = (await (await fetch(`http://127.0.0.1:${INSPECT}/json/list`)).json())[0];
  const main = await connect(mt.webSocketDebuggerUrl);
  const timed = (p, ms = 1000) => Promise.race([p, sleep(ms)]);
  const counter = () => page.ev(`(() => { window.__heard = 0; window.addEventListener('mousemove', () => { window.__heard++; }, true); })()`);
  await counter();
  await sleep(5000);
  const pid = String(copy.pid);
  const childPid = execFileSync('pgrep', ['-P', pid]).toString().split('\n').filter(Boolean);
  const owner = [pid, ...childPid].find((p) => execFileSync(bin('wlpid'), [p]).toString().trim()) ?? pid;
  const r = await page.ev(`(() => { const b = document.getElementById('pet-wrap').getBoundingClientRect(); return [b.x, b.y, b.width, b.height]; })()`);
  const X = Math.round(r[0] + r[2] / 2);
  const Y = Math.round(r[1] + r[3] * 0.6);
  console.log(`     test copy pid ${owner}, pet at (${X}, ${Y})`);
  async function wiggle(ms) {
    const wid = execFileSync(bin('wlpid'), [owner]).toString().trim();
    for (let k = 0; k * 50 < ms; k++) {
      const x = X - 9 + (k % 4) * 6;
      const y = Y - 4 + (k % 3) * 4;
      await timed(main.ev(`globalThis.__vcursor = { x: ${x}, y: ${y} }`), 500);
      const res = execFileSync(bin('post1'), [owner, wid, String(x), String(y), 'move']).toString().trim();
      if (res !== 'ok') throw new Error(`poster refused: ${res}`);
      await sleep(50);
    }
    await timed(main.ev(`globalThis.__vcursor = { x: 5, y: 5 }`), 500);
    return wid;
  }
  const rebuilds = () => (fs.readFileSync(log, 'utf8').match(/rebuilding its window/g) || []).length;

  const w1 = await wiggle(1000);
  check((await page.ev('window.__heard')) > 0, `the healthy page hears posted moves (window ${w1})`);
  check(rebuilds() === 0, 'a healthy page is never rebuilt');

  await page.send('Input.setIgnoreInputEvents', { ignore: true }); // simulated deafness
  await wiggle(6500);
  check(rebuilds() === 1, 'the deaf page\'s window was rebuilt');

  const t2 = await overlay(t.id);
  page.close();
  page = await connect(t2.webSocketDebuggerUrl);
  await sleep(2500);
  await counter();
  const w2 = await wiggle(1000);
  check(w2 !== w1, `a new window (${w1} → ${w2})`);
  check((await page.ev('window.__heard')) > 0, 'the rebuilt page hears posted moves');
  check(await page.ev(`document.getElementById('pet-wrap').getBoundingClientRect().width > 0`), 'the pet is back');
  for (const l of fs.readFileSync(log, 'utf8').split('\n').filter((l) => l.includes('[perch overlay]'))) console.log('     ' + l);
  page.close();
  main.close();
  finish(failed ? 'deaf-overlay recovery' : 'deaf-overlay recovery', !failed);
} catch (err) {
  finish(String(err?.stack ?? err), false);
}
