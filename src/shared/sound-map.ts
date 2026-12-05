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
  kangaroo: 'roo-click',
  lyrebird: 'lyre-whistle',
};

export const SOUND_SFX: Record<Sound, string | null> = {
  call: null, chirp: 'chime', purr: 'purr', squeak: 'squeak', boop: 'pop', yawn: null, sigh: null, pop: 'pop',
};

/** Per-species replacements for a generic sound id: a bunny thumps instead of the generic boop. */
export const SPECIES_SOUND_OVERRIDE: Record<string, Partial<Record<Sound, string>>> = {
  bunny: { boop: 'thump', purr: 'brux' },
  // guinea pig: squeaks are wheeks, happy chirps are chuts, the generic boop is a teeth chatter
  guineapig: { squeak: 'wheek', chirp: 'chut', boop: 'chatter' },
  // kangaroo: squeaks and purrs are the soft cluck, happy chirps a curious chuff, the generic boop the warning foot thump
  kangaroo: { squeak: 'roo-click', purr: 'roo-click', chirp: 'roo-chuff', boop: 'thump' },
  // lyrebird: squeaks are a soft croak, purrs a click train, happy chirps a plik-plik, the generic boop a cackle
  lyrebird: { squeak: 'lyre-croak', purr: 'lyre-click', chirp: 'lyre-plik', boop: 'lyre-cackle', yawn: 'lyre-whimper', sigh: 'lyre-whimper' },
};

/** Every touch reaction that must play a recorded clip for every species (tests/sound-map.test.ts). */
export const TOUCH_KEYS = [
  'tap', 'doubleTap', 'squish', 'squishRelease', 'petting', 'bonk1', 'bonk2', 'bonk3', 'bonk4', 'bonk5', 'throwAir', 'throwLand',
] as const satisfies readonly ReactionKey[];

/**
 * A species' own sfx id for one reaction, used instead of the reaction's generic sound (or where it has none).
 * Every species names every touch: a distinct double tap, a squeezed sound while held and a relieved one on release,
 * a petting sound (the loop in PETTING_LOOP wins when there is one), a bonk ladder that escalates
 * startled → annoyed → offended → dizzy → a faint flop sigh, a startled call in the air and a landing that fits the body
 * (soft thump for fur, splat for slime and frog, flap for birds and the dragon). The duck's squish is a real
 * rubber-duck squeak toy, on purpose. A cat purrs only while petted.
 */
