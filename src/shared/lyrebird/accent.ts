/**
 * The lyrebird's "bird accent" for your voice: the pure DSP and planning half (no Web Audio, so it is unit-tested on
 * plain sample buffers). src/renderer/voice/mimic.ts renders the plan through Web Audio (a whistly band-pass, a fast
 * warble from a modulated delay line, chirps and trills from oscillators) on an OfflineAudioContext.
 *
 * How the accent is made (and why it is not a chipmunk speed-up):
 *  1. pitchShiftGranular: overlapping Hann-windowed grains (~46 ms, 4× overlap) are each resampled up by the pitch
 *     ratio and laid back at their ORIGINAL times. The pitch rises (+9 semitones by default) while the timing stays
 *     exactly the same: a 2 s phrase is still 2 s long. A plain speed-up would make it shorter.
 *  2. findSyllables: a 10 ms RMS envelope finds the voiced runs; long runs are chopped at their quietest point so the
 *     words come out as separate bird-like syllables.
 *  3. planAccent: the syllables are laid out with short gaps, a chirp or trill in most gaps, a pick-up "plik" before
 *     and a flourish after, and sometimes the last word again after a trill, the way a mimic repeats a phrase's end.
 *
 * Nothing here keeps audio anywhere: every function takes a buffer and returns a new one or a plan of offsets.
 */

export interface AccentParams {
  /** pitch shift up, semitones (time-preserving) */
  semitones: number;
  /** granular grain length, ms */
  grainMs: number;
  /** warble (vibrato) rate, Hz */
  vibratoHz: number;
  /** warble depth, cents */
  vibratoCents: number;
  /** centre of the whistly band-pass, Hz */
  bandHz: number;
  /** band-pass Q */
  bandQ: number;
  /** how much of the un-banded (high-passed) voice is kept, for the words to stay clear (0..1) */
  dryMix: number;
  /** chance of a chirp or trill in a gap between syllables */
  chirpChance: number;
  /** chance the last word is repeated at the end */
  repeatChance: number;
  /** voiced runs longer than this are chopped into syllables, ms */
  maxSyllableMs: number;
  /** pause added between syllables, ms */
  gapMs: number;
}

export const ACCENT_DEFAULTS: Readonly<AccentParams> = {
  semitones: 9,
  grainMs: 46,
  vibratoHz: 11,
  vibratoCents: 55,
  bandHz: 2300,
  bandQ: 1.2,
  dryMix: 0.45,
  chirpChance: 0.7,
  repeatChance: 0.45,
  maxSyllableMs: 380,
  gapMs: 70,
};

/** Each parameter's safe range: kept up high enough to sound like a bird, low enough for the words to survive. */
export const ACCENT_LIMITS: Readonly<Record<keyof AccentParams, readonly [number, number]>> = {
  semitones: [5, 12],
  grainMs: [20, 90],
  vibratoHz: [6, 16],
  vibratoCents: [15, 120],
  bandHz: [1200, 3500],
  bandQ: [0.5, 4],
  dryMix: [0.15, 0.8],
  chirpChance: [0, 1],
  repeatChance: [0, 1],
  maxSyllableMs: [150, 800],
  gapMs: [20, 200],
};

export function clampAccent(p: Partial<AccentParams> = {}): AccentParams {
  const out = { ...ACCENT_DEFAULTS };
  for (const k of Object.keys(ACCENT_LIMITS) as (keyof AccentParams)[]) {
    const v = p[k];
    if (typeof v === 'number' && Number.isFinite(v)) {
      const [lo, hi] = ACCENT_LIMITS[k];
      out[k] = Math.min(hi, Math.max(lo, v));
    }
  }
  return out;
}

/** The most it records: about 5 s. */
export const MAX_RECORD_MS = 5000;
/** Less voiced sound than this and it heard nothing worth copying. */
export const MIN_VOICED_MS = 150;
/** A short "thinking" beat before it repeats you (a mimic never answers instantly). */
export const REPLY_DELAY_MS = 650;

/** Pitch ratio for a shift in semitones. */
export function pitchRatio(semitones: number): number {
  return Math.pow(2, semitones / 12);
}

/** Modulated-delay depth (seconds) that gives a vibrato of ±`cents` at `hz`: Δf/f = 2π·hz·D. */
export function vibratoDelayDepth(hz: number, cents: number): number {
  return (Math.pow(2, cents / 1200) - 1) / (2 * Math.PI * hz);
}

