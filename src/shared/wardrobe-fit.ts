/**
 * Where each accessory sits on each built-in species. Numbers are in the rig's head-anchor space (PetRig.head: the
 * head group, or the slime's body), so the item follows every head turn and the root's squash.
 *
 * Every accessory mesh is modelled for a reference head (the cat's: skull radius ~0.27). A slot anchor moves and
 * scales it onto another head; an override nudges one item on one species (the bunny's ears, the dragon's horns).
 * The coverage test (tests/wardrobe.test.ts) requires an explicit anchor row for every species × slot.
 */
import { ACCESSORIES, getAccessory, type WearSlot } from './wardrobe.js';

export interface Fit {
  x: number;
  y: number;
  z: number;
  /** uniform scale */
  s: number;
  /** extra width factor (wide-set eyes) */
  sx?: number;
  /** tilt about X, radians (+ = tips forward) */
  rx?: number;
}

/** Rest anchor per species × slot: head = top of the skull, face = between the eyes, neck = where the head meets the body. */
export const SLOT_ANCHORS: Readonly<Record<string, Readonly<Record<WearSlot, Fit>>>> = {
  cat: {
    head: { x: 0, y: 0.225, z: -0.02, s: 1 },
    face: { x: 0, y: 0.05, z: 0.255, s: 1 },
    neck: { x: 0, y: -0.2, z: -0.04, s: 1, rx: 0.25 },
  },
  dog: {
    head: { x: 0, y: 0.235, z: -0.02, s: 1.02 },
    face: { x: 0, y: 0.045, z: 0.26, s: 1.08 },
    neck: { x: 0, y: -0.22, z: -0.06, s: 1.05, rx: 0.25 },
  },
  // the retriever has the corgi's skull (drop ears leave the top clear); the doodle's topknot lifts a hat a little
  retriever: {
    head: { x: 0, y: 0.235, z: -0.02, s: 1.02 },
    face: { x: 0, y: 0.045, z: 0.26, s: 1.08 },
    neck: { x: 0, y: -0.22, z: -0.06, s: 1.05, rx: 0.25 },
  },
  doodle: {
    head: { x: 0, y: 0.29, z: 0, s: 1.06 },
    face: { x: 0, y: 0.045, z: 0.265, s: 1.08 },
    neck: { x: 0, y: -0.23, z: -0.06, s: 1.1, rx: 0.25 },
  },
  dragon: {
    head: { x: 0, y: 0.235, z: 0.02, s: 0.9 },
    face: { x: 0, y: 0.055, z: 0.255, s: 1.12, sx: 1.05 },
    neck: { x: 0, y: -0.22, z: -0.04, s: 1.05, rx: 0.2 },
  },
  duck: {
    head: { x: 0, y: 0.225, z: -0.01, s: 0.98 },
    face: { x: 0, y: 0.065, z: 0.245, s: 1 },
    neck: { x: 0, y: -0.19, z: 0.03, s: 0.95, rx: 0.2 },
  },
  penguin: {
    head: { x: 0, y: 0.2, z: 0, s: 0.92 },
    face: { x: 0, y: 0.025, z: 0.262, s: 0.85 },
    neck: { x: 0, y: -0.2, z: 0, s: 1.05, rx: 0.1 },
  },
  // hats sit up on the crown between and just behind the bulging eyes (lower, they hid behind them)
  frog: {
    head: { x: 0, y: 0.245, z: -0.03, s: 0.78, rx: -0.2 },
    face: { x: 0, y: 0.17, z: 0.2, s: 1.3, sx: 1.25 },
    neck: { x: 0, y: -0.15, z: -0.02, s: 1.2, rx: 0.1 },
  },
  slime: {
    head: { x: 0, y: 0.815, z: 0, s: 1.15 },
    face: { x: 0, y: 0.465, z: 0.475, s: 1.25, sx: 1.15 },
    neck: { x: 0, y: 0.22, z: 0, s: 2.05 },
  },
  bunny: {
    head: { x: 0, y: 0.22, z: 0.04, s: 0.92 },
    face: { x: 0, y: 0.035, z: 0.235, s: 0.98, sx: 1.1 },
    neck: { x: 0, y: -0.2, z: -0.04, s: 0.98, rx: 0.25 },
  },
  hamster: {
    head: { x: 0, y: 0.235, z: -0.01, s: 0.9 },
    face: { x: 0, y: 0.065, z: 0.225, s: 0.9 },
    neck: { x: 0, y: -0.16, z: 0.06, s: 1.08, rx: 0.3 },
  },
  guineapig: {
    head: { x: 0, y: 0.185, z: -0.01, s: 0.8 },
    face: { x: 0, y: 0.05, z: 0.2, s: 0.95, sx: 1.4 },
    neck: { x: 0, y: -0.08, z: -0.1, s: 0.95, rx: 1.1 },
  },
  // a small round skull (r 0.15) between two tall ears at x ±0.075; the neck sits on the chest
  kangaroo: {
    head: { x: 0, y: 0.13, z: 0.01, s: 0.6 },
    face: { x: 0, y: 0.035, z: 0.14, s: 0.6, sx: 1.05 },
    neck: { x: 0, y: -0.13, z: -0.01, s: 0.62, rx: 0.3 },
  },  // a small head (r 0.075) on a long neck: hats sit on the crown, the neck slot rings the top of the neck
  lyrebird: {
    head: { x: 0, y: 0.07, z: -0.005, s: 0.42 },
    face: { x: 0, y: 0.02, z: 0.072, s: 0.42 },
    neck: { x: 0, y: -0.08, z: -0.01, s: 0.42, rx: 0.3 },
  },
  // a round head (r 0.115) with the crest rooted on the crown: a covering hat folds the crest under it (cockatoo.ts
  // CREST_FREE_HATS), a bow or crown leaves it free; the neck slot sits on the chest
  cockatoo: {
    head: { x: 0, y: 0.1, z: -0.035, s: 0.58 },
    face: { x: 0, y: 0.022, z: 0.1, s: 0.55 },
    neck: { x: 0, y: -0.09, z: 0.0, s: 0.62, rx: 0.3 },
  },
};