export const REACTION_SFX: Record<string, Partial<Record<ReactionKey, string>>> = {
  cat: {
    doubleTap: 'chime', squish: 'mrrp', squishRelease: 'meow', recover: 'meow', petting: 'purr',
    bonk1: 'mrrp', bonk2: 'complain', bonk3: 'hiss', bonk4: 'dizzy', bonk5: 'sigh', throwAir: 'mrrp', throwLand: 'land',
  },
  dog: {
    doubleTap: 'woofwoof', squish: 'grumble', squishRelease: 'purr', petting: 'purr',
    bonk1: 'yelp', bonk2: 'grumble', bonk3: 'whine', bonk4: 'sneeze', bonk5: 'sigh', throwAir: 'yelp', throwLand: 'land',
  },
  dragon: {
    doubleTap: 'puff', squish: 'puff', squishRelease: 'snort', recover: 'sneeze', petting: 'purr',
    bonk1: 'sneeze', bonk2: 'growl', bonk3: 'hiss', bonk4: 'dizzy', bonk5: 'sigh', throwAir: 'fire', throwLand: 'land',
  },
  duck: {
    doubleTap: 'quackquack', squish: 'squeaktoy', squishRelease: 'squeakout', petting: 'chatter',
    bonk1: 'quack', bonk2: 'quackquack', bonk3: 'panic', bonk4: 'dizzy', bonk5: 'sigh', throwAir: 'quack', throwLand: 'land',
  },
  penguin: {
    doubleTap: 'chime', squish: 'squawk', squishRelease: 'chime', petting: 'coo',
    bonk1: 'squawk', bonk2: 'squeak', bonk3: 'bray', bonk4: 'dizzy', bonk5: 'sigh', throwAir: 'squawk', throwLand: 'land',
  },
  frog: {
    doubleTap: 'ribbit', squish: 'blrrp', squishRelease: 'croak', petting: 'trill',
    bonk1: 'grunt', bonk2: 'ribbit', bonk3: 'croakbig', bonk4: 'dizzy', bonk5: 'sigh', throwAir: 'eep', throwLand: 'land',
  },
  slime: {
    doubleTap: 'pop', squish: 'pop', squishRelease: 'schlup', petting: 'wobble',
    bonk1: 'pop', bonk2: 'splort', bonk3: 'blorp', bonk4: 'dizzy', bonk5: 'sigh', throwAir: 'wheee', throwLand: 'land',
  },
  bunny: {
    doubleTap: 'honk', squish: 'grunt', squishRelease: 'snuffle', petting: 'brux',
    bonk1: 'honk', bonk2: 'thump', bonk3: 'grunt', bonk4: 'dizzy', bonk5: 'sigh', throwAir: 'honk', throwLand: 'land',
  },
  hamster: {
    doubleTap: 'chime', squish: 'squeak', squishRelease: 'chime', petting: 'brux',
    bonk1: 'squeak', bonk2: 'chime', bonk3: 'squeal', bonk4: 'dizzy', bonk5: 'sigh', throwAir: 'squeak', throwLand: 'land',
  },
  guineapig: {
    doubleTap: 'chut', squish: 'wheek', squishRelease: 'bubble', recover: 'bubble', petting: 'purr',
    bonk1: 'wheek', bonk2: 'chatter', bonk3: 'rumble', bonk4: 'dizzy', bonk5: 'sigh', throwAir: 'wheek', throwLand: 'land',
  },
  // kangaroo: his own synth voice (sfx.ts roo-*), no borrowed clips. The soft cluck a mother gives her joey for
  // affection, a male's low chuff when curious or sparring (the double tap is the shadow-box), the hind-foot alarm
  // thump, and a cough-and-hiss huff when he has had enough. The faint's huff is a long out-breath.
  kangaroo: {
    doubleTap: 'roo-chuff', squish: 'roo-chuff', squishRelease: 'roo-click', recover: 'roo-click', petting: 'roo-click', listen: 'roo-chuff',
    bonk1: 'roo-chuff', bonk2: 'thump', bonk3: 'roo-huff', bonk4: 'dizzy', bonk5: 'roo-huff', throwAir: 'roo-chuff', throwLand: 'thump',
  },
  // lyrebird: Echo's own synth voice (lyre-voices.ts), no borrowed clips; the research touch map: a tap is a hen-like
  // cackle, petting a soft click train, picking up and squeezing a small croak, landing a run-out and a feather shake.
  // The intense-alarm shriek is the second bonk only, and quiet in the mix; the faint is a falling whimper.
  lyrebird: {
    tap: 'lyre-cackle', doubleTap: 'lyre-plik', squish: 'lyre-croak', squishRelease: 'lyre-plik', recover: 'lyre-whistle', petting: 'lyre-click',
    listen: 'lyre-whimper', bonk1: 'lyre-cackle', bonk2: 'lyre-shriek', bonk3: 'lyre-cackle', bonk4: 'dizzy', bonk5: 'lyre-whimper',
    throwAir: 'lyre-croak', throwLand: 'lyre-land',
  },
};

/** The sfx id for the "offended" animation outside the bonk ladder (a refused treat, a camera stare). */
export const OFFENDED_SFX: Record<string, string> = { cat: 'hiss', dog: 'whine', dragon: 'growl', bunny: 'thump', guineapig: 'chatter', kangaroo: 'thump', lyrebird: 'lyre-cackle' };

/** A one-shot sfx id when a behaviour starts, instead of the behaviour's own generic sound. */
export const BEHAVIOUR_SFX: Record<string, Record<string, string>> = {
  duck: { panicRun: 'panic', shortFlight: 'quackquack' },
  guineapig: { rumbleStrut: 'rumble' },
  // temperament signatures (behaviour/temperament.ts): a roar on take-off, an excited double bark at the pointer
  dragon: { skyGlide: 'fire', sneezeFire: 'sneeze' },
  dog: { seekAttention: 'woofwoof' },
  // the pouch check is a cluck to the joey; standing tall to look around and the shadow-box are chuffs
  kangaroo: { pouchPeek: 'roo-click', standTall: 'roo-chuff', shadowBox: 'roo-chuff', bigBoing: 'boing' },
  // the recital is its whistle song, a listening pause ends in a whimper, the climb starts with a plik; the display's
  // own song (A, C, D) is played by its hidden trick (tricks/reactions.ts lyredance)
  lyrebird: { recital: 'lyre-whistle', listen: 'lyre-whimper', perchFlight: 'lyre-plik', tailDisplay: 'lyre-plik' },
};

/**
 * The joey's squeak when it peeks out of the pouch (the pouch check, standing tall, after a faint), a beat after mum's
 * own sound. It is a treat, not a habit: at most once every JOEY_SQUEAK_GAP_MS.
 */
export const JOEY_SQUEAK = 'roo-joey';
export const JOEY_SQUEAK_GAP_MS = 45_000;
/** When the joey's head is up, after the behaviour or reaction starts (kangaroo.ts peeks from ~0.3 s; it is up by ~0.9 s). */
export const JOEY_PEEK_DELAY_MS: Record<string, number> = { pouchPeek: 900, standTall: 1300, bonk5: 1600 };
export function joeySqueakOk(lastAt: number, now: number): boolean {
  return now - lastAt >= JOEY_SQUEAK_GAP_MS;
}

