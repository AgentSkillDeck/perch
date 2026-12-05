/**
 * Sunny the cockatoo talks back in a parrot voice: the whole voice is pure DSP on sample buffers (no Web Audio), so it
 * runs the same in the overlay, in Node tests and in the offline intelligibility check. The overlay only wraps the
 * result in an AudioBuffer (src/renderer/voice/parrot-voice.ts).
 *
 * Why it sounds like a parrot and not a lyrebird (research: cockatoo-behaviour.md §5; Beckers et al. 2004; Patterson
 * & Pepperberg 1994): a parrot's words are shaped by its tongue in a small vocal tract, so they stay clearly
 * recognisable but come out thin, pinched, nasal and raspy, at about the speaker's pitch or a little above, with the
 * timing kept. Echo the lyrebird whistles your words back as birdsong (+9 st, chirps, warble); Sunny talks:
 *
 *  1. a small time-preserving pitch shift (+5 semitones: grains resampled up and laid back at their own times, which
 *     also raises the formants, as a small vocal tract would) — the lyrebird's WSOLA-aligned granular shifter;
 *  2. the chest cut out (high-pass ~380 Hz), a narrow nasal resonance near 1.35 kHz and a pinched lift near 2.9 kHz
 *     (RBJ biquads), a gentle top roll-off;
 *  3. the rasp: a soft saturation, then the amplitude chopped by a ~95 Hz pulse train with a little jitter (the rough,
 *     buzzy quality of a cockatoo's chaotic syrinx, Fletcher 2000) and a breathy noise band that follows the voice;
 *  4. most of the shifted voice kept clear underneath (dryMix), so the words survive;
 *  5. a plan: a tongue click before it starts, your words in their own timing, and sometimes the last word again
 *     after a short squawk, pushed a little higher (parrots repeat the end of a phrase).
 *
 * Nothing here keeps audio anywhere: every function takes a buffer and returns a new one. Each pet has its own voice
 * profile (src/shared/voice-profiles.ts); this is the cockatoo's.
 */
import { findSyllables, pitchShiftGranular, rmsFrames, seededRandom, voicedMs, type Segment } from '../lyrebird/accent.js';

export interface ParrotParams {
  /** time-preserving pitch shift up, semitones */
  semitones: number;
  grainMs: number;
  /** the chest cut, Hz */
  highpassHz: number;
  /** the nasal resonance: centre Hz, gain dB, Q */
  nasalHz: number;
  nasalDb: number;
  nasalQ: number;
  /** the pinched upper lift */
  pinchHz: number;
  pinchDb: number;
  /** soft-saturation drive (1 = none) */
  drive: number;
  /** the rasp: pulse rate Hz and depth 0..1 */
  raspHz: number;
  raspDepth: number;
  /** breathy noise that follows the voice, relative level */
  breath: number;
  /** how much of the plain shifted voice is kept under the effect, 0..1 (the words) */
  dryMix: number;
  /** chance the last word is said again */
  repeatChance: number;
}

export const PARROT_DEFAULTS: Readonly<ParrotParams> = {
  semitones: 5,
  grainMs: 40,
  highpassHz: 380,
  nasalHz: 1350,
  nasalDb: 10,
  nasalQ: 3.2,
  pinchHz: 2900,
  pinchDb: 5,
  drive: 2.2,
  raspHz: 95,
  raspDepth: 0.45,
  breath: 0.08,
  dryMix: 0.45,
  repeatChance: 0.45,
};

/** Safe ranges: parroty enough to not sound like you, mild enough that the words stay recognisable. */
export const PARROT_LIMITS: Readonly<Record<keyof ParrotParams, readonly [number, number]>> = {
  semitones: [2, 7],
  grainMs: [20, 80],
  highpassHz: [150, 600],
  nasalHz: [900, 1800],
  nasalDb: [3, 14],
  nasalQ: [1, 6],
  pinchHz: [2200, 3800],
  pinchDb: [0, 9],
  drive: [1, 4],
  raspHz: [60, 130],
  raspDepth: [0.1, 0.6],
  breath: [0, 0.2],
  dryMix: [0.3, 0.85],
  repeatChance: [0, 1],
};

export function clampParrot(p: Partial<ParrotParams> = {}): ParrotParams {
  const out = { ...PARROT_DEFAULTS };
  for (const k of Object.keys(PARROT_LIMITS) as (keyof ParrotParams)[]) {
    const v = p[k];
    if (typeof v === 'number' && Number.isFinite(v)) {
      const [lo, hi] = PARROT_LIMITS[k];
      out[k] = Math.min(hi, Math.max(lo, v));
    }
  }
  return out;
}

