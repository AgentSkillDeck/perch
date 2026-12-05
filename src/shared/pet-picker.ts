/**
 * Which pets the menu's "Change into" grid shows (src/main/menu/state.ts). Pure, so tests can feed it the real
 * built-in manifests (resources/pets) and check that every built-in pet is there.
 *
 * Every built-in pet with a round portrait shows, in PET_ORDER (src/shared/pet-format.ts), and the current pet always
 * shows. There is no cap: a cap of 10 once hid Banjo the kangaroo, the 11th pet.
 */
import { PET_ORDER } from './pet-format.js';

export interface PickerPack {
  manifest: { id: string };
  builtIn: boolean;
}

function rank(id: string): number {
  const i = (PET_ORDER as readonly string[]).indexOf(id);
  return i < 0 ? PET_ORDER.length : i;
}

export function pickerPacks<P extends PickerPack>(packs: readonly P[], currentId: string, hasPortrait: (p: P) => boolean): P[] {
  return packs
    .filter((p) => p.manifest.id === currentId || (p.builtIn && hasPortrait(p)))
    .sort((a, b) => rank(a.manifest.id) - rank(b.manifest.id));
}
