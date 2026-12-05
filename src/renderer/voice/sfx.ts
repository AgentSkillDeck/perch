/**
 * Tiny synthesised sound effects (no audio files). Browser-only.
 * Every sound is built from oscillators / noise buffers; most are < 600 ms. Echo the lyrebird's voices live in
 * ./lyre-voices.ts (its display song and the birds it copies run a little longer, up to ~1.6 s).
 */
import { LYRE_VOICES, LYRE_VOICE_IDS, type LyreVoiceId } from './lyre-voices.js';
import { COCKY_VOICES, COCKY_VOICE_IDS, type CockyVoiceId } from './cocky-voices.js';

type BaseSfxId =
  | 'boing' | 'pop' | 'quack' | 'purr' | 'sneeze' | 'bonk' | 'dizzy' | 'thud' | 'chime' | 'woof' | 'croak' | 'squeak' | 'fire'
  | 'snuffle' | 'thump' | 'brux' | 'wheel' | 'jingle'
  | 'roo-click' | 'roo-chuff' | 'roo-huff' | 'roo-joey' | 'snort'
  | 'roo-lick' | 'roo-alarm' | 'roo-hop' | 'roo-snuffle' | 'roo-punch' | 'bell';
export type SfxId = BaseSfxId | LyreVoiceId | CockyVoiceId;

export const SFX_IDS: readonly SfxId[] = [
  'boing', 'pop', 'quack', 'purr', 'sneeze', 'bonk', 'dizzy', 'thud', 'chime', 'woof', 'croak', 'squeak', 'fire',
  'snuffle', 'thump', 'brux', 'wheel', 'jingle',
  'roo-click', 'roo-chuff', 'roo-huff', 'roo-joey', 'snort',
  'roo-lick', 'roo-alarm', 'roo-hop', 'roo-snuffle', 'roo-punch', 'bell',
  ...LYRE_VOICE_IDS,
  ...COCKY_VOICE_IDS,
];

interface Env {
  ctx: AudioContext;
  out: GainNode;
  t: number;
}

const E = 0.0001; // exponential-ramp floor

/**
 * The shared AudioContext is closed this long after the last sound (perf REPORT fix 8): an open context keeps
 * Chromium's audio utility process (~46 MB) and its audio thread alive. The next sound creates a fresh one.
 */
export const AUDIO_IDLE_CLOSE_MS = 30_000;

/** Long sources (clip loops, long clips) playing right now: the context is never closed under them. */
let activeSources = 0;
let onSourceEnded: (() => void) | null = null;

/** Count a source as playing until it ends (or is stopped); clips.ts calls this for every clip it starts. */
export function trackSource(src: AudioScheduledSourceNode): void {
  activeSources++;
  let done = false;
  src.addEventListener('ended', () => {
    if (done) return;
    done = true;
    activeSources = Math.max(0, activeSources - 1);
    onSourceEnded?.();
  });
}

/** For tests and the perf notes. */
export function activeAudioSources(): number {
  return activeSources;
}

export class Sfx {
  private ctx: AudioContext | null = null;
  private noiseBuf: AudioBuffer | null = null;
  /** semitone offset applied to every oscillator of the current shot (play({ detune })) */
  private detune = 0;
  /** master volume multiplier (Settings ▸ Sounds ▸ Volume); 1 = the default loudness */
  volume = 1;
  private idleTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(private readonly idleCloseMs = AUDIO_IDLE_CLOSE_MS) {
    onSourceEnded = () => this.touch();
  }

  get ids(): SfxId[] {
    return [...SFX_IDS];
  }

  /**
   * The shared AudioContext for every player (synth, clips, gibberish). Created lazily on first use; reading it
   * counts as use, so it is closed only `idleCloseMs` after the last access with no source still playing.
   */
  get context(): AudioContext | null {
    if (typeof AudioContext === 'undefined') return this.ctx;
    if (!this.ctx) this.ctx = new AudioContext();
    this.touch();
    return this.ctx;
  }

