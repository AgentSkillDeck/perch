// Gallery capture driver. Usage:  npx electron scripts/capture/shoot.cjs <group> [filter]
// (run scripts/capture/run.sh, which builds the renderer to /tmp and dumps data first)
const fs = require('node:fs');
const path = require('node:path');
const { app, Shot, sleep, data, TMP, gif } = require('./lib.cjs');
const OUT = path.resolve(__dirname, '..', '..', 'docs', 'screenshots');
const SPECIES = ['cat', 'dog', 'dragon', 'duck', 'penguin', 'frog', 'slime', 'bunny', 'hamster'];
const FLAT = '#f1f2f6'; // flat background for GIFs: keeps them small and crisp
const groups = {};
const sizes = {};
const note = (f, n) => { sizes[f] = n; console.log('  ->', path.relative(OUT, f), (n / 1024).toFixed(0) + ' KB'); };

// ---- portraits + colour tiles --------------------------------------------------------------
async function portraitShot(w = 400, size = 460) {
  return new Shot({ w, h: w, species: 'cat', size, floor: w / 2 - 0.54 * size }).open();
}
// the camera fits the rig height, so tall (bunny ears, dog ears) or wide (frog, slime) rigs need their own zoom
const FIT = { dog: 0.87, bunny: 0.7, frog: 0.92, slime: 0.94, dragon: 0.96, hamster: 0.96, cat: 1, duck: 1, penguin: 1 };
function fit(s, sp, w, base) {
  const size = Math.round(base * (FIT[sp] ?? 1));
  Object.assign(s.snap, { width: size, height: size, scale: size / 110, y: w / 2 + 0.54 * size });
}
async function settle(s, w) {
  if (s.o.species === 'bunny') s.pet({ anim: 'sit' }); // symmetric ears (idle catches an ear-flick); see GALLERY.md on the clipped ears
  else s.pet({ anim: 'idle' }); s.mouse('mouseMove', w / 2, w * 0.42); await sleep(600); }
