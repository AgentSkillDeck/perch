/**
 * Echo's bird voice, v2: a bird that copies you, not your voice with effects on it. Pure sample-domain DSP (no Web
 * Audio), so it runs the same in the overlay, in the unit tests and in the A/B render script
 * (scripts/render-echo-voice.ts).
 *
 * Why the v0.1.9 accent sounded like a pitched-up person: every sound in it was the person's own voice, shifted
 * +9 semitones. Real lyrebirds (research/lyrebird-behaviour.md §5) sing pure tonal whistles, liquid notes and clicks at
 * 0.8–3 kHz, and the "plik" note sits at 1.5–2.5 kHz. A mynah or a parrot copying speech keeps the speaker's *tune*
 * and *rhythm* and makes the vowels with tones from its syrinx. So this:
 *
 *  1. analyseSpeech: tracks the speech, 10 ms a frame. It records the pitch (F0, YIN), the loudness (RMS), the
 *     zero-crossing rate (hiss: s, sh, f, t) and the first two formants (LPC peaks: the vowel colour).
 *  2. planBirdsong: turns that track into bird events:
 *     - a whistle per syllable whose pitch follows your intonation, mapped into the bird's range and exaggerated a
 *       little;
 *     - a trill on long, steady vowels;
 *     - a plik on plosives and a "tsip" on hissy consonants;
 *     - liquid glides between close syllables;
 *     - an intro whistle, and sometimes the last syllable again (the mimic's repeat).
 *  3. renderBirdsong: synthesises the events as sine whistles. Underneath sit two thin layers so the words come
 *     through: two "formant whistles" that trace F1 and F2, which is how a mynah or a parrot makes vowels (sine-wave
 *     speech), and a band-limited, formant-shifted copy of the real voice.
 *
 * `birdiness` (0..1) balances bird against words: at 1 it is nearly all whistle, at 0 the words are clear. The Den can
 * expose it later (settings `lyreBirdiness`).
 *
 * Nothing here keeps audio anywhere: every function takes buffers and returns new ones or a plan.
 */
import { findSyllables, pitchShiftGranular, seededRandom, type Segment } from './accent.js';

// ---------------------------------------------------------------------------
// Parameters
// ---------------------------------------------------------------------------

export interface BirdParams {
  /** 0 = the words come through clearly, 1 = nearly all whistle */
  birdiness: number;
  /** where the speaker's median pitch lands, Hz */
  centreHz: number;
  /** the bird's whistle range, Hz (research §5: about 0.8–3 kHz) */
  lowHz: number;
  highHz: number;
  /** a syllable this long (ms) with a steady pitch becomes a trill */
  trillMinMs: number;
  /** trill rate, Hz */
  trillHz: number;
  /** chance the last syllable is sung again at the end */
  repeatChance: number;
  /** semitones the voice layer is shifted up (pitch and formants together): a small parrot lift; more costs the words */
  voiceSemitones: number;
}

/** The default balance (settings `lyreBirdiness`). Laxman's pick from the A/B in docs/screenshots/echo-voice decides it. */
export const LYRE_BIRDINESS_DEFAULT = 0.75;

export const BIRD_DEFAULTS: Readonly<BirdParams> = {
  birdiness: LYRE_BIRDINESS_DEFAULT,
  centreHz: 1900,
  lowHz: 850,
  highHz: 3200,
  trillMinMs: 210,
  trillHz: 24,
  repeatChance: 0.55,
  voiceSemitones: 2,
};

export const BIRD_LIMITS: Readonly<Record<keyof BirdParams, readonly [number, number]>> = {
  birdiness: [0, 1],
  centreHz: [1200, 2600],
  lowHz: [600, 1400],
  highHz: [2400, 4500],
  trillMinMs: [120, 600],
  trillHz: [12, 40],
  repeatChance: [0, 1],
  voiceSemitones: [0, 9],
};

export function clampBird(p: Partial<BirdParams> = {}): BirdParams {
  const out = { ...BIRD_DEFAULTS };
  for (const k of Object.keys(BIRD_LIMITS) as (keyof BirdParams)[]) {
    const v = p[k];
    if (typeof v === 'number' && Number.isFinite(v)) {
      const [lo, hi] = BIRD_LIMITS[k];
      out[k] = Math.min(hi, Math.max(lo, v));
    }
  }
  if (out.highHz < out.lowHz * 1.5) out.highHz = out.lowHz * 1.5;
  return out;
}

/** The layer balance for a birdiness: what `birdiness` actually turns. Each is monotonic in `b`. */
export interface BirdMix {
  /** the intonation whistle (the bird's melody) */
  melody: number;
  /** the F1/F2 formant whistles (the vowels, mynah-style) */
  formant: number;
  /** the thin real voice underneath (the words) */
  voice: number;
  /** pliks, tsips and glides */
  clicks: number;
  /** how much your intonation is exaggerated (1 = as spoken) */
  expand: number;
}

export function birdMix(birdiness: number): BirdMix {
  const b = Math.min(1, Math.max(0, Number.isFinite(birdiness) ? birdiness : BIRD_DEFAULTS.birdiness));
  return {
    // tuned with Whisper on the A/B phrases (scripts/echo-voice/intelligibility.ts): louder whistles or formant
    // tones, or a bigger shift on the words layer, and the words go; these keep about 4-6 of 7 words at 0.7
    melody: 0.21 + 0.39 * b,
    formant: 0.06 + 0.12 * (1 - b),
    voice: Math.pow(1 - b, 0.9),
    clicks: 0.35 + 0.45 * b,
    expand: 1.25 + 0.6 * b,
  };
}

