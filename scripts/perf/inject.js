// Injected into every Perch window at did-finish-load, before overlay:init arrives (from hook.cjs,
// instrumented runs only). Counts RAF / timers and their callback cost, WebGL frames and draw calls per canvas,
// live GL objects (the same thing three.js renderer.info.memory tracks, but across every context), and long tasks.
// Read with window.__perfR.snapshot().
(() => {
  if (window.__perfR) return;
  const now = () => performance.now();
  const R = {
    installedAt: now(),
    installedWhile: document.readyState, // 'loading' = before the page's own scripts
    raf: 0,
    rafCbMs: [],
    timeouts: 0,
    timeoutByDelay: {},
    timeoutCbMs: [],
    intervals: 0,
    gl: { textures: 0, buffers: 0, programs: 0, framebuffers: 0, renderbuffers: 0, vaos: 0, contexts: 0 },
    canvases: {},
    longTasks: [],
    firstPetDrawAt: null,
    clearSeq: 0, // every gl.clear (one per rendered frame per canvas)
    frameWorkMs: [], // duration of each task (timer / RAF / IPC message) that rendered at least one frame
    inCb: 0,
    drawTimes: [], // every clear on any canvas: draws closer than one vsync (16.7 ms) share a presented frame
    renderOnlyMs: [], // a frame drawn outside a timer/RAF (an IPC snapshot): first clear -> end of task's sync code
  };
  window.__perfR = R;
  const CAP = 20000;
  const push = (arr, v) => {
    if (arr.length < CAP) arr.push(v);
  };
  const bucket = (d) => {
    d = Number(d) || 0;
    if (d < 20) return '<20';
    if (d < 40) return '20-39';
    if (d < 80) return '40-79';
    if (d < 200) return '80-199';
    if (d < 400) return '200-399';
    if (d < 1000) return '400-999';
    return '>=1000';
  };

  const rafOrig = window.requestAnimationFrame;
  window.requestAnimationFrame = function (cb) {
    R.raf++;
    return rafOrig.call(window, (t) => {
      const a = now();
      const c0 = R.clearSeq;
      R.inCb++;
      try {
        cb(t);
      } finally {
        R.inCb--;
        const d = now() - a;
        push(R.rafCbMs, d);
        if (R.clearSeq !== c0) push(R.frameWorkMs, d);
      }
    });
  };
  const stOrig = window.setTimeout;
  window.setTimeout = function (fn, d, ...rest) {
    R.timeouts++;
    const b = bucket(d);
    R.timeoutByDelay[b] = (R.timeoutByDelay[b] || 0) + 1;
    if (typeof fn !== 'function') return stOrig.call(window, fn, d, ...rest);
    return stOrig.call(
      window,
      function () {
        const a = now();
        const c0 = R.clearSeq;
        R.inCb++;
        try {
          return fn.apply(this, arguments);
        } finally {
          R.inCb--;
          const d = now() - a;
          push(R.timeoutCbMs, d);
          if (R.clearSeq !== c0) push(R.frameWorkMs, d);
        }
      },
      d,
      ...rest,
    );
  };
  const siOrig = window.setInterval;
  window.setInterval = function (...a) {
    R.intervals++;
    return siOrig.apply(window, a);
  };

  const key = (canvas) => {
    if (!canvas) return 'none';
    if (!canvas.__perfKey) canvas.__perfKey = canvas.id || canvas.className || `canvas${Object.keys(R.canvases).length}`;
    return canvas.__perfKey;
  };
  const stat = (gl) => {
    const k = key(gl.canvas);
    let s = R.canvases[k];
    if (!s) {
      s = R.canvases[k] = { clears: 0, draws: 0, lastClear: 0, intervals: [], w: 0, h: 0, cssW: 0, cssH: 0 };
    }
    return s;
  };
  const wrapProto = (P) => {
    if (!P) return;
    const counted = { createTexture: ['textures', 1], deleteTexture: ['textures', -1], createBuffer: ['buffers', 1], deleteBuffer: ['buffers', -1], createProgram: ['programs', 1], deleteProgram: ['programs', -1], createFramebuffer: ['framebuffers', 1], deleteFramebuffer: ['framebuffers', -1], createRenderbuffer: ['renderbuffers', 1], deleteRenderbuffer: ['renderbuffers', -1], createVertexArray: ['vaos', 1], deleteVertexArray: ['vaos', -1] };
    for (const [m, [k, d]] of Object.entries(counted)) {
      const o = P[m];
      if (typeof o !== 'function') continue;
      P[m] = function () {
        const r = o.apply(this, arguments);
        if (d > 0 ? r : arguments[0]) R.gl[k] += d;
        return r;
      };
    }
    const clear = P.clear;
    P.clear = function () {
      const s = stat(this);
      const t = now();
      if (s.lastClear) push(s.intervals, t - s.lastClear);
      s.lastClear = t;
      s.clears++;
      R.clearSeq++;
      push(R.drawTimes, t);
      if (!R.inCb && !R.pendingRender) {
        R.pendingRender = true;
        queueMicrotask(() => {
          R.pendingRender = false;
          push(R.renderOnlyMs, now() - t);
        });
      }
      s.w = this.drawingBufferWidth;
      s.h = this.drawingBufferHeight;
      if (R.firstPetDrawAt === null && /pet3d|pet/i.test(key(this.canvas)) && !/fx|effect/i.test(key(this.canvas))) R.firstPetDrawAt = t;
      return clear.apply(this, arguments);
    };
    for (const m of ['drawElements', 'drawArrays', 'drawElementsInstanced', 'drawArraysInstanced']) {
      const o = P[m];
      if (typeof o !== 'function') continue;
      P[m] = function () {
        stat(this).draws++;
        return o.apply(this, arguments);
      };
    }
  };
  wrapProto(window.WebGLRenderingContext && WebGLRenderingContext.prototype);
  wrapProto(window.WebGL2RenderingContext && WebGL2RenderingContext.prototype);
  const gc = HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext = function (type) {
    const c = gc.apply(this, arguments);
    if (c && /webgl/.test(String(type)) && !this.__perfCtx) {
      this.__perfCtx = true;
      R.gl.contexts++;
    }
    return c;
  };

  try {
    new PerformanceObserver((list) => {
      for (const e of list.getEntries()) push(R.longTasks, { at: e.startTime, ms: e.duration });
    }).observe({ type: 'longtask', buffered: true });
  } catch {
    /* ignore */
  }

  const pct = (arr, p) => {
    if (!arr.length) return null;
    const s = [...arr].sort((a, b) => a - b);
    return s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))];
  };
  /** counters since the last reset(), plus live state; reset() starts a new window */
  R.reset = () => {
    R.windowStart = now();
    R.raf = R.timeouts = R.intervals = 0;
    R.timeoutByDelay = {};
    R.rafCbMs = [];
    R.timeoutCbMs = [];
    R.longTasks = [];
    R.frameWorkMs = [];
    R.renderOnlyMs = [];
    R.drawTimes = [];
    for (const s of Object.values(R.canvases)) {
      s.clears = s.draws = 0;
      s.intervals = [];
    }
  };
  R.snapshot = () => {
    const secs = (now() - (R.windowStart || R.installedAt)) / 1000;
    const canvases = {};
    for (const el of document.querySelectorAll('canvas')) {
      const k = key(el);
      const s = R.canvases[k] || { clears: 0, draws: 0, intervals: [], w: el.width, h: el.height };
      canvases[k] = {
        fps: +(s.clears / secs).toFixed(2),
        drawsPerSec: +(s.draws / secs).toFixed(1),
        frameIntervalP50: pct(s.intervals, 50),
        frameIntervalP95: pct(s.intervals, 95),
        frameIntervalP99: pct(s.intervals, 99),
        frameIntervalMax: s.intervals.length ? Math.max(...s.intervals) : null,
        backing: `${el.width}x${el.height}`,
        css: `${el.clientWidth}x${el.clientHeight}`,
        hidden: el.hidden || getComputedStyle(el).display === 'none',
      };
    }
    const cb = [...R.rafCbMs, ...R.timeoutCbMs];
    return {
      secs: +secs.toFixed(1),
      installedWhile: R.installedWhile,
      rafPerSec: +(R.raf / secs).toFixed(2),
      timeoutsPerSec: +(R.timeouts / secs).toFixed(2),
      timeoutByDelay: R.timeoutByDelay,
      intervalsCreated: R.intervals,
      callbackP95Ms: pct(cb, 95),
      callbackMaxMs: cb.length ? Math.max(...cb) : null,
      rafCbP95Ms: pct(R.rafCbMs, 95),
      // per-frame work: tasks that drew (timer/RAF only; frames drawn inside an IPC handler are not timed here)
      // estimated presented frames: draws (any canvas) grouped by gaps under one vsync
      presentsPerSec: +(R.drawTimes.reduce((n, t, i, a) => n + (i === 0 || t - a[i - 1] > 16.7 ? 1 : 0), 0) / secs).toFixed(2),
      ipcFrameRender: { n: R.renderOnlyMs.length, p50: pct(R.renderOnlyMs, 50), p99: pct(R.renderOnlyMs, 99), max: R.renderOnlyMs.length ? Math.max(...R.renderOnlyMs) : null },
      frameWork: { n: R.frameWorkMs.length, p50: pct(R.frameWorkMs, 50), p99: pct(R.frameWorkMs, 99), max: R.frameWorkMs.length ? Math.max(...R.frameWorkMs) : null },
      longTasks: R.longTasks.length,
      longTaskMaxMs: R.longTasks.length ? Math.max(...R.longTasks.map((x) => x.ms)) : 0,
      gl: { ...R.gl },
      canvases,
      runningAnimations: document.getAnimations ? document.getAnimations().filter((a) => a.playState === 'running').map((a) => a.animationName || a.constructor.name) : [],
      hidden: document.hidden,
      dpr: devicePixelRatio,
      inner: `${innerWidth}x${innerHeight}`,
      firstPetDrawAt: R.firstPetDrawAt,
      timeOrigin: performance.timeOrigin,
      paint: performance.getEntriesByType('paint').map((e) => [e.name, e.startTime]),
      heapUsed: performance.memory ? performance.memory.usedJSHeapSize : null,
    };
  };
})();
