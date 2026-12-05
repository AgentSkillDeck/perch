/**
 * Pet voices: real speech via Web Speech, or Animal-Crossing-style gibberish
 * blips synthesised with WebAudio. Browser-only.
 */
import { getSpecies, type VoiceDef } from '../../shared/species/index.js';

export type BlipPattern = 'cat' | 'duck' | 'dragon' | 'dog' | 'slime' | 'penguin' | 'frog' | 'bunny' | 'hamster' | 'guineapig' | 'kangaroo' | 'lyrebird' | 'cockatoo';

export interface VoiceProfile {
  /** speechSynthesis pitch 0..2 */
  pitch: number;
  /** speechSynthesis rate 0.1..10 */
  rate: number;
  /** Base oscillator frequency for gibberish blips. */
  blipHz: number;
  blipPattern?: BlipPattern;
}

export const VOICE_PROFILES: Record<string, VoiceProfile> = {
  cat: { pitch: 1.3, rate: 1.0, blipHz: 520, blipPattern: 'cat' },
  duck: { pitch: 1.7, rate: 1.25, blipHz: 760, blipPattern: 'duck' },
  dragon: { pitch: 0.5, rate: 0.85, blipHz: 150, blipPattern: 'dragon' },
  dog: { pitch: 1.1, rate: 1.15, blipHz: 380, blipPattern: 'dog' },
  // a big dog is a lower, slower voice; a doodle a higher, quicker one (the same dog blips)
  retriever: { pitch: 0.9, rate: 1.0, blipHz: 290, blipPattern: 'dog' },
  doodle: { pitch: 1.35, rate: 1.2, blipHz: 470, blipPattern: 'dog' },
  slime: { pitch: 0.9, rate: 0.95, blipHz: 300, blipPattern: 'slime' },
  penguin: { pitch: 1.2, rate: 1.05, blipHz: 600, blipPattern: 'penguin' },
  frog: { pitch: 0.6, rate: 0.9, blipHz: 180, blipPattern: 'frog' },
  bunny: { pitch: 1.5, rate: 0.95, blipHz: 640, blipPattern: 'bunny' },
  hamster: { pitch: 1.9, rate: 1.35, blipHz: 980, blipPattern: 'hamster' },
  guineapig: { pitch: 1.8, rate: 1.2, blipHz: 860, blipPattern: 'guineapig' },
  kangaroo: { pitch: 1.3, rate: 1.1, blipHz: 520, blipPattern: 'kangaroo' },
  lyrebird: { pitch: 1.8, rate: 1.15, blipHz: 1350, blipPattern: 'lyrebird' },
  cockatoo: { pitch: 1.35, rate: 1.05, blipHz: 620, blipPattern: 'cockatoo' },
};

const DEFAULT_PROFILE: VoiceProfile = { pitch: 1, rate: 1, blipHz: 440 };

/**
 * Voice profile for a species. The ear-tuned table above wins; anything it does not
 * cover (new species, imported packs that name a species) is derived from
 * design/species/*.json `voice` (HANDOFF step 9): tts.pitch/rate → pitch/rate, gibberish.basePitchHz → blipHz.
 */
export function profileFor(species: string): VoiceProfile {
  const tuned = VOICE_PROFILES[species];
  if (tuned) return tuned;
  const v = getSpecies(species)?.voice;
  if (!v) return DEFAULT_PROFILE;
  return { pitch: v.tts.pitch, rate: v.tts.rate, blipHz: v.gibberish.basePitchHz };
}

// ---------------------------------------------------------------------------
// Web Speech
// ---------------------------------------------------------------------------

function synth(): SpeechSynthesis | null {
  if (typeof window === 'undefined') return null;
  return window.speechSynthesis ?? null;
}

let cachedVoice: SpeechSynthesisVoice | null | undefined;