/** Less voiced sound than this and it heard nothing worth copying. */
export const PARROT_MIN_VOICED_MS = 150;

// ---------------------------------------------------------------------------------------------- filters

/** RBJ cookbook biquad coefficients (normalised by a0). */
export interface Biquad {
  b0: number;
  b1: number;
  b2: number;
  a1: number;
  a2: number;
}

export function biquad(kind: 'highpass' | 'lowpass' | 'bandpass' | 'peaking', f: number, sampleRate: number, q: number, gainDb = 0): Biquad {
  const w = (2 * Math.PI * Math.min(f, sampleRate * 0.45)) / sampleRate;
  const cw = Math.cos(w);
  const sw = Math.sin(w);
  const alpha = sw / (2 * q);
  let b0: number, b1: number, b2: number, a0: number, a1: number, a2: number;
  if (kind === 'highpass') {
    b0 = (1 + cw) / 2;
    b1 = -(1 + cw);
    b2 = (1 + cw) / 2;
    a0 = 1 + alpha;
    a1 = -2 * cw;
    a2 = 1 - alpha;
  } else if (kind === 'lowpass') {
    b0 = (1 - cw) / 2;
    b1 = 1 - cw;
    b2 = (1 - cw) / 2;
    a0 = 1 + alpha;
    a1 = -2 * cw;
    a2 = 1 - alpha;
  } else if (kind === 'bandpass') {
    b0 = alpha;
    b1 = 0;
    b2 = -alpha;
    a0 = 1 + alpha;
    a1 = -2 * cw;
    a2 = 1 - alpha;
  } else {
    const A = Math.pow(10, gainDb / 40);
    b0 = 1 + alpha * A;
    b1 = -2 * cw;
    b2 = 1 - alpha * A;
    a0 = 1 + alpha / A;
    a1 = -2 * cw;
    a2 = 1 - alpha / A;
  }
  return { b0: b0 / a0, b1: b1 / a0, b2: b2 / a0, a1: a1 / a0, a2: a2 / a0 };
}

/** Run a biquad over x (direct form I), returning a new buffer. */
export function filter(x: Float32Array, c: Biquad): Float32Array {
  const y = new Float32Array(x.length);
  let x1 = 0;
  let x2 = 0;
  let y1 = 0;
  let y2 = 0;
  for (let i = 0; i < x.length; i++) {
    const xi = x[i]!;
    const yi = c.b0 * xi + c.b1 * x1 + c.b2 * x2 - c.a1 * y1 - c.a2 * y2;
    x2 = x1;
    x1 = xi;
    y2 = y1;
    y1 = yi;
    y[i] = yi;
  }
  return y;
}

/** Magnitude response of a biquad at f (for tests). */
export function biquadGainDb(c: Biquad, f: number, sampleRate: number): number {
  const w = (2 * Math.PI * f) / sampleRate;
  const re = (a: number, b: number, cc: number) => a + b * Math.cos(w) + cc * Math.cos(2 * w);
  const im = (b: number, cc: number) => -(b * Math.sin(w) + cc * Math.sin(2 * w));
  const nr = re(c.b0, c.b1, c.b2);
  const ni = im(c.b1, c.b2);
  const dr = re(1, c.a1, c.a2);
  const di = im(c.a1, c.a2);
  return 10 * Math.log10((nr * nr + ni * ni) / (dr * dr + di * di));
}

// ---------------------------------------------------------------------------------------------- the rasp

/**
 * The rasp's amplitude: 1 − depth·(a soft pulse train at `hz`), with the period jittered a little each cycle (a
 * real chaotic syrinx is never perfectly periodic). Values in [1 − depth, 1].
 */
export function raspEnvelope(n: number, sampleRate: number, hz: number, depth: number, random: () => number): Float32Array {
  const out = new Float32Array(n);
  let ph = 0;
  let period = sampleRate / hz;
  for (let i = 0; i < n; i++) {
    // a raised-cosine pulse occupying the first ~35% of each cycle
    const u = ph / period;
    const pulse = u < 0.35 ? 0.5 - 0.5 * Math.cos((u / 0.35) * 2 * Math.PI) : 0;
    out[i] = 1 - depth * pulse;
    ph += 1;
    if (ph >= period) {
      ph -= period;
      period = (sampleRate / hz) * (0.88 + 0.24 * random());
    }
  }
  return out;
}

/** A soft saturation (tanh, gain-compensated). */
export function saturate(x: Float32Array, drive: number): Float32Array {
  const y = new Float32Array(x.length);
  const norm = Math.tanh(drive) || 1;
  for (let i = 0; i < x.length; i++) y[i] = Math.tanh(x[i]! * drive) / norm;
  return y;
}