// ---------------------------------------------------------------------------
// Small DSP helpers
// ---------------------------------------------------------------------------

/** An RBJ biquad, applied in place. */
export function biquad(x: Float32Array, sampleRate: number, type: 'lowpass' | 'highpass' | 'bandpass', hz: number, q = Math.SQRT1_2): Float32Array {
  const w0 = (2 * Math.PI * Math.min(hz, sampleRate * 0.45)) / sampleRate;
  const cs = Math.cos(w0);
  const alpha = Math.sin(w0) / (2 * q);
  let b0: number, b1: number, b2: number;
  if (type === 'lowpass') [b0, b1, b2] = [(1 - cs) / 2, 1 - cs, (1 - cs) / 2];
  else if (type === 'highpass') [b0, b1, b2] = [(1 + cs) / 2, -(1 + cs), (1 + cs) / 2];
  else [b0, b1, b2] = [alpha, 0, -alpha];
  const a0 = 1 + alpha;
  const a1 = -2 * cs;
  const a2 = 1 - alpha;
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  for (let i = 0; i < x.length; i++) {
    const xi = x[i]!;
    const y = (b0 * xi + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2) / a0;
    x2 = x1;
    x1 = xi;
    y2 = y1;
    y1 = y;
    x[i] = y;
  }
  return x;
}

/** Low-pass then keep every `factor`-th sample. */
function decimate(x: Float32Array, sampleRate: number, factor: number): Float32Array {
  if (factor <= 1) return Float32Array.from(x);
  const y = Float32Array.from(x);
  const cut = (sampleRate / factor) * 0.42;
  biquad(y, sampleRate, 'lowpass', cut);
  biquad(y, sampleRate, 'lowpass', cut);
  const out = new Float32Array(Math.floor(y.length / factor));
  for (let i = 0; i < out.length; i++) out[i] = y[i * factor]!;
  return out;
}

function median(xs: number[]): number {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
}

const st = (hz: number) => 12 * Math.log2(hz);

// ---------------------------------------------------------------------------
// Analysis
// ---------------------------------------------------------------------------

export const HOP_S = 0.01;

export interface SpeechTrack {
  /** seconds per frame */
  hopS: number;
  /** pitch per frame, Hz; 0 = unvoiced */
  f0: Float32Array;
  /** loudness per frame (RMS, linear) */
  rms: Float32Array;
  /** zero crossings per second: hiss (s, sh, f, t bursts) is high, vowels low */
  zcr: Float32Array;
  /** first and second formants per frame, Hz; 0 = none found */
  f1: Float32Array;
  f2: Float32Array;
}

export interface PitchOptions {
  minHz?: number;
  maxHz?: number;
  /** YIN aperiodicity threshold: lower is stricter */
  threshold?: number;
}

/**
 * Pitch per 10 ms frame by YIN (de Cheveigné & Kawahara 2002): the cumulative-mean-normalised difference function,
 * the first dip under `threshold`, parabolic interpolation. Unvoiced (aperiodic or silent) frames are 0. The result is
 * median-smoothed and octave jumps against the phrase's median are folded back.
 */
export function trackPitch(x: Float32Array, sampleRate: number, opts: PitchOptions = {}): Float32Array {
  const minHz = opts.minHz ?? 70;
  const maxHz = opts.maxHz ?? 500;
  const thr = opts.threshold ?? 0.15;
  const factor = Math.max(1, Math.round(sampleRate / 12000));
  const y = decimate(x, sampleRate, factor);
  const fs = sampleRate / factor;
  const hop = HOP_S * sampleRate;
  const frames = Math.ceil(x.length / hop);
  const tauMin = Math.max(2, Math.floor(fs / maxHz));
  const tauMax = Math.ceil(fs / minHz);
  const W = Math.max(tauMax + 2, Math.round(0.03 * fs));
  const d = new Float64Array(tauMax + 2);
  const out = new Float32Array(frames);
  // a frame quieter than this (from the loudest) is not worth a pitch
  let peak = 0;
  for (let i = 0; i < y.length; i++) peak = Math.max(peak, Math.abs(y[i]!));
  const gate = Math.max(0.003, peak * 0.03);
  for (let k = 0; k < frames; k++) {
    const c = Math.round((k * hop) / factor);
    const a = c - (W >> 1);
    if (a < 0 || a + W + tauMax >= y.length) continue;
    let e = 0;
    for (let j = 0; j < W; j++) e += y[a + j]! * y[a + j]!;
    if (Math.sqrt(e / W) < gate) continue;
    d[0] = 1;
    let run = 0;
    let tau = -1;
    let bestTau = -1;
    let best = Infinity;
    for (let t = 1; t <= tauMax; t++) {
      let s = 0;
      for (let j = 0; j < W; j++) {
        const diff = y[a + j]! - y[a + j + t]!;
        s += diff * diff;
      }
      run += s;
      d[t] = run > 0 ? (s * t) / run : 1;
      if (t >= tauMin) {
        if (d[t]! < best) {
          best = d[t]!;
          bestTau = t;
        }
        if (tau < 0 && d[t]! < thr) tau = t;
      }
    }
    if (tau > 0) {
      // walk down to the bottom of this dip
      while (tau + 1 <= tauMax && d[tau + 1]! < d[tau]!) tau++;
    } else if (best < thr * 2.4) tau = bestTau;
    else continue;
    const l = d[tau - 1] ?? d[tau]!;
    const r = tau + 1 <= tauMax ? d[tau + 1]! : d[tau]!;
    const den = l - 2 * d[tau]! + r;
    const shift = den > 1e-9 ? Math.max(-0.5, Math.min(0.5, (l - r) / (2 * den))) : 0;
    out[k] = fs / (tau + shift);
  }
  return cleanPitch(out);
}

