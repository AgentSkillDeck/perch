/**
 * The rig anim a household beat asks a pet for, made safe for its species (pure; main/household.ts animFor).
 * Known: the species' actions and behaviour anims, the anims every rig draws, Banjo's sparring anims on a kangaroo,
 * and the anims a sparring partner plays in character (roo-spar.ts SPAR_REACT). Anything else falls back: the
 * caller's fallback, then the newAnims table, then 'happy'. A pet with no species (gallery) gets the anim as is.
 */
import { getSpecies } from '../species/index.js';
import { ATTENTION } from '../attention/generated.js';
import { SPAR_ANIM_FALLBACK, isSparAnim, sparPartnerAnims } from './roo-spar.js';

/** Anims every rig draws (or maps to its own version). */
export const SHARED_RIG_ANIMS: readonly string[] = ['idle', 'sit', 'happy', 'stare', 'listen', 'think', 'wave', 'reach', 'hop', 'shake', 'offended', 'shrug', 'walk', 'run', 'stretch', 'breathe', 'groom', 'bow', 'chomp', 'dizzy', 'spin', 'dance', 'fly', 'flap'];

export function animForSpecies(species: string, anim: string, fallback?: string | null): string {
  const sp = getSpecies(species);
  if (!sp) return anim;
  if (isSparAnim(anim)) return species === 'kangaroo' ? anim : (fallback ?? SPAR_ANIM_FALLBACK[anim]);
  const known = (sp.actions as readonly string[]).includes(anim) || sp.behaviours.some((b) => b.anim === anim) || SHARED_RIG_ANIMS.includes(anim) || sparPartnerAnims(species).includes(anim);
  if (known) return anim;
  if (fallback) return fallback;
  return ATTENTION.newAnims.find((a) => a.id === anim)?.fallback ?? 'happy';
}
