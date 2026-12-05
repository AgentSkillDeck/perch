// Tiny offline DSP kit for Perch's synthesised pet sounds (scripts/sounds/make-pack.mjs).
// No dependencies: every sample is computed here, so the output is our own work (CC0, see resources/sounds/CREDITS.md).
// All functions work on Float32Array buffers at SR. Randomness is seeded, so a take is reproducible.

import { writeFileSync } from 'node:fs';

export const SR = 48000;

/** Mulberry32: a small seeded PRNG. */
export function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const buf = (sec) => new Float32Array(Math.max(1, Math.round(sec * SR)));
export const len = (b) => b.length / SR;

/** Piecewise-linear curve through [t, v] points (t in seconds); holds the ends. */
export function curve(points) {
  return (t) => {
    if (t <= points[0][0]) return points[0][1];
    for (let i = 1; i < points.length; i++) {
      const [t1, v1] = points[i];
      const [t0, v0] = points[i - 1];
      if (t <= t1) return v0 + ((v1 - v0) * (t - t0)) / Math.max(1e-9, t1 - t0);
    }
    return points[points.length - 1][1];
  };
}
const asFn = (x) => (typeof x === 'function' ? x : Array.isArray(x) ? curve(x) : () => x);

/** Attack / hold / release envelope with smooth (raised-cosine) edges. */
export function env(dur, attack, release, shape = 1) {
  return (t) => {
    if (t < 0 || t > dur) return 0;
    let g = 1;
    if (t < attack) g = 0.5 - 0.5 * Math.cos((Math.PI * t) / attack);
    else if (t > dur - release) g = 0.5 - 0.5 * Math.cos((Math.PI * (dur - t)) / release);
    return shape === 1 ? g : Math.pow(g, shape);
  };
}

/** Exponential decay envelope (a percussive hit). */
export const decay = (tau, attack = 0.002) => (t) => (t < 0 ? 0 : t < attack ? t / attack : Math.exp(-(t - attack) / tau));

/**
 * A harmonic source with a moving pitch: a band-limited saw-ish wave (sum of harmonics, rolled off),
 * with optional vibrato, jitter (tiny random pitch wander, which makes it sound alive) and a breath noise mix.
 */
export function voiced(dur, { f0, amp = 1, vibHz = 0, vibDepth = 0, jitter = 0.004, rolloff = 1.2, breath = 0.05, harmonics = 40, seed = 1 }) {
  const out = buf(dur);
  const r = rng(seed);
  const pitch = asFn(f0);
  const a = asFn(amp);
  let phase = 0;
  let wander = 0;
  for (let i = 0; i < out.length; i++) {
    const t = i / SR;
    wander = wander * 0.999 + (r() - 0.5) * jitter * 0.06;
    const f = pitch(t) * (1 + vibDepth * Math.sin(2 * Math.PI * vibHz * t) + wander);
    phase += f / SR;
    if (phase > 1e6) phase -= 1e6;
    let s = 0;
    const nyq = Math.min(harmonics, Math.floor(SR / 2 / Math.max(20, f)));
    for (let h = 1; h <= nyq; h++) s += Math.sin(2 * Math.PI * h * phase) / Math.pow(h, rolloff);
    out[i] = (s * 0.5 + (r() * 2 - 1) * breath) * a(t);
  }
  return out;
}

export function noise(dur, { amp = 1, seed = 2, color = 'white' } = {}) {
  const out = buf(dur);
  const r = rng(seed);
  const a = asFn(amp);
  let b0 = 0;
  let b1 = 0;
  let b2 = 0;
  for (let i = 0; i < out.length; i++) {
    const w = r() * 2 - 1;
    let s = w;
    if (color === 'pink') {
      b0 = 0.99765 * b0 + w * 0.099046;
      b1 = 0.963 * b1 + w * 0.2965164;
      b2 = 0.57 * b2 + w * 1.0526913;
      s = (b0 + b1 + b2 + w * 0.1848) * 0.25;
    } else if (color === 'brown') {
      b0 = (b0 + 0.02 * w) / 1.02;
      s = b0 * 3.5;
    }
    out[i] = s * a(i / SR);
  }
  return out;
}

