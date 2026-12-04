#!/usr/bin/env node
// Perch perf driver (macOS). Launches the built app (a frozen copy, see run.sh) with its own --user-data-dir under
// /tmp, seeds settings for one state, drives it through scripts/perf/hook.cjs, samples every process of the app tree
// once a second, and writes one JSON per run. Never changes OS settings, never uses sudo, kills what it starts.
//
//   node scripts/perf/driver.mjs state <name> <run#> [--secs 60] [--settle 15] [--instrument] [--profile] [--nohook]
//   node scripts/perf/driver.mjs startup <cold|warm> <run#>
//   node scripts/perf/driver.mjs input <run#>
//   node scripts/perf/driver.mjs soak [--mins 30]
//   node scripts/perf/driver.mjs swap [--rounds 6]  (pet swaps + a companion added / removed: GL objects, heap, RSS)
//   node scripts/perf/driver.mjs baseline           (WindowServer with Perch off)
//
// --instrument adds frame counters, estimated presents/s, per-frame work time and main -> overlay IPC per channel;
// --profile adds a V8 CPU profile and an allocation-sampling profile of the overlay.
// Env: PERF_APP (app dir, default /tmp/perch-perf/app), PERF_OUT (default perf/data/runs), PERF_PORT (control port,
// default random), PERF_UD_ROOT (profile dirs, default /tmp/perch-perf)
import { spawn, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, '..', '..');
const APP = process.env.PERF_APP || '/tmp/perch-perf/app';
const OUT = process.env.PERF_OUT || path.join(REPO, 'perf', 'data', 'runs');
const ELECTRON = path.join(REPO, 'node_modules', 'electron', 'dist', 'Electron.app', 'Contents', 'MacOS', 'Electron');
const HOOK = path.join(HERE, 'hook.cjs');
// profiles live here (PERF_UD_ROOT=/tmp/<name>-prof lets `pkill -f <name>-prof` clean up after a crash)
const UD_ROOT = process.env.PERF_UD_ROOT || '/tmp/perch-perf';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const args = process.argv.slice(2);
const flag = (n) => args.includes(n);
const opt = (n, d) => {
  const i = args.indexOf(n);
  return i >= 0 ? args[i + 1] : d;
};

