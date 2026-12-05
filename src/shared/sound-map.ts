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
  // the new dog shapes bark with the dog's clips in their own voice (CLIP_VOICE): a retriever's deep woof, a doodle's yap
  retriever: 'woof',
  doodle: 'woof',
  cockatoo: 'cocky-contact',
};

/**
 * Dogs other than the corgi speak with the dog's recorded clips in a voice of their own (Laxman's rule: every pet has
 * its own sounds), applied by the overlay to every clip, loop and synth sound the pet makes:
 * - retriever: a big dog, so lower and warmer (-3.5 semitones, the top end rolled off): a chesty "boof";
 * - doodle: a small-to-medium poodle cross, so higher and brighter (+3 semitones, the low end thinned): a yappier,
 *   whinier voice. Each play still gets its usual small jitter on top.
 */
export interface ClipVoice {
  /** whose recordings it speaks (CLIP_FOR lists that species' clips for it) */
  base: string;
  /** pitch shift in semitones (the playback rate changes with it, so a lower voice is also a slower, bigger one) */
  semitones: number;
  lowpassHz?: number;
  highpassHz?: number;
  /** loudness × (a big dog is a little louder) */
  gain?: number;
}
export const CLIP_VOICE: Readonly<Record<string, ClipVoice>> = {
  retriever: { base: 'dog', semitones: -3.5, lowpassHz: 2600, gain: 1.1 },
  doodle: { base: 'dog', semitones: 3, highpassHz: 320, gain: 0.95 },
};

/** The species whose recordings a species' clips are (its CLIP_VOICE base, else itself). */
export function clipOwner(species: string): string {
  return CLIP_VOICE[species]?.base ?? species;
}

/** The dog family: species that share the corgi's clips (in their own CLIP_VOICE) and dog-only moments. */
export const DOG_FAMILY: ReadonlySet<string> = new Set(['dog', 'retriever', 'doodle']);
export function isDog(species: string): boolean {
  return DOG_FAMILY.has(species);
}

/** Tag a sound message with the pet's voice (`clip:dog/bark1~retriever`); species with no CLIP_VOICE send it as is. */
export function voiced(msg: string, species: string): string {
  return CLIP_VOICE[species] ? `${msg}~${species}` : msg;
}

/** Split a sound message into the message and its voice (null when it has none, or an unknown one). */
export function splitVoice(msg: string): { msg: string; voice: ClipVoice | null } {
  const i = msg.lastIndexOf('~');
  if (i < 0) return { msg, voice: null };
  return { msg: msg.slice(0, i), voice: CLIP_VOICE[msg.slice(i + 1)] ?? null };
}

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
  // cockatoo: squeaks are the contact call, purrs the contented beak grind, happy chirps the two-note whistle, the
  // generic boop the annoyed squawk; a yawn ends in a grind, a sigh is a mutter. The screech is never a generic sound.
  cockatoo: { squeak: 'cocky-contact', purr: 'cocky-grind', chirp: 'cocky-whistle', boop: 'cocky-squawk', yawn: 'cocky-grind', sigh: 'cocky-chatter' },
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
  // retriever (CLIP_VOICE: deep and warm): a big soft "boof" on a double tap, a happy grunt when squeezed and let go, a
  // patient grumble, and a heavier landing; sweet-natured, so the ladder stays mild (a whine, not a growl)
  retriever: {
    doubleTap: 'boof', squish: 'purr', squishRelease: 'playpant', petting: 'purr', recover: 'playpant',
    bonk1: 'yelp', bonk2: 'whine', bonk3: 'grumble', bonk4: 'sneeze', bonk5: 'sigh', throwAir: 'yelp', throwLand: 'land',
  },
  // doodle (CLIP_VOICE: high and bright): excited double barks and whines (poodle crosses are talkers), a squeaky
  // squeeze, a playful pant on release, a dramatic little sigh when it faints
  doodle: {
    doubleTap: 'woofwoof', squish: 'whine', squishRelease: 'playpant', petting: 'purr', recover: 'woof',
    bonk1: 'yelp', bonk2: 'whine', bonk3: 'playgrowl', bonk4: 'sneeze', bonk5: 'sigh', throwAir: 'yelp', throwLand: 'land',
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
  // cockatoo: Sunny's own synth voice (cocky-voices.ts), no borrowed clips. A tap is the happy whistle, a double tap a
  // raspy "hello!" (then it dances), petting the contented beak grind, squeezing an annoyed squawk; the bonk ladder goes
  // contact call → squawk → hiss → dizzy → a squawk as it topples; thrown, it squawks and lands with a wing flap. The
  // screech is kept for its own rare behaviour only.
  cockatoo: {
    tap: 'cocky-whistle', doubleTap: 'cocky-hello', squish: 'cocky-squawk', squishRelease: 'cocky-chatter', recover: 'cocky-whistle', petting: 'cocky-grind',
    listen: 'cocky-click', bonk1: 'cocky-contact', bonk2: 'cocky-squawk', bonk3: 'cocky-hiss', bonk4: 'dizzy', bonk5: 'cocky-squawk',
    throwAir: 'cocky-squawk', throwLand: 'cocky-flap', greet: 'cocky-hello',
  },
};

