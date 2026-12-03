/**
 * "Make one like my pet" (Den › Pets): the per-pet profile of a Perch modelled on a real pet. Pure; no Electron, no
 * DOM. The profile lives on the pet's household entry (`PetInstance.profile`, src/shared/settings.ts), so it moves
 * with "Send home" / "Bring back" and with a pet card. The photo is never in here: main keeps a small JPEG in the
 * user data folder (src/main/my-pet.ts) and nothing is sent anywhere.
 *
 * Personality dials sit on top of the species' traits (design/species/*.json `personality`), the same numbers the
 * behaviour chooser already weighs (src/shared/behaviour/chooser.ts). 0.5 is "like the species", so a pet with no
 * dials, or all dials in the middle, behaves exactly as before.
 */
import type { Personality } from '../behaviour/vocab.js';

/** Three simple sliders, 0..1. 0.5 = the species as it is. */
export interface PetDials {
  /** sleepy (0) ↔ zoomy (1): energetic up, lazy down */
  energy: number;
  /** independent (0) ↔ velcro (1): sociable */
  cuddly: number;
  /** angel (0) ↔ troublemaker (1): silly, and a little bold */
  cheeky: number;
}

export interface PetMemories {
  toy: string;
  food: string;
  spot: string;
  /** short "things they did", one line each, e.g. "stole socks", "sang at 5am" */
  things: string[];
}

export interface PetProfile {
  /** "They're no longer with us": gentle mode for this pet, softer lines, a Remember them card */
  memorial: boolean;
  /** null = the species' own personality */
  dials: PetDials | null;
  memories: PetMemories;
}

export const DIAL_KEYS = ['energy', 'cuddly', 'cheeky'] as const satisfies readonly (keyof PetDials)[];
export const MEMORY_TEXT_MAX = 32;
export const THING_MAX = 60;
export const THINGS_MAX = 6;

export function emptyMemories(): PetMemories {
  return { toy: '', food: '', spot: '', things: [] };
}

export function emptyProfile(): PetProfile {
  return { memorial: false, dials: null, memories: emptyMemories() };
}

/**
 * User text for a memory: NFKC, one line, no control or invisible characters, no brackets or braces (so it can never
 * become a line slot or markup), at most `max` characters. The kid-safe word filter runs where the text is used
 * (memory lines and the prompt block, src/shared/my-pet/memory-lines.ts) and when main saves it.
 */
export function cleanMemoryText(v: unknown, max: number): string {
  if (typeof v !== 'string') return '';
  return v
    .slice(0, max * 4)
    .normalize('NFKC')
    .replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, ' ')
    .replace(/[<>{}[\]\\`|*_#~^]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max)
    .trim();
}

function dial(v: unknown): number | null {
  if (typeof v !== 'number' || !Number.isFinite(v)) return null;
  return Math.round(Math.min(1, Math.max(0, v)) * 20) / 20;
}

export function sanitizeDials(v: unknown): PetDials | null {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
  const r = v as Record<string, unknown>;
  const out: PetDials = { energy: 0.5, cuddly: 0.5, cheeky: 0.5 };
  let any = false;
  for (const k of DIAL_KEYS) {
    const d = dial(r[k]);
    if (d !== null) {
      out[k] = d;
      any = true;
    }
  }
  if (!any) return null;
  return DIAL_KEYS.every((k) => out[k] === 0.5) ? null : out;
}

export function sanitizeMemories(v: unknown): PetMemories {
  const out = emptyMemories();
  if (!v || typeof v !== 'object' || Array.isArray(v)) return out;
  const r = v as Record<string, unknown>;
  out.toy = cleanMemoryText(r.toy, MEMORY_TEXT_MAX);
  out.food = cleanMemoryText(r.food, MEMORY_TEXT_MAX);
  out.spot = cleanMemoryText(r.spot, MEMORY_TEXT_MAX);
  if (Array.isArray(r.things)) {
    const seen = new Set<string>();
    for (const t of r.things.slice(0, 32)) {
      const c = cleanMemoryText(t, THING_MAX);
      if (!c || seen.has(c.toLowerCase())) continue;
      seen.add(c.toLowerCase());
      out.things.push(c);
      if (out.things.length >= THINGS_MAX) break;
    }
  }
  return out;
}

export function memoriesEmpty(m: PetMemories): boolean {
  return !m.toy && !m.food && !m.spot && m.things.length === 0;
}

/** A clean profile, or null when there is nothing in it (no memorial, no dials, no memories). Never throws. */
export function sanitizePetProfile(v: unknown): PetProfile | null {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
  const r = v as Record<string, unknown>;
  const out: PetProfile = {
    memorial: r.memorial === true,
    dials: sanitizeDials(r.dials),
    memories: sanitizeMemories(r.memories),
  };
  if (!out.memorial && out.dials === null && memoriesEmpty(out.memories)) return null;
  return out;
}

// ---------------------------------------------------------------- personality

const TRAIT_MIN = 0.03;
const TRAIT_MAX = 0.97;

/** Move a trait from the species value towards its floor (dial 0) or ceiling (dial 1); 0.5 leaves it alone. */
export function dialTowards(base: number, d: number, weight = 1): number {
  const b = Math.min(TRAIT_MAX, Math.max(TRAIT_MIN, base));
  const t = (Math.min(1, Math.max(0, d)) - 0.5) * 2 * weight;
  const out = t >= 0 ? b + (TRAIT_MAX - b) * t : b + (b - TRAIT_MIN) * t;
  return Math.round(out * 1000) / 1000;
}

/**
 * The traits this pet's behaviour chooser uses: the species' personality with the dials applied. Energy raises
 * `energetic` and lowers `lazy`; Cuddly sets `sociable`; Cheeky sets `silly` and nudges `bold`. `curious` is the
 * species'. Same object back when there are no dials.
 */
export function personalityFor(species: Personality, profile: PetProfile | null | undefined): Personality {
  const d = profile?.dials;
  if (!d) return species;
  return {
    ...species,
    energetic: dialTowards(species.energetic, d.energy),
    lazy: dialTowards(species.lazy, 1 - d.energy),
    sociable: dialTowards(species.sociable, d.cuddly),
    silly: dialTowards(species.silly, d.cheeky),
    bold: dialTowards(species.bold, d.cheeky, 0.5),
  };
}

/** Gentle mode for this pet: the global switch, or always for a memorial pet (no dizzy, no faint gag). */
export function gentleFor(gentleMode: boolean, profile: PetProfile | null | undefined): boolean {
  return gentleMode || profile?.memorial === true;
}

/** The dials that reproduce a species as it is (the sheet's starting point). */
export function neutralDials(): PetDials {
  return { energy: 0.5, cuddly: 0.5, cheeky: 0.5 };
}
