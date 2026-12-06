/**
 * The lyrebird's idle mimicry and its learned phrases: when (rarely) and what. Pure; the controller
 * (src/main/pet-controller.ts) asks `mimicDue` on its tick and sends the pick to the overlay as `mimic:<sound>`.
 *
 * Real lyrebirds copy mostly other birds (research/lyrebird-behaviour.md §4), so most picks are birds it "knows"
 * (a whipbird, a kookaburra, synthesised in lyre-voices.ts). Being a desk-raised bird, it also copies what it hears on
 * this computer: the other pets' sounds (in its own, higher pitch) and Perch's own chimes. Never alarms or sirens.
 * At most one bout every 20-40 minutes, and none while sounds are muted, in quiet hours, in Quiet, in a focus
 * session, while shy, asleep, or busy.
 */

/** Gap between two mimicry bouts: 20 to 40 minutes. */
export const MIMIC_GAP_MS: readonly [number, number] = [20 * 60_000, 40 * 60_000];
/**
 * How often a talking pet says a learned phrase unprompted (the menu's Phrases sheet and the Den; one choice per
 * species, `lyrePhraseRate` / `cockatooPhraseRate`). Rarely is the default and the original rate.
 */
export const PHRASE_RATES = ['rarely', 'sometimes', 'often'] as const;
export type PhraseRate = (typeof PHRASE_RATES)[number];
export const PHRASE_RATE_DEFAULT: PhraseRate = 'rarely';
/** The gap between two unprompted phrases at each rate: 45-90, 15-30 and 5-10 minutes. */
export const PHRASE_RATE_GAP_MS: Readonly<Record<PhraseRate, readonly [number, number]>> = {
  rarely: [45 * 60_000, 90 * 60_000],
  sometimes: [15 * 60_000, 30 * 60_000],
  often: [5 * 60_000, 10 * 60_000],
};
/** The labels, in the menu and the Den. */
export const PHRASE_RATE_LABELS: Readonly<Record<PhraseRate, string>> = { rarely: 'Rarely', sometimes: 'Sometimes', often: 'Often' };
/** Gap between two learned phrases said unprompted at the default rate: 45 to 90 minutes. */
export const PHRASE_GAP_MS: readonly [number, number] = PHRASE_RATE_GAP_MS.rarely;

export function isPhraseRate(v: unknown): v is PhraseRate {
  return typeof v === 'string' && (PHRASE_RATES as readonly string[]).includes(v);
}

/** The phrase gap for a rate; anything unknown gets the default's. */
export function phraseGap(rate: unknown): readonly [number, number] {
  return PHRASE_RATE_GAP_MS[isPhraseRate(rate) ? rate : PHRASE_RATE_DEFAULT];
}
/** The first bout waits at least this long after launch (never straight away). */
export const MIMIC_FIRST_MS = 6 * 60_000;
/** Chance a break reminder (a refresh moment) is said with a learned phrase instead of a line. */
export const BREAK_PHRASE_CHANCE = 0.35;

/** Its own pitch for another pet's sound: semitones up (a lyrebird copy is close, but it is still a smaller voice). */
export const MIMIC_DETUNE: readonly [number, number] = [2, 5];

export interface MimicPick {
  /** what the overlay plays: a synth id (`mimic-whipbird`, `chime`) or `clip:<species>/<id>` */
  sound: string;
  /** semitones up */
  detune: number;
  kind: 'bird' | 'pet' | 'perch';
}

/** Birds it knows from the wild (synthesised: lyre-voices.ts). */
export const WILD_BIRDS = ['mimic-whipbird', 'mimic-kookaburra'] as const;
/** Perch's own chimes: the trick chime (also the done chime it copies), the jingle and the pop. */
export const PERCH_CHIMES = ['chime', 'jingle', 'pop'] as const;
/** Sounds it never copies, even if a pet makes them: alarms, hisses, growls and sirens are not party pieces. */
const NEVER = /hiss|growl|panic|squeal|yelp|whine|roar|fire/;