/** The sfx id for the "offended" animation outside the bonk ladder (a refused treat, a camera stare). */
export const OFFENDED_SFX: Record<string, string> = { cat: 'hiss', dog: 'whine', retriever: 'whine', doodle: 'grumble', dragon: 'growl', bunny: 'thump', guineapig: 'chatter', kangaroo: 'thump', lyrebird: 'lyre-cackle', cockatoo: 'cocky-hiss' };

/** A one-shot sfx id when a behaviour starts, instead of the behaviour's own generic sound. */
export const BEHAVIOUR_SFX: Record<string, Record<string, string>> = {
  // species sounds 2 (research: ~/.orca research pet-sounds-behaviours.md; clips: scripts/sounds/make-pack.mjs). The
  // behaviours marked "flavour" in behaviour/flavour.ts are the new ones; the rest are older behaviours given a voice.
  cat: {
    chatter: 'chatter', slowBlink: 'purrlet', zoomies: 'patter',
    pounceWiggle: 'patter', bellyTrap: 'sigh', edgeScratch: 'knead', trillChat: 'trill',
  },
  duck: {
    panicRun: 'panic', shortFlight: 'quackquack', dabble: 'dabble', preen: 'rustle',
    waddleRun: 'slap', wingRouse: 'rustle', decrescendoCall: 'decrescendo', headPump: 'kwek',
  },
  guineapig: {
    rumbleStrut: 'rumble', popcorn: 'hoppat', hayChew: 'munch',
    chirrupSong: 'chirrup', noseBoop: 'bubble', popcornRun: 'hoppat',
  },
  // temperament signatures (behaviour/temperament.ts): a roar on take-off, an excited double bark at the pointer
  dragon: {
    skyGlide: 'fire', sneezeFire: 'sneeze', hiccups: 'hiccup', hoardInspect: 'clink', warmBelly: 'crackle',
    hoardCount: 'clink', wingStretch: 'wingbeat', bask: 'crackle', curiousKrrr: 'krrr', smokyYawn: 'yawn',
  },
  dog: {
    seekAttention: 'woofwoof', playBow: 'playpant', tailChase: 'snort', zoomies: 'patter',
    herdCursor: 'playpant', circleSettle: 'sigh', backWiggle: 'playgrowl', watchBoof: 'boof', littleAroo: 'aroo',
  },
  // retriever: a gift brought over with a happy pant, a lean that ends in a contented sigh, a hopeful little whine
  retriever: {
    seekAttention: 'woofwoof', playBow: 'playpant', tailChase: 'snort', zoomies: 'patter', circleSettle: 'sigh',
    backWiggle: 'playgrowl', watchBoof: 'boof', bringGift: 'playpant', leanIn: 'sigh', hopefulStare: 'whine',
  },
  // doodle: a prance with a yip, a questioning whine on the double head tilt, a velcro dog's quiet follow (no sound)
  doodle: {
    seekAttention: 'woofwoof', playBow: 'playpant', tailChase: 'snort', zoomies: 'patter', circleSettle: 'sigh',
    backWiggle: 'playgrowl', watchBoof: 'boof', littleAroo: 'aroo', happyPrance: 'woof', teddyTilt: 'whine',
  },
  penguin: {
    bellySlide: 'slide',
    ecstaticDisplay: 'ecstatic', featherShake: 'shake', pebbleGift: 'chime', hurryWaddle: 'pitpat',
  },
  frog: {
    tongueSnap: 'tongue', rainSong: 'chirrup',
    bigGulp: 'gulp', shedStretch: 'gulp', pouchCroak: 'pouch',
  },
  slime: {
    colourShift: 'shimmer', absorb: 'slurp', split: 'plip',
    inchCreep: 'blip', bubbleRise: 'bubbles', happyHum: 'hum', towerUp: 'blip',
  },
  bunny: {
    binky: 'pad', binkyHops: 'pad', digEdge: 'dig',
    circleHonk: 'honk', noseBonk: 'snuffle', dustRoll: 'sneeze', munchLoaf: 'munch',
  },
  hamster: {
    cheekStuff: 'nibble', hoard: 'rustle',
    seedCrack: 'crack', burrowDig: 'rustle', pouchEmpty: 'click', peekaboo: 'squeak',
  },
  // the pouch check is a cluck to the joey; standing tall to look around and the shadow-box are chuffs
  kangaroo: {
    pouchPeek: 'roo-click', standTall: 'roo-chuff', shadowBox: 'roo-chuff', bigBoing: 'boing', hopAbout: 'roo-hop',
    forearmLick: 'roo-lick', alarmThump: 'roo-alarm', sideGroom: 'roo-snuffle', tailStand: 'roo-chuff',
  },
  // the recital is its whistle song, a listening pause ends in a whimper, the climb starts with a plik; the display's
  // own song (A, C, D) is played by its hidden trick (tricks/reactions.ts lyredance)
  lyrebird: { recital: 'lyre-whistle', listen: 'lyre-whimper', perchFlight: 'lyre-plik', tailDisplay: 'lyre-plik' },
  // cockatoo: chewing grinds, chatter mutters, the contact call before a big flight, the landing flap at the end of one,
  // and the rare (soft) screech; the dance's beat sounds come from its trick (tricks/cockatoo.ts cockydance)
  cockatoo: {
    chew: 'cocky-grind', chatter: 'cocky-chatter', contactCall: 'cocky-contact', screech: 'cocky-screech', crestShow: 'cocky-whistle',
    flyAbout: 'cocky-flap', flockFlight: 'cocky-contact', topHang: 'cocky-whistle', preen: 'cocky-click', perchSit: 'cocky-grind',
  },
};

