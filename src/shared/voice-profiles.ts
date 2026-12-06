/**
 * Each talking pet's own voice profile: which Den switch lets it copy your voice, where its learned phrases live, and
 * which accent it renders your words in. Pets do not share an accent:
 *
 *  - Echo the lyrebird (accent 'lyre', src/shared/lyrebird/accent.ts): your words whistled back as birdsong, pitched
 *    up 9 semitones with chirps and a fast warble between syllables.
 *  - Sunny the cockatoo (accent 'parrot', src/shared/cockatoo/parrot-voice.ts): your words talked back, clearly but
 *    raspy, nasal and pinched, a few semitones up, timing kept, sometimes the last word again after a squawk.
 *
 * The privacy is the same for every profile: off by default, the mic opens only while it listens (push-to-talk, up to
 * 5 s), the recording stays in the overlay's memory and is dropped once it has spoken; never saved or sent. Pure.
 */
import type { Settings } from './settings.js';
import { PHRASE_RATE_DEFAULT, isPhraseRate, type PhraseRate } from './lyrebird/mimic.js';
import { PHRASE_MAX_CHARS, PHRASES_MAX } from './lyrebird/phrases.js';
import type { LyreView } from './popover.js';

export type MimicAccent = 'lyre' | 'parrot';

export interface VoiceProfile {
  species: string;
  accent: MimicAccent;
  /** the Den switch (opt-in, off by default) */
  copyKey: 'lyreCopyVoice' | 'cockatooCopyVoice';
  /** the phrases taught from its menu */
  phrasesKey: 'lyrePhrases' | 'cockatooPhrases';
  /** how often it says them unprompted (src/shared/lyrebird/mimic.ts PHRASE_RATES) */
  rateKey: 'lyrePhraseRate' | 'cockatooPhraseRate';
  /** the Den row's label, also quoted in its bubble when the switch is off */
  denLabel: string;
  /** the menu's "Copy me" hint, after the pet's name */
  copyHint: string;
  /** a learned phrase in its bubble */
  bubble(phrase: string): string;
}

export const VOICE_PROFILES: Readonly<Record<string, VoiceProfile>> = {
  lyrebird: {
    species: 'lyrebird',
    accent: 'lyre',
    copyKey: 'lyreCopyVoice',
    phrasesKey: 'lyrePhrases',
    rateKey: 'lyrePhraseRate',
    denLabel: 'Let the lyrebird copy your voice',
    copyHint: 'listens for up to 5 seconds, then sings it back in a bird accent.',
    bubble: (p) => `♪ ${p} ♪`,
  },
  cockatoo: {
    species: 'cockatoo',
    accent: 'parrot',
    copyKey: 'cockatooCopyVoice',
    phrasesKey: 'cockatooPhrases',
    rateKey: 'cockatooPhraseRate',
    denLabel: 'Let the cockatoo copy your voice',
    copyHint: 'listens for up to 5 seconds, then says it back in a raspy parrot voice.',
    bubble: (p) => `“${p}”`,
  },
};

/** The species' voice profile, or null for a pet that does not copy voices. */
export function voiceProfile(species: string | null | undefined): VoiceProfile | null {
  return (species && VOICE_PROFILES[species]) || null;
}

/** Is voice copy on for this species? */
export function copyVoiceOn(species: string | null | undefined, s: Pick<Settings, 'lyreCopyVoice' | 'cockatooCopyVoice'>): boolean {
  const vp = voiceProfile(species);
  return !!vp && !!s[vp.copyKey];
}

/** The phrases this species has learned. */
export function phrasesOf(species: string | null | undefined, s: Pick<Settings, 'lyrePhrases' | 'cockatooPhrases'>): string[] {
  const vp = voiceProfile(species);
  return vp ? s[vp.phrasesKey] : [];
}

/** How often this species says its learned phrases unprompted; the default for a pet that has none. */
export function phraseRateOf(species: string | null | undefined, s: Pick<Settings, 'lyrePhraseRate' | 'cockatooPhraseRate'>): PhraseRate {
  const vp = voiceProfile(species);
  const v = vp ? s[vp.rateKey] : undefined;
  return isPhraseRate(v) ? v : PHRASE_RATE_DEFAULT;
}

/** The menu's block for a talking pet (voice copy, the Phrases sheet and its "How often"); null for other pets. */
export function lyreMenuView(species: string | null | undefined, s: Pick<Settings, 'lyreCopyVoice' | 'cockatooCopyVoice' | 'lyrePhrases' | 'cockatooPhrases' | 'lyrePhraseRate' | 'cockatooPhraseRate'>): LyreView | null {
  const vp = voiceProfile(species);
  if (!vp) return null;
  return {
    copyVoice: copyVoiceOn(species, s),
    phrases: phrasesOf(species, s),
    rate: phraseRateOf(species, s),
    max: PHRASES_MAX,
    maxChars: PHRASE_MAX_CHARS,
    denLabel: vp.denLabel,
    copyHint: vp.copyHint,
  };
}