// ---------------------------------------------------------------- settings seeds
const today = new Date().toLocaleDateString('en-CA');
const hhmm = (d) => `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
const BASE = {
  version: 5, petId: 'cat', tapDoes: 'random', disabledTricks: [], size: 1, speed: 'normal', walkAround: true, sleepWhenIdle: true,
  chaseCursor: true, speechBubbles: true, idleToSleepMinutes: 5, quips: [], paused: false, launchAtLogin: false, showOverFullscreen: true,
  petColors: {}, quality: 'high', sounds: false, soundsTouched: true, stretchReminders: false, stretchIntervalMinutes: 45, smartReplies: false,
  brainProvider: 'auto', brainModels: {}, brainMaxPerHour: 30, brainConsentShown: false, voiceMode: 'off', micEnabled: false,
  micShortcut: 'Control+Alt+Space', whisperModel: 'onnx-community/whisper-tiny.en', dndUntil: null,
  quietHours: { enabled: true, start: '22:00', end: '08:00' }, reducedMotion: 'off', gentleMode: false, mischief: false, kidMode: true,
  petNames: {}, conversationMode: true, agentsEnabled: true, agentsCelebrate: true, agentsNotify: false,
  watch: {
    privacy: true, shyInMeetings: true, recordingLight: true, systemNotifications: false, btwFrequency: 'normal',
    btw: { battery: true, longSession: true, agentRecap: true, security: true, facts: true, timeOfDay: false },
    workdayStart: '09:00', workdayEnd: '17:30', keepwatchTipShown: true, lastSecurityNudgeAt: 0,
  },
  chatOpensWith: 'keyboard',
};
// Pet states run with the pollers OFF (this Mac runs many agent CLIs; their reactions would pollute the pet numbers).
// The pollers are measured as their own state; "as shipped" = state + poller delta (see REPORT.md).
const AWAKE = { quietHours: { enabled: false, start: '22:00', end: '08:00' }, sleepWhenIdle: false, chaseCursor: false, walkAround: false };
const QUIET = (o = {}) => ({ agentsEnabled: false, watch: { ...BASE.watch, privacy: false, btw: { ...BASE.watch.btw, agentRecap: false, security: false, battery: false } }, ...o });
const TWO = {
  maxPets: 2,
  social: { enabled: false, banter: false, roughPlay: true },
  pets: [
    { id: 'p_000000', species: 'cat', color: null, name: '', size: null, position: { x: 500, y: 2000, displayId: 0 }, addedAt: 0 },
    { id: 'p_perf02', species: 'dog', color: null, name: 'Biscuit', size: null, position: { x: 1100, y: 2000, displayId: 0 }, addedAt: 1 },
  ],
};
const STATES = {
  asleep: { settings: QUIET({ quietHours: { enabled: true, start: hhmm(new Date(Date.now() - 3600e3)), end: hhmm(new Date(Date.now() + 3 * 3600e3)) } }), expect: (s) => s.mode === 'sleep' && s.visible },
  idle: { settings: QUIET(AWAKE), expect: (s) => s.mode !== 'sleep' && s.visible && !s.paused },
  walking: { settings: QUIET({ ...AWAKE, walkAround: true }), env: { PERCH_DEBUG_WALK: '1' }, expect: (s) => s.visible },
  effects: { settings: QUIET(AWAKE), every: 4000, act: (i) => `perf.pc.startTrick(${JSON.stringify(i % 2 ? 'fireworks' : 'confetti')})`, expect: (s) => s.visible },
  chat: { settings: QUIET(AWAKE), every: 6000, act: () => `perf.pc.say({ text: 'I counted every pixel on this screen and they are all lovely. Shall we take a break soon?' })`, expect: (s) => s.visible },
  paused: { settings: QUIET({ ...AWAKE, paused: true }), expect: (s) => s.paused },
  hidden: { settings: QUIET(AWAKE), once: `perf.pc.hideShy('camera')`, expect: (s) => !s.visible },
  dnd: { settings: QUIET({ ...AWAKE, walkAround: true, dndUntil: Date.now() + 6 * 3600e3 }), expect: (s) => s.visible && s.mode !== 'sleep' },
  smart: { settings: QUIET({ ...AWAKE, smartReplies: true, brainConsentShown: true }), expect: (s) => s.visible && s.mode !== 'sleep' },
  pollers: { settings: { ...AWAKE }, expect: (s) => s.visible && s.mode !== 'sleep' },
  // as shipped: every default (walks, chase, sleep-when-idle, pollers), quiet hours off so the clock does not decide
  defaults: { settings: { quietHours: { enabled: false, start: '22:00', end: '08:00' } }, expect: (s) => s.visible },
  // multi-pet (design/multi-pet/SPEC.md §5.4): a cat and a dog 600 px apart, at rest (social behaviours off so both
  // stay apart and still; the 1-pet states above are the baseline on the same build)
  idle2: { settings: QUIET({ ...AWAKE, ...TWO }), expect: (s) => s.mode !== 'sleep' && s.visible && !s.paused },
  // v0.1.1 pass: pair play (tag, restarted whenever it ends), the dragon's flight, the panel pinned open
  pair: { settings: QUIET({ ...AWAKE, ...TWO }), every: 3000, act: () => `const hh = perf.pc.hh; if (hh && !hh.run) hh.debugJoint('tag'); return !!(hh && hh.run);`, expect: (s) => s.visible && !s.paused },
  dragon: { settings: QUIET({ ...AWAKE, petId: 'dragon', pets: [{ id: 'p_000000', species: 'dragon', color: null, name: '', size: null, position: null, addedAt: 0 }] }), every: 5500, act: () => `perf.pc.act({ type: 'startTrick', id: 'flightAttempt', motion: 'hold', holdMs: 4000, anim: 'flap' }); return perf.pc.snapshot().anim;`, expect: (s) => s.visible && s.anim === 'flap' },
  panel: { settings: QUIET(AWAKE), env: { PERCH_SHOW_POPOVER: '1' }, expect: (s) => s.visible },
  // what-if: asleep without the 2 s mouse-forwarding re-arm in main (overlay-manager.ts)
  asleepNoRearm: { settings: QUIET({ quietHours: { enabled: true, start: hhmm(new Date(Date.now() - 3600e3)), end: hhmm(new Date(Date.now() + 3 * 3600e3)) } }), once: `const o = perf.pc.overlays; if (o.rearmTimer) { clearInterval(o.rearmTimer); o.rearmTimer = null; } return true;`, expect: (s) => s.mode === 'sleep' && s.visible },
  // what-if: asleep without v0.1.0's 20 Hz pointer rescue poll in main (overlay-manager.ts)
  asleepNoRescue: { settings: QUIET({ quietHours: { enabled: true, start: hhmm(new Date(Date.now() - 3600e3)), end: hhmm(new Date(Date.now() + 3 * 3600e3)) } }), once: `const o = perf.pc.overlays; if (o.rescueTimer) { clearInterval(o.rescueTimer); clearTimeout(o.rescueTimer); o.rescueTimer = null; } return true;`, expect: (s) => s.mode === 'sleep' && s.visible },
  asleep2: { settings: QUIET({ ...TWO, quietHours: { enabled: true, start: hhmm(new Date(Date.now() - 3600e3)), end: hhmm(new Date(Date.now() + 3 * 3600e3)) } }), expect: (s) => s.mode === 'sleep' && s.visible },
};

function seed(ud, settings) {
  fs.mkdirSync(ud, { recursive: true });
  // a pet position on display 0 means "the primary display, floor": resolved by the app (an unknown display id
  // starts the pet in the middle; so the x is applied through the primary display's id when known)
  const s = { ...BASE, ...settings };
  if (Array.isArray(s.pets)) {
    const primary = primaryDisplay();
    if (primary) s.pets = s.pets.map((p) => (p.position ? { ...p, position: { x: primary.x + p.position.x, y: primary.y + primary.height, displayId: primary.id } } : p));
  }
  fs.writeFileSync(path.join(ud, 'settings.json'), JSON.stringify(s, null, 2));
  const pet = {
    savedAt: Date.now(), needs: { tiredness: 0.2, boredom: 0.3, affection: 0.2, curiosity: 0.3 }, ruffle: 0,
    memory: { history: [], lastPlayed: {}, playsToday: {}, day: today }, faintTimes: [],
    tapCount: 0, tapDay: today, lastMorningDay: today, lastWelcomeBackAt: Date.now(), cheekFill: 0, stash: 0,
  };
  const budget = { tokens: { setPiece: 1, sound: 2, bubble: 1, invite: 2, approach: 2 }, updatedAt: Date.now(), silentUntil: 0, declines: 0, invitePausedUntil: 0 };
  // one pet: the v1 shape (as an older build wrote it, the app migrates it); two: v2 with the same needs for both
  const state = Array.isArray(settings.pets)
    ? { version: 2, savedAt: Date.now(), household: { budget }, pets: Object.fromEntries(settings.pets.map((p) => [p.id, { version: 1, ...pet, budget: null }])) }
    : { version: 1, ...pet, budget };
  fs.writeFileSync(path.join(ud, 'behaviour-state.json'), JSON.stringify(state));
}

/** The primary display's id and bounds (DIP), from system_profiler-free sources: PERF_PRIMARY env or a default. */
function primaryDisplay() {
  const v = process.env.PERF_PRIMARY; // "id,x,y,width,height" (the run prints it once from the app)
  if (!v) return null;
  const [id, x, y, width, height] = v.split(',').map(Number);
  return { id, x, y, width, height };
}

// ---------------------------------------------------------------- launch / control
let child = null;
let udCurrent = null;
let port = 0;
async function launch({ ud, env = {}, instrument = false, hook = true, extraArgs = [] }) {
  port = Number(process.env.PERF_PORT) || 39000 + Math.floor(Math.random() * 2000);
  udCurrent = ud;
  const launchEpoch = Date.now();
  const e = { ...process.env, ...env, PERF_PORT: String(port), PERF_LAUNCH_EPOCH: String(launchEpoch), ELECTRON_ENABLE_LOGGING: '' };
  delete e.ELECTRON_RUN_AS_NODE;
  if (hook) e.NODE_OPTIONS = `--require ${HOOK}`;
  if (instrument) e.PERF_INSTRUMENT = '1';
  const log = fs.openSync(path.join(ud, 'perf-stdout.log'), 'w');
  child = spawn(ELECTRON, [APP, `--user-data-dir=${ud}`, ...extraArgs], { env: e, stdio: ['ignore', log, log] });
  return { pid: child.pid, launchEpoch };
}
async function evalMain(body, timeoutMs = 5000) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const r = await fetch(`http://127.0.0.1:${port}/eval`, { method: 'POST', body, signal: ctl.signal });
    const j = await r.json();
    if (!j.ok) throw new Error(j.error);
    return j.value;
  } finally {
    clearTimeout(t);
  }
}
const OVERLAY = `electron.BrowserWindow.getAllWindows().find((w) => /overlay/i.test(w.getTitle()))`;
const evalOverlay = (js) => evalMain(`const w = ${OVERLAY}; return w ? await w.webContents.executeJavaScript(${JSON.stringify(js)}) : null;`);
async function waitReady(timeoutMs = 30000) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    try {
      const v = await evalMain(`return !!(perf.pc && (perf.marks.overlayShown || perf.marks.overlayDidFinishLoad))`, 1000); // paused starts hidden
      if (v) return true;
    } catch {
      /* not up yet */
    }
    await sleep(100);
  }
  throw new Error('app did not become ready');
}
const STATE_JS = `const s = perf.pc.snapshot(); return { mode: s.mode, anim: s.anim, visible: s.visible, paused: s.paused, suspended: perf.pc.suspended, x: Math.round(s.x), y: Math.round(s.y), w: s.width, h: s.height };`;

