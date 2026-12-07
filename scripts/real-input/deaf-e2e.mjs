#!/usr/bin/env node
/**
 * End-to-end check (macOS) of the deaf-overlay fix, with real macOS mouse events on a hidden test copy.
 *
 *   npm run build && node scripts/real-input/deaf-e2e.mjs
 *
 * Mouse moves are real macOS events posted to the test copy's process only (CGEventPostToPid): they go through
 * AppKit and Chromium's input path like a user's, never move the real cursor, and the poster refuses to post while the
 * real cursor sits at the target point. Main's cursor (screen.getCursorScreenPoint) follows the posted moves.
 *
 * 1. Healthy: the page hears posted moves on the pet, and an injected tap reaches the pet.
 * 2. A real deafness: the overlay loses its always-on-top level. While the window takes the clicks, Chromium then
 *    drops the pointer moves sent to the window of an app that isn't active (Perch never is), so the page hears
 *    nothing (reproduced when the hidden window happens to take clicks; it does so only for moments, so this part is
 *    informational). The fix restores the level within REARM_FORWARDING_MS and logs it; the page hears posted moves.
 * 3. A stuck page input path (simulated with Input.setIgnoreInputEvents, the trigger on users' Macs is unknown): the
 *    check moves onto the pet, rests, moves away and comes back, as someone trying to click would. Main's deaf check
 *    (main's own cursor samples, no renderer events) catches it, logs strikes, the diagnosis and the probe, and
 *    rebuilds the window. The new page hears posted moves and an injected tap reaches the pet.
 *
 * Taps are injected into Chromium (webContents.sendInputEvent), not posted: a hidden copy's windows are always
 * click-through (it must never take the clicks of the person using this Mac), and macOS routes a posted click by the
 * window server's hit test, so a posted click never reaches a click-through window. Moves do, and they are what the
 * page stopped hearing.
 *
 * Test-copy rules (Perch's shared Mac): one copy at a time (/tmp/perch-testcopy.lock), hidden (wrap/wrap.js: opacity
 * 0, click-through, unfocusable, muted, its own logs folder), its own profile and ports, killed after at most 170 s.
 * Exit codes: 0 pass, 1 fail, 2 skipped (screen locked).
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
if (/"CGSSessionScreenIsLocked"=Yes/.test(execFileSync('ioreg', ['-n', 'Root', '-d1']).toString())) {
  console.log('SKIP the screen is locked: macOS delivers no mouse events to apps until it is unlocked');
  process.exit(2);
}
const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../..');
if (!fs.existsSync(path.join(root, 'out/main/index.js'))) {
  console.log('FAIL build first: npm run build');
  process.exit(1);
}
const PORT = Number(process.env.PERCH_CHECK_PORT || 9483);
const INSPECT = PORT + 1;
const LOCK = '/tmp/perch-testcopy.lock';
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'perch-deaf-e2e-'));
const bin = (n) => path.join(work, n);
for (const n of ['post1', 'wlpid']) execFileSync('swiftc', ['-O', '-o', bin(n), path.join(here, `${n}.swift`)]);

const profile = path.join(work, 'profile');
const logs = path.join(profile, 'logs'); // where a copy with its own profile keeps its logs (src/main/logs-dir.ts)
fs.mkdirSync(profile);
const pet = { id: 'p_check', species: process.env.PERCH_CHECK_SPECIES || 'cat', color: null, name: '', size: null, position: { x: 700, y: 99999, displayId: 0 }, addedAt: 0 };
fs.writeFileSync(path.join(profile, 'settings.json'), JSON.stringify({ version: 10, petId: pet.species, pets: [pet], walkAround: false, chaseCursor: false, sounds: false, agentsEnabled: false, autoCheckUpdates: false, autoDownloadUpdates: false, launchAtLogin: false, watch: { btwFrequency: 'off' }, social: { enabled: false } }));

for (let i = 0; ; i++) {
  try {
    fs.mkdirSync(LOCK);
    break;
  } catch {
    if (i > 20) {
      console.log(`FAIL ${LOCK} is held: another test copy is running`);
      process.exit(1);
    }
    console.log('waiting for the test-copy lock');
    await sleep(30_000);
  }
}
const appLog = path.join(work, 'app.log');
const out = fs.openSync(appLog, 'w');
const copy = spawn(path.join(root, 'node_modules/.bin/electron'), [path.join(here, 'wrap'), `--user-data-dir=${profile}`, `--remote-debugging-port=${PORT}`, `--inspect=${INSPECT}`], {
  env: { ...process.env, PERCH_ROOT: root, PERCH_LOGS: logs },
  stdio: ['ignore', out, out],
});
const hardKill = setTimeout(() => finish('timed out after 170 s', false), 170_000);
let failed = false;
const overlayLog = () => {
  try {
    return fs.readFileSync(path.join(logs, 'overlay.log'), 'utf8');
  } catch {
    return '';
  }
};
function finish(msg, ok) {
  clearTimeout(hardKill);
  try { copy.kill('SIGKILL'); } catch {}
  try { execFileSync('pkill', ['-9', '-f', `user-data-dir=${profile}`]); } catch {}
  try { fs.rmdirSync(LOCK); } catch {}
  console.log('     overlay.log:\n' + overlayLog().split('\n').filter(Boolean).map((l) => '       ' + l).join('\n'));
  console.log(`     app log: ${appLog}`);
  console.log(ok ? `PASS ${msg}` : `FAIL ${msg}`);
  process.exit(ok ? 0 : 1);
}
const check = (cond, msg) => {
  console.log(`${cond ? 'ok  ' : 'FAIL'} ${msg}`);
  if (!cond) failed = true;
};
const timed = (p, ms = 1500) => Promise.race([p, sleep(ms).then(() => undefined)]);

try {
  const overlayTarget = async (not) => {
    for (let i = 0; i < 80; i++) {
      const t = (await targets(PORT)).find((x) => x.type === 'page' && /overlay/.test(x.url) && x.id !== not);
      if (t) return t;
      await sleep(250);
    }
    throw new Error('no overlay page');
  };
  let t = await overlayTarget();
  let page = await connect(t.webSocketDebuggerUrl);
  const mt = (await (await fetch(`http://127.0.0.1:${INSPECT}/json/list`)).json())[0];
  const main = await connect(mt.webSocketDebuggerUrl);
  const mainEv = (js) => timed(main.ev(js), 3000);
  const counters = () => page.ev(`(() => { if (window.__h) return; window.__h = { move: 0, down: 0 }; addEventListener('mousemove', () => __h.move++, true); addEventListener('pointerdown', () => __h.down++, true); })()`);
  await counters();
  await sleep(4000);
  const pid = String(copy.pid);
  const kids = execFileSync('pgrep', ['-P', pid]).toString().split('\n').filter(Boolean);
  const owner = [pid, ...kids].find((p) => execFileSync(bin('wlpid'), [p]).toString().trim()) ?? pid;
  /**
   * A point on the pet's body, not a see-through gap: the renderer hit-tests per pixel (and does so even when deaf, at
   * the cursor main sends it), and only an opaque pixel makes the window take the clicks. Found with posted moves on
   * the healthy page: the pet shows the grab cursor there, and at the wiggle's corners.
   */
  const grabAt = async (x, y) => {
    if (post(x, y, false) === false) return false; // the real cursor is there: try another point
    await sleep(70);
    return page.ev(`document.getElementById('pet-wrap').classList.contains('grab')`);
  };
  const petAt = async () => {
    for (let attempt = 0; attempt < 3; attempt++) {
      const found = await petScan();
      if (found) return found;
      await sleep(1000); // mid-animation: look again
    }
    throw new Error('no opaque point on the pet');
  };
  const petScan = async () => {
    const r = await page.ev(`(() => { const b = document.getElementById('pet-wrap').getBoundingClientRect(); return [b.x, b.y, b.width, b.height, screenX, screenY]; })()`);
    for (let fy = 0.35; fy <= 0.85; fy += 0.08) {
      for (let fx = 0.25; fx <= 0.75; fx += 0.08) {
        const lx = Math.round(r[0] + r[2] * fx);
        const ly = Math.round(r[1] + r[3] * fy);
        const X = lx + r[4];
        const Y = ly + r[5];
        // also the box's middle at 60 % height, wherever the pet's pixels are: main's deaf check must not care
        const mid = { X: Math.round(r[0] + r[2] / 2 + r[4]), Y: Math.round(r[1] + r[3] * 0.6 + r[5]) };
        if ((await grabAt(X, Y)) && (await grabAt(X - 6, Y - 3)) && (await grabAt(X + 6, Y + 3))) return { X, Y, lx, ly, mid };
      }
    }
    return null;
  };
  const heard = async () => (await timed(page.ev('window.__h ? window.__h.move : -1'))) ?? -1;
  /** one posted move; while the real cursor sits at that point the poster refuses, and this waits for it to leave */
  const post = (x, y, patient = true) => {
    const wid = execFileSync(bin('wlpid'), [owner]).toString().trim();
    for (let i = 0; i < (patient ? 40 : 1); i++) {
      let res;
      try {
        res = execFileSync(bin('post1'), [owner, wid, String(x), String(y), 'move']).toString().trim();
      } catch (e) {
        res = String(e.stdout ?? '').trim();
      }
      if (res === 'ok') return;
      if (!res.startsWith('ABORT cursor at point')) throw new Error(`poster refused: ${res}`);
      if (patient) execFileSync('sleep', ['0.5']);
    }
    if (!patient) return false;
    throw new Error('the real cursor stayed at the test point for 20 s');
  };
  /** posted moves around a point for `ms`; main's cursor follows them */
  async function wiggle(X, Y, ms) {
    for (let k = 0; k * 50 < ms; k++) {
      const x = X - 6 + (k % 4) * 4;
      const y = Y - 3 + (k % 3) * 3;
      await timed(main.ev(`globalThis.__vcursor = { x: ${x}, y: ${y} }`), 500);
      post(x, y);
      await sleep(50);
    }
  }
  /** someone trying to click a pet: onto it, a short jiggle, a rest (clicking), then away */
  async function tryToClick(X, Y) {
    await wiggle(X, Y, 900);
    await sleep(1800);
    await timed(main.ev(`globalThis.__vcursor = { x: 5, y: 5 }`), 500);
    post(5, 5);
    await sleep(1200);
  }
  const tap = async (lx, ly) => {
    const before = await page.ev('window.__h.down');
    await mainEv(`(() => { const { BrowserWindow } = process.mainModule.require('electron'); const w = BrowserWindow.getAllWindows().find((w) => /overlay/.test(w.getTitle())); w.webContents.sendInputEvent({ type: 'mouseDown', x: ${lx}, y: ${ly}, button: 'left', clickCount: 1 }); w.webContents.sendInputEvent({ type: 'mouseUp', x: ${lx}, y: ${ly}, button: 'left', clickCount: 1 }); return 1; })()`);
    await sleep(300);
    return (await page.ev('window.__h.down')) - before;
  };

  // 1. healthy
  let p = await petAt();
  console.log(`     test copy pid ${owner}, pet body at (${p.X}, ${p.Y}), box middle at (${p.mid.X}, ${p.mid.Y})`);
  let h0 = await heard();
  await wiggle(p.X, p.Y, 1000);
  check((await heard()) - h0 > 5, 'healthy: the page hears posted moves on the pet');
  check((await tap(p.lx, p.ly)) > 0, 'healthy: a tap reaches the pet');

  // 2. the overlay loses its level: Chromium drops the moves; the fix puts the level back
  // main re-asserts the level every REARM_FORWARDING_MS: post right after dropping it, and keep the tries where the
  // level was still lost after the moves
  const onTop = () => mainEv(`(() => { const { BrowserWindow } = process.mainModule.require('electron'); return BrowserWindow.getAllWindows().find((w) => /overlay/.test(w.getTitle())).isAlwaysOnTop(); })()`);
  let deafTries = 0;
  for (let i = 0; i < 4 && !deafTries; i++) {
    await mainEv(`(() => { const { BrowserWindow } = process.mainModule.require('electron'); BrowserWindow.getAllWindows().find((w) => /overlay/.test(w.getTitle())).setAlwaysOnTop(false); return 1; })()`);
    h0 = await heard();
    for (let k = 0; k < 4; k++) post(p.X - 4 + k * 3, p.Y);
    await sleep(150);
    const got = (await heard()) - h0;
    if ((await onTop()) === false) deafTries = got === 0 ? 1 : -1;
  }
  // the moves are dropped while the window takes the clicks (Electron's forwarding path still delivers them to a
  // click-through window); a hidden copy takes clicks only for moments (wrap.js), so this step is informational
  console.log(`info ${deafTries === 1 ? 'reproduced: at the normal level the page heard none of the posted moves' : 'not reproduced this run (the hidden window was click-through with forwarding at the time)'}`);
  await sleep(2600); // REARM_FORWARDING_MS
  check(/lost its always-on-top level \(\d+ times? so far\); restoring it/.test(overlayLog()), 'main noticed the lost level and logged it');
  check((await onTop()) === true, 'main restored the level');
  h0 = await heard();
  await wiggle(p.X, p.Y, 1000);
  check((await heard()) - h0 > 5, 'fixed: the level is back and the page hears posted moves again');

  // 3. the page's input path stops (simulated); someone tries to click the pet twice
  check(!/rebuilding its window/.test(overlayLog()), 'a healthy page is never rebuilt');
  // the cursor leaves the pet first: a visit that began while the page still heard is not a deaf visit
  await timed(main.ev(`globalThis.__vcursor = { x: 5, y: 5 }`), 500);
  post(5, 5);
  await sleep(1200);
  await page.send('Input.setIgnoreInputEvents', { ignore: true });
  // aimed at the pet box's middle, which may be a see-through pixel: the renderer (deaf, but its code still runs) then
  // hands the forced clicks back, and main's check still counts its own samples
  await tryToClick(p.mid.X, p.mid.Y);
  await tryToClick(p.mid.X, p.mid.Y);
  await sleep(1500);
  const log = overlayLog();
  // either check may get there first: two deaf visits (visitStep), or unbroken movement while taking clicks (deafStep)
  check(/ strike: /.test(log), "main struck from its own cursor samples and pet boxes (no renderer events needed)");
  check(/deaf: the page (heard nothing on two visits|has heard no pointer)[^\n]*\(interactive \w+, frame .*on top .*renderer pid \d+, accessibility (on|off)\)/.test(log), 'main detected the deaf page and logged the window state');
  check(/probe: the page does not hear a move injected into Chromium either/.test(log), "the probe placed the break inside the page's input path");
  check(/rebuilding its window/.test(log), 'the window was rebuilt');
  t = await overlayTarget(t.id);
  page.close();
  page = await connect(t.webSocketDebuggerUrl);
  await sleep(2500);
  await counters();
  p = await petAt();
  h0 = await heard();
  await wiggle(p.X, p.Y, 1000);
  check((await heard()) - h0 > 5, 'recovered: the rebuilt page hears posted moves on the pet');
  check((await tap(p.lx, p.ly)) > 0, 'recovered: a tap reaches the pet');
  check(/Perch \S+ started: macOS .* accessibility (on|off)/.test(overlayLog()), 'overlay.log starts with the version, OS and accessibility state');
  page.close();
  main.close();
  finish('deaf overlay: real level loss fixed, stuck page detected from main and recovered', !failed);
} catch (err) {
  finish(String(err?.stack ?? err), false);
}