export function sine(dur, { f, amp = 1, phase = 0 }) {
  const out = buf(dur);
  const pf = asFn(f);
  const a = asFn(amp);
  let ph = phase;
  for (let i = 0; i < out.length; i++) {
    const t = i / SR;
    ph += pf(t) / SR;
    out[i] = Math.sin(2 * Math.PI * ph) * a(t);
  }
  return out;
}

/** RBJ biquad with a (possibly moving) centre frequency. type: lp | hp | bp | peak */
export function biquad(x, { type, f, q = 0.707, gainDb = 0 }) {
  const out = new Float32Array(x.length);
  const ff = asFn(f);
  const qq = asFn(q);
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  let b0, b1, b2, a1, a2;
  const update = (t) => {
    const fc = Math.min(SR * 0.45, Math.max(10, ff(t)));
    const w = (2 * Math.PI * fc) / SR;
    const cw = Math.cos(w);
    const alpha = Math.sin(w) / (2 * qq(t));
    const A = Math.pow(10, gainDb / 40);
    let n0, n1, n2, d0, d1, d2;
    if (type === 'lp') [n0, n1, n2, d0, d1, d2] = [(1 - cw) / 2, 1 - cw, (1 - cw) / 2, 1 + alpha, -2 * cw, 1 - alpha];
    else if (type === 'hp') [n0, n1, n2, d0, d1, d2] = [(1 + cw) / 2, -(1 + cw), (1 + cw) / 2, 1 + alpha, -2 * cw, 1 - alpha];
    else if (type === 'bp') [n0, n1, n2, d0, d1, d2] = [alpha, 0, -alpha, 1 + alpha, -2 * cw, 1 - alpha];
    else [n0, n1, n2, d0, d1, d2] = [1 + alpha * A, -2 * cw, 1 - alpha * A, 1 + alpha / A, -2 * cw, 1 - alpha / A];
    b0 = n0 / d0; b1 = n1 / d0; b2 = n2 / d0; a1 = d1 / d0; a2 = d2 / d0;
  };
  update(0);
  const moving = typeof f !== 'number' || typeof q !== 'number';
  for (let i = 0; i < x.length; i++) {
    if (moving && i % 32 === 0) update(i / SR);
    const y = b0 * x[i] + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
    x2 = x1; x1 = x[i]; y2 = y1; y1 = y;
    out[i] = y;
  }
  return out;
}

/** Parallel formant bank: sum of band-passes [freq (or curve), q, gain]. */
export function formants(x, bank) {
  const out = new Float32Array(x.length);
  for (const [f, q, g] of bank) {
    const y = biquad(x, { type: 'bp', f, q });
    for (let i = 0; i < out.length; i++) out[i] += y[i] * g;
  }
  return out;
}

export function mulEnv(x, e, offset = 0) {
  const fn = asFn(e);
  for (let i = 0; i < x.length; i++) x[i] *= fn(i / SR - offset);
  return x;
}

export function gain(x, g) {
  for (let i = 0; i < x.length; i++) x[i] *= g;
  return x;
}

/** Amplitude modulation (a purr's flutter, a trill's roll). */
export function am(x, hz, depth, shape = 'sine') {
  const fhz = asFn(hz);
  let ph = 0;
  for (let i = 0; i < x.length; i++) {
    ph += fhz(i / SR) / SR;
    const s = shape === 'pulse' ? Math.pow(0.5 + 0.5 * Math.sin(2 * Math.PI * ph), 3) : 0.5 + 0.5 * Math.sin(2 * Math.PI * ph);
    x[i] *= 1 - depth + depth * s;
  }
  return x;
}

/** Mix `src` into `dst` at time `at` (seconds), growing dst if needed. Returns the (maybe new) dst. */
export function mix(dst, src, at = 0, g = 1) {
  const start = Math.round(at * SR);
  let out = dst;
  if (start + src.length > dst.length) {
    out = new Float32Array(start + src.length);
    out.set(dst);
  }
  for (let i = 0; i < src.length; i++) out[start + i] += src[i] * g;
  return out;
}