/** A landing at least this hard is a rough throw: the pet shakes it off, and the kangaroo huffs. */
export const ROUGH_LANDING_IMPACT = 700;

/** Landings by body: fur lands with a soft thump, slime and frog splat, birds and the dragon flap in. */
const THUMP = ['land/thump1', 'land/thump2'];
const SPLAT = ['land/splat1', 'land/splat2'];
const FLAP = ['land/flap1', 'land/flap2'];

/** Recorded clips (resources/sounds/manifest.json, credits in CREDITS.md) per species and sfx id. */
export const CLIP_FOR: Record<string, Record<string, string[]>> = {
  cat: {
    meow: ['cat/meow2', 'cat/meow3'], purr: ['cat/purr'], chime: ['cat/chirp'], hiss: ['cat/hiss'], mrrp: ['cat/mrrp1', 'cat/mrrp2'],
    complain: ['cat/complain'], dizzy: ['cat/dizzy'], sigh: ['cat/sigh'], land: THUMP,
  },
  dog: {
    woof: ['dog/bark1', 'dog/bark2', 'dog/bark3'], sneeze: ['dog/sneeze'], purr: ['dog/happy_grunt'], whine: ['dog/whine'],
    woofwoof: ['dog/woofwoof'], grumble: ['dog/grumble1', 'dog/grumble2'], yelp: ['dog/yelp'], sigh: ['dog/sigh'], land: THUMP,
  },
  duck: {
    quack: ['duck/quack1', 'duck/quack2', 'duck/quack3'], panic: ['duck/panic_series'], quackquack: ['duck/quackquack'],
    squeaktoy: ['duck/squeak1', 'duck/squeak2'], squeakout: ['duck/squeak_release'], chatter: ['duck/chatter'], dizzy: ['duck/dizzy'],
    sigh: ['duck/sigh'], land: FLAP,
  },
  penguin: {
    squeak: ['penguin/squawk1', 'penguin/squawk2'], chime: ['penguin/chirp'], squawk: ['penguin/squawk3'], bray: ['penguin/squawk4'],
    coo: ['penguin/coo'], dizzy: ['penguin/dizzy'], sigh: ['penguin/sigh'], land: FLAP,
  },
  frog: {
    croak: ['frog/croak1', 'frog/croak2', 'frog/croak3'], ribbit: ['frog/ribbit'], grunt: ['frog/grunt'], blrrp: ['frog/blrrp1', 'frog/blrrp2'],
    trill: ['frog/trill'], croakbig: ['frog/croak_big'], dizzy: ['frog/dizzy'], sigh: ['frog/sigh'], eep: ['frog/eep'], land: SPLAT,
  },
  dragon: {
    fire: ['dragon/squeak_roar1', 'dragon/squeak_roar2'], sneeze: ['dragon/sneeze_puff'], growl: ['dragon/growl'], puff: ['dragon/puff1', 'dragon/puff2'],
    snort: ['dragon/snort'], purr: ['dragon/purr'], hiss: ['dragon/hiss'], dizzy: ['dragon/dizzy'], sigh: ['dragon/sigh'], land: FLAP,
  },
  slime: {
    boing: ['slime/bloop'], pop: ['slime/squelch1', 'slime/squelch2'], schlup: ['slime/schlup'], wobble: ['slime/wobble'], splort: ['slime/splort'],
    blorp: ['slime/blorp'], dizzy: ['slime/dizzy'], sigh: ['slime/deflate'], wheee: ['slime/wheee'], land: SPLAT,
  },
  bunny: {
    snuffle: ['bunny/snuffle1', 'bunny/snuffle2'], thump: ['bunny/thump1', 'bunny/thump2'], brux: ['bunny/tooth_purr'], honk: ['bunny/honk'],
    grunt: ['bunny/grunt1', 'bunny/grunt2'], dizzy: ['bunny/dizzy'], sigh: ['bunny/sigh'], land: THUMP,
  },
  hamster: {
    squeak: ['hamster/squeak1', 'hamster/squeak2', 'hamster/squeak3'], chime: ['hamster/chitter'], brux: ['hamster/brux'], squeal: ['hamster/squeal'],
    dizzy: ['hamster/dizzy'], sigh: ['hamster/sigh'], land: THUMP,
  },
  guineapig: {
    wheek: ['guineapig/wheek1', 'guineapig/wheek2', 'guineapig/wheek3'], bubble: ['guineapig/bubble1', 'guineapig/bubble2'], chut: ['guineapig/chut1', 'guineapig/chut2'],
    chatter: ['guineapig/chatter'], rumble: ['guineapig/rumble'], purr: ['guineapig/purr'], dizzy: ['guineapig/dizzy'], sigh: ['guineapig/sigh'], land: THUMP,
  },
  // kangaroo: none. Banjo's voice is synthesised (sfx.ts roo-click, roo-chuff, roo-huff, roo-joey, thump), so nothing
  // here may name him: a clip would win over his own synth voice. The same goes for Echo the lyrebird (lyre-voices.ts).
};

