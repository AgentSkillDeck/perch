/**
 * Camera framing helpers shared by Pet3D (pure Three.js maths, no WebGL, unit-testable in node).
 */
import * as THREE from 'three';
import { idlePose } from './types.js';
import type { PetRig } from './types.js';

/** The camera shows up to this × the fit height above the feet (Pet3D.fitCamera: lookAt 0.4 h, half-span h / 1.24). */
export const VISIBLE_TOP = 0.4 + 1 / 1.24;
/** The model's top stays under this share of the visible top. */
const HEADROOM = 0.95;

/**
 * Camera fit height for a rig: its nominal `height`, or more when the rest pose reaches higher (bunny ears,
 * gallery issue 1). Pass a scratch Box3 to avoid allocating.
 */
export function fitHeightFor(rig: PetRig, box = new THREE.Box3()): number {
  try {
    rig.update(idlePose(), 0);
  } catch {
    /* a rig that cannot update at t = 0 keeps its nominal height */
  }
  box.setFromObject(rig.root);
  const top = box.isEmpty() || !Number.isFinite(box.max.y) ? rig.height : box.max.y;
  return Math.max(rig.height, top / (VISIBLE_TOP * HEADROOM));
}

export const WIDE_STEPS = [1, 1.5, 2] as const;

/**
 * Canvas width factor needed for a posed model `modelWidth` units wide when the pet box shows `boxWidth` units:
 * the smallest of WIDE_STEPS that fits with 12 % margin (gallery issue 2: lying / sliding / fainting poses).
 */
export function wideStepFor(modelWidth: number, boxWidth: number): number {
  const need = modelWidth * 1.12;
  return WIDE_STEPS.find((k) => boxWidth * k >= need) ?? WIDE_STEPS[WIDE_STEPS.length - 1];
}
