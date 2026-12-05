/**
 * The lyrebird copies your voice in a bird accent: the browser half (getUserMedia + Web Audio). The DSP and the plan
 * are pure and tested (src/shared/lyrebird/accent.ts); this file records and renders them.
 *
 * Privacy: the recording is a Float32Array in this renderer's memory only. It is never written anywhere, never sent
 * over IPC or the network, and dropped once the bird has sung it back. The mic tracks are stopped as soon as
 * recording ends (release, the 5 s cap, a cancel, a blur), so the system's mic indicator goes off with it.
 *
 * Learned phrases (typed, no mic) use the system voice (Web Speech). Chromium gives speechSynthesis no audio stream
 * to route into Web Audio, so the accent chain cannot process it; instead the voice is pitched right up with the
 * lyrebird's own chirps and trills around it, and the last word is sometimes repeated after a trill.
 */
import {
  ACCENT_DEFAULTS,
  MAX_RECORD_MS,
  MIN_VOICED_MS,
  clampAccent,
  findSyllables,
  pitchShiftGranular,
  planAccent,
  seededRandom,
  vibratoDelayDepth,
  voicedMs,
  type AccentParams,
  type AccentPlan,
} from '../../shared/lyrebird/accent.js';

// ---------------------------------------------------------------------------
// Recording
// ---------------------------------------------------------------------------

export interface Recording {
  samples: Float32Array;
  sampleRate: number;
}

/** A failure with the DOMException name, so the overlay can tell "refused" from "no mic" (shared/lyrebird/mic.ts). */
export class MicError extends Error {
  constructor(readonly errorName: string) {
    super(errorName);
  }
}

/** Is there any audio input at all? (No mic: the feature turns itself off cleanly.) */
export async function hasMicrophone(): Promise<boolean> {
  try {
    const devices = await navigator.mediaDevices?.enumerateDevices?.();
    return !!devices?.some((d) => d.kind === 'audioinput');
  } catch {
    return false;
  }
}

/**
 * Push-to-talk recorder: `start()` opens the mic, `stop()` closes it and returns what it heard. It stops by itself at
 * `maxMs`, and (for the menu's "Copy me", which has no button to let go of) after `silenceStopMs` of quiet once it has
 * heard some voice. `onLevel` gets a 0..1 level for the listening badge.
 */
export class MicRecorder {
  private stream: MediaStream | null = null;
  private ctx: AudioContext | null = null;
  private proc: ScriptProcessorNode | null = null;
  private chunks: Float32Array[] = [];
  private total = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private done: ((r: Recording | null) => void) | null = null;
  private result: Promise<Recording | null> | null = null;
  private heardAt = 0;
  private quietSince = 0;

  constructor(
    private readonly opts: { maxMs?: number; silenceStopMs?: number; onLevel?: (level: number) => void; onAutoStop?: () => void } = {},
  ) {}

  get recording(): boolean {
    return this.stream !== null;
  }