/**
 * The welcome-back hello (the user returns after a while: pet-controller greet('welcomeBack')), instead of the
 * greeting's usual sound: a cat's trill, a guinea pig's run of wheeks, a penguin's contact "haw".
 */
export const WELCOME_SFX: Record<string, string> = {
  cat: 'trill', dog: 'playpant', retriever: 'boof', doodle: 'whine', dragon: 'krrr', duck: 'kwek', penguin: 'haw', frog: 'chirrup', slime: 'hum',
  bunny: 'honk', hamster: 'chime', guineapig: 'wheekbout', kangaroo: 'roo-click', lyrebird: 'lyre-whistle', cockatoo: 'cocky-hello',
};

/**
 * Play together, call and answer: when another pet calls nearby, a pet of these species may answer in its own voice.
 * Frogs answer a neighbour's call (antiphonal calling), ducks answer a quack with a soft "kwek", guinea pigs answer a
 * wheek. `hears` is the calling clip or synth id; the household rate-limits answers (household/answer.ts).
 */
export const ANSWER_SFX: Record<string, { sfx: string; hears: (sound: string) => boolean }> = {
  frog: { sfx: 'pouch', hears: (s) => !s.startsWith('frog/') && !s.startsWith('land/') && !s.startsWith('toys/') && !s.startsWith('treats/') },
  duck: { sfx: 'kwek', hears: (s) => /^duck\/(quack|decrescendo)/.test(s) },
  guineapig: { sfx: 'wheek', hears: (s) => /^guineapig\/wheek/.test(s) },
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

function withoutKeys<T>(o: Record<string, T>, keys: readonly string[]): Record<string, T> {
  return Object.fromEntries(Object.entries(o).filter(([k]) => !keys.includes(k)));
}

/** The corgi's recordings; the retriever and the doodle speak them in their own voice (CLIP_VOICE). */
const DOG_CLIPS: Record<string, string[]> = {
  woof: ['dog/bark1', 'dog/bark2', 'dog/bark3'], sneeze: ['dog/sneeze'], purr: ['dog/happy_grunt'], whine: ['dog/whine'],
  woofwoof: ['dog/woofwoof'], grumble: ['dog/grumble1', 'dog/grumble2'], yelp: ['dog/yelp'], sigh: ['dog/sigh'], land: THUMP,
  playpant: ['dog/playpant1', 'dog/playpant2'], snort: ['dog/snort1', 'dog/snort2'], playgrowl: ['dog/playgrowl'], boof: ['dog/boof'],
  aroo: ['dog/aroo'], patter: ['dog/patter'],
};

/** Recorded clips (resources/sounds/manifest.json, credits in CREDITS.md) per species and sfx id. */
export const CLIP_FOR: Record<string, Record<string, string[]>> = {
  cat: {
    meow: ['cat/meow2', 'cat/meow3'], purr: ['cat/purr'], chime: ['cat/chirp'], hiss: ['cat/hiss'], mrrp: ['cat/mrrp1', 'cat/mrrp2'],
    complain: ['cat/complain'], dizzy: ['cat/dizzy'], sigh: ['cat/sigh'], land: THUMP,
    chatter: ['cat/chatter1', 'cat/chatter2'], trill: ['cat/trill1', 'cat/trill2'], purrlet: ['cat/purrlet'], patter: ['cat/patter'],
    knead: ['cat/knead'],
  },
  dog: DOG_CLIPS,
  // the same recordings in each breed's own voice (CLIP_VOICE)
  retriever: withoutKeys(DOG_CLIPS, ['aroo']), // a retriever doesn't aroo (the corgi and the doodle do)
  doodle: DOG_CLIPS,
  duck: {
    quack: ['duck/quack1', 'duck/quack2', 'duck/quack3'], panic: ['duck/panic_series'], quackquack: ['duck/quackquack'],
    squeaktoy: ['duck/squeak1', 'duck/squeak2'], squeakout: ['duck/squeak_release'], chatter: ['duck/chatter'], dizzy: ['duck/dizzy'],
    sigh: ['duck/sigh'], land: FLAP,
    kwek: ['duck/kwek1', 'duck/kwek2'], decrescendo: ['duck/decrescendo'], dabble: ['duck/dabble'], slap: ['duck/slap'], rustle: ['duck/rustle'],
  },
  penguin: {
    squeak: ['penguin/squawk1', 'penguin/squawk2'], chime: ['penguin/chirp'], squawk: ['penguin/squawk3'], bray: ['penguin/squawk4'],
    coo: ['penguin/coo'], dizzy: ['penguin/dizzy'], sigh: ['penguin/sigh'], land: FLAP,
    ecstatic: ['penguin/ecstatic'], haw: ['penguin/haw'], slide: ['penguin/slide'], shake: ['penguin/shake'], pitpat: ['penguin/pitpat'],
  },
  frog: {
    croak: ['frog/croak1', 'frog/croak2', 'frog/croak3'], ribbit: ['frog/ribbit'], grunt: ['frog/grunt'], blrrp: ['frog/blrrp1', 'frog/blrrp2'],
    trill: ['frog/trill'], croakbig: ['frog/croak_big'], dizzy: ['frog/dizzy'], sigh: ['frog/sigh'], eep: ['frog/eep'], land: SPLAT,
    pouch: ['frog/pouch1', 'frog/pouch2'], tongue: ['frog/tongue'], gulp: ['frog/gulp'], chirrup: ['frog/chirrup'],
  },
  dragon: {
    fire: ['dragon/squeak_roar1', 'dragon/squeak_roar2'], sneeze: ['dragon/sneeze_puff'], growl: ['dragon/growl'], puff: ['dragon/puff1', 'dragon/puff2'],
    snort: ['dragon/snort'], purr: ['dragon/purr'], hiss: ['dragon/hiss'], dizzy: ['dragon/dizzy'], sigh: ['dragon/sigh'], land: FLAP,
    krrr: ['dragon/krrr'], crackle: ['dragon/crackle'], clink: ['dragon/clink'], wingbeat: ['dragon/wingbeat'],
    hiccup: ['dragon/hiccup1', 'dragon/hiccup2'], yawn: ['dragon/yawn'],
  },
  slime: {
    boing: ['slime/bloop'], pop: ['slime/squelch1', 'slime/squelch2'], schlup: ['slime/schlup'], wobble: ['slime/wobble'], splort: ['slime/splort'],
    blorp: ['slime/blorp'], dizzy: ['slime/dizzy'], sigh: ['slime/deflate'], wheee: ['slime/wheee'], land: SPLAT,
    blip: ['slime/blip1', 'slime/blip2'], bubbles: ['slime/bubbles'], slurp: ['slime/slurp'], plip: ['slime/plip'], hum: ['slime/hum'],
    shimmer: ['slime/shimmer'],
  },
  bunny: {
    snuffle: ['bunny/snuffle1', 'bunny/snuffle2'], thump: ['bunny/thump1', 'bunny/thump2'], brux: ['bunny/tooth_purr'], honk: ['bunny/honk'],
    grunt: ['bunny/grunt1', 'bunny/grunt2'], dizzy: ['bunny/dizzy'], sigh: ['bunny/sigh'], land: THUMP,
    pad: ['bunny/pad'], dig: ['bunny/dig'], sneeze: ['bunny/sneeze1', 'bunny/sneeze2'], munch: ['bunny/munch'],
  },
  hamster: {
    squeak: ['hamster/squeak1', 'hamster/squeak2', 'hamster/squeak3'], chime: ['hamster/chitter'], brux: ['hamster/brux'], squeal: ['hamster/squeal'],
    dizzy: ['hamster/dizzy'], sigh: ['hamster/sigh'], land: THUMP,
    nibble: ['hamster/nibble1', 'hamster/nibble2'], crack: ['hamster/crack'], rustle: ['hamster/rustle'], click: ['hamster/click'],
  },
  guineapig: {
    wheek: ['guineapig/wheek1', 'guineapig/wheek2', 'guineapig/wheek3'], bubble: ['guineapig/bubble1', 'guineapig/bubble2'], chut: ['guineapig/chut1', 'guineapig/chut2'],
    chatter: ['guineapig/chatter'], rumble: ['guineapig/rumble'], purr: ['guineapig/purr'], dizzy: ['guineapig/dizzy'], sigh: ['guineapig/sigh'], land: THUMP,
    wheekbout: ['guineapig/wheekbout'], hoppat: ['guineapig/hoppat'], munch: ['guineapig/munch'], chirrup: ['guineapig/chirrup'],
  },
  // kangaroo: none. Banjo's voice is synthesised (sfx.ts roo-click, roo-chuff, roo-huff, roo-joey, roo-lick, roo-alarm,
  // roo-hop, roo-snuffle, thump), so nothing
  // here may name him: a clip would win over his own synth voice. The same goes for Echo the lyrebird (lyre-voices.ts)
  // and Sunny the cockatoo (cocky-voices.ts).
};

/** A looping clip while a behaviour runs (the hamster's wheel). */
export const BEHAVIOUR_LOOP: Record<string, Record<string, string>> = { hamster: { wheel: 'hamster/wheel' } };

/**
 * A looping clip while the pet is being petted; it stops when the hand lifts (and after PETTING_LOOP_MAX_MS).
 * The kangaroo has none: petting him plays his cluck once (playSoundOf 'petting').
 */
export const PETTING_LOOP: Record<string, string> = {
  cat: 'cat/purr', bunny: 'bunny/tooth_purr', guineapig: 'guineapig/purr', dog: 'dog/pant', retriever: 'dog/pant', doodle: 'dog/pant', dragon: 'dragon/purr',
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
  if (BODY_CLIPS.has(clip.replace(/\d+$/, ''))) return 'sfx';
  return clip.startsWith('duck/squeak') || clip.startsWith('bunny/thump') ? 'sfx' : 'vocal';
}

/** Species sounds 2 that are the body, not the voice: paws, feet, wings, feathers, chewing, digging, water, embers. */
const BODY_CLIPS: ReadonlySet<string> = new Set([
  'cat/patter', 'cat/knead', 'dog/patter', 'dragon/crackle', 'dragon/clink', 'dragon/wingbeat',
  'duck/dabble', 'duck/slap', 'duck/rustle', 'penguin/slide', 'penguin/shake', 'penguin/pitpat',
  'frog/tongue', 'frog/gulp', 'slime/blip', 'slime/bubbles', 'slime/slurp', 'slime/plip', 'slime/shimmer',
  'bunny/pad', 'bunny/dig', 'bunny/munch', 'hamster/nibble', 'hamster/crack', 'hamster/rustle', 'hamster/click',
  'guineapig/hoppat', 'guineapig/munch',
]);

/**
 * A synthesised voice sent without a clip: a vocalisation takes its turn in the household voice lane like a recorded
 * one; anything else (thump, boing, pop, jingle...) is a body or toy sound that may overlap.
 */
const SYNTH_VOCAL = new Set([
  'roo-click', 'roo-chuff', 'roo-huff', 'roo-joey', 'snort',
  'lyre-whistle', 'lyre-plik', 'lyre-cackle', 'lyre-shriek', 'lyre-croak', 'lyre-click', 'lyre-whimper', 'lyre-twang', 'lyre-arcade',
  'lyre-mob', 'lyre-song', 'mimic-whipbird', 'mimic-kookaburra',
  'cocky-screech', 'cocky-contact', 'cocky-chatter', 'cocky-whistle', 'cocky-squawk', 'cocky-hello', 'cocky-hiss',
]);

/** Species whose voice is synthesised only (no recorded clips): nothing in CLIP_FOR or PETTING_LOOP may name them. */
export const SYNTH_VOICED: ReadonlySet<string> = new Set(['kangaroo', 'lyrebird', 'cockatoo']);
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
  if (WELCOME_SFX[species]) out.add(WELCOME_SFX[species]!);
  if (ANSWER_SFX[species]) out.add(ANSWER_SFX[species]!.sfx);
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
