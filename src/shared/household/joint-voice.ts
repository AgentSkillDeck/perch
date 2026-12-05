/**
 * Voice cues for play together (pure). A joint script asks for a cue ("hello", "boop", "whee"); each pet answers in
 * its own voice: the cue maps to one of the species' own reaction sounds or vocab sounds (sound-map.ts), never to a
 * shared clip. A pet with no species (gallery, imported) answers with its pet.json voice or the default voice set,
 * the same path a touch takes, so no pet is ever silent and a new species slots in with whatever sounds it has.
 */
import type { ReactionKey } from '../species/types.js';
import type { Sound } from '../behaviour/vocab.js';
import { clipFor, reactionSfxFor, sfxIdFor } from '../sound-map.js';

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

/**
 * The species' own sfx id for a cue, or null (then the controller takes the pack/default voice path). Only an id the
 * species has a recording for (sound-map.ts CLIP_FOR) counts, or the kangaroo's own synth voice (roo-*), so a cue never
 * falls back to a shared synth sound: the
 * cue's sources are tried in order, then the species' call, then its hello.
 */
export function cueSfx(species: string, cue: VoiceCue, reactionSound: (key: ReactionKey) => Sound | undefined = () => undefined): string | null {
  const own = (id: string | null | undefined) => (id && (clipFor(species, id, () => 0) || (species === 'kangaroo' && id.startsWith('roo-'))) ? id : null);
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