/** Fold octave errors back to the median, drop one-frame blips, median-smooth over 5 frames. */
function cleanPitch(f0: Float32Array): Float32Array {
  const voiced: number[] = [];
  for (const v of f0) if (v > 0) voiced.push(v);
  if (!voiced.length) return f0;
  const m = median(voiced);
  const a = Float32Array.from(f0, (v) => {
    if (v <= 0) return 0;
    let f = v;
    while (f > m * 1.75) f /= 2;
    while (f < m / 1.75) f *= 2;
    return f;
  });
  // isolated voiced frames are noise
  for (let k = 0; k < a.length; k++) if (a[k]! > 0 && !(a[k - 1]! > 0) && !(a[k + 1]! > 0)) a[k] = 0;
  const out = new Float32Array(a.length);
  for (let k = 0; k < a.length; k++) {
    if (!(a[k]! > 0)) continue;
    const w: number[] = [];
    for (let j = k - 2; j <= k + 2; j++) if (a[j]! > 0) w.push(a[j]!);
    out[k] = median(w);
  }
  return out;
}

/** Zero crossings per second for each 10 ms frame (on the full-rate signal). */
export function zeroCrossings(x: Float32Array, sampleRate: number): Float32Array {
  const hop = Math.round(HOP_S * sampleRate);
  const frames = Math.ceil(x.length / hop);
  const out = new Float32Array(frames);
  for (let k = 0; k < frames; k++) {
    const a = k * hop;
    const b = Math.min(x.length, a + hop);
    let n = 0;
    for (let i = a + 1; i < b; i++) if ((x[i - 1]! < 0) !== (x[i]! < 0)) n++;
    out[k] = b > a ? (n / (b - a)) * sampleRate : 0;
  }
  return out;
}

/**
 * The first two formants per frame from an LPC envelope (autocorrelation + Levinson-Durbin, order 12 at about
 * 11 kHz): the two lowest peaks of 1/|A| between 200 Hz and 3.2 kHz, F1 under 1.1 kHz. Only voiced frames.
 */
export function trackFormants(x: Float32Array, sampleRate: number, f0: Float32Array): { f1: Float32Array; f2: Float32Array } {
  const factor = Math.max(1, Math.round(sampleRate / 11000));
  const y = decimate(x, sampleRate, factor);
  const fs = sampleRate / factor;
  // pre-emphasis
  for (let i = y.length - 1; i > 0; i--) y[i] = y[i]! - 0.94 * y[i - 1]!;
  const order = 12;
  const W = Math.round(0.025 * fs);
  const hop = HOP_S * sampleRate;
  const win = new Float64Array(W);
  for (let j = 0; j < W; j++) win[j] = 0.54 - 0.46 * Math.cos((2 * Math.PI * j) / (W - 1));
  const f1 = new Float32Array(f0.length);
  const f2 = new Float32Array(f0.length);
  const seg = new Float64Array(W);
  const r = new Float64Array(order + 1);
  const bins = 160;
  const env = new Float64Array(bins);
  const binHz = (b: number) => 200 + (b * 3000) / (bins - 1);
  for (let k = 0; k < f0.length; k++) {
    if (!(f0[k]! > 0)) continue;
    const a0 = Math.round((k * hop) / factor) - (W >> 1);
    if (a0 < 0 || a0 + W > y.length) continue;
    for (let j = 0; j < W; j++) seg[j] = y[a0 + j]! * win[j]!;
    for (let l = 0; l <= order; l++) {
      let s = 0;
      for (let j = l; j < W; j++) s += seg[j]! * seg[j - l]!;
      r[l] = s;
    }
    if (r[0]! <= 1e-12) continue;
    r[0] = r[0]! * 1.0001;
    const a = levinson(r, order);
    if (!a) continue;
    for (let b = 0; b < bins; b++) {
      const w = (2 * Math.PI * binHz(b)) / fs;
      let re = 0;
      let im = 0;
      for (let i = 0; i <= order; i++) {
        re += a[i]! * Math.cos(w * i);
        im -= a[i]! * Math.sin(w * i);
      }
      env[b] = 1 / Math.max(1e-9, re * re + im * im);
    }
    const peaks: number[] = [];
    for (let b = 1; b < bins - 1; b++) if (env[b]! > env[b - 1]! && env[b]! >= env[b + 1]!) peaks.push(binHz(b));
    const p1 = peaks.find((p) => p >= 250 && p <= 1100);
    if (p1 === undefined) continue;
    const p2 = peaks.find((p) => p >= Math.max(800, p1 + 250) && p <= 3000);
    f1[k] = p1;
    f2[k] = p2 ?? 0;
  }
  return { f1: smoothTrack(f1), f2: smoothTrack(f2) };
}