function killAll() {
  if (child && child.exitCode === null) {
    try {
      child.kill('SIGTERM');
    } catch {
      /* gone */
    }
  }
  return new Promise((res) => {
    const done = () => {
      if (udCurrent) {
        try {
          execFileSync('pkill', ['-9', '-f', `user-data-dir=${udCurrent}`]);
        } catch {
          /* none left */
        }
      }
      res();
    };
    if (!child || child.exitCode !== null) return done();
    const t = setTimeout(done, 4000);
    child.once('exit', () => {
      clearTimeout(t);
      setTimeout(done, 300);
    });
  });
}
process.on('SIGINT', async () => {
  await killAll();
  process.exit(130);
});

// ---------------------------------------------------------------- process sampling
function cpuSecs(t) {
  // ps TIME: [[dd-]hh:]mm:ss.cc
  const p = t.split(':').map(Number);
  return p.reduce((a, b) => a * 60 + b, 0);
}
function psAll() {
  const out = execFileSync('ps', ['-axo', 'pid=,ppid=,time=,%cpu=,rss=,command='], { encoding: 'utf8', maxBuffer: 32 << 20 });
  const rows = [];
  for (const line of out.split('\n')) {
    const m = /^\s*(\d+)\s+(\d+)\s+(\S+)\s+([\d.]+)\s+(\d+)\s+(.*)$/.exec(line);
    if (m) rows.push({ pid: +m[1], ppid: +m[2], cpu: cpuSecs(m[3]), pcpu: +m[4], rss: +m[5], cmd: m[6] });
  }
  return rows;
}
function kindOf(cmd) {
  const t = /--type=([\w-]+)/.exec(cmd)?.[1];
  if (!t) return /chrome_crashpad_handler/.test(cmd) ? 'crashpad' : /Electron\.app\/Contents\/MacOS\/Electron/.test(cmd) ? 'main' : 'child:' + path.basename(cmd.split(' ')[0]);
  if (t === 'utility') return 'utility:' + (/--utility-sub-type=([\w.]+)/.exec(cmd)?.[1] ?? '?').replace(/\.mojom\.\w+$/, '').replace(/^.*\./, '');
  if (t === 'renderer') return 'renderer';
  if (t === 'gpu-process') return 'gpu';
  return t;
}
function tree(rows, root) {
  const kids = new Map();
  for (const r of rows) (kids.get(r.ppid) ?? kids.set(r.ppid, []).get(r.ppid)).push(r);
  const out = [];
  const st = [root];
  while (st.length) {
    const p = st.pop();
    const me = rows.find((r) => r.pid === p);
    if (me) out.push(me);
    for (const k of kids.get(p) ?? []) st.push(k.pid);
  }
  return out;
}
/** Every second: cputime per app process (exact CPU% from deltas), %cpu, rss; plus top's CPU / idle wakeups / POWER. */
async function sample(mainPid, secs) {
  const ws = psAll().find((r) => /\/WindowServer\b/.test(r.cmd) || r.cmd.endsWith('WindowServer -daemon'));
  const first = tree(psAll(), mainPid).filter((r) => !r.kind?.startsWith('child'));
  const pids = first.filter((r) => !kindOf(r.cmd).startsWith('child')).map((r) => r.pid);
  const topPids = [...pids, ...(ws ? [ws.pid] : [])];
  const topArgs = ['-l', String(secs + 2), '-s', '1', '-stats', 'pid,cpu,idlew,power,command'];
  for (const p of topPids) topArgs.push('-pid', String(p));
  let topOut = '';
  const top = spawn('top', topArgs);
  top.stdout.on('data', (d) => (topOut += d));
  const per = []; // per second: { t, byKind: {kind: cpu%}, rss: {kind: kB}, total }
  let prev = null;
  const t0 = Date.now();
  for (let i = 0; i <= secs; i++) {
    const at = t0 + i * 1000;
    await sleep(Math.max(0, at - Date.now()));
    const rows = psAll();
    const app = tree(rows, mainPid);
    const now = Date.now();
    const cur = { at: now, procs: new Map(app.map((r) => [r.pid, r])), ws: ws ? rows.find((r) => r.pid === ws.pid) : null };
    if (prev) {
      const dt = (now - prev.at) / 1000;
      const byKind = {};
      const pcpu = {};
      const rss = {};
      let total = 0;
      let children = 0;
      for (const [pid, r] of cur.procs) {
        const k = kindOf(r.cmd);
        if (k.startsWith('child:')) {
          children++;
          continue;
        }
        const before = prev.procs.get(pid);
        const c = before ? Math.max(0, ((r.cpu - before.cpu) / dt) * 100) : 0;
        byKind[k] = +((byKind[k] ?? 0) + c).toFixed(2);
        pcpu[k] = +((pcpu[k] ?? 0) + r.pcpu).toFixed(1);
        rss[k] = (rss[k] ?? 0) + r.rss;
        total += c;
      }
      const wsCpu = cur.ws && prev.ws ? +(((cur.ws.cpu - prev.ws.cpu) / dt) * 100).toFixed(2) : null;
      per.push({ t: +((now - t0) / 1000).toFixed(1), total: +total.toFixed(2), byKind, pcpu, rss, ws: wsCpu, liveChildren: children });
    }
    prev = cur;
  }
  await new Promise((r) => (top.exitCode !== null ? r() : top.once('exit', r)));
  const topRows = parseTop(topOut, new Set(pids), ws?.pid);
  const first0 = first[0] ? Object.fromEntries(first.map((r) => [r.pid, kindOf(r.cmd)])) : {};
  return { per, top: topRows, procs: first0, wsPid: ws?.pid ?? null };
}
function parseTop(out, appPids, wsPid) {
  // one block per sample; the first block has no CPU deltas, so drop it. IDLEW is cumulative ("1234+"): diff it per pid.
  const blocks = out.split(/\n(?=Processes:)/).slice(1);
  const rows = [];
  const lastW = new Map();
  blocks.forEach((b, bi) => {
    let cpu = 0;
    let idlew = 0;
    let power = 0;
    let ws = null;
    let seen = false;
    for (const line of b.split('\n')) {
      const m = /^\s*(\d+)\s+([\d.]+)\s+(\d+)\+?\s+([\d.]+)\s/.exec(line);
      if (!m) continue;
      const pid = +m[1];
      const w = +m[3];
      const dw = lastW.has(pid) ? Math.max(0, w - lastW.get(pid)) : 0;
      lastW.set(pid, w);
      if (pid === wsPid) ws = { cpu: +m[2], power: +m[4], idlew: dw };
      if (!appPids.has(pid)) continue;
      seen = true;
      cpu += +m[2];
      idlew += dw;
      power += +m[4];
    }
    if (seen && bi > 0) rows.push({ cpu: +cpu.toFixed(2), idlew, power: +power.toFixed(2), ws });
  });
  return rows;
}