/** Per species × accessory nudges on top of the slot anchor (only the fields that change). */
export const FIT_OVERRIDES: Readonly<Record<string, Readonly<Record<string, Partial<Fit>>>>> = {
  // tall ears at x ±0.1: hats sit a little forward of them and smaller, headphones go over the ear roots
  bunny: {
    'party-hat': { z: 0.09, s: 0.8, rx: 0.25 },
    'wizard-hat': { z: 0.09, s: 0.8, rx: 0.25 },
    'chef-hat': { z: 0.08, s: 0.78, rx: 0.2 },
    'kofi-cup-hat': { z: 0.09, s: 0.8, rx: 0.2 },
    beanie: { z: 0.03 },
  },
  // horns at x ±0.15 lean out: the crown and the hats fit between them
  dragon: {
    'flower-crown': { s: 0.85 },
    'tiny-crown': { s: 0.85 },
    headphones: { s: 1.02, y: 0.2 },
  },
  // the eyes bulge above the head line: hats sit up on the crown just behind the eye bumps, tipped back a little; the
  // beanie and the headphones are wider than the gap between the bumps, so they sit further back
  frog: {
    beanie: { y: 0.2, z: -0.1, rx: -0.3 },
    headphones: { y: 0.21, z: -0.07, s: 1.05 },
  },
  slime: {
    headphones: { y: 0.72, s: 1.6 },
    beanie: { y: 0.93, s: 1.0 },
  },
};

/** The fit for one accessory on one species, or null when either is unknown. */
export function accessoryFit(species: string, accessoryId: string): Fit | null {
  const anchors = SLOT_ANCHORS[species];
  const a = getAccessory(accessoryId);
  if (!anchors || !a) return null;
  return { ...anchors[a.slot], ...(FIT_OVERRIDES[species]?.[a.id] ?? {}) };
}

/** Every species × accessory pair, for the coverage test and the preview grid. */
export function allFits(): { species: string; accessory: string; fit: Fit | null }[] {
  const out: { species: string; accessory: string; fit: Fit | null }[] = [];
  for (const species of Object.keys(SLOT_ANCHORS)) for (const a of ACCESSORIES) out.push({ species, accessory: a.id, fit: accessoryFit(species, a.id) });
  return out;
}
