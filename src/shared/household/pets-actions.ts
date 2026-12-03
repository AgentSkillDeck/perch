/**
 * The allow-listed `pets:*` actions (design/multi-pet/SPEC.md §1.4). Pure reducer: main validates every renderer
 * request through here; `pets` and `petsAway` are IPC read-only otherwise.
 */
import { petCap, mirrorLead, PETS_AWAY_MAX, sanitizePetName, SIZES, type PetInstance, type PetSize, type Settings } from '../settings.js';
import { sanitizeColorChoice, type PetColorChoice } from '../pet-palette.js';
import { SPECIES_IDS } from '../species/index.js';
import type { Rng } from '../state-machine.js';
import { newPetId } from './ids.js';
import { SOCIAL } from './social-generated.js';
import { isWearable, sanitizeWear, WEAR_SLOTS, wearIsEmpty, type Wear } from '../wardrobe.js';

export type PetsAction =
  | { type: 'add'; species: string }
  | { type: 'remove'; id: string }
  | { type: 'restore'; id: string }
  | { type: 'update'; id: string; name?: string; color?: PetColorChoice | null; size?: PetSize | null; wear?: Wear }
  | { type: 'swap'; id: string; species: string }
  | { type: 'reorder'; ids: string[] };

export type PetsResult = { ok: true; settings: Settings; added?: string; removed?: string } | { ok: false; reason: 'cap' | 'last' | 'unknown' | 'species' | 'invalid' };

export const AT_CAP_TOOLTIP = '2 pets is the most for now. It keeps Perch light on your battery.';
export const LAST_PET_TOOLTIP = 'Perch needs at least one pet.';

function knownSpecies(id: unknown): id is string {
  return typeof id === 'string' && (SPECIES_IDS as readonly string[]).includes(id);
}

/** The next free default name for a species (social.json defaultNames), skipping names already in the household. */
export function nextDefaultName(species: string, pets: readonly PetInstance[], speciesDefault: string): string {
  const taken = new Set(pets.map((p) => p.name || ''));
  const sameSpecies = pets.some((p) => p.species === species);
  if (!sameSpecies && !taken.has(speciesDefault)) return '';
  for (const n of SOCIAL.defaultNames[species] ?? []) if (!taken.has(n) && n !== speciesDefault) return n;
  return '';
}