const stats = (xs) => {
  const s = xs.filter((x) => typeof x === 'number' && Number.isFinite(x)).sort((a, b) => a - b);
  if (!s.length) return { mean: null, median: null, p95: null, max: null, n: 0 };
  const q = (p) => s[Math.min(s.length - 1, Math.floor(p * s.length))];
  return { mean: +(s.reduce((a, b) => a + b, 0) / s.length).toFixed(3), median: q(0.5), p95: q(0.95), max: s[s.length - 1], n: s.length };
};
function summarise(smp) {
  const kinds = new Set(smp.per.flatMap((p) => Object.keys(p.byKind)));
  const byKind = {};
  for (const k of kinds) byKind[k] = stats(smp.per.map((p) => p.byKind[k] ?? 0));
  const rssEnd = smp.per.at(-1)?.rss ?? {};
  return {
    cpuTotal: stats(smp.per.map((p) => p.total)),
    byKind,
    psPcpuMeanByKind: Object.fromEntries([...kinds].map((k) => [k, stats(smp.per.map((p) => p.pcpu[k] ?? 0)).mean])),
    top: { cpu: stats(smp.top.map((r) => r.cpu)), idleWakeups: stats(smp.top.map((r) => r.idlew)), power: stats(smp.top.map((r) => r.power)), wsCpu: stats(smp.top.map((r) => r.ws?.cpu)) },
    windowServerCpu: stats(smp.per.map((p) => p.ws)),
    rssMB: Object.fromEntries(Object.entries(rssEnd).map(([k, v]) => [k, +(v / 1024).toFixed(1)])),
    rssTotalMB: +(Object.values(rssEnd).reduce((a, b) => a + b, 0) / 1024).toFixed(1),
  };
}
function rev() {
  try {
    return execFileSync('git', ['-C', REPO, 'rev-parse', '--short', 'HEAD'], { encoding: 'utf8' }).trim();
  } catch {
    return null;
  }
}
function write(name, obj) {
  fs.mkdirSync(OUT, { recursive: true });
  const f = path.join(OUT, name + '.json');
  fs.writeFileSync(f, JSON.stringify({ rev: rev(), appBuild: fs.existsSync(path.join(APP, 'BUILD')) ? fs.readFileSync(path.join(APP, 'BUILD'), 'utf8').trim() : null, at: new Date().toISOString(), ...obj }));
  console.log('wrote', path.relative(REPO, f));
}