  async start(): Promise<void> {
    if (this.stream) return;
    if (!navigator.mediaDevices?.getUserMedia) throw new MicError('NotFoundError');
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 }, video: false });
    } catch (err) {
      throw new MicError((err as { name?: string })?.name ?? 'Error');
    }
    this.stream = stream;
    const ctx = new AudioContext();
    this.ctx = ctx;
    const src = ctx.createMediaStreamSource(stream);
    // ScriptProcessor is deprecated but universally available in Electron's Chromium and needs no module URL; the
    // capture is at most 5 s, so its main-thread cost does not matter here
    const proc = ctx.createScriptProcessor(2048, 1, 1);
    this.proc = proc;
    const maxSamples = Math.round(((this.opts.maxMs ?? MAX_RECORD_MS) / 1000) * ctx.sampleRate);
    this.chunks = [];
    this.total = 0;
    this.heardAt = 0;
    this.quietSince = 0;
    proc.onaudioprocess = (e) => {
      if (!this.stream) return;
      const data = e.inputBuffer.getChannelData(0);
      const take = Math.min(data.length, maxSamples - this.total);
      if (take > 0) {
        this.chunks.push(data.slice(0, take));
        this.total += take;
      }
      let s = 0;
      for (let i = 0; i < data.length; i++) s += data[i]! * data[i]!;
      const rms = Math.sqrt(s / data.length);
      this.opts.onLevel?.(Math.min(1, rms * 8));
      const now = performance.now();
      if (rms > 0.02) {
        if (!this.heardAt) this.heardAt = now;
        this.quietSince = 0;
      } else if (this.heardAt && !this.quietSince) this.quietSince = now;
      const silent = this.opts.silenceStopMs && this.heardAt && this.quietSince && now - this.quietSince > this.opts.silenceStopMs;
      if (this.total >= maxSamples || silent) {
        this.opts.onAutoStop?.();
        void this.stop();
      }
    };
    // the processor only runs while connected to the graph; route it through a silent gain so nothing is heard
    const mute = ctx.createGain();
    mute.gain.value = 0;
    src.connect(proc);
    proc.connect(mute).connect(ctx.destination);
    this.result = new Promise((res) => (this.done = res));
    // a fallback in case the audio thread stalls: stop like the cap does, so the owner hears about it (badge, reply)
    this.timer = setTimeout(() => {
      this.timer = null;
      if (!this.stream) return;
      this.opts.onAutoStop?.();
      void this.stop();
    }, (this.opts.maxMs ?? MAX_RECORD_MS) + 400);
  }

  /** Close the mic now and return the recording (null when it was never started). */
  async stop(): Promise<Recording | null> {
    if (!this.stream) return this.result ?? null;
    const sampleRate = this.ctx?.sampleRate ?? 48000;
    for (const t of this.stream.getTracks()) t.stop();
    this.stream = null;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    if (this.proc) this.proc.onaudioprocess = null;
    this.proc?.disconnect();
    this.proc = null;
    void this.ctx?.close().catch(() => undefined);
    this.ctx = null;
    const samples = new Float32Array(this.total);
    let o = 0;
    for (const c of this.chunks) {
      samples.set(c, o);
      o += c.length;
    }
    this.chunks = [];
    this.total = 0;
    const r = { samples, sampleRate };
    this.done?.(r);
    this.done = null;
    return r;
  }

  /** Close the mic and throw the recording away. */
  cancel(): void {
    if (!this.stream) return;
    void this.stop().then(() => undefined);
    this.chunks = [];
  }
}

// ---------------------------------------------------------------------------
// The accent chain (Web Audio)
// ---------------------------------------------------------------------------

/**
 * Wire the accent's tone chain into `ctx` and return its input. Voice → high-pass (thin out the chest) → split into a
 * whistly band-pass (+ a peaking lift at the same centre) and a little of the high-passed voice (so the words stay
 * clear) → a delay line whose time an LFO wobbles (the fast warble: vibrato without changing the timing) → a gentle
 * compressor → `dest`. Exported for tests (a recording fake context checks the parameters reach the nodes).
 */
export function wireAccentChain(ctx: BaseAudioContext, dest: AudioNode, p: AccentParams = ACCENT_DEFAULTS): AudioNode {
  const input = ctx.createGain();
  const hp = ctx.createBiquadFilter();
  hp.type = 'highpass';
  hp.frequency.value = 420;
  hp.Q.value = 0.7;
  const band = ctx.createBiquadFilter();
  band.type = 'bandpass';
  band.frequency.value = p.bandHz;
  band.Q.value = p.bandQ;
  const lift = ctx.createBiquadFilter();
  lift.type = 'peaking';
  lift.frequency.value = p.bandHz * 1.3;
  lift.Q.value = 1.4;
  lift.gain.value = 6;
  const bandGain = ctx.createGain();
  bandGain.gain.value = 1.6;
  const dry = ctx.createGain();
  dry.gain.value = p.dryMix;
  const warble = ctx.createDelay(0.05);
  warble.delayTime.value = 0.006;
  const lfo = ctx.createOscillator();
  lfo.type = 'sine';
  lfo.frequency.value = p.vibratoHz;
  const depth = ctx.createGain();
  depth.gain.value = vibratoDelayDepth(p.vibratoHz, p.vibratoCents);
  lfo.connect(depth).connect(warble.delayTime);
  lfo.start(0);
  const comp = ctx.createDynamicsCompressor();
  comp.threshold.value = -20;
  comp.ratio.value = 4;
  input.connect(hp);
  hp.connect(band).connect(lift).connect(bandGain).connect(warble);
  hp.connect(dry).connect(warble);
  warble.connect(comp).connect(dest);
  return input;
}

