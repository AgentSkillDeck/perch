/**
 * Floor contact for every procedural pet: after a rig poses itself for the frame, lift its root just enough that its
 * lowest visible point (a hat included) rests on the floor (y = 0 in the root's parent space) instead of dipping
 * through it. The audit of 6 Dec 2026 found bodies and paws 0.03-0.1 under the floor in most lying and crouching poses
 * (sleep, sploot, groom, a bow) and much more in some (a faint on the side, a coma on the back), on most pets.
 *
 * A rig only ever gets lifted, never pulled down, so a pet in the air (a hop, a flight, the cockatoo's hang) is left
 * alone, and the anims where the pet is held or falling skip the check entirely (the cursor holds it there).
 *
 * Cheap enough for every frame: each geometry is reduced once to its support points (the vertex furthest along each of
 * 66 directions, so the lowest vertex under a rotation or scale is one of them or close to one) and only those are
 * transformed; then only the few meshes that come close to the floor are scanned vertex by vertex. A geometry that is
 * rewritten in place (the cockatoo's crest, the lyrebird's train) is reduced again when its positions change.
 */
import * as THREE from 'three';
import type { PetPose, PetRig } from './types.js';

/** Anims where the pet is off the floor on purpose or held by the cursor: no floor contact. */
export const AIRBORNE_ANIMS: ReadonlySet<string> = new Set(['drag', 'fall', 'fly', 'hang', 'tumble']);

/** Directions for the support points: the 26 of a cube's faces, edges and corners plus 40 more on a Fibonacci sphere. */
const DIRS: THREE.Vector3[] = (() => {
  const out: THREE.Vector3[] = [];
  for (const x of [-1, 0, 1]) for (const y of [-1, 0, 1]) for (const z of [-1, 0, 1]) if (x || y || z) out.push(new THREE.Vector3(x, y, z).normalize());
  const n = 40;
  for (let i = 0; i < n; i++) {
    const y = 1 - (2 * (i + 0.5)) / n;
    const r = Math.sqrt(1 - y * y);
    const a = i * Math.PI * (3 - Math.sqrt(5));
    out.push(new THREE.Vector3(Math.cos(a) * r, y, Math.sin(a) * r));
  }
  return out;
})();

interface Support {
  version: number;
  count: number;
  /** null while the positions keep changing (scanned directly instead) */
  pts: Float32Array | null;
}
const SUPPORT = new WeakMap<THREE.BufferGeometry, Support>();

/**
 * The geometry's support points (local xyz triples), cached until its positions change. Returns null for a geometry
 * whose positions changed since the last call (a crest or train being rewritten every frame): a direct scan of its
 * vertices is cheaper than rebuilding the set (66 dot products a vertex), which waits until it holds still.
 */
export function supportPoints(g: THREE.BufferGeometry): Float32Array | null {
  const pos = g.getAttribute('position') as THREE.BufferAttribute | undefined;
  if (!pos) return new Float32Array(0);
  const hit = SUPPORT.get(g);
  if (hit && (hit.version !== pos.version || hit.count !== pos.count)) {
    hit.version = pos.version;
    hit.count = pos.count;
    hit.pts = null;
    return null;
  }
  if (hit?.pts) return hit.pts;
  const best = new Int32Array(DIRS.length).fill(-1);
  const bestD = new Float64Array(DIRS.length).fill(-Infinity);
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    for (let d = 0; d < DIRS.length; d++) {
      const v = DIRS[d];
      const dot = x * v.x + y * v.y + z * v.z;
      if (dot > bestD[d]) {
        bestD[d] = dot;
        best[d] = i;
      }
    }
  }
  const idx = [...new Set(best)].filter((i) => i >= 0);
  const pts = new Float32Array(idx.length * 3);
  idx.forEach((i, k) => {
    pts[k * 3] = pos.getX(i);
    pts[k * 3 + 1] = pos.getY(i);
    pts[k * 3 + 2] = pos.getZ(i);
  });
  SUPPORT.set(g, { version: pos.version, count: pos.count, pts });
  return pts;
}