  play(id: SfxId, opts: { gain?: number; detune?: number } = {}): void {
    const ctx = this.ensureCtx();
    if (!ctx) return;
    const out = ctx.createGain();
    out.gain.value = Math.max(0, Math.min(1, (opts.gain ?? 0.5) * this.volume));
    out.connect(ctx.destination);
    this.detune = opts.detune ?? 0;
    const env: Env = { ctx, out, t: ctx.currentTime + 0.005 };
    // Echo's and Sunny's own voices (lyre-voices.ts, cocky-voices.ts) take the same env
    const lyre = (LYRE_VOICES as Partial<Record<string, (typeof LYRE_VOICES)[LyreVoiceId]>>)[id] ?? (COCKY_VOICES as Partial<Record<string, (typeof COCKY_VOICES)[CockyVoiceId]>>)[id];
    const fn = lyre ? null : (this.voices as Partial<Record<string, (this: Sfx, env: Env) => number>>)[id];
    if (!lyre && !fn) return;
    const end = lyre ? lyre({ ctx, out, t: env.t, noise: () => this.noise(ctx) }) : fn!.call(this, env);
    this.detune = 0;
    // Disconnect the per-shot bus a little after the sound finishes.
    setTimeout(() => {
      try {
        out.disconnect();
      } catch {
        /* ignore */
      }
    }, Math.ceil((end - ctx.currentTime) * 1000) + 100);
  }

  dispose(): void {
    if (this.idleTimer) clearTimeout(this.idleTimer);
    this.idleTimer = null;
    void this.ctx?.close().catch(() => undefined);
    this.ctx = null;
    this.noiseBuf = null;
  }

  /**
   * Open (or resume) the audio output now, ahead of a sound: the pointer is over a pet, so a grab, throw or tap
   * is likely. Starting the output stream on demand costs a noticeable delay on the first sound after the idle close.
   */
  warm(): void {
    this.ensureCtx();
  }

  // -------------------------------------------------------------------------

  private ensureCtx(): AudioContext | null {
    if (typeof AudioContext === 'undefined') return null;
    if (!this.ctx) this.ctx = new AudioContext();
    if (this.ctx.state === 'suspended') void this.ctx.resume().catch(() => undefined);
    this.touch();
    return this.ctx;
  }

  /** (Re)arm the idle close. */
  private touch(): void {
    if (!this.ctx) return;
    if (this.idleTimer) clearTimeout(this.idleTimer);
    this.idleTimer = setTimeout(() => this.closeIfIdle(), this.idleCloseMs);
  }

  private closeIfIdle(): void {
    this.idleTimer = null;
    if (!this.ctx) return;
    if (activeSources > 0) {
      this.touch(); // a loop is still playing: look again later
      return;
    }
    const ctx = this.ctx;
    this.ctx = null;
    this.noiseBuf = null; // tied to the old context's sample rate; rebuilt on demand
    void ctx.close().catch(() => undefined);
    console.info(`[perch sound] audio context closed after ${Math.round(this.idleCloseMs / 1000)} s idle`);
  }

  private noise(ctx: AudioContext): AudioBufferSourceNode {
    if (!this.noiseBuf || this.noiseBuf.sampleRate !== ctx.sampleRate) {
      const len = Math.floor(ctx.sampleRate * 0.7);
      const buf = ctx.createBuffer(1, len, ctx.sampleRate);
      const d = buf.getChannelData(0);
      let seed = 1234567;
      for (let i = 0; i < len; i++) {
        seed = (seed * 1664525 + 1013904223) >>> 0;
        d[i] = (seed / 4294967296) * 2 - 1;
      }
      this.noiseBuf = buf;
    }
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    return src;
  }

  private osc(ctx: AudioContext, type: OscillatorType, freq: number, t: number): OscillatorNode {
    const o = ctx.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(freq, t);
    if (this.detune) o.detune.value = this.detune * 100;
    return o;
  }

  /** Attack/decay envelope on a fresh gain node. Returns the gain. */
  private adsr(ctx: AudioContext, t: number, attack: number, hold: number, release: number, peak = 1): GainNode {
    const g = ctx.createGain();
    g.gain.setValueAtTime(E, t);
    g.gain.exponentialRampToValueAtTime(peak, t + attack);
    g.gain.setValueAtTime(peak, t + attack + hold);
    g.gain.exponentialRampToValueAtTime(E, t + attack + hold + release);
    return g;
  }