/** A whistled chirp (or a fast trill) on its own path, not through the warble. */
function scheduleChirp(ctx: BaseAudioContext, dest: AudioNode, at: number, dur: number, f0: number, f1: number, trill: boolean): void {
  const o = ctx.createOscillator();
  o.type = 'sine';
  o.frequency.setValueAtTime(f0, at);
  o.frequency.exponentialRampToValueAtTime(f1, at + dur);
  if (trill) {
    const lfo = ctx.createOscillator();
    lfo.type = 'square';
    lfo.frequency.value = 26;
    const d = ctx.createGain();
    d.gain.value = f0 * 0.12;
    lfo.connect(d).connect(o.frequency);
    lfo.start(at);
    lfo.stop(at + dur + 0.01);
  }
  const g = ctx.createGain();
  g.gain.setValueAtTime(0.0001, at);
  g.gain.exponentialRampToValueAtTime(0.22, at + Math.min(0.012, dur / 3));
  g.gain.setValueAtTime(0.22, at + dur * 0.6);
  g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
  o.connect(g).connect(dest);
  o.start(at);
  o.stop(at + dur + 0.01);
}

export interface BirdVoice {
  buffer: AudioBuffer;
  plan: AccentPlan;
}

/**
 * Render a recording in the bird accent (OfflineAudioContext, faster than real time). Null when it heard too little
 * voice to copy.
 */
export async function renderBirdVoice(rec: Recording, opts: { params?: Partial<AccentParams>; seed?: number } = {}): Promise<BirdVoice | null> {
  const p = clampAccent(opts.params);
  const { samples, sampleRate } = rec;
  const segs = findSyllables(samples, sampleRate, p.maxSyllableMs);
  if (voicedMs(segs, sampleRate) < MIN_VOICED_MS) return null;
  const shifted = pitchShiftGranular(samples, sampleRate, p.semitones, p.grainMs);
  const plan = planAccent(segs, sampleRate, p, seededRandom(opts.seed ?? (Date.now() & 0xffff)));
  const ctx = new OfflineAudioContext(1, Math.ceil((plan.duration + 0.25) * sampleRate), sampleRate);
  const src = ctx.createBuffer(1, shifted.length, sampleRate);
  src.copyToChannel(shifted as Float32Array<ArrayBuffer>, 0);
  // normalise: a quiet recording still comes back at a sensible level
  let peak = 0;
  for (let i = 0; i < shifted.length; i++) peak = Math.max(peak, Math.abs(shifted[i]!));
  const master = ctx.createGain();
  master.gain.value = peak > 1e-4 ? Math.min(6, 0.7 / peak) : 1;
  const chain = wireAccentChain(ctx, ctx.destination, p);
  master.connect(chain);
  for (const e of plan.events) {
    if (e.kind === 'chirp') {
      scheduleChirp(ctx, ctx.destination, e.at, e.dur, e.f0, e.f1, e.trill);
      continue;
    }
    const s = ctx.createBufferSource();
    s.buffer = src;
    // the repeat is a touch higher and brighter, like a bird pushing the end of a phrase
    if (e.repeat) s.detune.value = 120;
    const g = ctx.createGain();
    const dur = (e.to - e.from) / sampleRate;
    g.gain.setValueAtTime(0, e.at);
    g.gain.linearRampToValueAtTime(1, e.at + 0.008);
    g.gain.setValueAtTime(1, e.at + Math.max(0.008, dur - 0.012));
    g.gain.linearRampToValueAtTime(0, e.at + dur);
    s.connect(g).connect(master);
    s.start(e.at, e.from / sampleRate, dur);
  }
  const buffer = await ctx.startRendering();
  return { buffer, plan };
}