// ---------------------------------------------------------------- modes
async function runState(name, run) {
  const st = STATES[name];
  if (!st) throw new Error('unknown state ' + name);
  const secs = Number(opt('--secs', 60));
  const settle = Number(opt('--settle', 15));
  const instrument = flag('--instrument');
  const hook = !flag('--nohook');
  const ud = `${UD_ROOT}/ud-${name}-${run}-${process.pid}`;
  fs.rmSync(ud, { recursive: true, force: true });
  seed(ud, st.settings);
  const env = { PERCH_FAKE_BRAIN: '1', ...(st.env ?? {}) };
  const { pid } = await launch({ ud, env, instrument, hook });
  const states = [];
  let drift = 0;
  let timer = null;
  let result;
  try {
    if (hook) {
      await waitReady();
      if (st.once) await evalMain(st.once);
      // what-if experiments: extra CSS in the overlay (e.g. --css '#zzz span{animation:none}') without touching src/
      if (opt('--css')) await evalOverlay(`document.head.insertAdjacentHTML('beforeend', ${JSON.stringify('<style>' + opt('--css') + '</style>')}); true`);
      await sleep(settle * 1000);
      if (st.once) await evalMain(st.once); // the shy hide waits 0 s here, but re-assert after settle anyway
      if (instrument) await evalMain(`const w = ${OVERLAY}; await w.webContents.executeJavaScript('window.__perfR && window.__perfR.reset()'); perf.timers.created = 0; perf.timers.byKey = {}; perf.ipc = {}; return true;`);
    } else {
      await sleep((settle + 6) * 1000);
    }
    const spawns0 = hook ? await evalMain(`return JSON.parse(JSON.stringify(perf.spawns))`) : null;
    const where0 = hook ? await whereIs() : null;
    let i = 0;
    if (hook) {
      const tick = async () => {
        try {
          if (st.act) await evalMain(st.act(i++));
        } catch (err) {
          console.warn('act failed', err.message);
        }
      };
      if (st.act) {
        await tick();
        timer = setInterval(tick, st.every);
      }
    }
    const checker = hook
      ? setInterval(async () => {
          try {
            const s = await evalMain(STATE_JS, 2000);
            states.push(s);
            if (!st.expect(s)) drift++;
          } catch {
            /* ignore */
          }
        }, 5000)
      : null;
    // --profile: a V8 CPU profile and an allocation-sampling profile of the overlay renderer over the window
    const profile = flag('--profile');
    if (profile) await evalMain(`const w = ${OVERLAY}; const d = w.webContents.debugger; if (!d.isAttached()) d.attach('1.3');
      await d.sendCommand('Profiler.enable'); await d.sendCommand('Profiler.setSamplingInterval', { interval: 200 }); await d.sendCommand('Profiler.start');
      await d.sendCommand('HeapProfiler.enable'); await d.sendCommand('HeapProfiler.startSampling', { samplingInterval: 4096 }); return true;`);
    const smp = await sample(pid, secs);
    let prof = null;
    if (profile) {
      prof = await evalMain(`const w = ${OVERLAY}; const d = w.webContents.debugger;
        const { profile } = await d.sendCommand('Profiler.stop'); const { profile: heap } = await d.sendCommand('HeapProfiler.stopSampling');
        const self = new Map(); const dt = profile.timeDeltas; const byId = new Map(profile.nodes.map((n) => [n.id, n]));
        const hits = new Map(); profile.samples.forEach((id, i) => hits.set(id, (hits.get(id) || 0) + (dt[i] || 0)));
        for (const [id, us] of hits) { const n = byId.get(id); const f = n.callFrame; const k = (f.functionName || '(anon)') + ' ' + f.url.replace(/^.*\//, '') + ':' + f.lineNumber; self.set(k, (self.get(k) || 0) + us); }
        const total = [...self.values()].reduce((a, b) => a + b, 0);
        const alloc = new Map(); const walk = (n) => { const f = n.callFrame; const k = (f.functionName || '(anon)') + ' ' + f.url.replace(/^.*\//, '') + ':' + f.lineNumber; alloc.set(k, (alloc.get(k) || 0) + n.selfSize); (n.children || []).forEach(walk); }; walk(heap.head);
        return { totalMs: total / 1000, selfTop: [...self].sort((a, b) => b[1] - a[1]).slice(0, 40).map(([k, v]) => [k, +(v / 1000).toFixed(1)]),
          allocTopKB: [...alloc].sort((a, b) => b[1] - a[1]).slice(0, 30).map(([k, v]) => [k, +(v / 1024).toFixed(1)]) };`, 30000);
    }
    if (timer) clearInterval(timer);
    if (checker) clearInterval(checker);
    const where1 = hook ? await whereIs() : null;
    // where Laxman's cursor sat (the rescue polls faster near a pet), cursor samples/s in main, and the power source
    const cursor = where0 && where1 ? { start: where0, end: where1, samplesPerSec: +((where1.samples - where0.samples - 1) / secs).toFixed(2) } : null;
    let renderer = null;
    let mainTimers = null;
    let spawns = null;
    if (hook) {
      const sp = await evalMain(`return perf.spawns`);
      spawns = { total: sp.total - spawns0.total, byCmd: Object.fromEntries(Object.entries(sp.byCmd).map(([k, v]) => [k, v - (spawns0.byCmd[k] ?? 0)]).filter(([, v]) => v > 0)), perMin: +(((sp.total - spawns0.total) / secs) * 60).toFixed(1) };
      if (instrument) {
        renderer = await evalOverlay('window.__perfR ? window.__perfR.snapshot() : null');
        mainTimers = await evalMain(`return { created: perf.timers.created, perSec: perf.timers.created / ${secs}, top: Object.entries(perf.timers.byKey).sort((a,b)=>b[1]-a[1]).slice(0,15), ipcPerSec: Object.fromEntries(Object.entries(perf.ipc).map(([k, v]) => [k, +(v / ${secs}).toFixed(2)])) }`);
      }
    }
    result = { mode: 'state', state: name, run, secs, settle, instrument, hook, drift, prof, power: powerSource(), cursor, statesSeen: states.slice(0, 20), spawns, renderer, mainTimers, procs: smp.procs, summary: summarise(smp), per: compact(smp.per), top: smp.top };
  } finally {
    if (timer) clearInterval(timer);
    await killAll();
  }
  result.tag = opt('--tag') ?? null;
  result.css = opt('--css') ?? null;
  write(`${name}${opt('--tag') ? '+' + opt('--tag') : ''}-${flag('--profile') ? 'prof' : instrument ? 'instr' : hook ? 'run' : 'nohook'}${run}`, result);
}
/** The cursor's distance (DIP) to the nearest pet box and the main process's cursor sample count so far. */
async function whereIs() {
  try {
    return await evalMain(`const c = electron.screen.getCursorScreenPoint(); const boxes = [perf.pc.snapshot()];
      const hh = perf.pc.hh; if (hh && hh.companions) for (const p of hh.companions.values?.() ?? []) { try { boxes.push(p.snapshot()); } catch {} }
      let d = Infinity; for (const s of boxes) { const dx = Math.max(s.x - s.width / 2 - c.x, 0, c.x - (s.x + s.width / 2)); const dy = Math.max(s.y - s.height - c.y, 0, c.y - s.y); d = Math.min(d, Math.hypot(dx, dy)); }
      return { x: c.x, y: c.y, petDistance: Math.round(d), samples: perf.cursorSamples };`, 3000);
  } catch {
    return null;
  }
}
function powerSource() {
  try {
    const b = execFileSync('pmset', ['-g', 'batt'], { encoding: 'utf8' });
    const lpm = execFileSync('pmset', ['-g'], { encoding: 'utf8' }).match(/lowpowermode\s+(\d)/);
    return `${(b.match(/'([^']+)'/) || [])[1] ?? '?'}${lpm ? (lpm[1] === '1' ? ', LPM on' : ', LPM off') : ''}`;
  } catch {
    return null;
  }
}
function compact(per) {
  return per.map((p) => [p.t, p.total, p.byKind, p.ws]);
}