/** May the lyrebird copy this sound (a clip key, `clip:<key>` or a synth id)? Never an alarm, hiss or growl. */
export function copyable(sound: string): boolean {
  return !NEVER.test(sound);
}

/** Weighted kinds: mostly birds, then the other pets, now and then a Perch chime. */
const WEIGHTS: Record<MimicPick['kind'], number> = { bird: 0.5, pet: 0.35, perch: 0.15 };

/**
 * One mimicry pick. `petClips` are the recorded calls of the other species it may copy (`cat/meow2`, …; the
 * household's species first, as those are the ones it hears most); `last` avoids the same sound twice in a row.
 */
export function pickMimic(random: () => number, petClips: readonly string[], last: string | null = null): MimicPick {
  const pets = petClips.filter((c) => !NEVER.test(c)).map((c) => `clip:${c}`);
  const kinds = (Object.keys(WEIGHTS) as MimicPick['kind'][]).filter((k) => k !== 'pet' || pets.length);
  const total = kinds.reduce((n, k) => n + WEIGHTS[k], 0);
  let r = random() * total;
  let kind: MimicPick['kind'] = kinds[0]!;
  for (const k of kinds) {
    r -= WEIGHTS[k];
    if (r < 0) {
      kind = k;
      break;
    }
  }
  const pool: readonly string[] = kind === 'bird' ? WILD_BIRDS : kind === 'perch' ? PERCH_CHIMES : pets;
  const choices = pool.length > 1 && last ? pool.filter((s) => s !== last) : pool;
  const sound = choices[Math.floor(random() * choices.length)] ?? pool[0]!;
  // a bird is copied at its own pitch; a pet or a chime in the lyrebird's higher voice
  const detune = kind === 'bird' ? 0 : Math.round(MIMIC_DETUNE[0] + random() * (MIMIC_DETUNE[1] - MIMIC_DETUNE[0]));
  return { sound, detune, kind };
}

/** The overlay message for a pick (src/renderer/overlay/main.ts playSound). */
export function mimicMessage(p: MimicPick): string {
  return `mimic:${p.detune}:${p.sound}`;
}

/** Parse `mimic:<detune>:<sound>`; null for anything else. */
export function parseMimicMessage(msg: string): { detune: number; sound: string } | null {
  const m = /^mimic:(-?\d{1,2}):(.+)$/.exec(msg);
  if (!m) return null;
  const detune = Number(m[1]);
  return Math.abs(detune) <= 12 ? { detune, sound: m[2]! } : null;
}

/** When the next unprompted moment may come: `now` plus a random gap from `range`. */
export function nextAt(now: number, random: () => number, range: readonly [number, number]): number {
  return now + range[0] + random() * (range[1] - range[0]);
}

/** Everything that may veto an unprompted sound. */
export interface MimicGate {
  /** sounds on, not Quiet, not quiet hours */
  soundsAllowed: boolean;
  /** awake, on the ground, not busy with a reaction, a drag or a trick */
  idle: boolean;
  /** shy (a meeting, a camera), a focus session, or streamer quiet */
  hushed: boolean;
}

/** Is a mimicry bout (or a learned phrase) due now? */
export function mimicDue(now: number, dueAt: number, g: MimicGate): boolean {
  return now >= dueAt && g.soundsAllowed && g.idle && !g.hushed;
}

/**
 * The other species' recorded calls it may copy: each species' call clips, the household's first (it hears those
 * most), never its own. `clipsOf(species)` returns that species' call clip keys.
 */
export function mimicPetClips(household: readonly string[], allSpecies: readonly string[], clipsOf: (species: string) => readonly string[]): string[] {
  const order = [...new Set([...household, ...allSpecies])].filter((s) => s !== 'lyrebird');
  const out: string[] = [];
  for (const s of order) for (const c of clipsOf(s)) if (!out.includes(c)) out.push(c);
  return out;
}
