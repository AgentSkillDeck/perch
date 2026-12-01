// Real-app screenshots of the menu-bar popover (vibrancy included), over a neutral window of our own.
//   npm run build && node scripts/capture/popover-real.mjs
// For each theme and section set: raise a solid backdrop window (scripts/capture/backdrop.cjs) over the top-right of
// the main display, start Perch on a throwaway profile with PERCH_SHOW_POPOVER=1 PERCH_THEME=<theme>, read the
// popover's bounds over CDP, `screencapture -R` exactly that rectangle plus a margin (all of it inside the
// backdrop), then quit both. Never touches OS settings. Writes docs/screenshots/app/popover-<set>-<theme>.png.
import { execFileSync, spawn } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..', '..');
const out = join(root, 'docs', 'screenshots', 'app');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const PORT = 9361;
const SETS = {
  defaults: null,
  all: { menuSections: ['play', 'pet', 'sound', 'replies', 'agents', 'privacy'] },
  // the custom colour picker open (Advanced too), with a custom cat colour and saved swatches
  colour: {
    menuSections: ['pet', 'sound'],
    petColors: { cat: { custom: { body: '#4f8fbf' } } },
    savedColors: { cat: [{ body: '#4f8fbf' }, { body: '#b48be0' }, { body: '#2b2d36', eyes: '#f2c14e' }] },
  },
};
const SCRIPTS = {
  colour: "window.__perchMenu({ color: true }); setTimeout(() => document.querySelector('.cp-adv')?.click(), 100); true",
};
const only = process.argv[2];
const onlyTheme = process.argv[3];

async function evalIn(sub, expr) {
  const list = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json();
  const t = list.find((x) => x.url.includes(sub) && x.type === 'page');
  if (!t) throw new Error('no ' + sub);
  const ws = new WebSocket(t.webSocketDebuggerUrl);
  await new Promise((r) => (ws.onopen = r));
  const res = await new Promise((r) => {
    ws.onmessage = (m) => r(JSON.parse(m.data));
    ws.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression: expr, returnByValue: true, awaitPromise: true } }));
  });
  ws.close();
  return res.result?.result?.value;
}

mkdirSync(out, { recursive: true });
for (const [name, seed] of Object.entries(SETS)) {
  if (only && only !== name) continue;
  for (const theme of ['light', 'dark']) {
    if (onlyTheme && onlyTheme !== theme) continue;
    const profile = `/tmp/perch-capture/popover-${name}-${theme}`;
    rmSync(profile, { recursive: true, force: true });
    mkdirSync(profile, { recursive: true });
    if (seed) writeFileSync(join(profile, 'settings.json'), JSON.stringify({ version: 7, ...seed }));
    // the backdrop first, so nothing of the desktop can show through the vibrancy
    const bg = theme === 'dark' ? '#3b4252' : '#d9dde5';
    const backdrop = spawn('npx', ['electron', join(root, 'scripts/capture/backdrop.cjs'), '1000', '30', '470', '926', bg], { cwd: root, stdio: 'ignore' });
    await wait(2500);
    const app = spawn('npx', ['electron', '.', `--user-data-dir=${profile}`, `--remote-debugging-port=${PORT}`], {
      cwd: root,
      stdio: 'ignore',
      env: { ...process.env, PERCH_SHOW_POPOVER: '1', PERCH_THEME: theme, PERCH_DEMO: '' },
    });
    try {
      await wait(6000);
      if (SCRIPTS[name]) {
        await evalIn('popover/index.html', SCRIPTS[name]);
        await wait(1200);
      }
      const b = await evalIn('popover/index.html', '({x: screenX, y: screenY, w: outerWidth, h: outerHeight})');
      const m = 14;
      const rect = [b.x - m, b.y - 6, b.w + m + 6, b.h + m + 6]; // the popover sits 6 px from the right edge
      if (rect[0] < 1000 || rect[1] < 30 || rect[0] + rect[2] > 1470 || rect[1] + rect[3] > 956) throw new Error('popover outside the backdrop: ' + JSON.stringify(b));
      const f = join(out, `popover-${name}-${theme}.png`);
      execFileSync('screencapture', ['-x', `-R${rect.join(',')}`, f]);
      console.log('  ->', f);
    } finally {
      execFileSync('pkill', ['-f', `user-data-dir=${profile}`]);
      await wait(800);
      execFileSync('pkill', ['-f', 'scripts/capture/backdrop.cjs']);
      await wait(500);
    }
  }
}
