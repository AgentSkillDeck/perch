/**
 * Which accent a talking pet copies your voice in (src/shared/voice-profiles.ts): the lyrebird's birdsong
 * (mimic.ts renderBirdVoice / sayAsBird) or the cockatoo's parrot voice (parrot-voice.ts). One entry point for the
 * overlay, so each pet keeps its own voice, for a copy of you and for a learned phrase alike.
 */
import { voiceProfile } from '../../shared/voice-profiles.js';
import { renderBirdVoice, sayAsBird, type Recording, type SaidAsBird, type SayAsBirdOptions } from './mimic.js';
import { renderParrotVoice, sayAsParrotPhrase } from './parrot-voice.js';

const parrot = (species: string) => voiceProfile(species)?.accent === 'parrot';

/** Your recording in this species' accent: an AudioBuffer to play, or null (heard nothing worth copying). */
export async function renderMimicVoice(species: string, rec: Recording, opts: { birdiness?: number } = {}): Promise<{ buffer: AudioBuffer } | null> {
  return parrot(species) ? renderParrotVoice(rec) : renderBirdVoice(rec, { birdiness: opts.birdiness });
}

export interface SayInVoiceOptions extends Omit<SayAsBirdOptions, 'play'> {
  /** plays rendered samples (a birdsong or a parrot phrase) */
  play: (song: { samples: Float32Array; sampleRate: number }) => void;
  /** plays one of the pet's synth sounds (the cockatoo's fallback click and squawk) */
  chirp: (id: string) => void;
}

/** A learned phrase in this species' voice; null when it could not be said (the caller plays its call instead). */
export function sayInVoice(species: string, text: string, opts: SayInVoiceOptions): Promise<SaidAsBird | null> {
  return parrot(species) ? sayAsParrotPhrase(text, opts) : sayAsBird(text, opts);
}