const _id = new THREE.Matrix4();
/** one matrix per depth of the walk, reused every frame */
const _stack: THREE.Matrix4[] = [];

/** meshes near the floor this frame: geometry and the y row of its matrix (reused) */
const _cand: { g: THREE.BufferGeometry; min: number; a: number; b: number; c: number; d: number }[] = [];

/** Support points can miss the true lowest vertex of a strongly squashed shape by ~0.02: scan meshes this close fully. */
const REFINE = 0.06;

/**
 * Lowest y of every visible mesh under `root`, in the root's parent space (root's own transform included): support
 * points for every mesh, then every vertex of the few meshes within REFINE of the lowest (when that is near the floor).
 */
export function lowestPoint(root: THREE.Object3D): number {
  let min = Infinity;
  let n = 0;
  const walk = (o: THREE.Object3D, parent: THREE.Matrix4, depth: number) => {
    if (!o.visible) return;
    if (o.matrixAutoUpdate) o.updateMatrix();
    const m = (_stack[depth] ??= new THREE.Matrix4()).multiplyMatrices(parent, o.matrix);
    const mesh = o as THREE.Mesh;
    if (mesh.isMesh && mesh.geometry) {
      const pts = supportPoints(mesh.geometry);
      const e = m.elements;
      // only y is needed: row 1 of the matrix
      let lo = Infinity;
      if (pts) {
        for (let i = 0; i < pts.length; i += 3) {
          const y = e[1] * pts[i] + e[5] * pts[i + 1] + e[9] * pts[i + 2] + e[13];
          if (y < lo) lo = y;
        }
      } else {
        const pos = mesh.geometry.getAttribute('position') as THREE.BufferAttribute;
        for (let i = 0; i < pos.count; i++) {
          const y = e[1] * pos.getX(i) + e[5] * pos.getY(i) + e[9] * pos.getZ(i) + e[13];
          if (y < lo) lo = y;
        }
      }
      const c = (_cand[n++] ??= { g: mesh.geometry, min: 0, a: 0, b: 0, c: 0, d: 0 });
      c.g = mesh.geometry;
      c.min = lo;
      c.a = e[1];
      c.b = e[5];
      c.c = e[9];
      c.d = e[13];
      if (lo < min) min = lo;
    }
    for (const ch of o.children) walk(ch, m, depth + 1);
  };
  walk(root, _id, 0);
  if (min > REFINE) return min;
  const cut = min + REFINE;
  for (let k = 0; k < n; k++) {
    const c = _cand[k];
    if (c.min > cut) continue;
    const pos = c.g.getAttribute('position') as THREE.BufferAttribute;
    for (let i = 0; i < pos.count; i++) {
      const y = c.a * pos.getX(i) + c.b * pos.getY(i) + c.c * pos.getZ(i) + c.d;
      if (y < min) min = y;
    }
  }
  return min;
}

/** Residual dip allowed (rig units): paws may press a hair into the contact shadow. */
export const FLOOR_EPS = 0.004;

/**
 * Lift `root` so nothing dips below the floor. Undoes last frame's lift first unless the rig wrote root.position.y
 * itself this frame (most do: their bob), so the lift never accumulates.
 */
export function keepOnFloor(root: THREE.Object3D, anim: string): void {
  const u = root.userData as { floorLift?: number; floorY?: number };
  if (u.floorLift && root.position.y === u.floorY) root.position.y -= u.floorLift;
  u.floorLift = 0;
  if (AIRBORNE_ANIMS.has(anim)) return;
  const min = lowestPoint(root);
  if (min < -FLOOR_EPS) {
    u.floorLift = -min;
    root.position.y += u.floorLift;
  }
  u.floorY = root.position.y;
}

/** A rig whose update ends with keepOnFloor (index.ts wraps every built-in rig this way). */
export function grounded(rig: PetRig): PetRig {
  const update = rig.update.bind(rig);
  rig.update = (p: PetPose, dt: number) => {
    update(p, dt);
    keepOnFloor(rig.root, p.anim);
  };
  return rig;
}