/** LPC coefficients a[0..order] (a[0] = 1), or null when the recursion is unstable. */
function levinson(r: Float64Array, order: number): Float64Array | null {
  const a = new Float64Array(order + 1);
  const tmp = new Float64Array(order + 1);
  a[0] = 1;
  let err = r[0]!;
  for (let i = 1; i <= order; i++) {
    let acc = r[i]!;
    for (let j = 1; j < i; j++) acc += a[j]! * r[i - j]!;
    const k = -acc / err;
    if (!Number.isFinite(k) || Math.abs(k) >= 1) return null;
    tmp.set(a);
    for (let j = 1; j < i; j++) a[j] = tmp[j]! + k * tmp[i - j]!;
    a[i] = k;
    err *= 1 - k * k;
  }
  return a;
}

/** Median of 5 over the non-zero frames (a formant jumping for one frame is a tracking slip). */
function smoothTrack(v: Float32Array): Float32Array {
  const out = new Float32Array(v.length);
  for (let k = 0; k < v.length; k++) {
    if (!(v[k]! > 0)) continue;
    const w: number[] = [];
    for (let j = k - 2; j <= k + 2; j++) if (v[j]! > 0) w.push(v[j]!);
    out[k] = median(w);
  }
  return out;
}

/** Everything the planner needs from a recording. */
export function analyseSpeech(x: Float32Array, sampleRate: number): SpeechTrack {
  const hop = Math.round(HOP_S * sampleRate);
  const frames = Math.ceil(x.length / hop);
  const rms = new Float32Array(frames);
  for (let k = 0; k < frames; k++) {
    let s = 0;
    const a = k * hop;
    const b = Math.min(x.length, a + hop);
    for (let i = a; i < b; i++) s += x[i]! * x[i]!;
    rms[k] = Math.sqrt(s / Math.max(1, b - a));
  }
  const f0 = trackPitch(x, sampleRate);
  const n = Math.min(frames, f0.length);
  const f0n = f0.length === frames ? f0 : Float32Array.from({ length: frames }, (_, k) => (k < n ? f0[k]! : 0));
  const { f1, f2 } = trackFormants(x, sampleRate, f0n);
  return { hopS: HOP_S, f0: f0n, rms, zcr: zeroCrossings(x, sampleRate), f1, f2 };
}

// ---------------------------------------------------------------------------
// Mapping your pitch into the bird's
// ---------------------------------------------------------------------------

/**
 * Your pitch, in the bird's range: the phrase's median lands on `centreHz` and every deviation from it (in semitones)
 * is multiplied by `expand`, so a question still rises and a statement still falls, only more so, the way a mimic
 * overdoes a tune. Clamped to [lowHz, highHz].
 */
export function mapPitch(hz: number, medianHz: number, p: Pick<BirdParams, 'centreHz' | 'lowHz' | 'highHz'>, expand: number): number {
  if (!(hz > 0) || !(medianHz > 0)) return p.centreHz;
  const f = p.centreHz * Math.pow(2, ((st(hz) - st(medianHz)) * expand) / 12);
  return Math.min(p.highHz, Math.max(p.lowHz, f));
}

// ---------------------------------------------------------------------------
// The plan
// ---------------------------------------------------------------------------

export type BirdEvent =
  /** a whistle: per-frame frequency and level from `at` (seconds); `trill` chops it at `trillHz` */
  | { kind: 'whistle'; at: number; hz: number[]; amp: number[]; trill: boolean; role: 'intro' | 'syllable' | 'repeat' | 'glide' }
  /** a plik: the lyrebird's short metallic note, on a plosive */
  | { kind: 'plik'; at: number; hz: number }
  /** a tsip: a very short high sweep, on a hiss (s, sh, f) */
  | { kind: 'tsip'; at: number; hz: number }
  /** the thin real voice: samples [from, to) of the source at `at` */
  | { kind: 'voice'; at: number; from: number; to: number; repeat: boolean }
  /** the formant whistles for frames [fromFrame, toFrame) of the track at `at` */
  | { kind: 'formant'; at: number; fromFrame: number; toFrame: number };

export interface BirdPlan {
  events: BirdEvent[];
  /** seconds */
  duration: number;
  /** where the speech itself starts, seconds (after the intro) */
  speechAt: number;
  repeated: boolean;
  /** what the whistles were mapped from: the phrase's median pitch, Hz */
  medianHz: number;
}

/** Syllables from a track (frames): runs of loud frames, chopped at dips, as frame indices [start, end). */
export function trackSyllables(t: SpeechTrack): [number, number][] {
  // reuse the recording segmenter on a stand-in signal: the RMS envelope at one "sample" a frame
  const sr = 1 / t.hopS;
  const segs: Segment[] = findSyllables(upsampleEnvelope(t.rms), sr * 10, 380);
  return segs.map((s) => [Math.floor(s.start / 10), Math.ceil(s.end / 10)] as [number, number]).filter(([a, b]) => b - a >= 3);
}

/** findSyllables works on 10 ms RMS frames of a signal; give it a constant-per-frame signal at 10 samples a frame. */
function upsampleEnvelope(rms: Float32Array): Float32Array {
  const out = new Float32Array(rms.length * 10);
  for (let k = 0; k < rms.length; k++) out.fill(rms[k]!, k * 10, k * 10 + 10);
  return out;
}

const PLIK_HZ = 2050;

/**
 * Lay the song out. The speech keeps its own timing (that is the rhythm you hear in the copy), shifted to start after
 * an intro whistle. Each syllable becomes a whistle that follows the mapped pitch with the syllable's loudness, a
 * trill when it is long and steady; a plosive onset gets a plik, a hiss a tsip; close syllables are joined by a liquid
 * glide; and with `repeatChance` the last syllable comes again, a little higher, after a short pause.
 * `sampleRate` is the source's (for the voice-layer events); `random` is seeded by the caller.
 */
