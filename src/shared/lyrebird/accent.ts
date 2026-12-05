/**
 * The lyrebird's voice copy: the shared signal helpers (no Web Audio, unit-tested on plain sample buffers). The bird
 * voice itself is src/shared/lyrebird/birdsong.ts; src/renderer/voice/mimic.ts records and plays it.
 *
 *  - pitchShiftGranular: overlapping Hann-windowed grains (~46 ms, 4x overlap) each resampled by the pitch ratio and
 *    laid back at their ORIGINAL times, so the pitch (and the formants with it) rise while the timing stays the same.
 *    The bird voice uses it for the thin real-voice layer under the whistles.
 *  - findSyllables: a 10 ms RMS envelope finds the voiced runs; long runs are chopped at their quietest point.
 *
 * Nothing here keeps audio anywhere: every function takes a buffer and returns a new one or a list of offsets.
 */

/** Voiced runs longer than this are chopped into syllables, ms. */
export const MAX_SYLLABLE_MS = 380;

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
export function findSyllables(x: Float32Array, sampleRate: number, maxSyllableMs = MAX_SYLLABLE_MS): Segment[] {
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
