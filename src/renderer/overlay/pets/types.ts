import type { PetPalette } from '../../../shared/pet-palette.js';
import type { PetCoat } from '../../../shared/coat.js';
import type * as THREE from 'three';

/** Everything a procedural rig needs to animate one frame. */
export interface PetPose {
  /**
   * One of ANIMS (src/shared/behaviour/vocab.ts): idle | walk | run | sit | sleep | drag | fall | happy | dizzy | faint |
   * squish | breathe | listen | think | dance | wave | spin | tailchase | loaf | groom | stretch | yawn | stare | sniff |
   * bow | flap | peck | puff | shiver | hop | slide | tumble | offended | shrug | knead | tongue | gulp | split | melt | reach |
   * chomp | coma | absorb | refusePush | bury (feeding; rigs without a part for one alias it, see rig-utils aliasAnim)
   */
  anim: string;
  facing: 1 | -1;
  /** seconds in the current anim */
  t: number;
  /** global seconds */
  time: number;
  /** horizontal speed, px/s (abs) */
  speed: number;
  /** locomotion phase in radians, advanced by distance travelled ÷ stride (src/shared/gait.ts); never by time */
  gait: number;
  /** where the cursor is relative to the pet, -1..1 (x right, y up); null = unknown */
  glance: { x: number; y: number } | null;
  /** 0..1 how hard the user is squishing */
  squish: number;
  /** normalised -1..1 point within the pet box where the squish is */
  squishPoint: { x: number; y: number } | null;
  /** 0..1 petting intensity (rubbing back and forth) */
  pet: number;
  /** -1..1 for the breathe anim: -1 fully exhaled, +1 fully inhaled */
  breath: number;
  /** 0..1 dizziness */
  dizzy: number;
  /** animation time scale from the body mood (1 = normal; sleepy ≈ 0.8, playful ≈ 1.2) */
  tempo: number;
  /**
   * Micro-idle ids that fired this frame (BEHAVIOUR_SPEC §9): blink | glance | earFlick | tailTwitch | sniff | shiver |
   * throatPulse | jiggle | smokePuff | feather. Rigs play a short additive twitch and ignore ids they have no part for.
   */
  micro: string[];
  /** hamster cheek fill 0..3 (PetSnapshot.cheeks); other rigs ignore it */
  cheeks?: number;
  /** napping through a touch reaction (sleepy stretch, roll-over, src/shared/behaviour/touch.ts): eyes stay closed */
  asleep?: boolean;
}

/** A PetPose with every field at rest; spread it and override what you need. */
export function idlePose(): PetPose {
  return { anim: 'idle', facing: 1, t: 0, time: 0, speed: 0, gait: 0, glance: null, squish: 0, squishPoint: null, pet: 0, breath: 0, dizzy: 0, tempo: 1, micro: [] };
}

export interface ColorPreset {
  id: string;
  name: string;
}

export interface PetRig {
  /** Built facing +Z (towards the camera), feet at y = 0, centred on x = z = 0, about 1 unit tall. */
  root: THREE.Group;
  /** model height in units (used to fit the camera) */
  height: number;
  colors: readonly ColorPreset[];
  setColor(id: string): void;
  /** paint a custom colour (src/shared/pet-palette.ts derivePalette); optional, rigs without it keep their preset */
  applyPalette?(p: PetPalette): void;
  update(pose: PetPose, dt: number): void;
  /** Coat & markings (src/shared/coat.ts): pattern, long hair and painted patches; rigs without coats ignore it */
  setCoat?(coat: PetCoat | null): void;
  /** optional anchor for fire / tongue / bubbles, in root space */
  mouth?: THREE.Object3D;
  /** the head group (wardrobe accessories hang here, src/shared/wardrobe-fit.ts); the slime's is its body */
  head?: THREE.Object3D;
  /**
   * glTF pets only: where each wardrobe slot hangs (empty nodes named perch_hat / perch_face / perch_neck in the model,
   * see src/shared/gltf-extras.ts) and the scale that cancels the model's own normalisation, so an item is the same size
   * as on a built-in pet times the node's own scale. Rigs with this skip the species fit table.
   */
  wearSpots?: Partial<Record<'head' | 'face' | 'neck', { node: THREE.Object3D; s: number }>>;
  /**
   * Slime only: take on a food colour (hex) that fades out over ~10 s; null clears it.
   * TODO(main.ts owner): call `rig.setTint?.(out.tint ?? null)` when routeFeed returns a tint.
   */
  setTint?(hex: string | null): void;
  /**
   * Told what the pet wears on its head (a wardrobe id, or null when bare) whenever it is dressed or undressed, so a
   * rig can make room under it (the cockatoo folds its crest under a hat). Rigs without anything in the way leave it out.
   */
  setHeadwear?(id: string | null): void;
  /** leg joints, for the PERCH_DEBUG gait probe (rotation.x per leg) */
  legs?: readonly THREE.Object3D[];
  /** the eye state drawn last frame ('open', 'closed', 'happy'…), for tests; rigs without eyes leave it out */
  eyeState?(): string;
  dispose(): void;
}

export interface RigDefinition {
  id: string;
  name: string;
  species: string;
  personality: string;
  defaultColor: string;
  create(): PetRig;
}
