/** One generic colour path for every rig: preset ids go to setColor, custom colours to applyPalette. Shared by the overlay (pet3d.ts) and the web visit page (src/web/visit). */
import { derivePalette, type PetColorChoice } from '../../../shared/pet-palette.js';
import type { PetRig } from './types.js';

export function applyColorChoice(rig: PetRig, species: string, choice: PetColorChoice): void {
  if (typeof choice === 'string') rig.setColor(choice);
  else rig.applyPalette?.(derivePalette(species, choice.custom));
}