/** The voice's loudness per sample (10 ms RMS frames, linearly interpolated), for the breath to follow. */
export function followEnvelope(x: Float32Array, sampleRate: number): Float32Array {
  const frames = rmsFrames(x, sampleRate, 10);
  const f = Math.max(1, Math.round(0.01 * sampleRate));
  const out = new Float32Array(x.length);
  for (let i = 0; i < x.length; i++) {
    const k = i / f;
    const k0 = Math.min(frames.length - 1, Math.floor(k));
    const k1 = Math.min(frames.length - 1, k0 + 1);
    const t = k - k0;
    out[i] = frames[k0]! * (1 - t) + frames[k1]! * t;
  }
  return out;
}

/** Apply the parrot tone (filters, saturation, rasp, breath) to an already pitch-shifted voice. */
export function parrotTone(x: Float32Array, sampleRate: number, p: ParrotParams, random: () => number): Float32Array {
  let v = filter(x, biquad('highpass', p.highpassHz, sampleRate, 0.75));
  v = filter(v, biquad('highpass', p.highpassHz, sampleRate, 0.75));
  const clear = v;
  let w = filter(v, biquad('peaking', p.nasalHz, sampleRate, p.nasalQ, p.nasalDb));
  w = filter(w, biquad('peaking', p.pinchHz, sampleRate, 1.6, p.pinchDb));
  // normalise before the saturation so the drive means the same for a quiet and a loud recording
  let peak = 0;
  for (let i = 0; i < w.length; i++) peak = Math.max(peak, Math.abs(w[i]!));
  const pre = peak > 1e-5 ? 0.8 / peak : 1;
  for (let i = 0; i < w.length; i++) w[i] = w[i]! * pre;
  w = saturate(w, p.drive);
  const am = raspEnvelope(w.length, sampleRate, p.raspHz, p.raspDepth, random);
  // breath: a noise band around 3 kHz, as loud as the voice is
  const envl = followEnvelope(clear, sampleRate);
  let envPeak = 0;
  for (let i = 0; i < envl.length; i++) envPeak = Math.max(envPeak, envl[i]!);
  const noise = new Float32Array(w.length);
  for (let i = 0; i < noise.length; i++) noise[i] = random() * 2 - 1;
  const breath = filter(noise, biquad('bandpass', 3200, sampleRate, 0.9));
  let cPeak = 0;
  for (let i = 0; i < clear.length; i++) cPeak = Math.max(cPeak, Math.abs(clear[i]!));
  const cNorm = cPeak > 1e-5 ? 0.8 / cPeak : 1;
  const out = new Float32Array(w.length);
  const wet = 1 - p.dryMix * 0.6;
  for (let i = 0; i < out.length; i++) {
    const e = envPeak > 1e-6 ? envl[i]! / envPeak : 0;
    out[i] = wet * w[i]! * am[i]! + p.dryMix * clear[i]! * cNorm + p.breath * breath[i]! * e * 3;
  }
  // a gentle top roll-off, then normalise
  const y = filter(out, biquad('lowpass', 6500, sampleRate, 0.7));
  let yp = 0;
  for (let i = 0; i < y.length; i++) yp = Math.max(yp, Math.abs(y[i]!));
  const g = yp > 1e-5 ? 0.72 / yp : 1;
  for (let i = 0; i < y.length; i++) y[i] = y[i]! * g;
  return y;
}

// ---------------------------------------------------------------------------------------------- the plan

export type ParrotEvent =
  /** your words: the toned voice from sample `from` to `to`, placed at `at` seconds; `lift` cents higher */
  | { kind: 'voice'; from: number; to: number; at: number; lift: number }
  /** a short squawk before the repeat */
  | { kind: 'squawk'; at: number; dur: number }
  /** a tongue click */
  | { kind: 'click'; at: number };

export interface ParrotPlan {
  events: ParrotEvent[];
  duration: number;
  repeated: boolean;
}

const WORD_GAP_S = 0.14;

/**
 * Lay out what it says: a tongue click, then everything from the first to the last syllable in its own timing (no
 * gaps inserted, so the words stay words), and sometimes a squawk and the last word again, a little higher.
 */
