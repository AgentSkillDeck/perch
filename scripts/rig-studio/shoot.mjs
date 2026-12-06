// Drive the rig studio in a headless Chrome (never on screen) and save contact sheets with Page.captureScreenshot.
//   node scripts/rig-studio/shoot.mjs <job.json> <out.png> [dpr=3]
// job.json: StudioJob (main.ts). Needs the studio's vite server on 127.0.0.1:9471.
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const [jobPath, out, dprArg] = process.argv.slice(2);
const dpr = Number(dprArg ?? 3);
const PORT = 9472;
const CHROME = process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const prof = mkdtempSync(join(tmpdir(), 'rig-studio-'));
const chrome = spawn(CHROME, [`--remote-debugging-port=${PORT}`, `--user-data-dir=${prof}`, '--headless=new', '--no-first-run', '--no-default-browser-check', '--mute-audio', `--force-device-scale-factor=${dpr}`, '--enable-webgl', '--ignore-gpu-blocklist', 'about:blank'], { stdio: 'ignore' });
const kill = setTimeout(() => { chrome.kill('SIGKILL'); process.exit(3); }, Number(process.env.SHOOT_TIMEOUT_MS ?? 170000));
try {
  let ws;
  for (let i = 0; i < 80 && !ws; i++) {
    try { const t = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json(); const pg = t.find((x) => x.type === 'page'); if (pg) ws = pg.webSocketDebuggerUrl; } catch {}
    if (!ws) await sleep(250);
  }
  const sock = new WebSocket(ws);
  await new Promise((r, j) => { sock.onopen = r; sock.onerror = j; });
  let id = 0; const pend = new Map();
  sock.onmessage = (m) => { const d = JSON.parse(m.data); if (d.id && pend.has(d.id)) { const p = pend.get(d.id); pend.delete(d.id); d.error ? p.j(new Error(d.error.message)) : p.r(d.result); } else if (d.method === 'Runtime.consoleAPICalled' && process.env.LOGS) console.log('[page]', d.params.args.map((a) => a.value).join(' ')); else if (d.method === 'Runtime.exceptionThrown') console.log('[page error]', d.params.exceptionDetails.exception?.description ?? d.params.exceptionDetails.text); };
  const send = (method, params = {}) => new Promise((r, j) => { const i = ++id; pend.set(i, { r, j }); sock.send(JSON.stringify({ id: i, method, params })); });
  const ev = async (e) => { const r = await send('Runtime.evaluate', { expression: e, returnByValue: true, awaitPromise: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text); return r.result.value; };
  await send('Runtime.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: 2400, height: 1600, deviceScaleFactor: dpr, mobile: false });
  await send('Page.navigate', { url: 'http://127.0.0.1:9471/' });
  for (let i = 0; i < 120; i++) { if ((await ev('document.title').catch(() => '')) === 'studio-ready') break; await sleep(250); }
  const jobs = JSON.parse(readFileSync(jobPath, 'utf8'));
  const list = Array.isArray(jobs) ? jobs : [{ ...jobs, out }];
  for (const job of list) {
    if (job.clip) {
      const size = await ev(`studio.clipStart(${JSON.stringify(job.clip.cols)}, ${job.cell ?? 300}, ${JSON.stringify(job.hat ?? null)}, ${JSON.stringify(job.title ?? '')})`);
      await send('Emulation.setDeviceMetricsOverride', { width: size.w, height: size.h, deviceScaleFactor: dpr, mobile: false });
      const dir = job.out ?? out;
      const fps = job.clip.fps ?? 30;
      const n = Math.round(job.clip.seconds * fps);
      const { mkdirSync } = await import('node:fs');
      mkdirSync(dir, { recursive: true });
      for (let k = 0; k < n; k++) {
        await ev(`studio.clipStep(${1 / fps})`);
        await sleep(15);
        const shot = await send('Page.captureScreenshot', { format: 'png', clip: { x: 0, y: 0, width: size.w, height: size.h, scale: 1 } });
        writeFileSync(join(dir, String(k).padStart(4, '0') + '.png'), Buffer.from(shot.data, 'base64'));
      }
      console.log('clip', dir, n, 'frames');
      continue;
    }
    if (job.hats) {
      // one pass: size the viewport for the whole sheet first (the blocks don't reflow), then render and capture once
      if (job.viewport) await send('Emulation.setDeviceMetricsOverride', { width: job.viewport.w, height: job.viewport.h, deviceScaleFactor: dpr, mobile: false });
      const size = await ev(`studio.hatSheet(${JSON.stringify(job)})`);
      // Chrome drops anything past ~4000 device px in one capture: take tiles and stitch them with ffmpeg
      // (and leaves the off-screen part unpainted): scroll each tile into a tile-sized viewport first
      const T = Math.floor(3600 / dpr);
      await send('Emulation.setDeviceMetricsOverride', { width: T, height: T, deviceScaleFactor: dpr, mobile: false });
      const tiles = [];
      for (let y = 0; y < size.h; y += T) for (let x = 0; x < size.w; x += T) {
        const w = Math.min(T, size.w - x), h = Math.min(T, size.h - y);
        await ev(`window.scrollTo(${x}, ${y}); new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))`);
        await sleep(150);
        const shot = await send('Page.captureScreenshot', { format: 'png', clip: { x, y, width: w, height: h, scale: 1 } });
        const f = join(prof, `tile-${tiles.length}.png`);
        writeFileSync(f, Buffer.from(shot.data, 'base64'));
        tiles.push({ f, x: Math.round(x * dpr), y: Math.round(y * dpr) });
      }
      const { copyFileSync } = await import('node:fs');
      const { execFileSync } = await import('node:child_process');
      if (tiles.length === 1) {
        copyFileSync(tiles[0].f, job.out ?? out);
        console.log('saved', job.out ?? out, size);
        continue;
      }
      const args = ['-loglevel', 'error', '-y'];
      for (const t of tiles) args.push('-i', t.f);
      args.push('-filter_complex', `xstack=inputs=${tiles.length}:layout=${tiles.map((t) => `${t.x}_${t.y}`).join('|')}:fill=0x2b2d31`, '-frames:v', '1', job.out ?? out);
      execFileSync('ffmpeg', args);
      console.log('saved', job.out ?? out, size, tiles.length, 'tiles');
      continue;
    }
    const size = await ev(`studio.render(${JSON.stringify(job)})`);
    await send('Emulation.setDeviceMetricsOverride', { width: size.w, height: size.h, deviceScaleFactor: dpr, mobile: false });
    await ev(`studio.render(${JSON.stringify(job)})`); // re-render after the resize (the canvases keep their CSS size)
    const shot = await send('Page.captureScreenshot', { format: 'png', clip: { x: 0, y: 0, width: size.w, height: size.h, scale: 1 } });
    writeFileSync(job.out ?? out, Buffer.from(shot.data, 'base64'));
    console.log('saved', job.out ?? out, size);
  }
  sock.close();
} finally {
  clearTimeout(kill);
  chrome.kill('SIGKILL');
  await sleep(300);
  rmSync(prof, { recursive: true, force: true });
}
