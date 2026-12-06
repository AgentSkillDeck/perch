import type { RigDefinition } from './types.js';
import { catRig } from './cat.js';
import { slimeRig } from './slime.js';
import { dogRig, doodleRig, retrieverRig } from './dog.js';
import { dragonRig } from './dragon.js';
import { duckRig } from './duck.js';
import { penguinRig } from './penguin.js';
import { frogRig } from './frog.js';
import { bunnyRig } from './bunny.js';
import { hamsterRig } from './hamster.js';
import { guineapigRig } from './guineapig.js';
import { kangarooRig } from './kangaroo.js';
import { lyrebirdRig } from './lyrebird.js';
import { cockatooRig } from './cockatoo.js';
import { grounded } from './floor.js';

export type { PetPose, PetRig, RigDefinition, ColorPreset } from './types.js';
export { idlePose } from './types.js';

/** Every built-in rig; each one created through here keeps its lowest point on the floor in every pose (floor.ts). */
export const RIGS: readonly RigDefinition[] = [catRig, slimeRig, dogRig, dragonRig, duckRig, penguinRig, frogRig, bunnyRig, hamsterRig, guineapigRig, kangarooRig, lyrebirdRig, retrieverRig, doodleRig, cockatooRig].map(
  (def) => ({ ...def, create: () => grounded(def.create()) }),
);

export function getRig(id: string): RigDefinition | undefined {
  return RIGS.find((r) => r.id === id);
}