async function runStartup(kind, run) {
  const ud = kind === 'cold' ? `/tmp/perch-perf/ud-startup-cold-${run}-${process.pid}` : '/tmp/perch-perf/ud-startup-warm';
  if (kind === 'cold') fs.rmSync(ud, { recursive: true, force: true });
  if (kind === 'cold' || !fs.existsSync(path.join(ud, 'settings.json'))) seed(ud, { quietHours: { enabled: false, start: '22:00', end: '08:00' } });
  // real brain detection (no PERCH_FAKE_BRAIN) and default pollers: the startup a user gets
  const { launchEpoch } = await launch({ ud, env: {}, instrument: true });
  let res;
  try {
    await waitReady(30000);
    // wait for the first pet frame (or 10 s)
    let r = null;
    for (let i = 0; i < 100; i++) {
      r = await evalOverlay('window.__perfR ? { first: window.__perfR.firstPetDrawAt, origin: performance.timeOrigin, installedWhile: window.__perfR.installedWhile } : null');
      if (r && r.first !== null) break;
      await sleep(100);
    }
    await sleep(6000); // let the 5 s event-loop window close and startup spawns finish
    const m = await evalMain(`return { marks: perf.marks, eld: perf.eld, spawns: perf.spawns.log.filter(([t]) => t < 10000), injected: perf.injected, mem: process.memoryUsage() }`);
    const resources = await evalOverlay(`performance.getEntriesByType('resource').map((e) => [e.name.replace(/^.*\\//, ''), Math.round(e.startTime), Math.round(e.duration), e.transferSize ?? 0])`);
    const paint = await evalOverlay(`performance.getEntriesByType('paint').map((e) => [e.name, e.startTime])`);
    const rel = Object.fromEntries(Object.entries(m.marks).map(([k, v]) => [k, v - launchEpoch]));
    const firstFrameMs = r && r.first !== null ? Math.round(r.origin + r.first - launchEpoch) : null;
    res = { mode: 'startup', kind, run, firstFrameMs, marks: rel, rendererOriginMs: r ? Math.round(r.origin - launchEpoch) : null, paint, eld: m.eld, startupSpawns: m.spawns, resources, injectedBeforePage: r?.installedWhile };
  } finally {
    await killAll();
  }
  write(`startup-${kind}${run}`, res);
}

