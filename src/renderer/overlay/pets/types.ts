import type * as THREE from 'three';

/** Everything a procedural rig needs to animate one frame. */
export interface PetPose {
  /** idle | walk | run | sit | sleep | drag | fall | happy | dizzy | faint | squish | breathe | listen | think | dance | wave | spin | tailchase */
  anim: string;
  facing: 1 | -1;
  /** seconds in the current anim */
  t: number;
  /** global seconds */
  time: number;
  /** horizontal speed, px/s (abs) */
  speed: number;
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
  update(pose: PetPose, dt: number): void;
  /** optional anchor for fire / tongue / bubbles, in root space */
  mouth?: THREE.Object3D;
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
