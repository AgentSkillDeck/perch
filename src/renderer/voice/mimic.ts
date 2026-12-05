/**
 * The lyrebird copies your voice as a bird: the browser half (getUserMedia + Web Audio). The DSP and the plan are pure
 * and tested (src/shared/lyrebird/birdsong.ts); this file records, and wraps the song for playback.
 *
 * Privacy: the recording is a Float32Array in this renderer's memory only. It is never written anywhere, never sent
 * over IPC or the network, and dropped once the bird has sung it back. The mic tracks are stopped as soon as
 * recording ends (release, the 5 s cap, a cancel, a blur), so the system's mic indicator goes off with it.
 *
 * Learned phrases (typed, no mic) go through the same bird voice: from the system voice's audio where main can get it
 * (macOS `say`, src/main/lyre-tts.ts), otherwise from a pitch and rhythm model of the text with the Web Speech voice
 * quietly underneath (Chromium gives speechSynthesis no stream to route into Web Audio).
 */
import { MAX_RECORD_MS, MIN_VOICED_MS, findSyllables, voicedMs } from '../../shared/lyrebird/accent.js';
import { BIRD_DEFAULTS, birdMix, renderBirdsong, renderTextBirdsong, type BirdParams, type BirdPlan, type Birdsong } from '../../shared/lyrebird/birdsong.js';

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
// The bird voice (src/shared/lyrebird/birdsong.ts does the work; this wraps it for Web Audio)
// ---------------------------------------------------------------------------

export interface BirdVoice {
  buffer: AudioBuffer;
  plan: BirdPlan;
}

function toBuffer(song: Birdsong): AudioBuffer {
  const ctx = new OfflineAudioContext(1, Math.max(1, song.samples.length), song.sampleRate);
  const buf = ctx.createBuffer(1, Math.max(1, song.samples.length), song.sampleRate);
  buf.copyToChannel(song.samples as Float32Array<ArrayBuffer>, 0);
  return buf;
}

/**
 * Sing a recording back as the bird: whistles that follow your pitch and rhythm, pliks on your consonants, a thin copy
 * of your words underneath (`birdiness` sets the balance). Null when it heard too little voice to copy.
 */
export async function renderBirdVoice(rec: Recording, opts: { birdiness?: number; params?: Partial<BirdParams>; seed?: number } = {}): Promise<BirdVoice | null> {
  const { samples, sampleRate } = rec;
  if (voicedMs(findSyllables(samples, sampleRate), sampleRate) < MIN_VOICED_MS) return null;
  const params = { ...opts.params, ...(opts.birdiness !== undefined ? { birdiness: opts.birdiness } : {}) };
  const song = renderBirdsong(samples, sampleRate, { params, seed: opts.seed ?? (Date.now() & 0xffff) });
  return song ? { buffer: toBuffer(song), plan: song.plan } : null;
}

// ---------------------------------------------------------------------------
// Learned phrases (Web Speech, no mic)
// ---------------------------------------------------------------------------

/** The system voice for a learned phrase: as high as it goes, a little quick (speechSynthesis pitch is 0..2). */
export const PHRASE_VOICE = { pitch: 2, rate: 1.12 } as const;

/** The last word of a phrase (letters and apostrophes), or '' (kept for the bubble and tests). */
export function lastWord(text: string): string {
  const words = text.match(/[\p{L}\p{N}']+/gu);
  return words ? words[words.length - 1]! : '';
}

/** How loud the system voice sits under a text-modelled song, from the words-layer level (birdsong.ts birdMix). */
export function phraseVoiceVolume(birdiness: number, volume = 1): number {
  return Math.max(0, Math.min(1, volume * (0.15 + 0.85 * birdMix(birdiness).voice)));
}

export interface SayAsBirdOptions {
  /** plays a rendered song (the overlay wraps it in an AudioBuffer at the pet's volume) */
  play: (song: Birdsong) => void;
  /** the system voice's audio for the phrase (main/lyre-tts.ts), or null where that cannot be had */
  phraseAudio?: (text: string) => Promise<Recording | null>;
  birdiness?: number;
  /** the pet's sound volume, 0..1 (for the system voice under a text-modelled song) */
  volume?: number;
  seed?: number;
  voice?: SpeechSynthesisVoice | null;
  /** how long to wait for `phraseAudio` before singing from the text instead, ms */
  waitMs?: number;
}

/** How long a phrase waits for the system voice's audio before it sings from the text model instead. */
export const PHRASE_AUDIO_WAIT_MS = 2500;

export interface SaidAsBird {
  /** 'voice': the system voice's audio sung through the bird voice; 'text': the text-modelled song (with the system
   * voice quietly underneath when there is one) */
  via: 'voice' | 'text';
  /** how long it sings, ms */
  ms: number;
}

/**
 * Say a learned phrase as the lyrebird, through the same bird voice as a copy of yours. Best: the system voice's
 * audio for the phrase (macOS), analysed and resung like a recording, so its tune, rhythm and a thin copy of the words
 * come through. Otherwise: a song from a pitch and rhythm model of the text, with the system voice (Web Speech, which
 * Chromium cannot route into Web Audio) quietly underneath for the words. Null for an empty phrase.
 */
export async function sayAsBird(text: string, opts: SayAsBirdOptions): Promise<SaidAsBird | null> {
  if (!text.trim()) return null;
  const birdiness = opts.birdiness ?? BIRD_DEFAULTS.birdiness;
  const seed = opts.seed ?? (Date.now() & 0xffff);
  // the system voice's audio, if it comes quickly (a first `say` can take seconds; main caches it for next time)
  const audio = await Promise.race([
    (opts.phraseAudio?.(text) ?? Promise.resolve(null)).catch(() => null),
    new Promise<null>((res) => setTimeout(() => res(null), opts.waitMs ?? PHRASE_AUDIO_WAIT_MS)),
  ]);
  if (audio && audio.samples.length) {
    const song = renderBirdsong(audio.samples, audio.sampleRate, { params: { birdiness }, seed });
    if (song) {
      opts.play(song);
      return { via: 'voice', ms: (song.samples.length / song.sampleRate) * 1000 };
    }
  }
  const song = renderTextBirdsong(text, 24000, { params: { birdiness }, seed });
  if (!song) return null;
  opts.play(song);
  // the words, quietly, under the song: the speech starts where the modelled syllables do (after the intro)
  const synth = typeof window !== 'undefined' ? window.speechSynthesis : undefined;
  if (synth) {
    void voicesOf(synth).then((voices) => {
      const voice = opts.voice ?? voices.find((v) => v.localService && /^en/i.test(v.lang)) ?? voices[0] ?? null;
      if (!voice) return;
      setTimeout(() => {
        synth.cancel();
        const u = new SpeechSynthesisUtterance(text);
        u.voice = voice;
        u.lang = voice.lang;
        u.pitch = PHRASE_VOICE.pitch;
        u.rate = PHRASE_VOICE.rate;
        u.volume = phraseVoiceVolume(birdiness, opts.volume ?? 1);
        synth.speak(u);
      }, Math.round(song.plan.speechAt * 1000));
    });
  }
  return { via: 'text', ms: (song.samples.length / song.sampleRate) * 1000 };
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
