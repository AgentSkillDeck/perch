/**
 * A PetRig stand-in for 2D (sprite-sheet) pets, so pet rain works for them too: one textured plane showing the
 * idle frame, feet at y = 0, one unit tall, facing flips the plane.
 */
import * as THREE from 'three';
import type { PetPose, PetRig } from './pets/types.js';
import type { Sprite } from './sprite.js';

export function spriteMiniRig(sprite: Sprite): PetRig | null {
  if (!sprite.ready) return null;
  const fw = sprite.frameWidth;
  const fh = sprite.frameHeight;
  const c = document.createElement('canvas');
  c.width = fw;
  c.height = fh;
  const ctx = c.getContext('2d');
  if (!ctx) return null;
  ctx.imageSmoothingEnabled = !!sprite.pack?.smooth;
  sprite.drawFrameTo(ctx, 'idle', 0, 0, 0, fw, fh);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  // painted art (smooth packs, e.g. Codex pets) filters linearly; pixel art stays crisp
  const filter = sprite.pack?.smooth ? THREE.LinearFilter : THREE.NearestFilter;
  tex.magFilter = filter;
  tex.minFilter = filter;
  const geo = new THREE.PlaneGeometry(fw / fh, 1);
  const mat = new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.y = 0.5;
  const root = new THREE.Group();
  root.add(mesh);
  return {
    root,
    height: 1,
    colors: [],
    setColor: () => undefined,
    update: (p: PetPose) => {
      mesh.scale.x = p.facing === -1 ? -1 : 1;
    },
    dispose: () => {
      geo.dispose();
      mat.dispose();
      tex.dispose();
    },
  };
}