function pickVoice(s: SpeechSynthesis): SpeechSynthesisVoice | null {
  if (cachedVoice !== undefined) return cachedVoice;
  const voices = s.getVoices();
  if (!voices.length) return null; // not cached: voices may arrive later
  const lang = (typeof navigator !== 'undefined' && navigator.language) || 'en-US';
  const base = lang.split('-')[0].toLowerCase();
  const score = (v: SpeechSynthesisVoice): number => {
    let n = 0;
    if (v.localService) n += 4;
    const vl = v.lang.toLowerCase();
    if (vl === lang.toLowerCase()) n += 3;
    else if (vl.startsWith(base)) n += 2;
    if (v.default) n += 1;
    return n;
  };
  const best = [...voices].sort((a, b) => score(b) - score(a))[0] ?? null;
  cachedVoice = best;
  return best;
}

if (typeof window !== 'undefined' && window.speechSynthesis && 'onvoiceschanged' in window.speechSynthesis) {
  window.speechSynthesis.addEventListener('voiceschanged', () => {
    cachedVoice = undefined;
  });
}

/** Speak with Web Speech. Does nothing when no voices are installed. */
export function speak(text: string, species: string): void {
  const s = synth();
  if (!s) return;
  const clean = text.trim();
  if (!clean) return;
  const voice = pickVoice(s);
  if (!voice) return; // no voices → stay silent per spec
  const p = profileFor(species);
  const u = new SpeechSynthesisUtterance(clean);
  u.voice = voice;
  u.lang = voice.lang;
  u.pitch = Math.max(0, Math.min(2, p.pitch));
  u.rate = Math.max(0.1, Math.min(10, p.rate));
  u.volume = 1;
  s.cancel();
  s.speak(u);
}

// ---------------------------------------------------------------------------
// Gibberish blips
// ---------------------------------------------------------------------------

const MAX_TOTAL_MS = 2500;
let activeGibberish: { stop(): void } | null = null;

/** Split text into syllable-ish chunks (one per vowel group). */
export function syllables(text: string): string[] {
  const out: string[] = [];
  for (const word of text.toLowerCase().split(/\s+/)) {
    const w = word.replace(/[^a-z']/g, '');
    if (!w) continue;
    const groups = w.match(/[^aeiouy]*[aeiouy]+(?:[^aeiouy]+(?![aeiouy]))?/g);
    if (groups && groups.length) out.push(...groups);
    else out.push(w);
  }
  return out;
}

/** Deterministic per-chunk jitter so the same word always sounds the same. */
function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0) / 4294967295;
}

interface PatternSpec {
  type: OscillatorType;
  /** semitone spread for per-chunk jitter */
  jitter: number;
  /** pitch glide within a blip, in semitones (+ up, - down) */
  glide: number;
  /** vibrato depth in Hz (0 = none) */
  wobble: number;
  wobbleHz: number;
  durMs: [number, number];
  gapMs: [number, number];
  /** alternate the glide sign per chunk (bounce / question contours) */
  alternate?: boolean;
  /** cap on blips per utterance */
  maxSyllables?: number;
  /** master gain multiplier (1 = default; the bunny is quiet at 0.7) */
  gain?: number;
  /** 0..1 band-passed noise mixed under each blip (snuffle air) */
  breath?: number;
}

/**
 * Derive a blip spec from species JSON `voice.gibberish` (HANDOFF step 9):
 * wave → type, pitchJitter → jitter ≈ 12·log2(1 + pitchJitter) semitones, syllablesPerSec → durMs + gapMs ≈ 1000 / sps,
 * contour → glide sign (rise +, fall −, flat 0, bounce/question alternate).
 */
export function specFromVoice(g: VoiceDef['gibberish']): PatternSpec {
  const period = 1000 / Math.max(1, g.syllablesPerSec);
  const dur = period * 0.42;
  const gap = period - dur;
  const jitter = 12 * Math.log2(1 + Math.max(0, g.pitchJitter));
  const glide = g.contour === 'rise' ? 2 : g.contour === 'fall' ? -2 : g.contour === 'flat' ? 0 : g.contour === 'question' ? 3 : 2;
  return {
    type: g.wave,
    jitter,
    glide,
    wobble: 0,
    wobbleHz: 0,
    durMs: [dur * 0.9, dur * 1.1],
    gapMs: [gap * 0.9, gap * 1.1],
    alternate: g.contour === 'bounce' || g.contour === 'question',
    maxSyllables: g.maxSyllables,
  };
}