/** A small seeded PRNG (mulberry32), so a phrase's chirps are reproducible in tests and the preview clip. */
export function seededRandom(seed: number): () => number {
  let a = seed >>> 0 || 0x9e3779b9;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Time-preserving granular pitch shift. Output has the same length as the input; each grain of `grainMs` is read
 * `ratio` times faster around its own centre and overlap-added (Hann, hop = grain / 4) at the same place.
 *
 * Grains read side by side would land out of phase with each other (by hop·(1 − ratio) source samples) and partly
 * cancel, which sounds hollow and smears the pitch. So, like WSOLA, each grain's source centre is nudged by up to
 * ±`ALIGN_MS` to the offset that best matches what is already in the output; timing drifts by at most that much.
 */
const ALIGN_MS = 7;
export function pitchShiftGranular(x: Float32Array, sampleRate: number, semitones: number, grainMs: number): Float32Array {
  const ratio = pitchRatio(semitones);
  const n = Math.max(16, Math.round((grainMs / 1000) * sampleRate)) & ~1;
  const hop = Math.max(1, Math.floor(n / 4));
  const out = new Float32Array(x.length);
  const norm = new Float32Array(x.length);
  const w = new Float32Array(n);
  for (let j = 0; j < n; j++) w[j] = 0.5 - 0.5 * Math.cos((2 * Math.PI * j) / (n - 1));
  const half = n / 2;
  const read = (src: number): number => {
    const i0 = Math.floor(src);
    if (i0 < 0 || i0 + 1 >= x.length) return 0;
    const f = src - i0;
    return x[i0]! * (1 - f) + x[i0 + 1]! * f;
  };
  const tol = Math.round((ALIGN_MS / 1000) * sampleRate);
  const dStep = Math.max(1, Math.round(sampleRate / 16000));
  const jStep = Math.max(1, Math.round(sampleRate / 4000));
  let first = true;
  for (let o = -half; o < x.length; o += hop) {
    const centre = o + half;
    // best alignment with the overlap already written (the first three quarters of this grain)
    let shift = 0;
    if (!first) {
      let best = -Infinity;
      for (let d = -tol; d <= tol; d += dStep) {
        let c = 0;
        for (let j = 0; j < n - hop; j += jStep) {
          const at = o + j;
          if (at < 0 || at >= x.length) continue;
          c += out[at]! * read(centre + d + (j - half) * ratio) * w[j]!;
        }
        if (c > best) {
          best = c;
          shift = d;
        }
      }
    }
    first = false;
    for (let j = 0; j < n; j++) {
      const at = o + j;
      if (at < 0 || at >= x.length) continue;
      out[at] += read(centre + shift + (j - half) * ratio) * w[j]!;
      norm[at] += w[j]!;
    }
  }
  for (let i = 0; i < out.length; i++) out[i] = norm[i]! > 1e-3 ? out[i]! / norm[i]! : 0;
  return out;
}

export interface Segment {
  /** first sample */
  start: number;
  /** one past the last sample */
  end: number;
}

/** RMS of 10 ms frames. */
export function rmsFrames(x: Float32Array, sampleRate: number, frameMs = 10): Float32Array {
  const f = Math.max(1, Math.round((frameMs / 1000) * sampleRate));
  const n = Math.ceil(x.length / f);
  const out = new Float32Array(n);
  for (let k = 0; k < n; k++) {
    let s = 0;
    const end = Math.min(x.length, (k + 1) * f);
    for (let i = k * f; i < end; i++) s += x[i]! * x[i]!;
    out[k] = Math.sqrt(s / Math.max(1, end - k * f));
  }
  return out;
}

/**
 * The voiced runs of a recording, as syllable-sized segments: frames above a threshold (from the noise floor and the
 * peak), short gaps bridged, tiny blips dropped, a little padding, and runs over `maxSyllableMs` chopped at their
 * quietest frame.
 */
export function findSyllables(x: Float32Array, sampleRate: number, maxSyllableMs = ACCENT_DEFAULTS.maxSyllableMs): Segment[] {
  const frameMs = 10;
  const f = Math.max(1, Math.round((frameMs / 1000) * sampleRate));
  const env = rmsFrames(x, sampleRate, frameMs);
  if (!env.length) return [];
  const sorted = Float32Array.from(env).sort();
  const floor = sorted[Math.floor(sorted.length * 0.1)] ?? 0;
  const peak = sorted[sorted.length - 1] ?? 0;
  const thr = Math.max(floor * 2.5, peak * 0.1, 0.004);
  if (peak < thr) return [];
  // voiced frame runs
  let runs: [number, number][] = [];
  let s = -1;
  for (let k = 0; k <= env.length; k++) {
    const on = k < env.length && env[k]! >= thr;
    if (on && s < 0) s = k;
    if (!on && s >= 0) {
      runs.push([s, k]);
      s = -1;
    }
  }
  // bridge gaps under 50 ms, drop runs under 40 ms
  const merged: [number, number][] = [];
  for (const r of runs) {
    const last = merged[merged.length - 1];
    if (last && r[0] - last[1] < 5) last[1] = r[1];
    else merged.push([r[0], r[1]]);
  }
  runs = merged.filter((r) => r[1] - r[0] >= 4);
  // chop long runs at their quietest interior frame
  const maxFrames = Math.max(10, Math.round(maxSyllableMs / frameMs));
  const chop = (a: number, b: number, acc: [number, number][]) => {
    if (b - a <= maxFrames) {
      acc.push([a, b]);
      return;
    }
    const lo = a + Math.floor((b - a) * 0.3);
    const hi = a + Math.ceil((b - a) * 0.7);
    let m = lo;
    for (let k = lo; k < hi; k++) if (env[k]! < env[m]!) m = k;
    chop(a, m, acc);
    chop(m, b, acc);
  };
  const out: [number, number][] = [];
  for (const [a, b] of runs) chop(a, b, out);
  const pad = Math.round(0.015 * sampleRate);
  return out.map(([a, b]) => ({ start: Math.max(0, a * f - pad), end: Math.min(x.length, b * f + pad) }));
}

/** Total voiced time of the segments, ms. */
export function voicedMs(segs: readonly Segment[], sampleRate: number): number {
  return (segs.reduce((n, s) => n + (s.end - s.start), 0) / sampleRate) * 1000;
}

export type AccentEvent =
  /** play the (pitch-shifted) source from sample `from` to `to` at `at` seconds */
  | { kind: 'voice'; from: number; to: number; at: number; repeat: boolean }
  /** a whistled chirp sweeping f0 → f1; `trill` warbles it fast */
  | { kind: 'chirp'; at: number; dur: number; f0: number; f1: number; trill: boolean };

export interface AccentPlan {
  events: AccentEvent[];
  /** seconds */
  duration: number;
  /** the last word comes again at the end */
  repeated: boolean;
}

/** Words: syllables closer than this (seconds) belong to one word. */
const WORD_GAP_S = 0.14;

/**
 * Lay out the bird's version: a pick-up chirp, the syllables in order with a short pause (and usually a chirp) between
 * them, sometimes a trill and the last word again, and a closing flourish.
 */
export function planAccent(segs: readonly Segment[], sampleRate: number, p: AccentParams, random: () => number): AccentPlan {
  const events: AccentEvent[] = [];
  const chirp = (at: number, dur: number, trill = false): number => {
    const up = random() < 0.6;
    const lo = 1700 + random() * 900;
    const hi = lo * (1.35 + random() * 0.5);
    events.push({ kind: 'chirp', at, dur, f0: up ? lo : hi, f1: up ? hi : lo, trill });
    return at + dur;
  };
  if (!segs.length) return { events, duration: 0, repeated: false };
  let t = chirp(0, 0.09) + 0.05;
  const gap = p.gapMs / 1000;
  for (let i = 0; i < segs.length; i++) {
    const s = segs[i]!;
    events.push({ kind: 'voice', from: s.start, to: s.end, at: t, repeat: false });
    t += (s.end - s.start) / sampleRate;
    if (i < segs.length - 1) {
      const natural = Math.min(0.25, Math.max(0, (segs[i + 1]!.start - s.end) / sampleRate));
      const pause = gap + natural * 0.5;
      if (random() < p.chirpChance && pause >= 0.05) chirp(t + 0.01, Math.min(0.09, pause - 0.02), random() < 0.25);
      t += pause;
    }
  }
  // the last word: the trailing syllables with short gaps between them
  let first = segs.length - 1;
  while (first > 0 && (segs[first]!.start - segs[first - 1]!.end) / sampleRate < WORD_GAP_S) first--;
  const lastWord = segs.slice(first);
  const wordS = (lastWord[lastWord.length - 1]!.end - lastWord[0]!.start) / sampleRate;
  const repeated = wordS <= 1.4 && random() < p.repeatChance;
  if (repeated) {
    t = chirp(t + 0.08, 0.2, true) + 0.08;
    for (const s of lastWord) {
      events.push({ kind: 'voice', from: s.start, to: s.end, at: t, repeat: true });
      t += (s.end - s.start) / sampleRate + 0.02;
    }
  }
  t = chirp(t + 0.06, 0.12) + 0.05;
  return { events, duration: t, repeated };
}
