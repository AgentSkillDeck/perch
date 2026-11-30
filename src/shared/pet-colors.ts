/**
 * Colour presets of the built-in procedural pets, mirrored from the rigs so the
 * tray (main process) can list them without loading Three.js.
 */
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
};

/** Species personality shown to the AI brain. */
export const SPECIES_PERSONALITY: Record<string, { name: string; personality: string }> = {
  cat: { name: 'Mochi', personality: 'aloof but secretly affectionate, judges your tabs, loves boxes' },
  slime: { name: 'Blub', personality: 'cheerful, slightly sticky, 90% water, easily impressed' },
  dog: { name: 'Biscuit', personality: 'enthusiastic, loyal, thinks every noise is a visitor, would die for a sock' },
  dragon: { name: 'Pip', personality: 'tiny, proud, sneezes sparks, believes it is enormous' },
  duck: { name: 'Quackers', personality: 'easily startled, loud, convinced it is a ninja' },
  penguin: { name: 'Admiral', personality: 'dignified, formal, secretly loves sliding, hates the heat' },
  frog: { name: 'Pond', personality: 'calm, zen, occasionally existential, snaps at flies' },
};
