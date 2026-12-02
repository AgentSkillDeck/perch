// Shared capture harness: runs the REAL overlay renderer (src/renderer/overlay, built to /tmp) in an
// offscreen transparent window, with this script playing the role of the main process (it sends the same
// overlay:init / overlay:config / overlay:pet / overlay:trick / overlay:say messages the app does).
const { app, BrowserWindow, ipcMain, nativeTheme, protocol, net } = require('electron');
protocol.registerSchemesAsPrivileged([{ scheme: 'perch-pet', privileges: { standard: true, secure: true, supportFetchAPI: true } }]);
const fs = require('node:fs');
const path = require('node:path');

const S = Number(process.env.CAP_SCALE || 2); // offscreen paints at 1x, so 2x = a window S times bigger + page zoom S
const TMP = process.env.PERCH_CAPTURE_TMP || '/tmp/perch-capture'; // per-run dir so parallel captures never share a build
const data = JSON.parse(fs.readFileSync(path.join(TMP, 'data.json'), 'utf8'));
const PETS_DIR = path.resolve(__dirname, '..', '..', 'resources', 'pets');
const PORTRAITS_DIR = path.resolve(__dirname, '..', '..', 'docs', 'screenshots', 'pets');
app.whenReady().then(() => protocol.handle('perch-pet', (req) => {
  const u = new URL(req.url);
  // perch-pet://portrait/<species>.png: the Settings pet cards (src/main/packs.ts serves resources/portraits in the app)
  if (u.hostname === 'portrait') return net.fetch('file://' + path.join(PORTRAITS_DIR, path.basename(decodeURIComponent(u.pathname))));
  return net.fetch('file://' + path.join(PETS_DIR, u.hostname, decodeURIComponent(u.pathname)));
}));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

class Shot {
  constructor(opts) {
    this.o = { w: 480, h: 360, species: 'cat', color: null, size: 150, dark: false, bg: 'neutral', fps: 30, ...opts };
    this.latest = null;
    this.log = [];
    this.facing = 1;
  }

  async open() {
    const o = this.o;
    this.win = new BrowserWindow({
      width: o.w * S, height: o.h * S, useContentSize: true, show: false, frame: false, transparent: true, backgroundColor: '#00000000',
      webPreferences: { offscreen: true, preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, sandbox: true, backgroundThrottling: false },
    });
    const wc = this.win.webContents;
    wc.setFrameRate(o.fps);
    wc.on('console-message', (_e, lvl, msg) => { if (lvl >= 2) console.log('[page]', msg.slice(0, 300)); });
    wc.on('paint', (_e, _dirty, image) => { this.latest = image; });
    this.sent = [];
    this.fetchHandler = null;
    this.gestures = [];
    this.handlers = {
      'overlay:log': (e, m) => this.log.push(m),
      'overlay:chat': (e, t) => { this.sent.push(t); this.onChat && this.onChat(t); },
      'overlay:fetch-target': (e, x) => this.fetchHandler && this.fetchHandler(x),
      'overlay:gesture': (e, g) => { this.gestures.push(g); this.onGesture && this.onGesture(g); },
    };
    for (const [ch, fn] of Object.entries(this.handlers)) ipcMain.on(ch, (e, ...a) => { if (e.sender === wc) fn(e, ...a); });
    wc.on('did-finish-load', () => wc.setZoomFactor(S));
    for (let i = 0; ; i++) {
      try { await this.win.loadFile(path.join(TMP, 'renderer', 'overlay', 'index.html')); break; } catch (e) { if (i >= 3) throw e; await sleep(500); }
    }
    const manifest = data.manifests[o.species];
    this.config = {
      settings: { ...data.settings, petId: o.species, size: 1, speechBubbles: true, petColors: o.color ? { [o.species]: o.color } : {}, quality: 'high', ...(o.settings || {}) },
      pack: { manifest, sheetUrl: manifest.sheet ? `perch-pet://${manifest.id}/${encodeURIComponent(manifest.sheet)}` : '', modelUrl: '', builtIn: true },
      quips: manifest.quips || [], reducedMotion: false, darkTheme: !!o.dark,
    };
    this.snap = {
      x: o.w / 2, y: o.h - (o.floor ?? 40), facing: 1, anim: 'idle', mode: 'idle', displayId: 1, width: o.size, height: o.size,
      scale: o.size / 110, visible: true, paused: false, tempo: 1,
    };
    wc.send('overlay:init', { displayId: 1, bounds: { x: 0, y: 0, width: o.w, height: o.h }, workArea: { x: 0, y: 0, width: o.w, height: o.h }, scaleFactor: 2, platform: process.platform, demo: false }, this.config, this.snap);
    await sleep(1200);
    // overlay quirk: Pet3D only resizes when the snapshot size *changes* after the rig loaded; nudge it once
    this.pet({ width: o.size - 1, height: o.size - 1 });
    await sleep(200);
    this.pet({ width: o.size, height: o.size });
    await sleep(600);
    await this.css(o.bg);
    await sleep(300);
    return this;
  }