async function runInput(run) {
  // idle pet, then 10 s of synthetic mouse moves across the whole overlay (through the pet), vs 10 s still
  const ud = `/tmp/perch-perf/ud-input-${run}-${process.pid}`;
  fs.rmSync(ud, { recursive: true, force: true });
  seed(ud, STATES.idle.settings);
  const { pid } = await launch({ ud, env: { PERCH_FAKE_BRAIN: '1' } });
  let res;
  try {
    await waitReady();
    await sleep(15000);
    const still = await sample(pid, 10);
    const s = await evalMain(STATE_JS);
    const bounds = await evalMain(`const w = ${OVERLAY}; return w.getBounds();`);
    // ~60 Hz sweep inside main (one timer, no CDP round trips): left↔right through the pet's middle, 1.6 s per pass
    await evalMain(`const w = ${OVERLAY}; const B = ${JSON.stringify(bounds)}; const y = ${s.y - Math.round(s.h / 2)} - B.y; let i = 0;
      perf.sweep = setInterval(() => { const k = (i++ % 200) / 100; const x = Math.round((k < 1 ? k : 2 - k) * (B.width - 1));
        w.webContents.sendInputEvent({ type: 'mouseMove', x, y: Math.max(0, y + ((i % 7) - 3)) }); }, 16); return true;`);
    const moving = await sample(pid, 10);
    await evalMain(`clearInterval(perf.sweep); return true;`);
    // control: the same 60 Hz main timer sending nothing, to subtract the harness' own cost
    await evalMain(`perf.sweep = setInterval(() => {}, 16); return true;`);
    const control = await sample(pid, 10);
    await evalMain(`clearInterval(perf.sweep); return true;`);
    res = { mode: 'input', run, pet: s, still: summarise(still), moving: summarise(moving), control: summarise(control) };
  } finally {
    await killAll();
  }
  write(`input-run${run}`, res);
}

async function runSoak() {
  const mins = Number(opt('--mins', 30));
  const ud = `/tmp/perch-perf/ud-soak-${process.pid}`;
  fs.rmSync(ud, { recursive: true, force: true });
  seed(ud, QUIET({ quietHours: { enabled: false, start: '22:00', end: '08:00' } }));
  const { pid } = await launch({ ud, env: { PERCH_DEMO: '1', PERCH_FAKE_BRAIN: '1' }, instrument: true });
  const pets = ['cat', 'dog', 'bunny', 'dragon', 'duck', 'frog', 'hamster', 'guineapig', 'penguin', 'slime'];
  const series = [];
  let switches = 0;
  let effects = 0;
  const probe = async (label) => {
    const rows = tree(psAll(), pid);
    const rss = {};
    for (const r of rows) {
      const k = kindOf(r.cmd);
      if (k.startsWith('child')) continue;
      rss[k] = +((rss[k] ?? 0) + r.rss / 1024).toFixed(1);
    }
    const heap = await evalMain(`const w = ${OVERLAY}; const d = w.webContents.debugger; if (!d.isAttached()) d.attach('1.3');
      await d.sendCommand('HeapProfiler.enable'); await d.sendCommand('HeapProfiler.collectGarbage');
      const u = await d.sendCommand('Runtime.getHeapUsage'); const m = await d.sendCommand('Performance.enable').then(() => d.sendCommand('Performance.getMetrics'));
      await d.sendCommand('HeapProfiler.disable');
      const v8 = require('v8'); v8.setFlagsFromString('--expose-gc'); const gc = require('vm').runInNewContext('gc'); gc();
      const gl = await w.webContents.executeJavaScript('window.__perfR ? window.__perfR.gl : null');
      const nodes = m.metrics.find((x) => x.name === 'Nodes')?.value; const listeners = m.metrics.find((x) => x.name === 'JSEventListeners')?.value;
      return { rendererHeapMB: +(u.usedSize / 1048576).toFixed(2), rendererNodes: nodes, rendererListeners: listeners, mainHeapMB: +(process.memoryUsage().heapUsed / 1048576).toFixed(2), gl };`, 20000);
    const total = +Object.values(rss).reduce((a, b) => a + b, 0).toFixed(1);
    series.push({ label, min: +((Date.now() - t0) / 60000).toFixed(1), switches, effects, rss, total, ...heap });
    console.log(label, total, 'MB', JSON.stringify(heap));
  };
  let t0 = Date.now();
  let res;
  try {
    await waitReady();
    await sleep(20000);
    t0 = Date.now();
    await probe('start');
    const end = t0 + mins * 60000;
    const switchEvery = (mins * 60000) / 50;
    const fxEvery = (mins * 60000) / 100;
    let nextSwitch = t0 + switchEvery;
    let nextFx = t0 + fxEvery / 2;
    let nextProbe = t0 + 60000;
    while (Date.now() < end) {
      const now = Date.now();
      if (now >= nextSwitch && switches < 50) {
        const p = pets[switches % pets.length];
        const colour = switches % 2 ? `, petColors: { cat: 'black', dog: 'corgi', slime: 'blue' }` : `, petColors: {}`;
        await evalMain(`perf.pc.store.update({ petId: '${p}'${colour} }); return true;`).catch((e) => console.warn(e.message));
        switches++;
        nextSwitch += switchEvery;
      }
      if (now >= nextFx && effects < 100) {
        const fx = ['confetti', 'fireworks', 'hearts', 'petrain', 'party'][effects % 5];
        await evalMain(`perf.pc.startTrick('${fx}'); return true;`).catch((e) => console.warn(e.message));
        effects++;
        nextFx += fxEvery;
      }
      if (now >= nextProbe) {
        await probe('t');
        nextProbe += 60000;
      }
      await sleep(250);
    }
    await sleep(8000); // let the last effect finish
    await probe('end');
    res = { mode: 'soak', mins, switches, effects, series };
  } finally {
    await killAll();
  }
  write('soak', res);
}