export function planBirdsong(t: SpeechTrack, sampleRate: number, p: BirdParams, random: () => number): BirdPlan {
  const mix = birdMix(p.birdiness);
  const voicedHz: number[] = [];
  for (const v of t.f0) if (v > 0) voicedHz.push(v);
  const medianHz = median(voicedHz) || 160;
  const sylls = trackSyllables(t);
  const events: BirdEvent[] = [];
  if (!sylls.length) return { events, duration: 0, speechAt: 0, repeated: false, medianHz };
  const peak = t.rms.reduce((m, v) => Math.max(m, v), 0) || 1;
  const hop = t.hopS;

  // the intro: a quick rising "wee" then a falling slur, the lyrebird's pick-up before a phrase
  const introLen = 0.16 + random() * 0.06;
  const introFrames = Math.round(introLen / hop);
  const lo = p.centreHz * (0.8 + random() * 0.1);
  const hi = Math.min(p.highHz, p.centreHz * (1.35 + random() * 0.25));
  const introHz: number[] = [];
  const introAmp: number[] = [];
  for (let i = 0; i < introFrames; i++) {
    const u = i / Math.max(1, introFrames - 1);
    introHz.push(u < 0.4 ? lo * Math.pow(hi / lo, u / 0.4) : hi * Math.pow(lo / hi, ((u - 0.4) / 0.6) * 0.8));
    introAmp.push(0.75 * Math.sin(Math.PI * Math.min(1, u * 1.1)));
  }
  events.push({ kind: 'whistle', at: 0, hz: introHz, amp: introAmp, trill: false, role: 'intro' });

  const first = sylls[0]![0];
  const speechAt = introLen + 0.08;
  const timeOf = (frame: number) => speechAt + (frame - first) * hop;
  const sourceSample = (frame: number) => Math.max(0, Math.min(Math.round(frame * hop * sampleRate), Math.round(t.rms.length * hop * sampleRate)));

  // per-syllable whistles
  const whistleOf = (a: number, b: number, lift = 0): { hz: number[]; amp: number[]; trill: boolean } => {
    const hz: number[] = [];
    const amp: number[] = [];
    // fill unvoiced frames from the nearest voiced one (consonants inside a syllable keep the line going, quieter)
    let lastHz = 0;
    const firstVoiced = (() => {
      for (let k = a; k < b; k++) if (t.f0[k]! > 0) return t.f0[k]!;
      return 0;
    })();
    let voicedN = 0;
    const semis: number[] = [];
    for (let k = a; k < b; k++) {
      const f = t.f0[k]! > 0 ? t.f0[k]! : lastHz || firstVoiced;
      if (t.f0[k]! > 0) {
        lastHz = t.f0[k]!;
        voicedN++;
        semis.push(st(t.f0[k]!));
      }
      const bird = (f > 0 ? mapPitch(f, medianHz, p, mix.expand) : p.centreHz * 0.95) * Math.pow(2, lift / 12);
      hz.push(Math.min(p.highHz, bird));
      const level = Math.min(1, Math.pow(t.rms[k]! / peak, 0.7));
      amp.push(level * (t.f0[k]! > 0 ? 1 : 0.25));
    }
    // a bird slurs into a note: each syllable starts with a quick down-sweep from above (a "tseeu"), steeper the
    // birdier it is, over the first 40 ms
    const slur = Math.pow(2, (2 + 5 * p.birdiness) / 12);
    for (let i = 0; i < Math.min(4, hz.length); i++) hz[i] = Math.min(p.highHz * 1.15, hz[i]! * Math.pow(slur, 1 - i / 4));
    const steady = semis.length > 3 && Math.max(...semis) - Math.min(...semis) < 2.5;
    const trill = voicedN * hop * 1000 >= p.trillMinMs && steady;
    return { hz, amp, trill };
  };

  let lastEndHz = 0;
  let lastEnd = -1;
  let lastClick = -Infinity;
  for (const [a, b] of sylls) {
    const w = whistleOf(a, b);
    const at = timeOf(a);
    // a liquid glide from the last note into this one, when they are close
    if (lastEnd >= 0 && lastEndHz > 0) {
      const gapFrames = a - lastEnd;
      if (gapFrames >= 2 && gapFrames <= 22) {
        const n = gapFrames;
        const to = w.hz[0]!;
        const hz: number[] = [];
        const amp: number[] = [];
        for (let i = 0; i < n; i++) {
          const u = i / Math.max(1, n - 1);
          hz.push(lastEndHz * Math.pow(to / lastEndHz, u * u * (3 - 2 * u)));
          amp.push(0.22 * Math.sin(Math.PI * u));
        }
        events.push({ kind: 'whistle', at: timeOf(lastEnd), hz, amp, trill: false, role: 'glide' });
      }
    }
    // consonants: a hiss before the vowel gets a tsip, a sudden onset from quiet gets a plik
    let hissAt = -1;
    for (let k = Math.max(0, a - 3); k < Math.min(b, a + 8); k++) {
      if (t.zcr[k]! > 2600 && t.rms[k]! > peak * 0.04 && !(t.f0[k]! > 0)) {
        hissAt = k;
        break;
      }
    }
    const before = Math.min(...Array.from({ length: 3 }, (_, i) => t.rms[a - 1 - i] ?? 0));
    const onset = Math.max(...Array.from({ length: 3 }, (_, i) => t.rms[a + i] ?? 0));
    if (hissAt >= 0 && timeOf(hissAt) - lastClick > 0.09) {
      events.push({ kind: 'tsip', at: timeOf(hissAt), hz: Math.min(p.highHz * 1.15, 3000 + random() * 600) });
      lastClick = timeOf(hissAt);
    } else if (onset > peak * 0.2 && before < onset * 0.3 && at - lastClick > 0.09) {
      events.push({ kind: 'plik', at: Math.max(0, at - 0.012), hz: PLIK_HZ * (0.92 + random() * 0.16) });
      lastClick = at;
    }
    events.push({ kind: 'whistle', at, ...w, role: 'syllable' });
    events.push({ kind: 'formant', at, fromFrame: a, toFrame: b });
    events.push({ kind: 'voice', at, from: sourceSample(a), to: sourceSample(b), repeat: false });
    lastEndHz = w.hz[w.hz.length - 1]!;
    lastEnd = b;
  }
  let end = timeOf(lastEnd);

  // the mimic's repeat: the last syllable again, higher and trilled at the end
  const repeated = random() < p.repeatChance;
  if (repeated) {
    const [a, b] = sylls[sylls.length - 1]!;
    const at = end + 0.16 + random() * 0.08;
    const w = whistleOf(a, b, 2);
    const n = w.amp.length;
    for (let i = 0; i < n; i++) w.amp[i] = w.amp[i]! * (0.85 - 0.25 * (i / n));
    events.push({ kind: 'plik', at: at - 0.05, hz: PLIK_HZ });
    events.push({ kind: 'whistle', at, hz: w.hz, amp: w.amp, trill: true, role: 'repeat' });
    events.push({ kind: 'voice', at, from: sourceSample(a), to: sourceSample(b), repeat: true });
    end = at + (b - a) * hop;
  }
  return { events, duration: end + 0.12, speechAt, repeated, medianHz };
}