  /** page background (real CSS on <html>; the overlay is transparent) */
  async css(bg) {
    const dark = this.o.dark;
    const presets = {
      neutral: dark ? 'linear-gradient(#2a2a32,#1e1e24)' : 'linear-gradient(#fafafc,#ececf0)',
      desk: dark
        ? 'linear-gradient(#262630 0%, #262630 74%, #3a2f26 74%, #2d241d 100%)'
        : 'linear-gradient(#e9eef5 0%, #e9eef5 74%, #c9a77c 74%, #b48f66 100%)',
      none: 'transparent',
    };
    const v = presets[bg] || bg;
    await this.win.webContents.executeJavaScript(`document.documentElement.style.background=${JSON.stringify(v)};document.body.style.background='transparent';true`);
  }
  js(code) { return this.win.webContents.executeJavaScript(code); }
  send(ch, ...a) { this.win.webContents.send(ch, ...a); }
  pet(p) { Object.assign(this.snap, p); this.send('overlay:pet', { ...this.snap }); }
  setConfig(p) { Object.assign(this.config.settings, p.settings || {}); const { settings, ...rest } = p; Object.assign(this.config, rest); this.send('overlay:config', { ...this.config, settings: { ...this.config.settings } }); }
  trick(id, extra = {}) { this.send('overlay:trick', { id, seed: 0.37, ...extra }); }
  say(m) { this.send('overlay:say', typeof m === 'string' ? { text: m } : m); }
  wait(ms) { return sleep(ms); }
  /** switch species / colour in the same window (what changing the pet in Settings does) */
  async setPet(species, color = null) {
    const manifest = data.manifests[species];
    this.o.species = species;
    this.config = { ...this.config, pack: { manifest, sheetUrl: manifest.sheet ? `perch-pet://${manifest.id}/${encodeURIComponent(manifest.sheet)}` : '', modelUrl: '', builtIn: true }, quips: manifest.quips || [],
      settings: { ...this.config.settings, petId: species, petColors: color ? { [species]: color } : {} } };
    this.send('overlay:config', this.config);
    await sleep(900);
    const { width, height } = this.snap;
    this.pet({ width: width - 1, height: height - 1 }); await sleep(150); this.pet({ width, height });
    await sleep(500);
  }
  async setColor(color) { await this.setPet(this.o.species, color); }

  /** Move the pet along x with a walk/run anim for `ms` (stands in for the state machine). */
  async travel(toX, ms, anim = 'walk', mode = 'walk') {
    const x0 = this.snap.x, t0 = Date.now();
    this.pet({ anim, mode, facing: toX >= x0 ? 1 : -1 });
    for (;;) {
      const k = Math.min(1, (Date.now() - t0) / ms);
      this.pet({ x: x0 + (toX - x0) * k });
      if (k >= 1) break;
      await sleep(33);
    }
  }

