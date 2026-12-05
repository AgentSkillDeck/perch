/**
 * Voice cues for play together (pure). A joint script asks for a cue ("hello", "boop", "whee"); each pet answers in
 * its own voice: the cue maps to one of the species' own reaction sounds or vocab sounds (sound-map.ts), never to a
 * shared clip. A pet with no species (gallery, imported) answers with its pet.json voice or the default voice set,
 * the same path a touch takes, so no pet is ever silent and a new species slots in with whatever sounds it has.
 */
import type { ReactionKey } from '../species/types.js';
import type { Sound } from '../behaviour/vocab.js';
import { clipFor, reactionSfxFor, sfxIdFor } from '../sound-map.js';
import { MIMIC_DETUNE, copyable, type MimicPick } from '../lyrebird/mimic.js';

export const VOICE_CUES = ['hello', 'excited', 'boop', 'content', 'whee', 'dizzy', 'proud', 'sleepy', 'call'] as const;
export type VoiceCue = (typeof VOICE_CUES)[number];

/** What each cue sounds like, best first: a reaction of the species, then a vocab sound, then its call. */
export const CUE_SOURCES: Record<VoiceCue, { reaction?: ReactionKey; sound?: Sound }[]> = {
  hello: [{ reaction: 'greet' }, { sound: 'call' }],
  excited: [{ reaction: 'doubleTap' }, { reaction: 'tap' }, { sound: 'chirp' }],
  boop: [{ reaction: 'tap' }, { sound: 'boop' }],
  content: [{ reaction: 'petting' }, { sound: 'purr' }],
  whee: [{ reaction: 'throwAir' }, { reaction: 'doubleTap' }, { sound: 'chirp' }],
  dizzy: [{ reaction: 'dizzy' }, { reaction: 'recover' }, { sound: 'sigh' }],
  proud: [{ reaction: 'recover' }, { reaction: 'doubleTap' }, { sound: 'call' }],
  sleepy: [{ sound: 'yawn' }, { sound: 'sigh' }, { reaction: 'gentle' }, { reaction: 'petting' }],
  call: [{ sound: 'call' }, { reaction: 'greet' }],
};

/** The reaction key a cue falls back to for a pet without species sounds (the pack-voice / default-voice path). */
export const CUE_REACTION: Record<VoiceCue, ReactionKey> = {
  hello: 'greet',
  excited: 'doubleTap',
  boop: 'tap',
  content: 'petting',
  whee: 'throwAir',
  dizzy: 'dizzy',
  proud: 'recover',
  sleepy: 'gentle',
  call: 'greet',
};

/** Species whose voice is synthesised, not recorded (sound-map.ts SYNTH_VOICED): the prefix of their own synth ids. */
const SYNTH_PREFIX: Record<string, string> = { kangaroo: 'roo-', lyrebird: 'lyre-', cockatoo: 'cocky-' };

/**
 * The species' own sfx id for a cue, or null (then the controller takes the pack/default voice path). Only an id the
 * species has a recording for (sound-map.ts CLIP_FOR) counts, or the species' own synth voice (the kangaroo's roo-*, the lyrebird's lyre-*), so a cue never
 * falls back to a shared synth sound: the
 * cue's sources are tried in order, then the species' call, then its hello.
 */
export function cueSfx(species: string, cue: VoiceCue, reactionSound: (key: ReactionKey) => Sound | undefined = () => undefined): string | null {
  const synth = SYNTH_PREFIX[species];
  const own = (id: string | null | undefined) => (id && (clipFor(species, id, () => 0) || (synth && id.startsWith(synth))) ? id : null);
  for (const src of CUE_SOURCES[cue]) {
    const id = own(src.reaction ? reactionSfxFor(species, src.reaction, reactionSound(src.reaction)) : src.sound ? sfxIdFor(species, src.sound) : null);
    if (id) return id;
  }
  return own(sfxIdFor(species, 'call')) ?? own(reactionSfxFor(species, 'greet', reactionSound('greet')));
}

/** The call a sound mimic copies from another species (its own call, else its hello). */
export function mimicSfx(species: string): string | null {
  return cueSfx(species, 'call');
}

const COPY_CUES: readonly VoiceCue[] = ['call', 'hello', 'excited', 'content'];

/**
 * Play together's copycat with a sound mimic (Echo the lyrebird): the performer's own call, copied in the lyrebird's
 * higher voice, the same pick its idle mimicry makes (src/shared/lyrebird/mimic.ts, sent as `mimic:<detune>:<sound>`).
 * Null when that species has nothing it would copy (a gallery pet, or only a hiss or a growl), or it is a lyrebird.
 */
export function mimicCopy(species: string, random: () => number): MimicPick | null {
  if (species === 'lyrebird') return null;
  // its call first; if that is something it never copies (the dragon's roar), its hello, then a happy sound
  for (const cue of COPY_CUES) {
    const id = cueSfx(species, cue);
    if (!id) continue;
    const clip = clipFor(species, id, () => 0);
    const sound = clip ? `clip:${clip}` : id;
    if (copyable(sound)) return { sound, detune: Math.round(MIMIC_DETUNE[0] + random() * (MIMIC_DETUNE[1] - MIMIC_DETUNE[0])), kind: 'pet' };
  }
  return null;
}
