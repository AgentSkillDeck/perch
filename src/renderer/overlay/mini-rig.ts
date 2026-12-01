/**
 * Mini pets for pet rain (pure Three.js, no WebGL). A rig's `update()` writes `root.position` / `root.scale`
 * itself (hops, squish), so a copy dropped straight into the effects scene snapped back to the origin at unit
 * size every frame and nothing visible fell (gallery issue 3). Each mini therefore lives in its own holder
 * group: the effects loop moves and scales the holder, the rig animates its root inside it.
 */
import * as THREE from 'three';
import type { PetRig } from './pets/types.js';

export interface MiniPlacement {
  /** centre x in effects px */
  x: number;
  /** top y in effects px (the effects camera has y growing downwards) */
  y: number;
  /** on-screen height in px */
  size: number;
  rot: number;
  landed?: boolean;
}

export function wrapMini(rig: PetRig): THREE.Group {
  const holder = new THREE.Group();
  holder.add(rig.root);
  holder.visible = false;
  return holder;
}

/** Place the holder for one frame. `fade` 0..1 scales the copy down as it expires. */
export function placeMini(holder: THREE.Object3D, rig: PetRig, p: MiniPlacement, wobble: number, fade: number): void {
  holder.visible = true;
  const s = (p.size / rig.height) * Math.max(0.05, fade);
  holder.position.set(p.x + wobble, -(p.y + p.size / 2), 20);
  holder.scale.setScalar(s);
  holder.rotation.z = p.landed ? 0 : p.rot;
}
