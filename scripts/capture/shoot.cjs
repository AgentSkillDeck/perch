// Gallery capture driver. Usage:  npx electron scripts/capture/shoot.cjs <group> [filter]
// (run scripts/capture/run.sh, which builds the renderer to /tmp and dumps data first)
const fs = require('node:fs');
const path = require('node:path');
const { app, Shot, sleep, data, TMP, gif } = require('./lib.cjs');
const OUT = path.resolve(__dirname, '..', '..', 'docs', 'screenshots');
const SPECIES = ['cat', 'dog', 'retriever', 'doodle', 'dragon', 'duck', 'penguin', 'frog', 'slime', 'bunny', 'hamster', 'guineapig', 'kangaroo', 'lyrebird', 'cockatoo'];
const FLAT = '#f1f2f6'; // flat background for GIFs: keeps them small and crisp
const groups = {};
const sizes = {};
const note = (f, n) => { sizes[f] = n; console.log('  ->', path.relative(OUT, f), (n / 1024).toFixed(0) + ' KB'); };

// ---- portraits + colour tiles --------------------------------------------------------------
async function portraitShot(w = 400, size = 460) {
  return new Shot({ w, h: w, species: 'cat', size, floor: w / 2 - 0.54 * size }).open();
}
// the camera fits the rig height, so tall (bunny ears, dog ears) or wide (frog, slime) rigs need their own zoom
const FIT = { dog: 0.87, retriever: 0.9, doodle: 0.92, bunny: 0.7, frog: 0.92, slime: 0.94, dragon: 0.96, hamster: 0.96, guineapig: 0.8, kangaroo: 1.02, lyrebird: 1.2, cockatoo: 1.05, cat: 1, duck: 1, penguin: 1 };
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
  const html = `<style>${CSS}body{padding:24px 24px 8px;background:#fff}.g{display:grid;grid-template-columns:repeat(5,${tile}px);gap:8px 12px}.n{font-size:15px;margin-top:8px;margin-bottom:6px}</style><div class="g">${SPECIES.map((sp) => `<div class="t"><img width="${tile}" src="file://${OUT}/pets/${sp}.png"><div class="n">${data.species[sp].defaultName || sp} the ${sp === 'guineapig' ? 'guinea pig' : sp}</div></div>`).join('')}</div>`;
  const f = path.join(OUT, 'contact-sheet.png');
  const cols = 5, rows = Math.ceil(SPECIES.length / cols);
  note(f, await composeHtml(html, tile * cols + 12 * (cols - 1) + 24 * 2, tile * rows + rows * 48 + 40, f));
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
    'penguin-bellySlide': ['penguin', 3400, async (s) => { await sleep(400); await s.travel(330, 1800, 'slide', 'run'); s.pet({ anim: 'idle', mode: 'idle' }); await sleep(1100); }],
    'frog-tongueSnap': ['frog', 3200, async (s) => { s.pet({ anim: 'tongue', mode: 'trick' }); await sleep(3200); }],
    'slime-split': ['slime', 3800, async (s) => { s.pet({ anim: 'split', mode: 'trick' }); await sleep(3800); }],
    'bunny-binky': ['bunny', 3200, async (s) => { s.pet({ anim: 'hop', mode: 'trick' }); await sleep(3200); }],
    'hamster-cheekStuff': ['hamster', 4200, async (s) => { s.pet({ anim: 'gulp', mode: 'trick' }); for (const c of [1, 2, 3]) { await sleep(1200); s.pet({ cheeks: c }); } await sleep(600); }],
    'hamster-wheel': ['hamster', 3000, async (s) => { s.pet({ anim: 'run', mode: 'trick', x: 240 }); await sleep(3000); }],
    'guineapig-popcorn': ['guineapig', 3200, async (s) => { s.pet({ anim: 'hop', mode: 'trick' }); await sleep(3200); }],
    'guineapig-wheek': ['guineapig', 2800, async (s) => { s.pet({ anim: 'reach', mode: 'trick' }); await sleep(2800); }],
    'guineapig-flop': ['guineapig', 3000, async (s) => { await sleep(500); s.pet({ anim: 'melt', mode: 'trick' }); await sleep(2500); }],
    'guineapig-hideout': ['guineapig', 4200, async (s) => { await sleep(300); s.pet({ anim: 'shiver', mode: 'trick' }); await sleep(3900); }],
    'guineapig-hayChew': ['guineapig', 3600, async (s) => { s.pet({ anim: 'gulp', mode: 'trick' }); await sleep(3600); }],
    'guineapig-teethChatter': ['guineapig', 2400, async (s) => { s.pet({ anim: 'offended', mode: 'trick' }); await sleep(2400); }],
    'kangaroo-bigBoing': ['kangaroo', 3600, async (s) => { s.pet({ anim: 'hop', mode: 'trick' }); await sleep(3600); }],
    'kangaroo-standTall': ['kangaroo', 3000, async (s) => { s.pet({ anim: 'reach', mode: 'trick' }); await sleep(3000); }],
    'kangaroo-shadowBox': ['kangaroo', 2600, async (s) => { s.pet({ anim: 'knead', mode: 'trick' }); s.trick('shadowbox'); await sleep(2600); }],
    'kangaroo-pouchPeek': ['kangaroo', 4000, async (s) => { s.pet({ anim: 'groom', mode: 'trick' }); await sleep(4000); }],
    'kangaroo-lounge': ['kangaroo', 3000, async (s) => { await sleep(400); s.pet({ anim: 'melt', mode: 'trick' }); await sleep(2600); }],
  };
  for (const [k, [sp, ms, fn]] of Object.entries(M)) if (!filter || k.startsWith(filter)) await clip('moves/' + k, sp, ms, fn, { size: k.startsWith('penguin') ? 230 : 300, pre: k.startsWith('penguin') ? { x: 100 } : null });
};
groups.walks = async (filter) => {
  for (const sp of ['cat', 'dog', 'penguin', 'guineapig', 'kangaroo']) {
    if (filter && sp !== filter) continue;
    await clip('moves/' + sp + '-walk', sp, 4200, async (s) => { await s.travel(380, 2000); await s.travel(100, 2000); s.pet({ anim: 'idle', mode: 'idle' }); }, { pre: { x: 100 } });
  }
};
// ---- one species up close (filter "<species>" or "<species>,dark"): a walk strip, sleep with the Zzz, colours in the theme ----
const splitFilter = (f) => { const [sp, theme] = (f || 'guineapig').split(','); return { sp, dark: theme === 'dark', t: theme === 'dark' ? 'dark' : 'light' }; };
// six frames of one walk cycle, side by side (the legs step: real leg motion from the distance-driven gait)
groups.walkstrip = async (filter) => {
  const { composeHtml } = require('./lib.cjs');
  const { sp } = splitFilter(filter);
  const s = await new Shot({ w: 360, h: 300, species: sp, size: 220, floor: 30, bg: FLAT }).open();
  s.pet({ x: 60 }); s.mouse('mouseMove', 180, 120); await sleep(600);
  const dir = path.join(TMP, 'frames', sp + '-walkstrip');
  await s.record(dir, 2400, 15, () => s.travel(300, 2400));
  const files = fs.readdirSync(dir).sort();
  const pick = [0.3, 0.4, 0.5, 0.6, 0.7, 0.8].map((k) => files[Math.floor(k * (files.length - 1))]);
  const html = `<style>${CSS}body{padding:8px;background:${FLAT}}</style><div class="row">${pick.map((f) => `<img width="300" src="file://${path.join(dir, f)}">`).join('')}</div>`;
  const out = path.join(OUT, 'moves', sp + '-walk-strip.png');
  note(out, await composeHtml(html, 6 * 300 + 16, 250 + 16, out));
  await s.close();
};
// asleep: the real overlay in sleep mode, the DOM Zzz hanging off the head (one theme per process)
groups.sleep = async (filter) => {
  const { sp, dark, t } = splitFilter(filter);
  const s = await new Shot({ w: 400, h: 400, species: sp, size: 300, floor: 70, dark, bg: dark ? '#1e1e24' : '#f5f5f7' }).open();
  s.pet({ anim: 'sleep', mode: 'sleep' }); await sleep(4500);
  const f = path.join(OUT, 'moves', `${sp}-sleep-${t}.png`);
  await s.still(f); note(f, fs.statSync(f).size);
  await s.close();
};
// the colour presets on the theme's background, composed into a strip (light = groups.strips style; dark here)
groups.themestrip = async (filter) => {
  const { composeHtml } = require('./lib.cjs');
  const { sp, dark, t } = splitFilter(filter);
  const s = await new Shot({ w: 300, h: 300, species: sp, size: 345, floor: 300 / 2 - 0.54 * 345, dark, bg: dark ? '#1e1e24' : '#f5f5f7' }).open();
  const cs = data.species[sp].colors;
  for (const c of cs) { fit(s, sp, 300, 345); await s.setPet(sp, c.id); await settle(s, 300); await s.still(path.join(TMP, 'tiles', `${sp}-${c.id}-${t}.png`)); }
  const tile = 190, w = cs.length * tile + 40, h = tile + 56;
  const theme = dark ? 'body{background:#1e1e24}.n{color:#c9cbd6}' : '';
  const html = `<style>${CSS}body{padding:14px 20px 0}${theme}</style><div class="row">${cs.map((c) => `<div class="t"><img width="${tile}" src="file://${TMP}/tiles/${sp}-${c.id}-${t}.png"><div class="n"><i class="sw" style="background:${c.body}"></i>${c.name || c.id}</div></div>`).join('')}</div>`;
  const out = path.join(OUT, 'colours', `${sp}-colours-${t}.png`);
  note(out, await composeHtml(html, w, h, out)); // before closing the shot: the last window closing quits the app
  await s.close();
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
// ---- stress relief --------------------------------------------------------------------------
const bodyPt = (s) => ({ x: s.snap.x, y: s.snap.y - s.snap.height * 0.45 });
groups.relief = async (filter) => {
  const R = {
    squish: ['cat', 4200, async (s) => {
      s.onGesture = (g) => { if (g.type === 'squishStart') s.pet({ anim: 'squish', mode: 'trick' }); if (g.type === 'squishEnd') { s.pet({ anim: 'happy', mode: 'trick' }); setTimeout(() => s.pet({ anim: 'idle', mode: 'idle' }), 1100); } };
      await sleep(400); const p = bodyPt(s);
      s.mouse('mouseMove', p.x, p.y); await sleep(80); s.mouse('mouseDown', p.x, p.y); await sleep(2200); s.mouse('mouseUp', p.x, p.y); await sleep(1500); s.onGesture = null;
    }, {}],
    bonk: ['cat', 7000, async (s) => {
      s.pet({ bonkLevel: 2 }); s.trick('offended'); s.pet({ anim: 'offended', mode: 'trick' }); await sleep(2000);
      s.pet({ bonkLevel: 4 }); s.trick('dizzy'); s.pet({ anim: 'dizzy', mode: 'trick' }); await sleep(2500);
      s.pet({ bonkLevel: 5 }); s.trick('faint'); s.pet({ anim: 'faint', mode: 'trick' }); await sleep(2500);
    }, {}],
    petting: ['cat', 4200, async (s) => {
      let started = false;
      s.onGesture = (g) => { if ((g.type === 'rub' || g.type === 'pet') && !started) { started = true; s.pet({ anim: 'happy', mode: 'trick' }); s.trick('hearts'); } };
      const p = bodyPt(s); await sleep(300);
      for (let i = 0; i < 70; i++) { s.mouse('mouseMove', p.x + Math.sin(i / 2.2) * 70, p.y - 20 + Math.sin(i / 3) * 6); await sleep(40); }
      await sleep(900); s.onGesture = null; s.pet({ anim: 'idle', mode: 'idle' });
    }, {}],
    breathe: ['cat', 6000, async (s) => { s.trick('breathe'); s.pet({ anim: 'breathe', mode: 'trick' }); await sleep(6000); }, {}],
    bubblewrap: ['cat', 6200, async (s) => {
      s.trick('bubblewrap'); s.pet({ mode: 'trick', anim: 'happy' }); await sleep(1500); s.pet({ mode: 'idle', anim: 'idle' });
      const rects = await s.js(`[...document.querySelectorAll('#bubblewrap .b')].map(b=>{const r=b.getBoundingClientRect();return [r.left+r.width/2,r.top+r.height/2]})`);
      const order = [0, 9, 18, 27, 36, 5, 14, 23, 32, 1, 10, 19, 28, 37, 6, 15];
      for (const i of order) { const [x, y] = rects[i % rects.length]; await s.click(x, y, 40); await sleep(170); }
      await sleep(400);
    }, { x: 360, size: 170 }],
  };
  for (const [k, [sp, ms, fn, o]] of Object.entries(R)) if (!filter || k === filter) await clip('relief/' + k, sp, ms, fn, { fps: 12, size: o.size || 280, pre: o.x ? { x: o.x } : null, colors: 96 });
};
// ---- feeding (src/shared/food.ts: drop treat -> pet runs to it -> eat / refuse / coma) -----------
const feed = (food, mode, anim, holdMs, { coma = false } = {}) => async (s) => {
  s.fetchHandler = async (x) => {
    await sleep(200); await s.travel(Math.min(Math.max(x, 90), 400), 800, 'run', 'run');
    s.trick('consume', { consume: mode, seed: 0.5 });
    s.pet({ anim, mode: 'trick' }); await sleep(holdMs);
    if (coma) { s.pet({ anim: 'coma', mode: 'trick' }); await sleep(2200); }
  };
  s.trick('treat', { food, dropX: 330 }); s.pet({ mode: 'trick', anim: 'happy' });
  await sleep(coma ? 7600 : 5200); s.fetchHandler = null;
};
groups.feeding = async (filter) => {
  const F = {
    'favourite-treat': ['cat', 5200, feed({ id: 'fish', emoji: '\u{1F41F}' }, 'eat', 'chomp', 1500)],
    'disliked-treat': ['cat', 5200, feed({ id: 'kibble', emoji: '\u{1F9B4}' }, 'push', 'refusePush', 2200)],
    'food-coma': ['dog', 7600, feed({ id: 'bone', emoji: '\u{1F9B4}' }, 'eat', 'chomp', 1400, { coma: true })],
  };
  for (const [k, [sp, ms, fn]] of Object.entries(F)) if (!filter || k === filter) await clip('feeding/' + k, sp, ms, fn, { fps: 12, size: 160, pre: { x: 110 }, colors: 96 });
};
// ---- chat (PERCH_FAKE_BRAIN reply text from src/main/brain/index.ts FAKE_SAY; theme = config.darkTheme, the same switch PERCH_THEME drives) ----
const FAKE_REPLY = 'I heard you. Mostly. Say it again with snacks?';
groups.chat = async () => {
  const s = await new Shot({ w: 600, h: 400, species: 'cat', size: 190, floor: 8, dark: false, bg: '#f5f5f7' }).open();
  s.pet({ y: 330 });
  s.onChat = () => s.say({ thinking: true });
  for (const dark of [false, true]) {
    const t = dark ? 'dark' : 'light';
    if (dark) { s.o.dark = true; s.setConfig({ darkTheme: true }); await s.css('#1e1e24'); s.send('overlay:chat-open'); s.send('overlay:clear-effects'); s.pet({ anim: 'idle', mode: 'idle' }); }
    await sleep(700);
    s.send('overlay:chat-open'); await sleep(800);
    await s.still(path.join(OUT, 'chat', `compose-${t}.png`));
    // forced state: the real field with the .listening class (the real thing needs the mic + a Whisper download)
    await s.js(`document.getElementById('chat-form').classList.add('listening');document.getElementById('chat-form').classList.remove('empty');true`);
    await sleep(400); await s.still(path.join(OUT, 'chat', `listening-${t}.png`));
    await s.js(`document.getElementById('chat-form').classList.remove('listening');true`);
    await s.js(`(()=>{const i=document.getElementById('chat-input');i.focus();i.value='finally fixed the bug!!';i.dispatchEvent(new Event('input',{bubbles:true}));document.getElementById('chat-form').requestSubmit();return true})()`);
    await sleep(900); await s.still(path.join(OUT, 'chat', `typing-${t}.png`));
    s.say({ text: FAKE_REPLY, emoji: ['\u2728'], action: 'wave', mood: 'silly' }); s.pet({ anim: 'happy', mode: 'trick' });
    await sleep(1100); await s.still(path.join(OUT, 'chat', `reply-${t}.png`));
  }
  console.log('  sent:', s.sent);
  await s.close();
  for (const f of fs.readdirSync(path.join(OUT, 'chat'))) note(path.join(OUT, 'chat', f), fs.statSync(path.join(OUT, 'chat', f)).size);
};
// ---- agents + privacy: no test hooks exist (onAgentEvent returns early in demo mode), so the harness plays main and
// sends the REAL lines (src/shared/species/extra-lines.ts agentQuiet / src/shared/watch/lines-data.ts micOn) ----
groups.agents = async () => {
  const s = await new Shot({ w: 520, h: 400, species: 'cat', size: 230, floor: 40, bg: '#f5f5f7' }).open();
  s.pet({ y: 400 - 40 }); await sleep(500);
  s.say({ text: "Claude went quiet. It's waiting for you. I was waiting first.", emoji: ['\u{1F440}'], action: 'sit', mood: 'proud' });
  s.pet({ anim: 'think', mode: 'trick' });
  await sleep(750); const f1 = path.join(OUT, 'agents', 'claude-waiting.png'); await s.still(f1); note(f1, fs.statSync(f1).size);
  s.send('overlay:clear-effects'); s.pet({ anim: 'idle', mode: 'idle' }); await sleep(800);
  await s.setPet('dog'); s.pet({ recording: true }); s.say({ text: '\u{1F3A4} Zoom is on your mic. I heard nothing. I hear everything.', action: 'listen', mood: 'calm' }); s.pet({ anim: 'listen', mode: 'trick' });
  await sleep(900); const f2 = path.join(OUT, 'privacy', 'mic-on.png'); await s.still(f2); note(f2, fs.statSync(f2).size);
  s.send('overlay:clear-effects'); s.pet({ anim: 'idle', mode: 'idle' }); await s.setPet('cat'); await sleep(900);
  const f3 = path.join(OUT, 'privacy', 'recording-dot.png'); await s.still(f3);
  require('node:child_process').execFileSync('ffmpeg', ['-y', '-v', 'error', '-i', f3, '-vf', 'crop=560:560:290:130', f3 + '.tmp.png']); fs.renameSync(f3 + '.tmp.png', f3); note(f3, fs.statSync(f3).size);
  await s.close();
};
// A stand-in Home state (src/main/menu/state.ts buildHomeState) for the Den's Home pane: a mid-afternoon day.
const homeState = () => ({
  menu: {
    platform: 'darwin', name: 'Mochi', species: 'cat', portraitUrl: 'perch-pet://portrait/cat.png',
    status: { title: 'Mochi is watching Claude Code 👀', caption: 'In ~/Project/perch', chip: '🔊 60%', tone: 'busy' }, ring: 0.72,
    sections: ['play', 'pet', 'sound', 'agents'], paused: false,
    play: { favourite: { id: 'fish', emoji: '🐟', name: 'Fish' }, foods: [], tricks: [] }, pets: [], colors: [],
    sound: { on: true, volume: 0.6, shy: true, shyAvailable: true, quietUntil: null, quietLabel: 'Not quiet' },
    replies: { on: false, provider: 'Auto · built-in lines' }, agents: { enabled: true, rows: [], more: 0 }, privacy: { alerts: true, mic: false, camera: false, note: '', keepwatch: false },
    // CAPTURE_SUPPORT_CARD=1: the one milestone thank-you card (src/shared/support.ts) on Home
    ...(process.env.CAPTURE_SUPPORT_CARD ? { support: { milestone: 'days30', title: 'Mochi and you: 30 days together 🐾', body: 'Perch is free and made by one person. If it has made your days a little nicer, you can say thanks.' } } : {}),
  },
  needs: { energy: 0.72, affection: 0.55, curiosity: 0.38 },
  stats: { day: '2026-12-01', taps: 23, treats: 3, tricks: 7, breaths: 2, agentMs: 47 * 60_000 },
  recent: ['Claude went quiet. It\'s waiting for you. I was waiting first.', 'Fish. My favourite. You remembered.', 'I could nap. I could also not nap. Napping.'],
});
// ---- the Den (formerly the Settings window): the real renderer, fed by a stand-in for src/main/ipc.ts snapshotFor() ----
groups.settings = async (filter) => {
  // The real settings renderer (sidebar + panes), fed by a stand-in for src/main/ipc.ts snapshotFor(). Every pane in
  // light and dark at the default window size goes to docs/screenshots/app; the minimum size (720x480) set goes to
  // /tmp/perch-capture/settings-min for checking that nothing is cut off. Filter: a pane id, or "min" for the small set only.
  const { BrowserWindow, ipcMain, nativeTheme } = require('./lib.cjs');
  const PANES = ['home', 'pet', 'tricks', 'relief', 'feeding', 'chat', 'brain', 'agents', 'privacy', 'sounds', 'behaviour', 'menubar', 'support', 'about'];
  const ids = ['cat', 'dog', 'retriever', 'doodle', 'dragon', 'duck', 'penguin', 'frog', 'slime', 'bunny', 'hamster', 'guineapig', 'kangaroo', 'lyrebird', 'cockatoo', 'pixel-cat'];
  const snapshot = () => ({
    settings: { ...data.settings, petId: 'cat' },
    packs: ids.filter((id) => data.manifests[id]).map((id) => ({
      manifest: data.manifests[id], sheetUrl: data.manifests[id].sheet ? `perch-pet://${id}/${encodeURIComponent(data.manifests[id].sheet)}` : '', modelUrl: '', builtIn: true,
      portraitUrl: fs.existsSync(path.resolve(__dirname, '..', '..', 'docs', 'screenshots', 'pets', `${id}.png`)) ? `perch-pet://portrait/${id}.png` : '',
    })),
    tricks: data.tricks.filter((t) => !t.hidden).map((t) => ({ id: t.id, name: t.name, description: t.description || t.name })),
    platform: 'darwin', version: '0.1.0', userPetsDir: '~/Library/Application Support/Perch/pets', launchAtLoginSupported: true,
    // no AI CLIs are probed here: the screenshot shows the built-in lines only
    brains: [{ id: 'local', name: 'Built-in lines', available: true, detail: 'bundled' }],
    pane: 'home',
  });
  ipcMain.handle('den:home', homeState);
  ipcMain.handle('settings:get', snapshot);
  ipcMain.handle('settings:set', snapshot);
  const sizes = filter === 'min' ? [[720, 480]] : [[860, 600], [720, 480]];
  const panes = PANES.includes(filter) ? [filter] : PANES;
  for (const [W, H] of sizes) {
    const scale = W === 860 ? 2 : 1;
    const win = new BrowserWindow({ width: W * scale, height: H * scale, useContentSize: true, show: false, webPreferences: { offscreen: true, preload: path.join(__dirname, 'settings-preload.cjs'), contextIsolation: true, sandbox: true, backgroundThrottling: false } });
    let latest = null; win.webContents.on('paint', (_e, _d, img) => { latest = img; }); win.webContents.setFrameRate(10);
    win.webContents.on('console-message', (e) => { const l = e.level ?? 0; if (l === 'error' || l >= 3) console.log('[settings page]', (e.message || '').slice(0, 200)); });
    for (let i = 0; ; i++) { try { await win.loadFile(path.join(TMP, 'renderer', 'settings', 'index.html')); break; } catch (e) { if (i >= 3) throw e; await sleep(500); } }
    win.webContents.setZoomFactor(scale);
    await sleep(1200);
    for (const t of ['light', 'dark']) {
      nativeTheme.themeSource = t; // this app only, same as PERCH_THEME; never the OS
      for (const p of panes) {
        await win.webContents.executeJavaScript(`window.__perchShowPane(${JSON.stringify(p)}); true`);
        await sleep(p === 'pet' || p === 'home' ? 1600 : 500);
        const dir = W === 860 ? path.join(OUT, 'app') : path.join(TMP, 'settings-min');
        const f = path.join(dir, `den-${p}-${t}${W === 860 ? '' : `-${W}x${H}`}.png`);
        fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(f, latest.toPNG()); note(f, fs.statSync(f).size);
      }
    }
    win.destroy();
  }
};
// ---- custom colours (src/shared/pet-palette.ts): the real overlay renderer painting a { custom } colour ----
const CUSTOM = [
  ['cat-blue', 'cat', { body: '#4f8fbf' }],
  ['dragon-midnight', 'dragon', { body: '#1f2a44', markings: '#7b5cff' }],
  ['bunny-pastel', 'bunny', { body: '#f7c6d9' }],
];
groups.custom = async (filter) => {
  // one theme per process (re-opening a Shot in one long process is flaky): run.sh custom light / custom dark
  for (const dark of filter === 'dark' ? [true] : [false]) {
    const t = dark ? 'dark' : 'light';
    const s = await new Shot({ w: 400, h: 400, species: 'cat', size: 460, floor: 400 / 2 - 0.54 * 460, dark, bg: dark ? '#1e1e24' : '#f5f5f7' }).open();
    for (const [name, sp, custom] of CUSTOM) {
      fit(s, sp, 400, 460); await s.setPet(sp, { custom }); await settle(s, 400);
      const f = path.join(OUT, 'pets', `custom-${name}-${t}.png`);
      await s.still(f); note(f, fs.statSync(f).size);
    }
    await s.close();
  }
};
// ---- the Den's Pet pane with the custom colour picker open ----
groups.denColour = async () => {
  const { BrowserWindow, ipcMain, nativeTheme } = require('./lib.cjs');
  const ids = ['cat', 'dog', 'retriever', 'doodle', 'dragon', 'duck', 'penguin', 'frog', 'slime', 'bunny', 'hamster', 'guineapig', 'kangaroo', 'lyrebird', 'cockatoo'];
  const snapshot = () => ({
    settings: { ...data.settings, petId: 'cat', petColors: { cat: { custom: { body: '#4f8fbf' } } }, savedColors: { cat: [{ body: '#4f8fbf' }, { body: '#b48be0' }, { body: '#2b2d36', eyes: '#f2c14e' }] } },
    packs: ids.map((id) => ({ manifest: data.manifests[id], sheetUrl: '', modelUrl: '', builtIn: true, portraitUrl: `perch-pet://portrait/${id}.png` })),
    tricks: [], platform: 'darwin', version: '0.1.0', userPetsDir: '~/Library/Application Support/Perch/pets', launchAtLoginSupported: true,
    brains: [{ id: 'local', name: 'Built-in lines', available: true, detail: 'bundled' }], pane: 'pet',
  });
  ipcMain.handle('settings:get', snapshot);
  ipcMain.handle('settings:set', snapshot);
  ipcMain.handle('den:home', homeState);
  const win = new BrowserWindow({ width: 1720, height: 1200, useContentSize: true, show: false, webPreferences: { offscreen: true, preload: path.join(__dirname, 'settings-preload.cjs'), contextIsolation: true, sandbox: true, backgroundThrottling: false } });
  let latest = null; win.webContents.on('paint', (_e, _d, img) => { latest = img; }); win.webContents.setFrameRate(10);
  await win.loadFile(path.join(TMP, 'renderer', 'settings', 'index.html'));
  win.webContents.setZoomFactor(2);
  await sleep(1200);
  for (const t of ['light', 'dark']) {
    nativeTheme.themeSource = t;
    await win.webContents.executeJavaScript(`window.__perchShowPane('pet'); true`);
    await sleep(1600);
    await win.webContents.executeJavaScript(`(() => { const add = document.querySelector('#colors .add-dot'); if (document.getElementById('customColor').hidden) add.click(); const adv = document.querySelector('#customColor .cp-adv'); if (adv && adv.getAttribute('aria-expanded') !== 'true') adv.click(); return true })()`);
    await sleep(900);
    const f = path.join(OUT, 'app', `den-pet-colour-${t}.png`);
    fs.writeFileSync(f, latest.toPNG()); note(f, fs.statSync(f).size);
  }
  win.destroy();
};
// ---- hero banner: each pet recorded alone on a transparent window, then composited over a desk with ffmpeg ----
groups.hero = async () => {
  const { composeHtml } = require('./lib.cjs');
  const { execFileSync } = require('node:child_process');
  const PW = 240, FPS = 15, MS = 3600;
  const cast = [['cat', 'knead'], ['duck', 'flap'], ['dog', 'tailchase'], ['slime', 'hop'], ['hamster', 'run'], ['dragon', 'puff'], ['penguin', 'flap']];
  const s = process.env.HERO_REUSE ? null : await new Shot({ w: PW, h: PW, species: 'cat', size: PW, floor: 0, bg: 'none' }).open();
  for (const [sp, anim] of s ? cast : []) {
    await s.setPet(sp); s.pet({ anim: 'idle', mode: 'idle', x: PW / 2, y: PW }); s.mouse('mouseMove', PW / 2, PW * 0.4); await sleep(700);
    s.pet({ anim, mode: 'trick' });
    await s.record(path.join(TMP, 'frames', 'hero-' + sp), MS, FPS, () => sleep(MS));
    console.log('  recorded', sp, anim);
  }
  if (s) await s.close();
  // desk background (static, rendered with the same HTML renderer used for the sheets)
  const W = 1000, H = 300, SC = 190;
  const bg = path.join(TMP, 'hero-bg.png');
  await composeHtml(`<style>html,body{margin:0}body{width:${W}px;height:${H}px;background:linear-gradient(#e8edf5 0,#eef1f7 62%,#d2b085 62%,#bd9467 100%);position:relative;overflow:hidden}
  .edge{position:absolute;left:0;right:0;top:61.5%;height:6px;background:rgba(255,255,255,.55)}
  .lamp{position:absolute;right:40px;top:30px;width:90px;height:90px;border-radius:50%;background:radial-gradient(#fff7d6,rgba(255,247,214,0) 70%)}</style><div class="edge"></div><div class="lamp"></div>`, W, H, bg);
  const n = Math.min(...cast.map(([sp]) => fs.readdirSync(path.join(TMP, 'frames', 'hero-' + sp)).length));
  const gap = (W - 40) / cast.length; const inputs = ['-loop', '1', '-framerate', String(FPS), '-i', bg];
  let fc = `[0:v]scale=${W}:${H}[bg];`; let last = 'bg';
  cast.forEach(([sp], i) => {
    inputs.push('-framerate', String(FPS), '-i', path.join(TMP, 'frames', 'hero-' + sp, '%04d.png'));
    const x = Math.round(20 + gap * i + gap / 2 - SC / 2); const y = 215 - Math.round(SC * 0.73); // shadow line at 0.73 of the frame sits on the desk
    fc += `[${i + 1}:v]format=rgba,scale=${SC}:-1[p${i}];[${last}][p${i}]overlay=${x}:${y}:shortest=1[o${i}];`; last = `o${i}`;
  });
  fc += `[${last}]scale=640:-1:flags=lanczos,trim=end_frame=${n},split[a][b];[a]palettegen=stats_mode=diff:max_colors=160[pal];[b][pal]paletteuse=dither=bayer:bayer_scale=5:diff_mode=rectangle`;
  const out = path.join(OUT, 'hero.gif');
  execFileSync('ffmpeg', ['-y', '-v', 'error', ...inputs, '-filter_complex', fc, '-loop', '0', out]);
  note(out, fs.statSync(out).size);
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