  png(scaleToW) {
    let img = this.latest;
    if (!img) throw new Error('no frame yet');
    return img.toPNG();
  }

  async still(file) {
    await sleep(150);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, this.png());
  }

  /** Record `ms` of wall-clock time at `fps`, as numbered PNGs. `during` runs concurrently. */
  async record(dir, ms, fps = 15, during = null) {
    fs.rmSync(dir, { recursive: true, force: true });
    fs.mkdirSync(dir, { recursive: true });
    const frames = [];
    const t0 = Date.now();
    const timer = setInterval(() => { if (this.latest) frames.push(this.latest); }, 1000 / fps); // keep NativeImage refs; encode after
    if (during) await during(); else await sleep(ms);
    const rest = ms - (Date.now() - t0);
    if (rest > 0) await sleep(rest);
    clearInterval(timer);
    frames.forEach((b, i) => fs.writeFileSync(path.join(dir, String(i).padStart(4, '0') + '.png'), b.toPNG()));
    return frames.length;
  }
  close() { for (const ch of Object.keys(this.handlers)) ipcMain.removeAllListeners(ch); this.win.destroy(); return sleep(400); }

  /** mouse in CSS px of the overlay (the window is S times bigger because of the page zoom) */
  mouse(type, x, y, extra = {}) {
    this.win.webContents.sendInputEvent({ type, x: Math.round(x * S), y: Math.round(y * S), button: 'left', clickCount: 1, ...extra });
  }
  async click(x, y, hold = 60) { this.mouse('mouseMove', x, y); await sleep(30); this.mouse('mouseDown', x, y); await sleep(hold); this.mouse('mouseUp', x, y); }
  /** click on the pet's body (a little above the feet) */
  petPoint() { const s = this.snap; return { x: s.x, y: s.y - s.height * 0.38 }; }

}

const { execFileSync } = require('node:child_process');
/** frames dir -> looping GIF, `width` px wide, palettegen/paletteuse. Returns bytes. */
function gif(dir, out, { width = 480, fps = 15, colors = 128, trimStart = 0 } = {}) {
  fs.mkdirSync(path.dirname(out), { recursive: true });
  const vf = `fps=${fps},scale=${width}:-1:flags=lanczos`;
  execFileSync('ffmpeg', ['-y', '-v', 'error', '-framerate', String(fps), '-start_number', String(trimStart), '-i', path.join(dir, '%04d.png'),
    '-vf', `${vf},split[a][b];[a]palettegen=stats_mode=diff:max_colors=${colors}[p];[b][p]paletteuse=dither=bayer:bayer_scale=5:diff_mode=rectangle`, '-loop', '0', out]);
  return fs.statSync(out).size;
}
/** Render an HTML page offscreen at w x h CSS px (S x pixels) and save a PNG. Used for labelled strips / sheets. */
let cwin = null, clatest = null;
async function composeHtml(html, w, h, out, { wait = 800 } = {}) {
  const f = path.join(TMP, 'compose.html');
  fs.writeFileSync(f, html);
  if (!cwin) {
    cwin = new BrowserWindow({ width: w * S, height: h * S, useContentSize: true, show: false, webPreferences: { offscreen: true, backgroundThrottling: false } });
    cwin.webContents.on('paint', (_e, _d, img) => { clatest = img; });
    cwin.webContents.setFrameRate(10);
  }
  cwin.setContentSize(w * S, h * S);
  clatest = null;
  await cwin.loadFile(f);
  cwin.webContents.setZoomFactor(S);
  await sleep(wait);
  clatest = null;
  cwin.webContents.invalidate();
  await sleep(500);
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, clatest.toPNG());
  return fs.statSync(out).size;
}
module.exports = { composeHtml, gif, S, Shot, sleep, data, TMP, app, BrowserWindow, ipcMain, nativeTheme };