/** Ear-tuned spec when one exists for the species, else the JSON-derived one, else the default. */
export function specFor(species: string, profile: VoiceProfile): PatternSpec {
  const tuned = profile.blipPattern ? PATTERNS[profile.blipPattern] : undefined;
  const voice = getSpecies(species)?.voice.gibberish;
  if (tuned) return voice ? { ...tuned, maxSyllables: voice.maxSyllables } : tuned;
  return voice ? specFromVoice(voice) : PATTERNS.default;
}

const PATTERNS: Record<BlipPattern | 'default', PatternSpec> = {
  default: { type: 'sine', jitter: 4, glide: 1, wobble: 0, wobbleHz: 0, durMs: [50, 65], gapMs: [65, 85] },
  cat: { type: 'sine', jitter: 6, glide: 3, wobble: 0, wobbleHz: 0, durMs: [45, 60], gapMs: [65, 85] },
  duck: { type: 'triangle', jitter: 5, glide: -2, wobble: 0, wobbleHz: 0, durMs: [40, 50], gapMs: [60, 70] },
  dragon: { type: 'triangle', jitter: 3, glide: -1, wobble: 4, wobbleHz: 18, durMs: [60, 70], gapMs: [80, 90] },
  dog: { type: 'triangle', jitter: 5, glide: 2, wobble: 0, wobbleHz: 0, durMs: [45, 60], gapMs: [60, 75], alternate: true },
  slime: { type: 'sine', jitter: 4, glide: 0, wobble: 12, wobbleHz: 7, durMs: [60, 70], gapMs: [70, 90] },
  penguin: { type: 'sine', jitter: 5, glide: 2, wobble: 0, wobbleHz: 0, durMs: [40, 55], gapMs: [60, 80] },
  frog: { type: 'triangle', jitter: 2, glide: -3, wobble: 6, wobbleHz: 30, durMs: [55, 70], gapMs: [75, 90] },
  // soft and breathy; the bounce contour alternates the glide sign per syllable; a little noise for snuffle air; quiet
  bunny: { type: 'sine', jitter: 2, glide: 2, wobble: 0, wobbleHz: 0, durMs: [60, 75], gapMs: [90, 105], alternate: true, gain: 0.7, breath: 0.1 },
  // quick, high, squeaky blips that rise at the ends, as if every line were slightly nervous
  hamster: { type: 'triangle', jitter: 3, glide: 4, wobble: 3, wobbleHz: 40, durMs: [30, 38], gapMs: [45, 52] },
  // little wheeks: each blip sweeps up hard like a wheek, a touch longer and rounder than the hamster's
  guineapig: { type: 'triangle', jitter: 3, glide: 6, wobble: 0, wobbleHz: 0, durMs: [45, 58], gapMs: [55, 70] },
  // bouncy: each blip springs up in pitch like a hop
  kangaroo: { type: 'triangle', jitter: 2, glide: 9, wobble: 0, wobbleHz: 0, durMs: [55, 70], gapMs: [60, 80] },
  // liquid whistles: pure sine blips that swoop up and down with a fast warble, like a songbird running through its repertoire
  lyrebird: { type: 'sine', jitter: 7, glide: 7, wobble: 25, wobbleHz: 28, durMs: [45, 70], gapMs: [45, 70], alternate: true },
  // raspy parrot chatter: sawtooth blips at speaking pitch, a fast amplitude rasp, the line rising at the end like a question
  cockatoo: { type: 'sawtooth', jitter: 4, glide: 3, wobble: 18, wobbleHz: 90, durMs: [55, 80], gapMs: [45, 65], gain: 0.6, breath: 0.08 },
};

let cachedNoise: AudioBuffer | null = null;
function noiseBuffer(ctx: AudioContext): AudioBuffer {
  if (cachedNoise && cachedNoise.sampleRate === ctx.sampleRate) return cachedNoise;
  const len = Math.floor(ctx.sampleRate * 0.3);
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const d = buf.getChannelData(0);
  let seed = 7654321;
  for (let i = 0; i < len; i++) {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    d[i] = (seed / 4294967296) * 2 - 1;
  }
  cachedNoise = buf;
  return buf;
}

