/**
 * Which sound plays when. Pure data, shared by the controller (src/main/pet-controller.ts) and the test that
 * fails when a clip in resources/sounds/manifest.json has no trigger (tests/sound-map.test.ts).
 *
 * Layers, most specific first:
 *   REACTION_SFX[species][reaction]  a species' own sound for one reaction (cat bonk → hiss)
 *   the reaction's `sound` id from the species JSON, through SPECIES_CALL / SPECIES_SOUND_OVERRIDE / SOUND_SFX
 *   CLIP_FOR[species][sfx id]        the recorded clips for that sfx id (one picked at random); else the synth voice
 */
import type { Sound } from './behaviour/vocab.js';
import type { ReactionKey } from './species/types.js';
import { inQuietHours } from './behaviour/budget.js';
import { localMinutes } from './behaviour/clock.js';

/** A species' call (the `call` sound id): what a tap or greeting sounds like. */
export const SPECIES_CALL: Record<string, string> = {
  cat: 'meow', dog: 'woof', duck: 'quack', frog: 'croak', dragon: 'fire',
  penguin: 'squeak', slime: 'boing', bunny: 'snuffle', hamster: 'squeak', guineapig: 'wheek',
};

export const SOUND_SFX: Record<Sound, string | null> = {
  call: null, chirp: 'chime', purr: 'purr', squeak: 'squeak', boop: 'pop', yawn: null, sigh: null, pop: 'pop',
};

/** Per-species replacements for a generic sound id: a bunny thumps instead of the generic boop. */
export const SPECIES_SOUND_OVERRIDE: Record<string, Partial<Record<Sound, string>>> = {
  bunny: { boop: 'thump', purr: 'brux' },
  // guinea pig: squeaks are wheeks, happy chirps are chuts, the generic boop is a teeth chatter
  guineapig: { squeak: 'wheek', chirp: 'chut', boop: 'chatter' },
};

/**
 * A species' own sfx id for one reaction, used instead of the reaction's generic sound (or where it has none).
 * bonk2 / bonk3 are the "offended" turn-away, bonk5 the faint. A cat purrs only while petted, so its squish
 * release and recovery meow. Where a species has a real clip, a reaction uses it
 * rather than the generic synth (a duck's rubber-duck squish squeak stays on purpose).
 */
export const REACTION_SFX: Record<string, Partial<Record<ReactionKey, string>>> = {
  cat: { bonk1: 'chime', squishRelease: 'meow', recover: 'meow', bonk2: 'hiss', bonk3: 'hiss', bonk5: 'hiss' },
  dog: { bonk1: 'woof', squishRelease: 'purr', bonk2: 'whine', bonk3: 'whine', bonk5: 'whine', petting: 'purr' },
  duck: { bonk1: 'quack', bonk3: 'panic', bonk5: 'panic' },
  dragon: { doubleTap: 'fire', bonk1: 'sneeze', bonk2: 'growl', bonk3: 'growl', recover: 'sneeze' },
  frog: { doubleTap: 'croak', squish: 'grunt', squishRelease: 'croak', bonk1: 'grunt' },
  slime: { bonk1: 'pop' },
  bunny: { bonk2: 'thump', bonk3: 'thump' },
  guineapig: { doubleTap: 'chut', squishRelease: 'bubble', recover: 'bubble', bonk2: 'chatter', bonk3: 'rumble' },
};

/** The sfx id for the "offended" animation outside the bonk ladder (a refused treat, a camera stare). */
export const OFFENDED_SFX: Record<string, string> = { cat: 'hiss', dog: 'whine', dragon: 'growl', bunny: 'thump', guineapig: 'chatter' };

/** A one-shot sfx id when a behaviour starts, instead of the behaviour's own generic sound. */
export const BEHAVIOUR_SFX: Record<string, Record<string, string>> = { duck: { panicRun: 'panic' }, guineapig: { rumbleStrut: 'rumble' } };

/** Recorded clips (resources/sounds/manifest.json, credits in CREDITS.md) per species and sfx id. */
export const CLIP_FOR: Record<string, Record<string, string[]>> = {
  cat: { meow: ['cat/meow2', 'cat/meow3'], purr: ['cat/purr'], chime: ['cat/chirp'], hiss: ['cat/hiss'] },
  dog: { woof: ['dog/bark1', 'dog/bark2', 'dog/bark3'], sneeze: ['dog/sneeze'], purr: ['dog/happy_grunt'], whine: ['dog/whine'] },
  duck: { quack: ['duck/quack1', 'duck/quack2', 'duck/quack3'], panic: ['duck/panic_series'] },
  penguin: { squeak: ['penguin/squawk1', 'penguin/squawk2'], chime: ['penguin/chirp'] },
  frog: { croak: ['frog/croak1', 'frog/croak2', 'frog/croak3', 'frog/ribbit'], grunt: ['frog/grunt'] },
  dragon: { fire: ['dragon/squeak_roar1', 'dragon/squeak_roar2'], sneeze: ['dragon/sneeze_puff'], growl: ['dragon/growl'] },
  slime: { boing: ['slime/bloop'], pop: ['slime/squelch1', 'slime/squelch2'] },
  bunny: { snuffle: ['bunny/snuffle1', 'bunny/snuffle2'], thump: ['bunny/thump1', 'bunny/thump2'], brux: ['bunny/tooth_purr'] },
  hamster: { squeak: ['hamster/squeak1', 'hamster/squeak2', 'hamster/squeak3'], chime: ['hamster/chitter'] },
  guineapig: { wheek: ['guineapig/wheek1', 'guineapig/wheek2', 'guineapig/wheek3'], bubble: ['guineapig/bubble1', 'guineapig/bubble2'], chut: ['guineapig/chut1', 'guineapig/chut2'], chatter: ['guineapig/chatter'], rumble: ['guineapig/rumble'], purr: ['guineapig/purr'] },
};

