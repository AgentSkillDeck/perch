// Usage: node scripts/perf/heap/program-probe.mjs <frozen app dir>  (PERF_PORT, PERF_UD_ROOT as for driver.mjs)
// count GL program creates / deletes in the overlay per species swap and per companion add+remove
import { spawn } from 'node:child_process'; import fs from 'node:fs'; import path from 'node:path'; import { fileURLToPath } from 'node:url';
const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const PORT = process.env.PERF_PORT || '9411';
const app = process.argv[2];
const ud = (process.env.PERF_UD_ROOT || '/tmp/perch-perf') + '/ud-progprobe'; fs.rmSync(ud, { recursive: true, force: true }); fs.mkdirSync(ud, { recursive: true });
fs.writeFileSync(ud + '/settings.json', JSON.stringify({ version: 5, petId: 'cat', maxPets: 2, quietHours: { enabled: false, start: '22:00', end: '08:00' }, sleepWhenIdle: false, walkAround: false, chaseCursor: false, agentsEnabled: false, kidMode: false, sounds: false, soundsTouched: true }));
const E = path.join(REPO, 'node_modules/electron/dist/Electron.app/Contents/MacOS/Electron');
const env = { ...process.env, PERF_PORT: PORT, NODE_OPTIONS: '--require ' + path.join(REPO, 'scripts/perf/hook.cjs'), PERCH_FAKE_BRAIN: '1' }; delete env.ELECTRON_RUN_AS_NODE;
const c = spawn(E, [app, '--user-data-dir=' + ud], { env, stdio: 'ignore' });
const ev = async (b) => { const j = await (await fetch('http://127.0.0.1:' + PORT + '/eval', { method: 'POST', body: b })).json(); if (!j.ok) throw new Error(j.error); return j.value; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
for (let i = 0; i < 100; i++) { try { if (await ev('return !!perf.pc')) break; } catch {} await sleep(200); }
await sleep(8000);
const OV = `electron.BrowserWindow.getAllWindows().find((w) => /overlay/i.test(w.getTitle()))`;
const ex = (js) => ev(`const w = ${OV}; return await w.webContents.executeJavaScript(${JSON.stringify(js)});`);
await ex(`(() => { const P = WebGL2RenderingContext.prototype; const L = window.__pl = { c: 0, d: 0, live: new Set() };
  const c = P.createProgram, d = P.deleteProgram; P.createProgram = function () { const p = c.apply(this, arguments); L.c++; L.live.add(p); return p; };
  P.deleteProgram = function (p) { if (p) { L.d++; L.live.delete(p); } return d.apply(this, arguments); }; return true; })()`);
const read = () => ex(`({ c: __pl.c, d: __pl.d, live: __pl.live.size })`);
const pets = ['cat', 'dog', 'bunny', 'dragon', 'duck', 'frog', 'hamster', 'guineapig', 'penguin', 'slime'];
for (let round = 1; round <= 2; round++) {
  for (const p of pets) { const a = await read(); await ev(`perf.pc.store.update({ petId: '${p}' }); return true;`); await sleep(900); const b = await read(); console.log(`r${round} swap->${p.padEnd(9)} created ${b.c - a.c} deleted ${b.d - a.d} live ${b.live}`); }
  await ev(`perf.pc.store.update({ petId: 'cat' }); return true;`); await sleep(900);
  const a = await read();
  const add = await ev(`const r = perf.pc.hh?.petsAction({ type: 'add', species: 'dog' }); return r?.added ?? null;`); await sleep(2500);
  const m = await read();
  if (add) await ev(`perf.pc.hh.petsAction({ type: 'remove', id: ${JSON.stringify(add)} }); return true;`); await sleep(2000);
  const b = await read(); console.log(`r${round} companion add: created ${m.c - a.c} deleted ${m.d - a.d}; remove: created ${b.c - m.c} deleted ${b.d - m.d}; live ${b.live}`);
}
c.kill(); await sleep(1500); process.exit(0);
