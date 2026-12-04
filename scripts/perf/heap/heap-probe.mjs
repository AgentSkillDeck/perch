// launch a frozen app (one pet idle), heap-snapshot main and the overlay, then swap pets / add+remove a companion in
// rounds and snapshot the overlay after round A and round B. Usage: node heap-probe.mjs <app> <outdir> [A=2] [B=6]
import { spawn } from 'node:child_process'; import fs from 'node:fs'; import path from 'node:path'; import { fileURLToPath } from 'node:url';
const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const [app, out, A = '2', B = '6'] = process.argv.slice(2);
const ud = (process.env.PERF_UD_ROOT || '/tmp/perch-perf') + '/ud-heapprobe'; fs.rmSync(ud, { recursive: true, force: true }); fs.mkdirSync(ud, { recursive: true }); fs.mkdirSync(out, { recursive: true });
fs.writeFileSync(ud + '/settings.json', JSON.stringify({ version: 5, petId: 'cat', maxPets: 2, quietHours: { enabled: false, start: '22:00', end: '08:00' }, sleepWhenIdle: false, walkAround: false, chaseCursor: false, agentsEnabled: false, kidMode: false, sounds: false, soundsTouched: true }));
const E = path.join(REPO, 'node_modules/electron/dist/Electron.app/Contents/MacOS/Electron');
const env = { ...process.env, PERF_PORT: process.env.PERF_PORT || '9411', NODE_OPTIONS: '--require ' + path.join(REPO, 'scripts/perf/hook.cjs'), PERCH_FAKE_BRAIN: '1' }; delete env.ELECTRON_RUN_AS_NODE;
const c = spawn(E, [app, '--user-data-dir=' + ud], { env, stdio: 'ignore' });
const ev = async (b, ms = 120000) => { const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), ms); try { const j = await (await fetch('http://127.0.0.1:' + (process.env.PERF_PORT || '9411') + '/eval', { method: 'POST', body: b, signal: ctl.signal })).json(); if (!j.ok) throw new Error(j.error); return j.value; } finally { clearTimeout(t); } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
for (let i = 0; i < 100; i++) { try { if (await ev('return !!perf.pc', 1000)) break; } catch {} await sleep(200); }
await sleep(10000);
const OV = `electron.BrowserWindow.getAllWindows().find((w) => /overlay/i.test(w.getTitle()))`;
const overlaySnap = async (name) => {
  const r = await ev(`const w = ${OV}; const d = w.webContents.debugger; if (!d.isAttached()) d.attach('1.3');
    await d.sendCommand('HeapProfiler.enable'); await d.sendCommand('HeapProfiler.collectGarbage'); await d.sendCommand('HeapProfiler.collectGarbage');
    const chunks = []; const on = (_e, m, p) => { if (m === 'HeapProfiler.addHeapSnapshotChunk') chunks.push(p.chunk); }; d.on('message', on);
    await d.sendCommand('HeapProfiler.takeHeapSnapshot', { reportProgress: false }); d.removeListener('message', on);
    require('fs').writeFileSync(${JSON.stringify(out)} + '/${name}.heapsnapshot', chunks.join('')); const u = await d.sendCommand('Runtime.getHeapUsage'); return +(u.usedSize / 1048576).toFixed(2);`);
  console.log('overlay', name, 'heap MB', r);
};
const mem = await ev(`const m = process.memoryUsage(); const pm = await process.getProcessMemoryInfo(); const metrics = electron.app.getAppMetrics().map((x) => [x.type, x.memory.workingSetSize, x.memory.privateBytes]);
  require('v8').setFlagsFromString('--expose-gc'); require('vm').runInNewContext('gc')(); const f = require('v8').writeHeapSnapshot(${JSON.stringify(out)} + '/main.heapsnapshot');
  return { mainMB: { rss: +(m.rss / 1048576).toFixed(1), heapUsed: +(m.heapUsed / 1048576).toFixed(1), heapTotal: +(m.heapTotal / 1048576).toFixed(1), external: +(m.external / 1048576).toFixed(1), arrayBuffers: +(m.arrayBuffers / 1048576).toFixed(1) }, procInfoKB: pm, metricsKB: metrics, file: f,
    modules: Object.keys(require.cache).length, moduleKB: Math.round(Object.keys(require.cache).reduce((a, k) => { try { return a + require('fs').statSync(k).size; } catch { return a; } }, 0) / 1024) };`);
console.log(JSON.stringify(mem));
await overlaySnap('overlay-start');
const pets = ['cat', 'dog', 'bunny', 'dragon', 'duck', 'frog', 'hamster', 'guineapig', 'penguin', 'slime'];
for (let r = 1; r <= Number(B); r++) {
  for (const p of pets) { await ev(`perf.pc.store.update({ petId: '${p}' }); return true;`); await sleep(600); }
  const add = await ev(`const r = perf.pc.hh?.petsAction({ type: 'add', species: '${pets[r % pets.length]}' }); return r?.added ?? null;`);
  await sleep(2500);
  if (add) await ev(`perf.pc.hh.petsAction({ type: 'remove', id: ${JSON.stringify(add)} }); return true;`);
  await sleep(1500);
  await ev(`perf.pc.store.update({ petId: 'cat' }); return true;`); await sleep(2500);
  if (r === Number(A) || r === Number(B)) await overlaySnap('overlay-round' + r);
}
c.kill(); await sleep(1500); process.exit(0);