/** A looping clip while a behaviour runs (the hamster's wheel). */
export const BEHAVIOUR_LOOP: Record<string, Record<string, string>> = { hamster: { wheel: 'hamster/wheel' } };

/** A looping clip while the pet is being petted; it stops when the hand lifts. */
export const PETTING_LOOP: Record<string, string> = { cat: 'cat/purr', bunny: 'bunny/tooth_purr', guineapig: 'guineapig/purr' };

/** The dog pants for a few seconds after zoomies. */
export const DOG_PANT_CLIP = 'dog/pant';
export const DOG_PANT_MS = 4000;

/** Eating: the cat laps milk, everyone else crunches. */
export const TREAT_CLIPS: Record<'slurp' | 'crunch', string[]> = { slurp: ['treats/slurp'], crunch: ['treats/crunch1', 'treats/crunch2'] };
export function treatClipFor(species: string, random: () => number = Math.random): string {
  const list = species === 'cat' ? TREAT_CLIPS.slurp : TREAT_CLIPS.crunch;
  return list[Math.floor(random() * list.length)] ?? list[0]!;
}

/** Clips in the manifest that deliberately have no trigger. Add a reason with every entry. */
export const INTENTIONALLY_UNUSED: ReadonlySet<string> = new Set<string>([]);

/** Every clip key some trigger can play. */
export function mappedClips(): Set<string> {
  const out = new Set<string>();
  for (const bySfx of Object.values(CLIP_FOR)) for (const list of Object.values(bySfx)) for (const c of list) out.add(c);
  for (const byBehaviour of Object.values(BEHAVIOUR_LOOP)) for (const c of Object.values(byBehaviour)) out.add(c);
  for (const c of Object.values(PETTING_LOOP)) out.add(c);
  out.add(DOG_PANT_CLIP);
  for (const list of Object.values(TREAT_CLIPS)) for (const c of list) out.add(c);
  return out;
}

/** Minimum gap between two one-shot sounds from one pet, so rapid taps never machine-gun clips. Loops are exempt. */
export const MIN_SFX_GAP_MS = 120;
export function sfxGapOk(lastAt: number, now: number): boolean {
  return now - lastAt >= MIN_SFX_GAP_MS;
}

/** The sfx id a species plays for a generic sound id (null: silent). */
export function sfxIdFor(species: string, id: Sound): string | null {
  return id === 'call' ? (SPECIES_CALL[species] ?? null) : (SPECIES_SOUND_OVERRIDE[species]?.[id] ?? SOUND_SFX[id] ?? null);
}

/** The sfx id for a reaction: the species' own, else the reaction's generic sound. */
export function reactionSfxFor(species: string, key: ReactionKey, generic: Sound | undefined): string | null {
  return REACTION_SFX[species]?.[key] ?? (generic ? sfxIdFor(species, generic) : null);
}

/** One recorded clip for an sfx id, or null when the species has none (the synth voice plays instead). */
export function clipFor(species: string, sfxId: string, random: () => number = Math.random): string | null {
  const list = CLIP_FOR[species]?.[sfxId];
  return list && list.length ? (list[Math.floor(random() * list.length)] ?? null) : null;
}

/** Every sfx id some trigger can produce for a species (the test checks each CLIP_FOR id is among them). */
export function triggerableSfx(species: string): Set<string> {
  const out = new Set<string>(['sneeze']);
  const call = SPECIES_CALL[species];
  if (call) out.add(call);
  for (const v of Object.values(SOUND_SFX)) if (v) out.add(v);
  for (const v of Object.values(SPECIES_SOUND_OVERRIDE[species] ?? {})) out.add(v);
  for (const v of Object.values(REACTION_SFX[species] ?? {})) out.add(v);
  for (const v of Object.values(BEHAVIOUR_SFX[species] ?? {})) out.add(v);
  if (OFFENDED_SFX[species]) out.add(OFFENDED_SFX[species]!);
  return out;
}

/**
 * The one-time bubble for a tap while sounds are muted by Quiet mode or quiet hours, or null when neither applies.
 * "shh, quiet hours 🤫 (sounds are muted until 08:00)"
 */
export function mutedHint(s: { quietHours: { enabled: boolean; start: string; end: string }; dndUntil: number | null }, now: number): string | null {
  if (s.dndUntil !== null && s.dndUntil > now) {
    const d = new Date(s.dndUntil);
    const hhmm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
    return `shh, quiet time 🤫 (sounds are muted until ${hhmm})`;
  }
  if (inQuietHours(s.quietHours, localMinutes(now))) return `shh, quiet hours 🤫 (sounds are muted until ${s.quietHours.end})`;
  return null;
}