// ---------------------------------------------------------------------------
// Synthesis
// ---------------------------------------------------------------------------

/**
 * One whistle into `out`: a phase-continuous sine following `hz` (one value a frame, interpolated per sample) at the
 * level `amp`, with a faint second harmonic (a syrinx whistle is nearly pure), a slight fast vibrato, and when
 * `trill` a fast on-off chop at `trillHz`.
 */
function addWhistle(
  out: Float32Array, sampleRate: number, at: number, hopS: number, hz: readonly number[], amp: readonly number[], gain: number, trill: boolean, trillHz: number,
  warble: { hz: number; depth: number } = { hz: 7, depth: 0.012 },
): void {
  if (!hz.length) return;
  const start = Math.round(at * sampleRate);
  const perFrame = hopS * sampleRate;
  const len = Math.round(hz.length * perFrame);
  const edge = Math.max(1, Math.round(0.008 * sampleRate));
  let phase = 0;
  let ph2 = 0;
  for (let i = 0; i < len; i++) {
    const o = start + i;
    if (o < 0 || o >= out.length) continue;
    const fpos = i / perFrame;
    const k = Math.min(hz.length - 1, Math.floor(fpos));
    const k2 = Math.min(hz.length - 1, k + 1);
    const u = fpos - k;
    const f = hz[k]! * (1 - u) + hz[k2]! * u;
    const a = amp[k]! * (1 - u) + amp[k2]! * u;
    const tsec = i / sampleRate;
    const vib = 1 + warble.depth * Math.sin(2 * Math.PI * warble.hz * tsec);
    phase += (2 * Math.PI * f * vib) / sampleRate;
    ph2 += (4 * Math.PI * f * vib) / sampleRate;
    let env = a;
    if (i < edge) env *= i / edge;
    if (len - i < edge) env *= (len - i) / edge;
    if (trill) env *= 0.25 + 0.75 * Math.pow(0.5 + 0.5 * Math.cos(2 * Math.PI * trillHz * tsec), 1.5);
    out[o] += gain * env * (Math.sin(phase) + 0.12 * Math.sin(ph2));
  }
}

/** The plik: two very short notes falling a little, with a sharp attack and a metallic overtone (lyre-voices.ts). */
function addPlik(out: Float32Array, sampleRate: number, at: number, hz: number, gain: number): void {
  const len = Math.round(0.045 * sampleRate);
  const start = Math.round(at * sampleRate);
  let phase = 0;
  let ph3 = 0;
  for (let i = 0; i < len; i++) {
    const o = start + i;
    if (o < 0 || o >= out.length) continue;
    const t = i / sampleRate;
    const f = hz * (1.12 - 0.18 * Math.min(1, t / 0.03));
    phase += (2 * Math.PI * f) / sampleRate;
    ph3 += (2 * Math.PI * f * 2.76) / sampleRate;
    const env = Math.min(1, t / 0.0015) * Math.exp(-t / 0.011);
    out[o] += gain * env * (Math.sin(phase) + 0.3 * Math.sin(ph3));
  }
}

/** The tsip: a 25 ms high down-sweep, for a hiss. */
function addTsip(out: Float32Array, sampleRate: number, at: number, hz: number, gain: number): void {
  const len = Math.round(0.028 * sampleRate);
  const start = Math.round(at * sampleRate);
  let phase = 0;
  for (let i = 0; i < len; i++) {
    const o = start + i;
    if (o < 0 || o >= out.length) continue;
    const u = i / len;
    phase += (2 * Math.PI * hz * (1.1 - 0.25 * u)) / sampleRate;
    out[o] += gain * Math.sin(Math.PI * u) * Math.sin(phase);
  }
}