groups.portraits = async (filter) => {
  const s = await portraitShot();
  for (const sp of SPECIES.filter((x) => !filter || x === filter)) {
    fit(s, sp, 400, 460); await s.setPet(sp); await settle(s, 400);
    const f = path.join(OUT, 'pets', sp + '.png');
    await s.still(f); note(f, fs.statSync(f).size);
  }
  await s.close();
};
groups.colours = async (filter) => {
  const s = await portraitShot(300, 345);
  for (const sp of SPECIES.filter((x) => !filter || x === filter)) {
    for (const c of data.species[sp].colors) {
      fit(s, sp, 300, 345); await s.setPet(sp, c.id); await settle(s, 300);
      await s.still(path.join(TMP, 'tiles', `${sp}-${c.id}.png`));
    }
  }
  await s.close();
};
const CSS = `html,body{margin:0}body{font:600 13px/1.2 -apple-system,'SF Pro Text',system-ui,sans-serif;color:#2b2d36;background:linear-gradient(#fafafc,#ececf0)}
.row{display:flex;justify-content:center}.t{display:flex;flex-direction:column;align-items:center}.t img{display:block;border-radius:18px}
.n{margin-top:-6px;letter-spacing:.02em;font-weight:600;color:#4a4d5a}.sw{width:11px;height:11px;border-radius:50%;display:inline-block;margin-right:6px;vertical-align:-1px;border:1px solid rgba(0,0,0,.15)}`;
// strip of colour presets per species, composed from the tiles
groups.strips = async (filter) => {
  const { composeHtml } = require('./lib.cjs');
  for (const sp of SPECIES.filter((x) => !filter || x === filter)) {
    const cs = data.species[sp].colors, tile = 190, w = cs.length * tile + 40, h = tile + 56;
    const html = `<style>${CSS}body{padding:14px 20px 0}</style><div class="row">${cs.map((c) => `<div class="t"><img width="${tile}" src="file://${TMP}/tiles/${sp}-${c.id}.png"><div class="n"><i class="sw" style="background:${c.body}"></i>${c.name || c.id}</div></div>`).join('')}</div>`;
    const f = path.join(OUT, 'pets', sp + '-colours.png');
    note(f, await composeHtml(html, w, h, f));
  }
};
// 3x3 contact sheet of all nine
groups.contact = async () => {
  const { composeHtml } = require('./lib.cjs');
  const tile = 300;
  const html = `<style>${CSS}body{padding:24px 24px 8px;background:#fff}.g{display:grid;grid-template-columns:repeat(3,${tile}px);gap:8px 12px}.n{font-size:15px;margin-top:8px;margin-bottom:6px}</style><div class="g">${SPECIES.map((sp) => `<div class="t"><img width="${tile}" src="file://${OUT}/pets/${sp}.png"><div class="n">${data.species[sp].defaultName || sp} the ${sp}</div></div>`).join('')}</div>`;
  const f = path.join(OUT, 'contact-sheet.png');
  note(f, await composeHtml(html, tile * 3 + 24 * 2 + 24, tile * 3 + 3 * 40 + 40, f));
};
groups.anims = async (filter) => { // dev helper: contact strip of a pet in several anims
  const [sp, ...list] = (filter || 'bunny,idle,sit,loaf').split(',');
  const s = await portraitShot(); fit(s, sp, 400, 460); await s.setPet(sp); await settle(s, 400);
  for (const a of list) { s.pet({ anim: a }); await sleep(900); await s.still(path.join(TMP, `anim-${sp}-${a}.png`)); }
  await s.close();
};
// ---- GIF helpers ---------------------------------------------------------------------------
let gs = null; // one persistent window for all GIFs of a run
const GW = 480, GH = 400;
async function stage(sp, opts = {}) {
  if (!gs) gs = await new Shot({ w: GW, h: GH, species: sp, size: 300, floor: 20, bg: FLAT }).open();
  else if (gs.o.species !== sp) await gs.setPet(sp, opts.color || null);
  return gs;
}
async function reset(s, extra = {}, size = 300) {
  s.send('overlay:clear-effects');
  s.pet({ x: GW / 2, y: GH - 20, width: size, height: size, scale: size / 110, facing: 1, anim: 'idle', mode: 'idle', cheeks: 0, recording: false, ...extra });
  s.mouse('mouseMove', GW / 2, 160);
  await sleep(800);
}
/** record + encode one GIF. fn(s) drives the scene for `ms`. */
async function clip(rel, sp, ms, fn, { fps = 15, pre = null, size = 300, colors = 128 } = {}) {
  const s = await stage(sp, {});
  await reset(s, pre || {}, size);
  const dir = path.join(TMP, 'frames', rel.replace(/\W+/g, '_'));
  const n = await s.record(dir, ms, fps, () => fn(s));
  const out = path.join(OUT, rel + '.gif');
  note(out, gif(dir, out, { width: 480, fps, colors }));
  return n;
}
const hold = (anim, extra = {}) => async (s) => { s.pet({ anim, mode: 'trick', ...extra }); };
// ---- signature moves ------------------------------------------------------------------------
groups.moves = async (filter) => {
  const M = {
    'cat-slowBlink': ['cat', 3600, async (s) => { s.pet({ anim: 'stare', mode: 'idle' }); await sleep(3600); }],
    'dog-tailChase': ['dog', 3200, async (s) => { s.trick('tailchase'); s.pet({ anim: 'tailchase', mode: 'trick' }); await sleep(3200); }],
    'dragon-sneezeFire': ['dragon', 3600, async (s) => { s.pet({ anim: 'puff', mode: 'trick' }); await sleep(1100); s.trick('firepuff'); await sleep(2500); }],
    'duck-panicRun': ['duck', 3200, async (s) => { await s.travel(360, 800, 'run', 'run'); await s.travel(120, 1200, 'run', 'run'); await s.travel(240, 700, 'run', 'run'); s.pet({ anim: 'flap', mode: 'trick' }); await sleep(500); }],
    'penguin-bellySlide': ['penguin', 3400, async (s) => { await s.travel(90, 200, 'walk', 'walk'); s.pet({ facing: 1 }); await s.travel(420, 1700, 'slide', 'run'); s.pet({ anim: 'idle', mode: 'idle' }); await sleep(1200); }],
    'frog-tongueSnap': ['frog', 3200, async (s) => { s.pet({ anim: 'tongue', mode: 'trick' }); await sleep(3200); }],
    'slime-split': ['slime', 3800, async (s) => { s.pet({ anim: 'split', mode: 'trick' }); await sleep(3800); }],
    'bunny-binky': ['bunny', 3200, async (s) => { s.pet({ anim: 'hop', mode: 'trick' }); await sleep(3200); }],
    'hamster-cheekStuff': ['hamster', 4200, async (s) => { s.pet({ anim: 'gulp', mode: 'trick' }); for (const c of [1, 2, 3]) { await sleep(1200); s.pet({ cheeks: c }); } await sleep(600); }],
    'hamster-wheel': ['hamster', 3000, async (s) => { s.pet({ anim: 'run', mode: 'trick', x: 240 }); await sleep(3000); }],
  };
  for (const [k, [sp, ms, fn]] of Object.entries(M)) if (!filter || k.startsWith(filter)) await clip('moves/' + k, sp, ms, fn);
};
groups.walks = async (filter) => {
  for (const sp of ['cat', 'dog', 'penguin']) {
    if (filter && sp !== filter) continue;
    await clip('moves/' + sp + '-walk', sp, 4200, async (s) => { await s.travel(380, 2000); await s.travel(100, 2000); s.pet({ anim: 'idle', mode: 'idle' }); }, { pre: { x: 100 } });
  }
};
// ---- tricks ---------------------------------------------------------------------------------
const T = (id) => data.tricks.find((t) => t.id === id);
const holdTrick = (id, ms, extra = {}) => async (s) => { s.trick(id, extra); s.pet({ mode: 'trick', anim: T(id).anim || 'happy' }); await sleep(ms); s.pet({ mode: 'idle', anim: 'idle' }); };
groups.tricks = async (filter) => {
  const C = [
    ['confetti', 'cat', 2800, holdTrick('confetti', 1300)],
    ['fireworks', 'dragon', 3600, holdTrick('fireworks', 2700)],
    ['backflip', 'cat', 2600, holdTrick('backflip', 1200)],
    ['zoomies', 'dog', 3600, async (s) => { s.trick('zoomies'); await s.travel(380, 900, 'run', 'run'); await s.travel(100, 1400, 'run', 'run'); await s.travel(240, 700, 'walk', 'walk'); s.pet({ anim: 'idle', mode: 'idle' }); await sleep(300); }],
    ['fetch', 'dog', 6000, async (s) => {
      s.fetchHandler = async (x) => { await sleep(250); const tx = Math.min(Math.max(x, 80), 400); await s.travel(tx, 900, 'run', 'run'); await sleep(350); await s.travel(130, 1100, 'run', 'run'); s.pet({ anim: 'happy', mode: 'trick' }); };
      s.pet({ x: 130 }); s.trick('fetch'); s.pet({ mode: 'trick', anim: 'happy' }); await sleep(5600); s.fetchHandler = null; s.pet({ mode: 'idle', anim: 'idle' }); }],
    ['petrain', 'cat', 3800, holdTrick('petrain', 3000)],
    ['stickers', 'cat', 3000, holdTrick('stickers', 1500)],
    ['hearts', 'cat', 3000, holdTrick('hearts', 1700)],
    ['party', 'cat', 4600, holdTrick('party', 4300)],
  ];
  for (const [id, sp, ms, fn] of C) if (!filter || id === filter) await clip('tricks/' + id, sp, ms, fn, { size: id === 'fetch' ? 160 : 240 });
};
module.exports = { groups, OUT, SPECIES, FLAT, note, sizes };

if (path.basename(process.argv[1] || '') === 'shoot.cjs') {
  app.dock?.hide?.();
  app.whenReady().then(async () => {
    const [g, filter] = process.argv.slice(2).filter((a) => !a.startsWith('--') && !a.endsWith('.cjs'));
    try {
      for (const name of g.split(',')) { console.log('==', name); await groups[name](filter); }
    } catch (e) { console.error('FAILED', e); process.exitCode = 1; }
    app.quit();
  });
}