// ---------------------------------------------------------------------------
// Learned phrases (Web Speech, no mic)
// ---------------------------------------------------------------------------

/** The system voice for a learned phrase: as high as it goes, a little quick (speechSynthesis pitch is 0..2). */
export const PHRASE_VOICE = { pitch: 2, rate: 1.12 } as const;

/** The last word of a phrase (letters and apostrophes), or '' — for the mimic's repeat. */
export function lastWord(text: string): string {
  const words = text.match(/[\p{L}\p{N}']+/gu);
  return words ? words[words.length - 1]! : '';
}

/**
 * Say a learned phrase as the lyrebird: a plik first, the phrase in a pitched-up system voice, a chirp now and then
 * on a word boundary, and sometimes a trill and the last word again. `chirp(id)` plays one of its synth voices.
 * Resolves when done (or at once when there is no speech engine: the caller plays its babble instead).
 */
export function sayAsBird(
  text: string,
  chirp: (id: string) => void,
  opts: { random?: () => number; voice?: SpeechSynthesisVoice | null; /** the pet's sound volume, 0..1 */ volume?: number } = {},
): Promise<boolean> {
  const synth = typeof window !== 'undefined' ? window.speechSynthesis : undefined;
  const random = opts.random ?? Math.random;
  if (!synth || !text.trim()) return Promise.resolve(false);
  return voicesOf(synth).then((voices) => {
    const voice = opts.voice ?? voices.find((v) => v.localService && /^en/i.test(v.lang)) ?? voices[0] ?? null;
    return voice ? sing(synth, voice, text, chirp, random, opts.volume) : false;
  });
}

/**
 * The installed voices. Chromium loads them asynchronously (the first call starts it, and 'voiceschanged' does not
 * always arrive), so an empty list is polled and listened for, for up to `waitMs`.
 */
function voicesOf(synth: SpeechSynthesis, waitMs = 3000): Promise<SpeechSynthesisVoice[]> {
  const now = synth.getVoices();
  if (now.length) return Promise.resolve(now);
  return new Promise((res) => {
    const started = Date.now();
    const check = () => {
      const v = synth.getVoices();
      if (v.length || Date.now() - started >= waitMs) {
        clearInterval(poll);
        synth.removeEventListener?.('voiceschanged', check);
        res(v);
      }
    };
    const poll = setInterval(check, 200);
    synth.addEventListener?.('voiceschanged', check);
  });
}

/** Start loading the system voices early (the overlay calls this when the pet is a lyrebird). */
export function warmVoices(): void {
  try {
    window.speechSynthesis?.getVoices();
  } catch {
    /* no speech engine */
  }
}

function sing(synth: SpeechSynthesis, voice: SpeechSynthesisVoice, text: string, chirp: (id: string) => void, random: () => number, volume?: number): Promise<boolean> {
  const utter = (t: string) =>
    new Promise<void>((res) => {
      const u = new SpeechSynthesisUtterance(t);
      u.voice = voice;
      u.lang = voice.lang;
      u.pitch = PHRASE_VOICE.pitch;
      u.rate = PHRASE_VOICE.rate;
      u.volume = Math.max(0, Math.min(1, volume ?? 1));
      let words = 0;
      u.onboundary = (e) => {
        if (e.name === 'word' && words++ > 0 && random() < 0.3) chirp('lyre-click');
      };
      u.onend = () => res();
      u.onerror = () => res();
      synth.speak(u);
    });
  const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
  return (async () => {
    synth.cancel();
    chirp('lyre-plik');
    await wait(420);
    await utter(text);
    const last = lastWord(text);
    if (last && random() < 0.5) {
      chirp('lyre-whimper');
      await wait(380);
      await utter(last);
    }
    chirp('lyre-plik');
    return true;
  })();
}