/**
 * The formant whistles for a stretch of the track: two sines on F1 and F2 (scaled up into the bird's register by
 * `scale`, so the vowel shape is kept), at the frame loudness. This is sine-wave speech, the way a mynah makes vowels.
 */
function addFormants(out: Float32Array, sampleRate: number, at: number, t: SpeechTrack, from: number, to: number, gain: number, scale: number, peak: number, floorHz: number): void {
  const hz1: number[] = [];
  const hz2: number[] = [];
  const a1: number[] = [];
  const a2: number[] = [];
  let l1 = 0, l2 = 0;
  for (let k = from; k < to; k++) {
    const voiced = t.f1[k]! > 0;
    if (voiced) l1 = t.f1[k]!;
    if (t.f2[k]! > 0) l2 = t.f2[k]!;
    // F1 is kept above the bird's floor: a chesty low tone would undo the whistle
    hz1.push(Math.max(floorHz, (l1 || 500) * scale));
    hz2.push(Math.min(4200, Math.max(floorHz * 1.3, (l2 || 1500) * scale)));
    const lv = Math.min(1, Math.pow(t.rms[k]! / peak, 0.7));
    a1.push(voiced ? lv : 0);
    a2.push(voiced && t.f2[k]! > 0 ? lv * 0.7 : 0);
  }
  addWhistle(out, sampleRate, at, t.hopS, hz1, a1, gain * 0.5, false, 0);
  addWhistle(out, sampleRate, at, t.hopS, hz2, a2, gain, false, 0);
}

/** The words layer's band: thin, but wide enough to keep the vowels (F1 above ~650 Hz, F2, F3). */
const VOICE_LOW_HZ = 650;
const VOICE_HIGH_HZ = 5000;

export interface RenderOptions {
  params?: Partial<BirdParams>;
  seed?: number;
  /** output sample rate (default: the source's) */
  sampleRate?: number;
}

export interface Birdsong {
  samples: Float32Array;
  sampleRate: number;
  plan: BirdPlan;
}

/** Less voiced sound than this (ms) and there is nothing to copy. */
export const MIN_SONG_VOICED_MS = 150;

/**
 * The whole bird voice for a recording (mono samples), or null when it heard too little voice to copy. Deterministic
 * for a seed.
 */
export function renderBirdsong(samples: Float32Array, sampleRate: number, opts: RenderOptions = {}): Birdsong | null {
  const p = clampBird(opts.params);
  const track = analyseSpeech(samples, sampleRate);
  let voiced = 0;
  for (const v of track.f0) if (v > 0) voiced++;
  if (voiced * track.hopS * 1000 < MIN_SONG_VOICED_MS) return null;
  const plan = planBirdsong(track, sampleRate, p, seededRandom(opts.seed ?? 1));
  return synthesise(plan, track, p, { samples, sampleRate });
}

/**
 * Render a plan. `source` is the real voice for the thin words layer (absent for a text-modelled phrase: then the
 * caller plays the words some other way, or not at all).
 */
export function synthesise(plan: BirdPlan, track: SpeechTrack, p: BirdParams, source: { samples: Float32Array; sampleRate: number } | null, outRate?: number): Birdsong {
  const sr = outRate ?? source?.sampleRate ?? 24000;
  const mix = birdMix(p.birdiness);
  const out = new Float32Array(Math.ceil((plan.duration + 0.1) * sr));
  const peak = track.rms.reduce((m, v) => Math.max(m, v), 0) || 1;
  // the voice layer: shifted up (formants with it), band-limited to 1.1–4.2 kHz so it is thin and reedy
  let voice: Float32Array | null = null;
  if (source && mix.voice > 0.01) {
    voice = p.voiceSemitones > 0 ? pitchShiftGranular(source.samples, source.sampleRate, p.voiceSemitones, 40) : Float32Array.from(source.samples);
    for (const [type, hz] of [['highpass', VOICE_LOW_HZ], ['highpass', VOICE_LOW_HZ], ['lowpass', VOICE_HIGH_HZ], ['lowpass', VOICE_HIGH_HZ]] as const) biquad(voice, source.sampleRate, type, hz);
    // level it by its loudness while sounding (not its peak: speech is spiky), so a layer gain means the same for
    // every voice: an RMS of 0.5, about a whistle's at full level
    let vp = 0;
    for (let i = 0; i < voice.length; i++) vp = Math.max(vp, Math.abs(voice[i]!));
    let ss = 0;
    let n = 0;
    for (let i = 0; i < voice.length; i++) {
      if (Math.abs(voice[i]!) < vp * 0.05) continue;
      ss += voice[i]! * voice[i]!;
      n++;
    }
    const vr = n ? Math.sqrt(ss / n) : 0;
    if (vr > 1e-6) for (let i = 0; i < voice.length; i++) voice[i] = (voice[i]! / vr) * 0.5;
  }
  for (const e of plan.events) {
    switch (e.kind) {
      case 'whistle': {
        const g = e.role === 'glide' ? mix.clicks : e.role === 'intro' ? 0.8 : mix.melody;
        // the syllables warble fast (the syrinx's quaver, a lyrebird's liquid note): deeper the birdier it is
        const warble = e.role === 'syllable' || e.role === 'repeat' ? { hz: 17, depth: 0.008 + 0.022 * p.birdiness } : undefined;
        addWhistle(out, sr, e.at, track.hopS, e.hz, e.amp, g * 0.5, e.trill, p.trillHz, warble);
        break;
      }
      case 'plik':
        addPlik(out, sr, e.at, e.hz, mix.clicks * 0.45);
        break;
      case 'tsip':
        addTsip(out, sr, e.at, e.hz, mix.clicks * 0.3);
        break;
      case 'formant':
        if (mix.formant > 0.01) addFormants(out, sr, e.at, track, e.fromFrame, e.toFrame, mix.formant * 0.32, 1.6, peak, p.lowHz * 0.9);
        break;
      case 'voice': {
        if (!voice || !source) break;
        const g = mix.voice * (e.repeat ? 0.6 : 1) * 0.8;
        const ratio = source.sampleRate / sr;
        const start = Math.round(e.at * sr);
        const len = Math.round((e.to - e.from) / ratio);
        const edge = Math.max(1, Math.round(0.01 * sr));
        for (let i = 0; i < len; i++) {
          const o = start + i;
          if (o < 0 || o >= out.length) continue;
          const si = Math.floor(e.from + i * ratio);
          if (si >= voice.length) break;
          let env = 1;
          if (i < edge) env = i / edge;
          if (len - i < edge) env = Math.min(env, (len - i) / edge);
          out[o] += g * env * voice[si]!;
        }
        break;
      }
    }
  }
  // normalise to a sensible level with a soft limit
  let mx = 0;
  for (let i = 0; i < out.length; i++) mx = Math.max(mx, Math.abs(out[i]!));
  const k = mx > 1e-6 ? 0.8 / mx : 1;
  for (let i = 0; i < out.length; i++) out[i] = Math.tanh(out[i]! * k * 1.1) / Math.tanh(1.1);
  return { samples: out, sampleRate: sr, plan };
}