/** Animal-Crossing style babble: one short blip per syllable-ish chunk. */
export function gibberish(text: string, species: string, audioCtx: AudioContext): void {
  const chunks = syllables(text);
  if (!chunks.length) return;
  cancelGibberish();
  if (audioCtx.state === 'suspended') void audioCtx.resume().catch(() => undefined);

  const profile = profileFor(species);
  const spec = specFor(species, profile);
  const limit = Math.min(chunks.length, spec.maxSyllables ?? chunks.length);
  const master = audioCtx.createGain();
  master.gain.value = 0.35 * (spec.gain ?? 1);
  master.connect(audioCtx.destination);
  const breathBuf = spec.breath ? noiseBuffer(audioCtx) : null;

  const nodes: AudioScheduledSourceNode[] = [];
  const t0 = audioCtx.currentTime + 0.02;
  let t = t0;
  const lerp = (r: [number, number], k: number) => r[0] + (r[1] - r[0]) * k;

  for (let i = 0; i < limit; i++) {
    const c = chunks[i];
    const j = hash(c);
    const j2 = hash(c + i);
    const dur = lerp(spec.durMs, j2) / 1000;
    const gap = lerp(spec.gapMs, j) / 1000;
    if ((t - t0 + dur) * 1000 > MAX_TOTAL_MS) break;

    const semis = (j - 0.5) * 2 * spec.jitter;
    const f0 = profile.blipHz * Math.pow(2, semis / 12);
    const glide = spec.alternate ? (i % 2 ? -Math.abs(spec.glide) : Math.abs(spec.glide)) : spec.glide;
    const f1 = f0 * Math.pow(2, glide / 12);

    const osc = audioCtx.createOscillator();
    osc.type = spec.type;
    osc.frequency.setValueAtTime(f0, t);
    osc.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur);

    if (spec.wobble > 0) {
      const lfo = audioCtx.createOscillator();
      const lfoGain = audioCtx.createGain();
      lfo.frequency.value = spec.wobbleHz;
      lfoGain.gain.value = spec.wobble;
      lfo.connect(lfoGain).connect(osc.frequency);
      lfo.start(t);
      lfo.stop(t + dur + 0.01);
      nodes.push(lfo);
    }

    const g = audioCtx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(1, t + 0.008);
    g.gain.setValueAtTime(1, t + dur * 0.6);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    osc.connect(g).connect(master);
    osc.start(t);
    osc.stop(t + dur + 0.01);
    nodes.push(osc);

    if (breathBuf && spec.breath) {
      // a puff of band-passed noise under the blip: the bunny's snuffle air
      const n = audioCtx.createBufferSource();
      n.buffer = breathBuf;
      const bp = audioCtx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = 2500;
      bp.Q.value = 3;
      const ng = audioCtx.createGain();
      ng.gain.setValueAtTime(0.0001, t);
      ng.gain.exponentialRampToValueAtTime(spec.breath, t + 0.01);
      ng.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      n.connect(bp).connect(ng).connect(master);
      n.start(t);
      n.stop(t + dur + 0.01);
      nodes.push(n);
    }

    // Sentence-ish prosody: slightly longer pause after a chunk ending a word with punctuation.
    t += dur + gap;
  }

  const handle = {
    stop() {
      for (const n of nodes) {
        try {
          n.stop();
        } catch {
          /* already stopped */
        }
      }
      try {
        master.disconnect();
      } catch {
        /* ignore */
      }
      if (activeGibberish === handle) activeGibberish = null;
    },
  };
  activeGibberish = handle;
  const totalMs = (t - audioCtx.currentTime) * 1000 + 50;
  setTimeout(() => {
    if (activeGibberish === handle) handle.stop();
  }, Math.min(MAX_TOTAL_MS + 200, totalMs));
}

function cancelGibberish(): void {
  activeGibberish?.stop();
  activeGibberish = null;
}

export function cancelSpeech(): void {
  synth()?.cancel();
  cancelGibberish();
}