export function planParrot(segs: readonly Segment[], sampleRate: number, p: ParrotParams, random: () => number): ParrotPlan {
  const events: ParrotEvent[] = [];
  if (!segs.length) return { events, duration: 0, repeated: false };
  events.push({ kind: 'click', at: 0 });
  let t = 0.14;
  const from = segs[0]!.start;
  const to = segs[segs.length - 1]!.end;
  events.push({ kind: 'voice', from, to, at: t, lift: 0 });
  t += (to - from) / sampleRate;
  let first = segs.length - 1;
  while (first > 0 && (segs[first]!.start - segs[first - 1]!.end) / sampleRate < WORD_GAP_S) first--;
  const wFrom = segs[first]!.start;
  const wTo = segs[segs.length - 1]!.end;
  const wordS = (wTo - wFrom) / sampleRate;
  const repeated = segs.length > 1 && first > 0 && wordS <= 1.2 && random() < p.repeatChance;
  if (repeated) {
    t += 0.12;
    events.push({ kind: 'squawk', at: t, dur: 0.16 });
    t += 0.24;
    events.push({ kind: 'voice', from: wFrom, to: wTo, at: t, lift: 150 });
    t += wordS;
  }
  return { events, duration: t + 0.08, repeated };
}

/** A short raspy squawk (pure synthesis): a falling sawtooth, chopped, ~1.1 → 0.85 kHz. */
export function squawkSamples(sampleRate: number, dur: number, random: () => number): Float32Array {
  const n = Math.round(dur * sampleRate);
  const raw = new Float32Array(n);
  let ph = 0;
  for (let i = 0; i < n; i++) {
    const u = i / n;
    const f = 1150 - 300 * u + (random() - 0.5) * 120;
    ph += f / sampleRate;
    const saw = 2 * (ph - Math.floor(ph)) - 1;
    const envl = Math.min(1, u / 0.06) * Math.min(1, (1 - u) / 0.3);
    raw[i] = saw * envl * 0.5;
  }
  const am = raspEnvelope(n, sampleRate, 105, 0.5, random);
  for (let i = 0; i < n; i++) raw[i] = raw[i]! * am[i]!;
  return filter(raw, biquad('bandpass', 1500, sampleRate, 1.1));
}

/** A tongue click (pure synthesis): a 15 ms band-limited tick. */
export function clickSamples(sampleRate: number, random: () => number): Float32Array {
  const n = Math.round(0.015 * sampleRate);
  const raw = new Float32Array(n);
  for (let i = 0; i < n; i++) raw[i] = (random() * 2 - 1) * Math.exp(-i / (0.003 * sampleRate));
  return filter(raw, biquad('bandpass', 2600, sampleRate, 4));
}

/** Resample by `cents` (a simple linear-interpolation speed-up, for the higher repeat). */
function lifted(x: Float32Array, cents: number): Float32Array {
  if (!cents) return x;
  const r = Math.pow(2, cents / 1200);
  const n = Math.floor(x.length / r);
  const y = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const s = i * r;
    const i0 = Math.floor(s);
    const f = s - i0;
    y[i] = (x[i0] ?? 0) * (1 - f) + (x[i0 + 1] ?? 0) * f;
  }
  return y;
}

export interface ParrotRender {
  samples: Float32Array;
  sampleRate: number;
  plan: ParrotPlan;
}

/**
 * The cockatoo's version of a recording: null when it heard too little voice. Pure; ~5 s at 48 kHz renders in well
 * under a second.
 */
export function renderParrot(rec: { samples: Float32Array; sampleRate: number }, opts: { params?: Partial<ParrotParams>; seed?: number } = {}): ParrotRender | null {
  const p = clampParrot(opts.params);
  const { samples, sampleRate } = rec;
  const segs = findSyllables(samples, sampleRate);
  if (voicedMs(segs, sampleRate) < PARROT_MIN_VOICED_MS) return null;
  const random = seededRandom(opts.seed ?? 1);
  const shifted = pitchShiftGranular(samples, sampleRate, p.semitones, p.grainMs);
  const toned = parrotTone(shifted, sampleRate, p, random);
  const plan = planParrot(segs, sampleRate, p, random);
  const out = new Float32Array(Math.ceil((plan.duration + 0.1) * sampleRate));
  const fade = Math.round(0.008 * sampleRate);
  const put = (src: Float32Array, at: number, gain = 1) => {
    const o = Math.round(at * sampleRate);
    for (let i = 0; i < src.length && o + i < out.length; i++) {
      const edge = Math.min(1, i / fade, (src.length - 1 - i) / fade);
      out[o + i] = out[o + i]! + src[i]! * gain * edge;
    }
  };
  for (const e of plan.events) {
    if (e.kind === 'voice') put(lifted(toned.subarray(e.from, e.to), e.lift), e.at);
    else if (e.kind === 'squawk') put(squawkSamples(sampleRate, e.dur, random), e.at, 0.6);
    else put(clickSamples(sampleRate, random), e.at, 0.5);
  }
  for (let i = 0; i < out.length; i++) out[i] = Math.max(-1, Math.min(1, out[i]!));
  return { samples: out, sampleRate, plan };
}