  private voices: Record<BaseSfxId, (this: Sfx, env: Env) => number> = {
    boing(this: Sfx, { ctx, out, t }) {
      const o = this.osc(ctx, 'sine', 620, t);
      o.frequency.exponentialRampToValueAtTime(130, t + 0.32);
      const lfo = this.osc(ctx, 'sine', 22, t);
      const lfoG = ctx.createGain();
      lfoG.gain.setValueAtTime(90, t);
      lfoG.gain.exponentialRampToValueAtTime(4, t + 0.32);
      lfo.connect(lfoG).connect(o.frequency);
      const g = this.adsr(ctx, t, 0.005, 0.05, 0.3, 0.9);
      o.connect(g).connect(out);
      o.start(t);
      lfo.start(t);
      o.stop(t + 0.38);
      lfo.stop(t + 0.38);
      return t + 0.38;
    },
    pop(this: Sfx, { ctx, out, t }) {
      const n = this.noise(ctx);
      const hp = ctx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.value = 1200;
      const ng = this.adsr(ctx, t, 0.002, 0.0, 0.05, 0.7);
      n.connect(hp).connect(ng).connect(out);
      n.start(t);
      n.stop(t + 0.08);
      const o = this.osc(ctx, 'sine', 900, t);
      o.frequency.exponentialRampToValueAtTime(300, t + 0.06);
      const og = this.adsr(ctx, t, 0.002, 0.01, 0.06, 0.8);
      o.connect(og).connect(out);
      o.start(t);
      o.stop(t + 0.09);
      return t + 0.1;
    },
    quack(this: Sfx, { ctx, out, t }) {
      const o = this.osc(ctx, 'sawtooth', 300, t);
      o.frequency.linearRampToValueAtTime(240, t + 0.18);
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(1800, t);
      lp.frequency.exponentialRampToValueAtTime(700, t + 0.2);
      lp.Q.value = 4;
      const am = this.osc(ctx, 'square', 45, t);
      const amG = ctx.createGain();
      amG.gain.value = 0.5;
      const carrier = ctx.createGain();
      carrier.gain.value = 0.5;
      am.connect(amG).connect(carrier.gain);
      const g = this.adsr(ctx, t, 0.01, 0.12, 0.08, 0.9);
      o.connect(lp).connect(carrier).connect(g).connect(out);
      o.start(t);
      am.start(t);
      o.stop(t + 0.24);
      am.stop(t + 0.24);
      return t + 0.24;
    },
    purr(this: Sfx, { ctx, out, t }) {
      const n = this.noise(ctx);
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = 110;
      bp.Q.value = 2.5;
      const am = this.osc(ctx, 'sine', 25, t);
      const amG = ctx.createGain();
      amG.gain.value = 0.5;
      const carrier = ctx.createGain();
      carrier.gain.value = 0.5;
      am.connect(amG).connect(carrier.gain);
      const g = this.adsr(ctx, t, 0.08, 0.3, 0.12, 1.6);
      n.connect(bp).connect(carrier).connect(g).connect(out);
      n.start(t);
      am.start(t);
      n.stop(t + 0.52);
      am.stop(t + 0.52);
      return t + 0.52;
    },
    sneeze(this: Sfx, { ctx, out, t }) {
      // "ah-" swell then "-choo" burst
      const o = this.osc(ctx, 'triangle', 420, t);
      o.frequency.linearRampToValueAtTime(560, t + 0.18);
      const og = this.adsr(ctx, t, 0.15, 0.02, 0.03, 0.35);
      o.connect(og).connect(out);
      o.start(t);
      o.stop(t + 0.22);
      const n = this.noise(ctx);
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(2500, t + 0.2);
      bp.frequency.exponentialRampToValueAtTime(900, t + 0.42);
      bp.Q.value = 0.8;
      const ng = this.adsr(ctx, t + 0.2, 0.01, 0.05, 0.18, 0.9);
      n.connect(bp).connect(ng).connect(out);
      n.start(t + 0.2);
      n.stop(t + 0.46);
      return t + 0.46;
    },
    bonk(this: Sfx, { ctx, out, t }) {
      const o = this.osc(ctx, 'sine', 180, t);
      o.frequency.exponentialRampToValueAtTime(55, t + 0.2);
      const g = this.adsr(ctx, t, 0.003, 0.03, 0.2, 1);
      o.connect(g).connect(out);
      o.start(t);
      o.stop(t + 0.25);
      const n = this.noise(ctx);
      const hp = ctx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.value = 2000;
      const ng = this.adsr(ctx, t, 0.001, 0.0, 0.03, 0.5);
      n.connect(hp).connect(ng).connect(out);
      n.start(t);
      n.stop(t + 0.05);
      return t + 0.25;
    },
    dizzy(this: Sfx, { ctx, out, t }) {
      const o = this.osc(ctx, 'triangle', 520, t);
      const lfo = this.osc(ctx, 'sine', 6, t);
      lfo.frequency.linearRampToValueAtTime(11, t + 0.5);
      const lfoG = ctx.createGain();
      lfoG.gain.value = 120;
      lfo.connect(lfoG).connect(o.frequency);
      o.frequency.linearRampToValueAtTime(380, t + 0.5);
      const g = this.adsr(ctx, t, 0.02, 0.35, 0.15, 0.6);
      o.connect(g).connect(out);
      o.start(t);
      lfo.start(t);
      o.stop(t + 0.55);
      lfo.stop(t + 0.55);
      return t + 0.55;
    },
    thud(this: Sfx, { ctx, out, t }) {
      const o = this.osc(ctx, 'sine', 90, t);
      o.frequency.exponentialRampToValueAtTime(35, t + 0.18);
      const g = this.adsr(ctx, t, 0.004, 0.02, 0.18, 1.2);
      o.connect(g).connect(out);
      o.start(t);
      o.stop(t + 0.22);
      const n = this.noise(ctx);
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = 400;
      const ng = this.adsr(ctx, t, 0.002, 0.01, 0.08, 0.6);
      n.connect(lp).connect(ng).connect(out);
      n.start(t);
      n.stop(t + 0.1);
      return t + 0.22;
    },
    chime(this: Sfx, { ctx, out, t }) {
      const a = this.osc(ctx, 'sine', 1046.5, t); // C6
      const b = this.osc(ctx, 'sine', 1568, t + 0.09); // G6
      const ga = this.adsr(ctx, t, 0.005, 0.05, 0.45, 0.6);
      const gb = this.adsr(ctx, t + 0.09, 0.005, 0.05, 0.42, 0.45);
      a.connect(ga).connect(out);
      b.connect(gb).connect(out);
      a.start(t);
      b.start(t + 0.09);
      a.stop(t + 0.52);
      b.stop(t + 0.58);
      return t + 0.58;
    },
    woof(this: Sfx, { ctx, out, t }) {
      const o = this.osc(ctx, 'sawtooth', 160, t);
      o.frequency.exponentialRampToValueAtTime(260, t + 0.04);
      o.frequency.exponentialRampToValueAtTime(120, t + 0.16);
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(1500, t);
      lp.frequency.exponentialRampToValueAtTime(500, t + 0.16);
      lp.Q.value = 2;
      const g = this.adsr(ctx, t, 0.01, 0.06, 0.1, 0.9);
      o.connect(lp).connect(g).connect(out);
      o.start(t);
      o.stop(t + 0.18);
      return t + 0.18;
    },
    croak(this: Sfx, { ctx, out, t }) {
      const o = this.osc(ctx, 'square', 95, t);
      o.frequency.linearRampToValueAtTime(75, t + 0.3);
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = 600;
      // pulsed amplitude at ~28 Hz
      const am = this.osc(ctx, 'square', 28, t);
      const amG = ctx.createGain();
      amG.gain.value = 0.5;
      const carrier = ctx.createGain();
      carrier.gain.value = 0.5;
      am.connect(amG).connect(carrier.gain);
      const g = this.adsr(ctx, t, 0.02, 0.2, 0.1, 0.7);
      o.connect(lp).connect(carrier).connect(g).connect(out);
      o.start(t);
      am.start(t);
      o.stop(t + 0.33);
      am.stop(t + 0.33);
      return t + 0.33;
    },
    squeak(this: Sfx, { ctx, out, t }) {
      const o = this.osc(ctx, 'sine', 1800, t);
      o.frequency.exponentialRampToValueAtTime(2600, t + 0.05);
      o.frequency.exponentialRampToValueAtTime(1500, t + 0.14);
      const g = this.adsr(ctx, t, 0.005, 0.05, 0.08, 0.5);
      o.connect(g).connect(out);
      o.start(t);
      o.stop(t + 0.15);
      return t + 0.15;
    },
    fire(this: Sfx, { ctx, out, t }) {
      const n = this.noise(ctx);
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(300, t);
      lp.frequency.exponentialRampToValueAtTime(2200, t + 0.25);
      lp.frequency.exponentialRampToValueAtTime(500, t + 0.55);
      lp.Q.value = 1.2;
      const g = this.adsr(ctx, t, 0.12, 0.2, 0.22, 1);
      n.connect(lp).connect(g).connect(out);
      n.start(t);
      n.stop(t + 0.56);
      return t + 0.56;
    },
    snuffle(this: Sfx, { ctx, out, t }) {
      // 3 short band-passed noise puffs (2.5 kHz, Q 3, 40 ms each, 60 ms apart), quiet
      for (let i = 0; i < 3; i++) {
        const at = t + i * 0.06;
        const n = this.noise(ctx);
        const bp = ctx.createBiquadFilter();
        bp.type = 'bandpass';
        bp.frequency.value = 2500;
        bp.Q.value = 3;
        const g = this.adsr(ctx, at, 0.005, 0.015, 0.02, 0.35);
        n.connect(bp).connect(g).connect(out);
        n.start(at);
        n.stop(at + 0.05);
      }
      return t + 0.2;
    },
    thump(this: Sfx, { ctx, out, t }) {
      // low sine 70 → 45 Hz over 120 ms plus a 15 ms noise click: a solid floor hit
      const o = this.osc(ctx, 'sine', 70, t);
      o.frequency.exponentialRampToValueAtTime(45, t + 0.12);
      const g = this.adsr(ctx, t, 0.003, 0.02, 0.1, 1.3);
      o.connect(g).connect(out);
      o.start(t);
      o.stop(t + 0.14);
      const n = this.noise(ctx);
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = 900;
      const ng = this.adsr(ctx, t, 0.001, 0.004, 0.012, 0.7);
      n.connect(lp).connect(ng).connect(out);
      n.start(t);
      n.stop(t + 0.02);
      return t + 0.14;
    },
    brux(this: Sfx, { ctx, out, t }) {
      // tooth purr: an 18 Hz train of 4 ms high-passed noise ticks for 1.2 s, very low gain
      const hp = ctx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.value = 3000;
      const bus = ctx.createGain();
      bus.gain.value = 0.22;
      hp.connect(bus).connect(out);
      const ticks = Math.floor(1.2 * 18);
      for (let i = 0; i < ticks; i++) {
        const at = t + i / 18;
        const n = this.noise(ctx);
        const g = this.adsr(ctx, at, 0.001, 0.002, 0.003, 1);
        n.connect(g).connect(hp);
        n.start(at);
        n.stop(at + 0.008);
      }
      return t + 1.2;
    },
    wheel(this: Sfx, { ctx, out, t }) {
      // a squeak: 1.8 kHz sine with a fast 2.4 → 1.6 kHz glide, 90 ms, plus a faint rattle
      const o = this.osc(ctx, 'sine', 2400, t);
      o.frequency.exponentialRampToValueAtTime(1600, t + 0.09);
      const g = this.adsr(ctx, t, 0.004, 0.03, 0.05, 0.45);
      o.connect(g).connect(out);
      o.start(t);
      o.stop(t + 0.1);
      const n = this.noise(ctx);
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = 700;
      bp.Q.value = 1.5;
      const ng = this.adsr(ctx, t, 0.002, 0.03, 0.04, 0.12);
      n.connect(bp).connect(ng).connect(out);
      n.start(t);
      n.stop(t + 0.08);
      return t + 0.1;
    },
    jingle(this: Sfx, { ctx, out, t }) {
      // sleigh bells: five quick shakes, each a small bell (inharmonic partials, fast decay) over a bright shimmer
      const hits = [0, 0.07, 0.15, 0.2, 0.3];
      const pitch = [2350, 2620, 2480, 2790, 2560];
      hits.forEach((dt, i) => {
        const at = t + dt;
        const peak = i === hits.length - 1 ? 0.32 : 0.24;
        for (const [ratio, amp] of [[1, 1], [2.76, 0.45], [5.4, 0.2]] as const) {
          const o = this.osc(ctx, 'sine', pitch[i] * ratio, at);
          const g = this.adsr(ctx, at, 0.002, 0.01, 0.16, peak * amp);
          o.connect(g).connect(out);
          o.start(at);
          o.stop(at + 0.2);
        }
        const n = this.noise(ctx);
        const hp = ctx.createBiquadFilter();
        hp.type = 'highpass';
        hp.frequency.value = 6000;
        const ng = this.adsr(ctx, at, 0.002, 0.015, 0.06, 0.12);
        n.connect(hp).connect(ng).connect(out);
        n.start(at);
        n.stop(at + 0.09);
      });
      return t + 0.52;
    },
    // ---- Banjo the kangaroo (synth only, no clips). Real roos are mostly quiet: a mother clucks softly to her joey,
    // males chuff (short low grunts) when curious or sparring, an annoyed roo gives a cough and a hiss, and the alarm
    // is a hind-foot thump (the `thump` voice above).
    'roo-click'(this: Sfx, { ctx, out, t }) {
      // a soft cluck: four tongue clicks, uneven like a real one, each a 6 ms noise tick through a hollow 1.4 kHz
      // band plus a tiny 750 Hz "tock" that decays in 30 ms
      const at = [0, 0.085, 0.16, 0.25];
      const peak = [0.55, 0.45, 0.5, 0.35];
      at.forEach((dt, i) => {
        const s = t + dt;
        const n = this.noise(ctx);
        const bp = ctx.createBiquadFilter();
        bp.type = 'bandpass';
        bp.frequency.value = 1400 + i * 60;
        bp.Q.value = 6;
        const ng = this.adsr(ctx, s, 0.001, 0.002, 0.012, peak[i] * 2.2);
        n.connect(bp).connect(ng).connect(out);
        n.start(s);
        n.stop(s + 0.02);
        const o = this.osc(ctx, 'sine', 780 - i * 15, s);
        o.frequency.exponentialRampToValueAtTime(560, s + 0.03);
        const og = this.adsr(ctx, s, 0.002, 0.004, 0.028, peak[i] * 0.5);
        o.connect(og).connect(out);
        o.start(s);
        o.stop(s + 0.04);
      });
      return t + 0.3;
    },
    'roo-chuff'(this: Sfx, { ctx, out, t }) {
      // two short low chuffs ("hh-hm, hh-hm"): a breathy puff through a 500 Hz band over a 95 Hz voiced grunt
      for (const [dt, pk] of [[0, 1], [0.17, 0.7]] as const) {
        const s = t + dt;
        const n = this.noise(ctx);
        const bp = ctx.createBiquadFilter();
        bp.type = 'bandpass';
        bp.frequency.setValueAtTime(700, s);
        bp.frequency.exponentialRampToValueAtTime(380, s + 0.09);
        bp.Q.value = 1.2;
        const ng = this.adsr(ctx, s, 0.008, 0.02, 0.07, 0.8 * pk);
        n.connect(bp).connect(ng).connect(out);
        n.start(s);
        n.stop(s + 0.11);
        const o = this.osc(ctx, 'sawtooth', 105, s);
        o.frequency.exponentialRampToValueAtTime(82, s + 0.09);
        const lp = ctx.createBiquadFilter();
        lp.type = 'lowpass';
        lp.frequency.value = 420;
        lp.Q.value = 3;
        const og = this.adsr(ctx, s, 0.01, 0.03, 0.06, 0.65 * pk);
        o.connect(lp).connect(og).connect(out);
        o.start(s);
        o.stop(s + 0.11);
      }
      return t + 0.29;
    },
    'roo-huff'(this: Sfx, { ctx, out, t }) {
      // annoyed: a short throaty cough, then a hiss that fades (about 0.5 s)
      const o = this.osc(ctx, 'sawtooth', 140, t);
      o.frequency.exponentialRampToValueAtTime(90, t + 0.07);
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = 650;
      const og = this.adsr(ctx, t, 0.004, 0.02, 0.05, 0.6);
      o.connect(lp).connect(og).connect(out);
      o.start(t);
      o.stop(t + 0.08);
      const c = this.noise(ctx);
      const cbp = ctx.createBiquadFilter();
      cbp.type = 'bandpass';
      cbp.frequency.value = 1100;
      cbp.Q.value = 1.5;
      const cg = this.adsr(ctx, t, 0.003, 0.02, 0.05, 1.1);
      c.connect(cbp).connect(cg).connect(out);
      c.start(t);
      c.stop(t + 0.08);
      const h = this.noise(ctx);
      const hp = ctx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.setValueAtTime(2600, t + 0.1);
      hp.frequency.exponentialRampToValueAtTime(4200, t + 0.48);
      const hg = this.adsr(ctx, t + 0.1, 0.03, 0.12, 0.25, 0.32);
      h.connect(hp).connect(hg).connect(out);
      h.start(t + 0.1);
      h.stop(t + 0.5);
      return t + 0.5;
    },
    'roo-joey'(this: Sfx, { ctx, out, t }) {
      // the joey: one tiny, quiet two-note squeak
      for (const [dt, f, pk] of [[0, 2300, 0.28], [0.075, 2700, 0.22]] as const) {
        const s = t + dt;
        const o = this.osc(ctx, 'sine', f, s);
        o.frequency.exponentialRampToValueAtTime(f * 1.25, s + 0.025);
        o.frequency.exponentialRampToValueAtTime(f * 0.95, s + 0.055);
        const g = this.adsr(ctx, s, 0.004, 0.015, 0.035, pk);
        o.connect(g).connect(out);
        o.start(s);
        o.stop(s + 0.06);
      }
      return t + 0.14;
    },
    // Banjo's quieter moments (species sounds 2): licking his forearms to cool down, the two-foot alarm thump, a hop
    // landing, and contented snuffles while lying on his side. Kept soft: he is a quiet animal.
    'roo-lick'(this: Sfx, { ctx, out, t }) {
      // three wet licks: a noise band sweeping 1.4 → 3 kHz (the tongue drawing along the fur), a tiny smack at the end
      for (let i = 0; i < 3; i++) {
        const s = t + i * 0.3;
        const n = this.noise(ctx);
        const bp = ctx.createBiquadFilter();
        bp.type = 'bandpass';
        bp.frequency.setValueAtTime(1400, s);
        bp.frequency.exponentialRampToValueAtTime(3000, s + 0.15);
        bp.Q.value = 2.2;
        const g = this.adsr(ctx, s, 0.02, 0.06, 0.08, 0.32 - i * 0.04);
        n.connect(bp).connect(g).connect(out);
        n.start(s);
        n.stop(s + 0.17);
        const k = this.noise(ctx);
        const kb = ctx.createBiquadFilter();
        kb.type = 'bandpass';
        kb.frequency.value = 1800;
        kb.Q.value = 2;
        const kg = this.adsr(ctx, s + 0.15, 0.001, 0.003, 0.01, 0.25);
        k.connect(kb).connect(kg).connect(out);
        k.start(s + 0.15);
        k.stop(s + 0.17);
      }
      return t + 0.8;
    },
    'roo-alarm'(this: Sfx, { ctx, out, t }) {
      // the macropod alarm: two heavy hind-foot thumps 0.22 s apart (deeper and heavier than the bonk thump)
      for (const [dt, pk] of [[0, 1.2], [0.22, 1.0]] as const) {
        const s = t + dt;
        const o = this.osc(ctx, 'sine', 85, s);
        o.frequency.exponentialRampToValueAtTime(48, s + 0.16);
        const g = this.adsr(ctx, s, 0.003, 0.03, 0.14, pk);
        o.connect(g).connect(out);
        o.start(s);
        o.stop(s + 0.2);
        const n = this.noise(ctx);
        const lp = ctx.createBiquadFilter();
        lp.type = 'lowpass';
        lp.frequency.value = 700;
        const ng = this.adsr(ctx, s, 0.001, 0.006, 0.03, 0.6 * pk);
        n.connect(lp).connect(ng).connect(out);
        n.start(s);
        n.stop(s + 0.05);
      }
      return t + 0.44;
    },
    'roo-hop'(this: Sfx, { ctx, out, t }) {
      // a springy landing: a soft 75 Hz thud and a light tail tap 70 ms later
      const o = this.osc(ctx, 'sine', 120, t);
      o.frequency.exponentialRampToValueAtTime(70, t + 0.08);
      const g = this.adsr(ctx, t, 0.003, 0.02, 0.07, 0.6);
      o.connect(g).connect(out);
      o.start(t);
      o.stop(t + 0.11);
      const n = this.noise(ctx);
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = 700;
      bp.Q.value = 1;
      const ng = this.adsr(ctx, t + 0.07, 0.001, 0.004, 0.02, 0.22);
      n.connect(bp).connect(ng).connect(out);
      n.start(t + 0.07);
      n.stop(t + 0.1);
      return t + 0.12;
    },
    'roo-snuffle'(this: Sfx, { ctx, out, t }) {
      // three short contented nose snuffles through a 1.8 kHz band, each softer
      for (let i = 0; i < 3; i++) {
        const s = t + i * 0.17;
        const n = this.noise(ctx);
        const bp = ctx.createBiquadFilter();
        bp.type = 'bandpass';
        bp.frequency.value = 1800 - i * 120;
        bp.Q.value = 3;
        const g = this.adsr(ctx, s, 0.015, 0.03, 0.06, 0.6 - i * 0.12);
        n.connect(bp).connect(g).connect(out);
        n.start(s);
        n.stop(s + 0.11);
      }
      return t + 0.46;
    },
    // Banjo's sparring (household/roo-spar.ts): a soft gloved punch-thump and the tiny ring bell
    'roo-punch'(this: Sfx, { ctx, out, t }) {
      // a pillowy glove landing on air: a short 150 → 70 Hz thud under a muffled noise puff (lowpass 500 Hz), 90 ms
      const o = this.osc(ctx, 'sine', 150, t);
      o.frequency.exponentialRampToValueAtTime(70, t + 0.07);
      const g = this.adsr(ctx, t, 0.002, 0.015, 0.06, 0.45);
      o.connect(g).connect(out);
      o.start(t);
      o.stop(t + 0.09);
      const n = this.noise(ctx);
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(900, t);
      lp.frequency.exponentialRampToValueAtTime(350, t + 0.06);
      const ng = this.adsr(ctx, t, 0.002, 0.01, 0.045, 0.5);
      n.connect(lp).connect(ng).connect(out);
      n.start(t);
      n.stop(t + 0.07);
      return t + 0.09;
    },
    bell(this: Sfx, { ctx, out, t }) {
      // one strike of a tiny desk bell: a 2.6 kHz fundamental with two inharmonic partials, a quick ring-out
      for (const [f, pk, dec] of [[2600, 0.22, 0.5], [6240, 0.08, 0.22], [9100, 0.04, 0.12]] as const) {
        const o = this.osc(ctx, 'sine', f, t);
        const g = this.adsr(ctx, t, 0.002, 0.02, dec, pk);
        o.connect(g).connect(out);
        o.start(t);
        o.stop(t + dec + 0.05);
      }
      const n = this.noise(ctx);
      const hp = ctx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.value = 5000;
      const ng = this.adsr(ctx, t, 0.001, 0.003, 0.01, 0.15);
      n.connect(hp).connect(ng).connect(out);
      n.start(t);
      n.stop(t + 0.02);
      return t + 0.55;
    },
    snort(this: Sfx, { ctx, out, t }) {
      // a soft nasal snort ("hmph"): a puff through a 900 Hz band and a short 130 Hz hum, for pets with no species voice
      const n = this.noise(ctx);
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(1300, t);
      bp.frequency.exponentialRampToValueAtTime(650, t + 0.15);
      bp.Q.value = 2.5;
      const ng = this.adsr(ctx, t, 0.006, 0.03, 0.1, 0.9);
      n.connect(bp).connect(ng).connect(out);
      n.start(t);
      n.stop(t + 0.16);
      const o = this.osc(ctx, 'triangle', 135, t);
      o.frequency.exponentialRampToValueAtTime(100, t + 0.12);
      const og = this.adsr(ctx, t, 0.01, 0.03, 0.08, 0.35);
      o.connect(og).connect(out);
      o.start(t);
      o.stop(t + 0.14);
      return t + 0.17;
    },
  };
}