/** A looping clip while a behaviour runs (the hamster's wheel). */
export const BEHAVIOUR_LOOP: Record<string, Record<string, string>> = { hamster: { wheel: 'hamster/wheel' } };

/**
 * A looping clip while the pet is being petted; it stops when the hand lifts (and after PETTING_LOOP_MAX_MS).
 * The kangaroo has none: petting him plays his cluck once (playSoundOf 'petting').
 */
export const PETTING_LOOP: Record<string, string> = {
  cat: 'cat/purr', bunny: 'bunny/tooth_purr', guineapig: 'guineapig/purr', dog: 'dog/pant', dragon: 'dragon/purr',
  duck: 'duck/chatter', penguin: 'penguin/coo', frog: 'frog/trill', hamster: 'hamster/brux', slime: 'slime/wobble',
};

/** Toy sounds in the games (attention step 5): the fetch ball bouncing where it lands, a pet pouncing on the laser dot. */
export const TOY_CLIPS: Record<'bounce' | 'pounce', string> = { bounce: 'toys/bounce', pounce: 'land/thump2' };

/**
 * Body sounds (landings, toys, treats, the duck's squeak toy, a bunny's foot thump) go through the household voice
 * lane as sfx, which may overlap another pet's voice; everything else is a vocalisation (one at a time).
 */
export function clipVoiceKind(clip: string): 'vocal' | 'sfx' {
  if (clip.startsWith('land/') || clip.startsWith('toys/') || clip.startsWith('treats/')) return 'sfx';
  return clip.startsWith('duck/squeak') || clip.startsWith('bunny/thump') ? 'sfx' : 'vocal';
}

/**
 * A synthesised voice sent without a clip: a vocalisation takes its turn in the household voice lane like a recorded
 * one; anything else (thump, boing, pop, jingle...) is a body or toy sound that may overlap.
 */
const SYNTH_VOCAL = new Set([
  'roo-click', 'roo-chuff', 'roo-huff', 'roo-joey', 'snort',
  'lyre-whistle', 'lyre-plik', 'lyre-cackle', 'lyre-shriek', 'lyre-croak', 'lyre-click', 'lyre-whimper', 'lyre-twang', 'lyre-arcade',
  'lyre-mob', 'lyre-song', 'mimic-whipbird', 'mimic-kookaburra',
]);

/** Species whose voice is synthesised only (no recorded clips): nothing in CLIP_FOR or PETTING_LOOP may name them. */
export const SYNTH_VOICED: ReadonlySet<string> = new Set(['kangaroo', 'lyrebird']);
export function synthVoiceKind(id: string): 'vocal' | 'sfx' {
  return SYNTH_VOCAL.has(id) ? 'vocal' : 'sfx';
}

/**
 * The default voice set for a pet with no species sounds (a gallery or imported Codex pet), so no pet is ever silent.
 * Its pet.json `voice` (packVoiceFor) wins for the touches it answers; everything else falls back to these.
 */
export const DEFAULT_PACK_VOICE = { touch: 'pop', happy: 'chime', annoyed: 'snort', dizzy: 'dizzy', land: 'thud' } as const;
const DEFAULT_PACK_KEYS: Partial<Record<ReactionKey, keyof typeof DEFAULT_PACK_VOICE>> = {
  tap: 'touch', doubleTap: 'touch', throwAir: 'touch', squishRelease: 'touch', bonk1: 'touch',
  petting: 'happy', recover: 'happy', greet: 'happy',
  bonk2: 'annoyed', bonk3: 'annoyed', bonk4: 'dizzy', bonk5: 'annoyed',
  throwLand: 'land',
};
/** The default sound for one reaction of a pet with no species sounds, or null (left quiet: e.g. a squeeze). */
export function defaultPackSfx(key: string): string | null {
  const slot = DEFAULT_PACK_KEYS[key as ReactionKey];
  return slot ? DEFAULT_PACK_VOICE[slot] : null;
}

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
  for (const c of Object.values(TOY_CLIPS)) out.add(c);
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

/**
 * The sfx id one reaction plays for a pet (the controller's playSoundOf): the species' own sound, or for a pet with no
 * species (gallery, imported) its pet.json voice where it answers that touch, else the default voice set.
 */
export function resolveReactionSfx(species: string, key: ReactionKey, generic: Sound | undefined, builtIn: boolean, packVoice: string | null): string | null {
  return reactionSfxFor(species, key, generic) ?? (builtIn ? null : (packVoice ?? defaultPackSfx(key)));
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
