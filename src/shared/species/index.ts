/**
 * Species lookup. Data comes from ./generated.ts (built from design/ by
 * scripts/gen-species.ts). Pure; usable from main, renderer and tests.
 */
import { SPECIES, SPECIES_IDS, SEED_PACKS, BIBLES } from './generated.js';
import { EXTRA_LINES } from './extra-lines.js';
import { EXTRA_FOOD_LINES } from './extra-food-lines.js';
import type { SpeciesDef, SeedLine, Bible, ReactionDef, ReactionKey } from './types.js';

export type { SpeciesDef, SeedLine, Bible, BehaviourDef, MicroDef, ReactionDef, ReactionKey, SpeciesColor, VoiceDef, Gate, Curve } from './types.js';
export { SPECIES_IDS };

export function getSpecies(id: string): SpeciesDef | undefined {
  return SPECIES[id];
}

export function requireSpecies(id: string): SpeciesDef {
  const sp = SPECIES[id];
  if (!sp) throw new Error(`unknown species "${id}"`);
  return sp;
}

export function allSpecies(): SpeciesDef[] {
  return SPECIES_IDS.map((id) => SPECIES[id]);
}

/** Generated seed pack plus the hand-written extras (agent triggers, feeding) for a species. */
export function getSeedLines(id: string): SeedLine[] {
  const base = SEED_PACKS[id];
  if (!base) return [];
  const extra = EXTRA_LINES[id] ?? [];
  const food = EXTRA_FOOD_LINES[id] ?? [];
  return extra.length || food.length ? [...base, ...extra, ...food] : base;
}

export function getBible(id: string): Bible | undefined {
  return BIBLES[id];
}

export function getReaction(sp: SpeciesDef, key: ReactionKey): ReactionDef {
  return sp.reactions[key];
}

/**
 * Display name for a species id: the species default name (Mochi, Gerald, Pascal, ...). An imported or gallery pet has no
 * species entry: pass its pet.json name as `fallback` ("Comet"), else the id is shown.
 */
export function defaultPetName(id: string, fallback?: string): string {
  return SPECIES[id]?.defaultName ?? (fallback || id);
}
