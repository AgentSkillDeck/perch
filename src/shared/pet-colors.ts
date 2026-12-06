/**
 * Colour presets of the built-in procedural pets, mirrored from the rigs so the
 * tray (main process) can list them without loading Three.js.
 */
import { allSpecies } from './species/index.js';

// custom colours (palette derivation, validation, saved swatches)
export * from './pet-palette.js';

export interface ColorPreset {
  id: string;
  name: string;
}

export const PET_COLORS: Record<string, ColorPreset[]> = {
  cat: [
    { id: 'orange', name: 'Orange tabby' },
    { id: 'grey', name: 'Grey' },
    { id: 'black', name: 'Black' },
    { id: 'cream', name: 'Cream' },
    { id: 'calico', name: 'Calico' },
    { id: 'brown-tabby', name: 'Brown tabby' },
    { id: 'tortie', name: 'Tortoiseshell' },
    { id: 'tuxedo', name: 'Tuxedo' },
    { id: 'colourpoint', name: 'Colourpoint' },
  ],
  slime: [
    { id: 'green', name: 'Mint green' },
    { id: 'blue', name: 'Blueberry' },
    { id: 'pink', name: 'Strawberry' },
    { id: 'purple', name: 'Grape' },
    { id: 'lava', name: 'Lava' },
  ],
  dog: [
    { id: 'corgi', name: 'Corgi' },
    { id: 'tricolor', name: 'Tricolour' },
    { id: 'cream', name: 'Cream' },
    { id: 'black', name: 'Black' },
  ],
  retriever: [
    { id: 'golden', name: 'Golden' },
    { id: 'yellow', name: 'Yellow Lab' },
    { id: 'black', name: 'Black Lab' },
    { id: 'chocolate', name: 'Chocolate' },
    { id: 'red', name: 'Fox red' },
    { id: 'mixed', name: 'Tan and white' },
  ],
  doodle: [
    { id: 'apricot', name: 'Apricot' },
    { id: 'cream', name: 'Cream' },
    { id: 'red', name: 'Red' },
    { id: 'chocolate', name: 'Chocolate' },
    { id: 'black', name: 'Black' },
    { id: 'caramel', name: 'Caramel' },
  ],
  dragon: [
    { id: 'ember', name: 'Ember' },
    { id: 'jade', name: 'Jade' },
    { id: 'frost', name: 'Frost' },
    { id: 'violet', name: 'Violet' },
  ],
  duck: [
    { id: 'yellow', name: 'Yellow' },
    { id: 'white', name: 'White' },
    { id: 'mallard', name: 'Mallard' },
    { id: 'pink', name: 'Pink' },
  ],
  penguin: [
    { id: 'classic', name: 'Classic' },
    { id: 'emperor', name: 'Emperor' },
    { id: 'blue', name: 'Slate blue' },
    { id: 'chick', name: 'Chick' },
  ],
  frog: [
    { id: 'leaf', name: 'Leaf green' },
    { id: 'tree', name: 'Tree frog' },
    { id: 'poison', name: 'Poison blue' },
    { id: 'moss', name: 'Moss' },
  ],
  bunny: [
    { id: 'white', name: 'Cloud white' },
    { id: 'lop-grey', name: 'Grey lop' },
    { id: 'brown', name: 'Wild brown' },
    { id: 'dutch', name: 'Dutch' },
  ],
  hamster: [
    { id: 'golden', name: 'Golden' },
    { id: 'winter-white', name: 'Winter white' },
    { id: 'panda', name: 'Panda' },
    { id: 'grey', name: 'Grey' },
  ],
  guineapig: [
    { id: 'tricolour', name: 'Tricolour' },
    { id: 'cream', name: 'Cream' },
    { id: 'ginger-white', name: 'Ginger and white' },
    { id: 'black-white', name: 'Black and white' },
    { id: 'abyssinian', name: 'Abyssinian rosette' },
    { id: 'peruvian', name: 'Peruvian long-hair' },
  ],
  kangaroo: [
    { id: 'red', name: 'Red roo' },
    { id: 'grey', name: 'Eastern grey' },
    { id: 'sandy', name: 'Sandy wallaby' },
    { id: 'albino', name: 'White roo' },
  ],
  lyrebird: [
    { id: 'superb', name: 'Superb' },
    { id: 'rufous', name: 'Rufous' },
    { id: 'mist', name: 'Mountain mist' },
    { id: 'moonlight', name: 'Moonlight' },
  ],
  cockatoo: [
    { id: 'sulphur', name: 'Sulphur-crested' },
    { id: 'majormitchell', name: 'Pink cockatoo' },
    { id: 'galah', name: 'Galah' },
    { id: 'corella', name: 'Corella' },
  ],
};

/**
 * Species name + personality shown to the AI brain, derived from design/species/*.json
 * (defaultName, tagline) so there is one source of truth for "who is this pet".
 */
export const SPECIES_PERSONALITY: Record<string, { name: string; personality: string }> = Object.fromEntries(
  allSpecies().map((sp) => [sp.id, { name: sp.defaultName, personality: sp.tagline }]),
);