// ---------------------------------------------------------------------------
// A phrase from its text (when no speech audio can be had)
// ---------------------------------------------------------------------------

/** Syllables in a word: vowel groups, a silent final e dropped, at least one. */
export function syllableCount(word: string): number {
  const w = word.toLowerCase().replace(/[^a-z]/g, '');
  if (!w) return 0;
  const groups = w.replace(/e$/, '').match(/[aeiouy]+/g);
  return Math.max(1, groups ? groups.length : 1);
}

/**
 * A speech track modelled from text: each word's syllables at about 5 a second, a stress on the first syllable of a
 * longer word, a falling line (declination) ending in a fall, or a rise for a question, a plosive or a hiss at a
 * word's start where its spelling says so. Feeds planBirdsong like a recording does.
 */
export function textTrack(text: string, random: () => number = Math.random): SpeechTrack {
  const words = text.match(/[\p{L}\p{N}']+/gu) ?? [];
  const question = /\?\s*$/.test(text);
  const hop = HOP_S;
  const f0: number[] = [];
  const rms: number[] = [];
  const zcr: number[] = [];
  const pad = (n: number) => {
    for (let i = 0; i < n; i++) {
      f0.push(0);
      rms.push(0.001);
      zcr.push(500);
    }
  };
  pad(8);
  const total = words.reduce((n, w) => n + syllableCount(w), 0) || 1;
  let s = 0;
  for (const word of words) {
    const n = Math.max(1, syllableCount(word));
    const lw = word.toLowerCase();
    if (/^(s|sh|f|th|ch|z|c[ei])/.test(lw)) for (let i = 0; i < 6; i++) (f0.push(0), rms.push(0.08), zcr.push(4200));
    for (let i = 0; i < n; i++) {
      const u = s / Math.max(1, total - 1);
      let semis = 3 - 5 * u;
      if (i === 0 && n > 1) semis += 2.5;
      if (s === total - 1) semis += question ? 6 : -2;
      const base = 200 * Math.pow(2, semis / 12);
      const frames = Math.round((s === total - 1 ? 0.26 : 0.16 + random() * 0.05) / hop);
      for (let k = 0; k < frames; k++) {
        const v = k / frames;
        const glide = s === total - 1 ? (question ? 1 + 0.25 * v : 1 - 0.12 * v) : 1;
        f0.push(base * glide);
        rms.push(0.3 * Math.sin(Math.PI * Math.min(1, 0.15 + v * 0.85)) + 0.05);
        zcr.push(600);
      }
      s++;
      if (i < n - 1) (f0.push(0), rms.push(0.01), zcr.push(800), f0.push(0), rms.push(0.01), zcr.push(800));
    }
    pad(7);
  }
  pad(8);
  const F = (a: number[]) => Float32Array.from(a);
  return { hopS: hop, f0: F(f0), rms: F(rms), zcr: F(zcr), f1: new Float32Array(f0.length), f2: new Float32Array(f0.length) };
}

/** A learned phrase with no speech audio: the bird song from the text model (the words layer is the caller's). */
export function renderTextBirdsong(text: string, sampleRate: number, opts: Omit<RenderOptions, 'sampleRate'> = {}): Birdsong | null {
  const p = clampBird(opts.params);
  const random = seededRandom(opts.seed ?? 1);
  const track = textTrack(text, random);
  if (!track.f0.some((v) => v > 0)) return null;
  const plan = planBirdsong(track, sampleRate, p, random);
  // no recording: no voice layer (the caller plays the words with the system voice)
  plan.events = plan.events.filter((e) => e.kind !== 'voice');
  return synthesise(plan, track, p, null, sampleRate);
}
