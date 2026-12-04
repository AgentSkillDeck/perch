// Perf harness hook for the Electron MAIN process. Loaded with NODE_OPTIONS="--require scripts/perf/hook.cjs";
// it never touches src/. What it does:
//   - captures the `electron` module and the PetController instance (wraps PetController.prototype.start)
//   - counts child-process spawns (ChildProcess.prototype.spawn sees execFile/spawn/exec alike)
//   - records startup milestones and main event-loop blocking for the first 5 s
//   - PERF_INSTRUMENT=1: counts main timers by delay and call site, and injects scripts/perf/inject.js into every
//     window at did-finish-load, before the overlay receives overlay:init (so before its first pet frame)
//   - serves POST /eval on 127.0.0.1:$PERF_PORT so scripts/perf/driver.mjs can drive states and read counters
// Instrumentation off (the default) leaves the spawn counter, a cursor-sample counter (one wrapper on
// screen.getCursorScreenPoint) and an idle HTTP socket: no timers.
'use strict';
const T0 = Date.now();
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');
const cp = require('node:child_process');
const http = require('node:http');
const { performance, monitorEventLoopDelay } = require('node:perf_hooks');

const INSTRUMENT = process.env.PERF_INSTRUMENT === '1';
const PORT = Number(process.env.PERF_PORT || 0);
const LAUNCH_EPOCH = Number(process.env.PERF_LAUNCH_EPOCH || 0); // Date.now() in the driver right before spawn

const perf = (globalThis.__perf = {
  T0,
  launchEpoch: LAUNCH_EPOCH,
  marks: { hookLoaded: T0 },
  spawns: { total: 0, byCmd: {}, log: [] },
  cursorSamples: 0, // screen.getCursorScreenPoint calls (the pointer rescue, chase, the watchdog): a counter only
  timers: { created: 0, byKey: {} },
  ipc: {}, // instrumented: main -> renderer sends by channel

  eld: null,
  electron: null,
  pc: null,
  injected: 0,
});
const mark = (k) => {
  if (!(k in perf.marks)) perf.marks[k] = Date.now();
};

// ---- child-process spawns -------------------------------------------------------
const origSpawn = cp.ChildProcess.prototype.spawn;
cp.ChildProcess.prototype.spawn = function (opts) {
  try {
    const file = path.basename(String(opts && opts.file));
    const a = (opts && opts.args) || [];
    // first real argument tells `keepwatch status` from `keepwatch privacy`, `-lc` from a plain shell
    const key = `${file} ${a.slice(1, 3).join(' ')}`.trim().slice(0, 60);
    perf.spawns.total++;
    perf.spawns.byCmd[key] = (perf.spawns.byCmd[key] || 0) + 1;
    if (perf.spawns.log.length < 2000) perf.spawns.log.push([Date.now() - T0, key]);
  } catch {
    /* never break the app */
  }
  return origSpawn.apply(this, arguments);
};

// ---- startup blocking: event-loop delay for the first 5 s ------------------------
try {
  const h = monitorEventLoopDelay({ resolution: 10 });
  h.enable();
  const elu0 = performance.eventLoopUtilization();
  setTimeout(() => {
    h.disable();
    const elu = performance.eventLoopUtilization(elu0);
    perf.eld = { maxMs: h.max / 1e6, p99Ms: h.percentile(99) / 1e6, meanMs: h.mean / 1e6, elu: elu.utilization, busyMs: elu.active };
  }, 5000).unref();
} catch {
  /* ignore */
}

// ---- main timers (instrumented runs only) ---------------------------------------
// Electron replaces the global timers with its own uv-loop-waking wrappers during init, after NODE_OPTIONS
// preloads run, so this is installed once the app first requires 'electron'.
function wrapMainTimers() {
  const site = () => {
    const s = new Error().stack.split('\n');
    for (let i = 3; i < s.length; i++) if (/out[\\/]main[\\/]/.test(s[i])) return s[i].replace(/^.*out[\\/]main[\\/]/, '').replace(/\)$/, '');
    return 'node/electron';
  };
  for (const name of ['setTimeout', 'setInterval']) {
    const orig = globalThis[name];
    globalThis[name] = function (fn, ms, ...rest) {
      perf.timers.created++;
      const key = `${name} ${Math.round(Number(ms) || 0)}ms ${site()}`;
      perf.timers.byKey[key] = (perf.timers.byKey[key] || 0) + 1;
      return orig.call(this, fn, ms, ...rest);
    };
    Object.defineProperty(globalThis[name], '__promisify__', { value: orig.__promisify__, configurable: true });
  }
}

// ---- electron + controller capture ---------------------------------------------
const INJECT = fs.readFileSync(path.join(__dirname, 'inject.js'), 'utf8');
const origLoad = Module._load;
Module._load = function (req, parent, isMain) {
  const r = origLoad.apply(this, arguments);
  try {
    if (req === 'electron' && !perf.electron && r && r.app) onElectron(r);
    if (/pet-controller\.js$/.test(req) && r && r.PetController && !r.PetController.__perfWrapped) {
      const P = r.PetController;
      P.__perfWrapped = true;
      const start = P.prototype.start;
      P.prototype.start = function () {
        perf.pc = this;
        mark('controllerStart');
        return start.apply(this, arguments);
      };
    }
  } catch (err) {
    console.error('[perf-hook]', err);
  }
  return r;
};

function onElectron(electron) {
  perf.electron = electron;
  mark('electronLoaded');
  if (INSTRUMENT) wrapMainTimers();
  const { app } = electron;
  app.whenReady().then(() => {
    mark('appReady');
    // count cursor samples (the pointer rescue's poll rate shows here); the screen module exists only once ready
    try {
      const scr = electron.screen;
      const orig = scr.getCursorScreenPoint;
      scr.getCursorScreenPoint = function () {
        perf.cursorSamples++;
        return orig.apply(this, arguments);
      };
    } catch {
      /* never break the app */
    }
  });
  app.on('browser-window-created', (_e, win) => {
    const title = () => win.getTitle();
    mark('firstWindowCreated');
    const wc = win.webContents;
    if (INSTRUMENT) {
      const send = wc.send;
      wc.send = function (channel) {
        perf.ipc[channel] = (perf.ipc[channel] || 0) + 1;
        return send.apply(this, arguments);
      };
    }
    // Registered inside the BrowserWindow constructor, so this listener runs before the app's own did-finish-load
    // handler (which sends overlay:init); the injected counters are in place before the first pet frame.
    if (INSTRUMENT)
      wc.once('did-finish-load', () => {
        wc.executeJavaScript(INJECT).then(() => perf.injected++, (err) => console.error('[perf-hook] inject failed', err.message));
      });
    wc.once('did-finish-load', () => {
      if (/overlay/i.test(title())) mark('overlayDidFinishLoad');
    });
    win.once('show', () => {
      if (/overlay/i.test(title())) mark('overlayShown');
    });
  });
  if (PORT) startServer();
}

// ---- control server ---------------------------------------------------------------
const AsyncFunction = Object.getPrototypeOf(async () => undefined).constructor;
function startServer() {
  const srv = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', async () => {
      let out;
      try {
        const fn = new AsyncFunction('perf', 'electron', 'require', body);
        out = { ok: true, value: await fn(perf, perf.electron, require) };
      } catch (err) {
        out = { ok: false, error: String((err && err.stack) || err) };
      }
      let json;
      try {
        json = JSON.stringify(out);
      } catch (err) {
        json = JSON.stringify({ ok: false, error: 'unserialisable: ' + err.message });
      }
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(json);
    });
  });
  srv.listen(PORT, '127.0.0.1');
  srv.unref();
}