// Pet swaps and a companion added / removed, in rounds: live GL objects, heap and RSS after each round (leak check).
async function runSwap() {
  const rounds = Number(opt('--rounds', 6));
  const ud = `${UD_ROOT}/ud-swap-${process.pid}`;
  fs.rmSync(ud, { recursive: true, force: true });
  seed(ud, QUIET({ ...AWAKE, maxPets: 2 }));
  const { pid } = await launch({ ud, env: { PERCH_FAKE_BRAIN: '1' }, instrument: true });
  const pets = ['cat', 'dog', 'bunny', 'dragon', 'duck', 'frog', 'hamster', 'guineapig', 'penguin', 'slime'];
  const series = [];
  const probe = async (label) => {
    const rss = {};
    for (const r of tree(psAll(), pid)) {
      const k = kindOf(r.cmd);
      if (!k.startsWith('child')) rss[k] = +((rss[k] ?? 0) + r.rss / 1024).toFixed(1);
    }
    const heap = await evalMain(`const w = ${OVERLAY}; const d = w.webContents.debugger; if (!d.isAttached()) d.attach('1.3');
      await d.sendCommand('HeapProfiler.collectGarbage'); const u = await d.sendCommand('Runtime.getHeapUsage');
      const gl = await w.webContents.executeJavaScript('window.__perfR ? window.__perfR.gl : null');
      return { heapMB: +(u.usedSize / 1048576).toFixed(2), gl, canvases: await w.webContents.executeJavaScript('document.querySelectorAll("canvas").length') };`, 20000);
    const row = { label, rss, total: +Object.values(rss).reduce((a, b) => a + b, 0).toFixed(1), ...heap };
    series.push(row);
    console.log(JSON.stringify(row));
  };
  let res;
  try {
    await waitReady();
    await sleep(10000);
    await probe('start');
    for (let r = 0; r < rounds; r++) {
      for (const p of pets) {
        await evalMain(`perf.pc.store.update({ petId: '${p}' }); return true;`);
        await sleep(700);
      }
      const add = await evalMain(`const r = perf.pc.hh?.petsAction({ type: 'add', species: '${pets[(r + 1) % pets.length]}' }); return r?.added ?? null;`);
      await sleep(2500);
      if (add) await evalMain(`perf.pc.hh.petsAction({ type: 'remove', id: ${JSON.stringify(add)} }); return true;`);
      await sleep(1500);
      await evalMain(`perf.pc.store.update({ petId: 'cat' }); return true;`);
      await sleep(3000);
      await probe('round' + (r + 1));
    }
    res = { mode: 'swap', rounds, series };
  } finally {
    await killAll();
  }
  write('swap', res);
}

async function runBaseline() {
  const secs = Number(opt('--secs', 60));
  const ws = psAll().find((r) => r.cmd.includes('WindowServer'));
  const a = ws.cpu;
  const t = Date.now();
  await sleep(secs * 1000);
  const b = psAll().find((r) => r.pid === ws.pid).cpu;
  write('baseline-windowserver', { mode: 'baseline', secs, wsCpuMean: +(((b - a) / ((Date.now() - t) / 1000)) * 100).toFixed(2) });
}

const [mode, a1, a2] = args;
try {
  if (mode === 'state') await runState(a1, Number(a2 ?? 1));
  else if (mode === 'startup') await runStartup(a1, Number(a2 ?? 1));
  else if (mode === 'input') await runInput(Number(a1 ?? 1));
  else if (mode === 'soak') await runSoak();
  else if (mode === 'baseline') await runBaseline();
  else if (mode === 'swap') await runSwap();
  else {
    console.log('usage: driver.mjs state <name> <run> | startup <cold|warm> <run> | input <run> | soak | baseline');
    process.exit(2);
  }
} catch (err) {
  console.error('[driver]', err.stack || err);
  await killAll();
  process.exit(1);
}
process.exit(0);