export function concat(...parts) {
  const n = parts.reduce((s, p) => s + p.length, 0);
  const out = new Float32Array(n);
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

export const silence = (sec) => buf(sec);

/** Soft saturation (a little grit for growls). */
export function drive(x, amount) {
  const k = 1 + amount * 8;
  for (let i = 0; i < x.length; i++) x[i] = Math.tanh(x[i] * k) / Math.tanh(k);
  return x;
}

/** A short percussive noise burst through a band-pass: clicks, pats, taps, crunches. */
export function hit({ f, q = 2, tau = 0.012, amp = 1, seed = 3, body = 0, bodyHz = 120, dur }) {
  const d = dur ?? Math.min(1, tau * 8 + 0.01);
  let n = noise(d, { seed });
  n = biquad(n, { type: 'bp', f, q });
  mulEnv(n, decay(tau, 0.0015));
  if (body) {
    const b = sine(d, { f: [[0, bodyHz * 1.6], [0.04, bodyHz]], amp: decay(tau * 2.5, 0.002) });
    for (let i = 0; i < n.length; i++) n[i] += b[i] * body;
  }
  return gain(n, amp);
}

/** Simple feedback-free reverb-ish smear (a few taps), for a little space on a dry synth. */
export function room(x, wet = 0.12) {
  const taps = [[0.011, 0.5], [0.019, 0.35], [0.029, 0.25], [0.043, 0.15]];
  const tail = Math.round(0.06 * SR);
  const out = new Float32Array(x.length + tail);
  out.set(x);
  for (const [d, g] of taps) {
    const o = Math.round(d * SR);
    for (let i = 0; i < x.length; i++) out[i + o] += x[i] * g * wet;
  }
  return out;
}

export function peak(x) {
  let p = 0;
  for (let i = 0; i < x.length; i++) p = Math.max(p, Math.abs(x[i]));
  return p;
}

export function normalisePeak(x, target = 0.8) {
  const p = peak(x) || 1;
  return gain(x, target / p);
}

/** Write a mono 32-bit float WAV. */
export function writeWav(path, x) {
  const data = Buffer.alloc(x.length * 4);
  for (let i = 0; i < x.length; i++) data.writeFloatLE(Number.isFinite(x[i]) ? x[i] : 0, i * 4);
  const h = Buffer.alloc(44);
  h.write('RIFF', 0);
  h.writeUInt32LE(36 + data.length, 4);
  h.write('WAVE', 8);
  h.write('fmt ', 12);
  h.writeUInt32LE(16, 16);
  h.writeUInt16LE(3, 20); // IEEE float
  h.writeUInt16LE(1, 22);
  h.writeUInt32LE(SR, 24);
  h.writeUInt32LE(SR * 4, 28);
  h.writeUInt16LE(4, 32);
  h.writeUInt16LE(32, 34);
  h.write('data', 36);
  h.writeUInt32LE(data.length, 40);
  writeFileSync(path, Buffer.concat([h, data]));
}

/** Read a mono/stereo 16-bit or float WAV (as written by ffmpeg -f wav) into mono Float32 at its own rate. */
export function readWav(bufIn) {
  let o = 12;
  let fmt = null;
  while (o < bufIn.length) {
    const id = bufIn.toString('ascii', o, o + 4);
    let size = bufIn.readUInt32LE(o + 4);
    if (o + 8 + size > bufIn.length) size = bufIn.length - o - 8; // piped WAVs carry a placeholder size
    if (id === 'fmt ') fmt = { tag: bufIn.readUInt16LE(o + 8), ch: bufIn.readUInt16LE(o + 10), rate: bufIn.readUInt32LE(o + 12), bits: bufIn.readUInt16LE(o + 22) };
    if (id === 'data') {
      const bytes = fmt.bits / 8;
      const n = Math.floor(size / bytes / fmt.ch);
      const out = new Float32Array(n);
      for (let i = 0; i < n; i++) {
        let s = 0;
        for (let c = 0; c < fmt.ch; c++) {
          const p = o + 8 + (i * fmt.ch + c) * bytes;
          s += fmt.tag === 3 ? bufIn.readFloatLE(p) : bufIn.readInt16LE(p) / 32768;
        }
        out[i] = s / fmt.ch;
      }
      return { rate: fmt.rate, data: out };
    }
    o += 8 + size + (size % 2);
  }
  throw new Error('no data chunk');
}
