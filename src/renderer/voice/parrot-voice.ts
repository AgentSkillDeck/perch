/**
 * Sunny the cockatoo talks your words back (the browser half). The voice itself is pure DSP
 * (src/shared/cockatoo/parrot-voice.ts renderParrot); this wraps it in an AudioBuffer, and says learned phrases
 * through the same parrot voice: the system voice's audio for the phrase (main/lyre-tts.ts, macOS) reshaped like a
 * recording of you, or, where that cannot be had, the system voice pitched up with a click and a squawk around it.
 *
 * Privacy, the same as the lyrebird's (mimic.ts): the recording is a Float32Array in this renderer's memory only,
 * never written anywhere or sent over IPC or the network, and dropped once it has been said back.
 */
import { renderParrot, type ParrotParams, type ParrotPlan } from '../../shared/cockatoo/parrot-voice.js';
import { PHRASE_AUDIO_WAIT_MS, type Recording, type SaidAsBird } from './mimic.js';

export interface ParrotVoice {
  buffer: AudioBuffer;
  plan: ParrotPlan;
}

/** Render a recording in the cockatoo's parrot voice; null when it heard too little voice to copy. */
export async function renderParrotVoice(rec: Recording, opts: { params?: Partial<ParrotParams>; seed?: number } = {}): Promise<ParrotVoice | null> {
  // yield once so the "thinking" pose draws before the DSP runs
  await new Promise((r) => setTimeout(r, 0));
  const out = renderParrot(rec, { params: opts.params, seed: opts.seed ?? (Date.now() & 0xffff) });
  if (!out) return null;
  const ctx = new OfflineAudioContext(1, Math.max(1, out.samples.length), out.sampleRate);
  const buffer = ctx.createBuffer(1, Math.max(1, out.samples.length), out.sampleRate);
  buffer.copyToChannel(out.samples as Float32Array<ArrayBuffer>, 0);
  return { buffer, plan: out.plan };
}

/** The system voice for a learned phrase: a little high and quick, a parrot's pinch (speechSynthesis pitch is 0..2). */
export const PARROT_PHRASE_VOICE = { pitch: 1.45, rate: 1.05 } as const;

/** The last word of a phrase, or ''. */
function lastWord(text: string): string {
  const words = text.match(/[\p{L}\p{N}']+/gu);
  return words ? words[words.length - 1]! : '';
}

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

/**
 * Say a learned phrase as the cockatoo: a tongue click, the phrase in a pitched-up system voice, and sometimes a squawk
 * and the last word again. `chirp(id)` plays one of its synth sounds. Resolves false when there is no speech engine
 * (the caller plays its call instead).
 */
export function sayAsParrot(
  text: string,
  chirp: (id: string) => void,
  opts: { random?: () => number; voice?: SpeechSynthesisVoice | null; volume?: number } = {},
): Promise<boolean> {
  const synth = typeof window !== 'undefined' ? window.speechSynthesis : undefined;
  const random = opts.random ?? Math.random;
  if (!synth || !text.trim()) return Promise.resolve(false);
  return voicesOf(synth).then((voices) => {
    const voice = opts.voice ?? voices.find((v) => v.localService && /^en/i.test(v.lang)) ?? voices[0] ?? null;
    if (!voice) return false;
    const utter = (t: string) =>
      new Promise<void>((res) => {
        const u = new SpeechSynthesisUtterance(t);
        u.voice = voice;
        u.lang = voice.lang;
        u.pitch = PARROT_PHRASE_VOICE.pitch;
        u.rate = PARROT_PHRASE_VOICE.rate;
        u.volume = Math.max(0, Math.min(1, opts.volume ?? 1));
        u.onend = () => res();
        u.onerror = () => res();
        synth.speak(u);
      });
    const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
    return (async () => {
      synth.cancel();
      chirp('cocky-click');
      await wait(260);
      await utter(text);
      const last = lastWord(text);
      if (last && random() < 0.45) {
        chirp('cocky-squawk');
        await wait(360);
        await utter(last);
      }
      return true;
    })();
  });
}

export interface SayAsParrotOptions {
  /** plays rendered samples (the overlay wraps them in an AudioBuffer at the pet's volume) */
  play: (song: { samples: Float32Array; sampleRate: number }) => void;
  /** the system voice's audio for the phrase (main/lyre-tts.ts), or null where that cannot be had */
  phraseAudio?: (text: string) => Promise<Recording | null>;
  /** plays one of its synth sounds (the fallback's click and squawk) */
  chirp: (id: string) => void;
  /** the pet's sound volume, 0..1 */
  volume?: number;
  seed?: number;
  /** how long to wait for `phraseAudio` before the fallback, ms */
  waitMs?: number;
}

/**
 * Say a learned phrase as the cockatoo, in the same parrot voice as a copy of yours: the system voice's audio for the
 * phrase, reshaped by renderParrot (a click, the words a little higher, nasal and raspy, sometimes the last word again).
 * Where that cannot be had (not macOS, or `say` is slow the first time), the system voice itself, pitched up, with the
 * click and a squawk (sayAsParrot). Null for an empty phrase or no speech engine at all.
 */
export async function sayAsParrotPhrase(text: string, opts: SayAsParrotOptions): Promise<SaidAsBird | null> {
  if (!text.trim()) return null;
  const audio = await Promise.race([
    (opts.phraseAudio?.(text) ?? Promise.resolve(null)).catch(() => null),
    new Promise<null>((res) => setTimeout(() => res(null), opts.waitMs ?? PHRASE_AUDIO_WAIT_MS)),
  ]);
  if (audio && audio.samples.length) {
    const out = renderParrot(audio, { seed: opts.seed ?? (Date.now() & 0xffff) });
    if (out) {
      opts.play(out);
      return { via: 'voice', ms: (out.samples.length / out.sampleRate) * 1000 };
    }
  }
  const spoken = await sayAsParrot(text, opts.chirp, { volume: opts.volume });
  // the system voice: about 70 ms a character at this rate, plus the click
  return spoken ? { via: 'text', ms: 400 + text.length * 70 } : null;
}