export function applyPetsAction(s: Settings, a: PetsAction, now: number, rng: Rng, speciesDefaultName: (id: string) => string = () => ''): PetsResult {
  const taken = [...s.pets, ...s.petsAway].map((p) => p.id);
  const idx = (id: string) => s.pets.findIndex((p) => p.id === id);
  switch (a.type) {
    case 'add': {
      if (!knownSpecies(a.species)) return { ok: false, reason: 'species' };
      if (s.pets.length >= petCap(s.maxPets)) return { ok: false, reason: 'cap' };
      const pet: PetInstance = { id: newPetId(rng, taken), species: a.species, color: s.petColors[a.species] ?? null, name: nextDefaultName(a.species, s.pets, speciesDefaultName(a.species)), size: null, position: null, addedAt: now };
      return { ok: true, settings: mirrorLead({ ...s, pets: [...s.pets, pet] }), added: pet.id };
    }
    case 'remove': {
      const i = idx(a.id);
      if (i < 0) return { ok: false, reason: 'unknown' };
      if (s.pets.length <= 1) return { ok: false, reason: 'last' };
      const gone = s.pets[i];
      const pets = s.pets.filter((p) => p.id !== a.id);
      return { ok: true, settings: mirrorLead({ ...s, pets, petsAway: [gone, ...s.petsAway].slice(0, PETS_AWAY_MAX) }), removed: gone.id };
    }
    case 'restore': {
      const back = s.petsAway.find((p) => p.id === a.id);
      if (!back) return { ok: false, reason: 'unknown' };
      if (s.pets.length >= petCap(s.maxPets)) return { ok: false, reason: 'cap' };
      return { ok: true, settings: mirrorLead({ ...s, pets: [...s.pets, back], petsAway: s.petsAway.filter((p) => p.id !== a.id) }), added: back.id };
    }
    case 'update': {
      const i = idx(a.id);
      if (i < 0) return { ok: false, reason: 'unknown' };
      const p = { ...s.pets[i] };
      if (a.name !== undefined) {
        if (typeof a.name !== 'string') return { ok: false, reason: 'invalid' };
        p.name = sanitizePetName(a.name);
      }
      if (a.color !== undefined) {
        if (a.color === null) p.color = null;
        else {
          const c = sanitizeColorChoice(a.color);
          if (c === null) return { ok: false, reason: 'invalid' };
          p.color = c;
        }
      }
      if (a.size !== undefined) {
        if (a.size !== null && !(SIZES as readonly number[]).includes(a.size)) return { ok: false, reason: 'invalid' };
        p.size = a.size;
      }
      if (a.wear !== undefined) {
        // the whole outfit at once; every item must be known, in its own slot, and found (or a ticked supporter item)
        const wear = sanitizeWear(a.wear);
        const asked = a.wear && typeof a.wear === 'object' ? Object.values(a.wear).filter((v) => v !== null && v !== undefined).length : -1;
        if (asked !== WEAR_SLOTS.filter((sl) => wear[sl]).length) return { ok: false, reason: 'invalid' };
        if (WEAR_SLOTS.some((sl) => wear[sl] && !isWearable(s.wardrobe, wear[sl]!))) return { ok: false, reason: 'invalid' };
        if (wearIsEmpty(wear)) delete p.wear;
        else p.wear = wear;
      }
      const pets = s.pets.map((x, n) => (n === i ? p : x));
      return { ok: true, settings: mirrorLead({ ...s, pets }) };
    }
    case 'swap': {
      // species is identity: the old instance goes "home" (friendships kept); a new one takes its slot and spot
      const i = idx(a.id);
      if (i < 0) return { ok: false, reason: 'unknown' };
      if (!knownSpecies(a.species)) return { ok: false, reason: 'species' };
      const old = s.pets[i];
      if (old.species === a.species) return { ok: true, settings: s };
      const others = s.pets.filter((p) => p.id !== old.id);
      const fresh: PetInstance = { id: newPetId(rng, taken), species: a.species, color: s.petColors[a.species] ?? null, name: nextDefaultName(a.species, others, speciesDefaultName(a.species)), size: old.size, position: old.position, addedAt: now };
      const pets = s.pets.map((p, n) => (n === i ? fresh : p));
      return { ok: true, settings: mirrorLead({ ...s, pets, petsAway: [old, ...s.petsAway].slice(0, PETS_AWAY_MAX) }), added: fresh.id, removed: old.id };
    }
    case 'reorder': {
      if (!Array.isArray(a.ids) || a.ids.length !== s.pets.length || new Set(a.ids).size !== a.ids.length) return { ok: false, reason: 'invalid' };
      const byId = new Map(s.pets.map((p) => [p.id, p]));
      if (!a.ids.every((id) => byId.has(id))) return { ok: false, reason: 'invalid' };
      return { ok: true, settings: mirrorLead({ ...s, pets: a.ids.map((id) => byId.get(id)!) }) };
    }
  }
}

/** Parse an untrusted IPC payload into an action (null = reject). */
export function parsePetsAction(type: unknown, payload: unknown): PetsAction | null {
  const p = (payload ?? {}) as Record<string, unknown>;
  switch (type) {
    case 'pets:add':
      return typeof p.species === 'string' ? { type: 'add', species: p.species } : null;
    case 'pets:remove':
      return typeof p.id === 'string' ? { type: 'remove', id: p.id } : null;
    case 'pets:restore':
      return typeof p.id === 'string' ? { type: 'restore', id: p.id } : null;
    case 'pets:swap':
      return typeof p.id === 'string' && typeof p.species === 'string' ? { type: 'swap', id: p.id, species: p.species } : null;
    case 'pets:update': {
      if (typeof p.id !== 'string') return null;
      const a: PetsAction = { type: 'update', id: p.id };
      if ('name' in p) a.name = p.name as string;
      if ('color' in p) a.color = p.color as PetColorChoice | null;
      if ('size' in p) a.size = p.size as PetSize | null;
      if ('wear' in p) {
        if (!p.wear || typeof p.wear !== 'object' || Array.isArray(p.wear)) return null;
        a.wear = p.wear as Wear;
      }
      return a;
    }
    case 'pets:reorder':
      return Array.isArray(p.ids) && p.ids.every((x) => typeof x === 'string') ? { type: 'reorder', ids: p.ids as string[] } : null;
    default:
      return null;
  }
}
