/**
 * Flavour behaviours (species sounds 2): the small, species-true moments added for every pet, such as a cat trilling
 * at the pointer, a corgi's play pant, a frog's throat-pouch croak or a kangaroo licking his forearms. They should
 * feel like a lucky glimpse, never a routine, so on top of each behaviour's own cooldown and the chooser's budgets a
 * pet gets at most FLAVOUR_PER_HOUR of them in any rolling hour, at least FLAVOUR_GAP_MS apart, and at most
 * FLAVOUR_RARE_PER_DAY of the `rare` ones a day.
 *
 * Pure: the controller keeps a FlavourMemory per pet, folds flavourScoreMul() into the chooser's scoreMul (0 blocks
 * every flavour id while the cap is reached) and calls recordFlavour() when one is picked.
 */
import { localDay } from './clock.js';

const MIN = 60_000;
export const FLAVOUR_PER_HOUR = 2;
export const FLAVOUR_GAP_MS = 12 * MIN;
export const FLAVOUR_RARE_PER_DAY = 2;
const HOUR = 60 * MIN;

/** The new behaviour ids per species (design/species/<id>.json). Older behaviours are not capped here. */
export const FLAVOUR: Readonly<Record<string, readonly string[]>> = {
  cat: ['pounceWiggle', 'bellyTrap', 'edgeScratch', 'trillChat'],
  dog: ['herdCursor', 'circleSettle', 'backWiggle', 'watchBoof', 'littleAroo'],
  retriever: ['circleSettle', 'backWiggle', 'watchBoof', 'bringGift', 'leanIn', 'hopefulStare'],
  doodle: ['circleSettle', 'backWiggle', 'watchBoof', 'littleAroo', 'happyPrance', 'teddyTilt'],
  dragon: ['hoardCount', 'wingStretch', 'bask', 'curiousKrrr', 'smokyYawn'],
  duck: ['waddleRun', 'wingRouse', 'decrescendoCall', 'headPump'],
  penguin: ['ecstaticDisplay', 'featherShake', 'pebbleGift', 'hurryWaddle'],
  frog: ['bigGulp', 'eyeWipe', 'shedStretch', 'pouchCroak'],
  slime: ['inchCreep', 'bubbleRise', 'happyHum', 'towerUp'],
  bunny: ['circleHonk', 'noseBonk', 'dustRoll', 'munchLoaf'],
  hamster: ['seedCrack', 'burrowDig', 'pouchEmpty', 'peekaboo'],
  guineapig: ['chirrupSong', 'noseBoop', 'popcornRun', 'furShake'],
  kangaroo: ['forearmLick', 'alarmThump', 'sideGroom', 'tailStand'],
};

export interface FlavourMemory {
  /** ms epochs of the flavour picks in the last hour, oldest first */
  recent: number[];
  /** local day (clock.localDay) the rare count belongs to */
  day: string;
  rareToday: number;
}

export function emptyFlavour(): FlavourMemory {
  return { recent: [], day: '', rareToday: 0 };
}

export function isFlavour(species: string, behaviourId: string): boolean {
  return FLAVOUR[species]?.includes(behaviourId) ?? false;
}

function live(mem: FlavourMemory, now: number): number[] {
  return mem.recent.filter((t) => now - t < HOUR && t <= now);
}

/** May a flavour behaviour (of this kind) start now? */
export function flavourAllowed(mem: FlavourMemory, now: number, kind: string): boolean {
  const recent = live(mem, now);
  if (recent.length >= FLAVOUR_PER_HOUR) return false;
  const last = recent[recent.length - 1];
  if (last !== undefined && now - last < FLAVOUR_GAP_MS) return false;
  if (kind === 'rare' && mem.day === localDay(now) && mem.rareToday >= FLAVOUR_RARE_PER_DAY) return false;
  return true;
}

/** Record a flavour pick. */
export function recordFlavour(mem: FlavourMemory, now: number, kind: string): FlavourMemory {
  const day = localDay(now);
  const rareToday = (mem.day === day ? mem.rareToday : 0) + (kind === 'rare' ? 1 : 0);
  return { recent: [...live(mem, now), now], day, rareToday };
}

/**
 * The chooser scoreMul for this pet's flavour behaviours: 0 for each one that may not start now (the hourly cap, the
 * gap, or today's rare ceiling), nothing for the rest. `kindOf` gives a behaviour's kind.
 */
export function flavourScoreMul(species: string, mem: FlavourMemory, now: number, kindOf: (id: string) => string | undefined): Record<string, number> | undefined {
  const ids = FLAVOUR[species];
  if (!ids) return undefined;
  let out: Record<string, number> | undefined;
  for (const id of ids) {
    if (flavourAllowed(mem, now, kindOf(id) ?? 'ambient')) continue;
    out ??= {};
    out[id] = 0;
  }
  return out;
}
