/**
 * Tails and legs of the procedural pets (Goldie's tail report, 6 Dec 2026: a stiff, beaded tail sticking straight out
 * of the rump, and stilt-like back legs). The tails are one tapered tube on a joint chain (rig-utils tailChain): no
 * gaps where it bends, a taper from root to tip, a root that grows out of the body, a carriage that follows the mood,
 * a wag that travels down the tail, and nothing sinking through the floor.
 */
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { tailChain, tailWave } from '../src/renderer/overlay/pets/rig-utils.js';
import { createDog, DOG_SHAPES, DOG_TAILS } from '../src/renderer/overlay/pets/dog.js';
import { RIGS, getRig } from '../src/renderer/overlay/pets/index.js';
import { idlePose, type PetPose, type PetRig } from '../src/renderer/overlay/pets/types.js';

const mat = new THREE.MeshBasicMaterial();

/** Step a rig through `anim` for `seconds` at 60 Hz (walking advances the gait), calling `each` on every `every`-th frame. */
function run(rig: PetRig, anim: string, seconds: number, each?: (f: number) => void, every = 1, extra: Partial<PetPose> = {}): void {
  const p: PetPose = { ...idlePose(), anim, ...extra };
  const n = Math.round(seconds * 60);
  for (let f = 0; f < n; f++) {
    p.t = f / 60;
    p.time = f / 60;
    p.speed = anim === 'walk' || anim === 'run' ? 60 : 0;
    p.gait = (f / 60) * Math.PI * 2 * 2;
    rig.update(p, 1 / 60);
    if (each && f % every === 0) {
      rig.root.updateMatrixWorld(true);
      each(f);
    }
  }
  rig.root.updateMatrixWorld(true);
}

const world = (o: THREE.Object3D, local = new THREE.Vector3()) => o.localToWorld(local.clone());

/** The lowest world y of every visible mesh under `o` (exact, from the vertices). */
function lowest(o: THREE.Object3D): number {
  const box = new THREE.Box3();
  let min = Infinity;
  o.traverse((m) => {
    const mesh = m as THREE.Mesh;
    if (!mesh.isMesh) return;
    for (let q: THREE.Object3D | null = mesh; q; q = q.parent) if (!q.visible) return;
    box.setFromObject(mesh, true);
    min = Math.min(min, box.min.y);
  });
  return min;
}

function tailOf(rig: PetRig): THREE.Object3D[] {
  const joints: THREE.Object3D[] = [];
  for (let i = 0; ; i++) {
    const j = rig.root.getObjectByName(`tail${i}`);
    if (!j) return joints;
    joints.push(j);
  }
}

describe('tailChain: one smooth tapered tube', () => {
  const chain = tailChain({ segs: 6, segLen: 0.06, radius: (u) => 0.07 - 0.04 * u, material: () => mat });

  it('tapers from root to tip and every sleeve meets the next joint at the same radius (no steps, no beads)', () => {
    expect(chain.radii).toHaveLength(7);
    for (let i = 1; i < chain.radii.length; i++) expect(chain.radii[i]).toBeLessThanOrEqual(chain.radii[i - 1]);
    chain.joints.forEach((j, i) => {
      const [ball, sleeve] = j.children as THREE.Mesh[];
      const g = sleeve.geometry as THREE.CylinderGeometry;
      expect((ball.geometry as THREE.SphereGeometry).parameters.radius).toBeCloseTo(chain.radii[i], 9);
      expect(g.parameters.radiusTop).toBeCloseTo(chain.radii[i], 9);
      expect(g.parameters.radiusBottom).toBeCloseTo(chain.radii[i + 1], 9);
      expect(g.parameters.height).toBeCloseTo(chain.segLen, 9);
    });
  });

  it('stays continuous however the joints bend: each sleeve ends exactly where the next joint (and its ball) sits', () => {
    const root = new THREE.Group();
    root.add(chain.joints[0]);
    for (let trial = 0; trial < 20; trial++) {
      chain.joints.forEach((j, i) => {
        j.rotation.x = Math.sin(trial * 1.7 + i) * 0.6;
        j.rotation.y = Math.cos(trial * 2.3 + i * 0.5) * 0.6;
      });
      root.updateMatrixWorld(true);
      for (let i = 0; i < chain.joints.length - 1; i++) {
        const sleeve = chain.joints[i].children[1];
        // the sleeve's far end (its -y cap, the cylinder is turned to run along -z)
        const end = world(sleeve, new THREE.Vector3(0, -chain.segLen / 2, 0));
        const next = world(chain.joints[i + 1]);
        expect(end.distanceTo(next)).toBeLessThan(1e-9);
      }
      // the tip ball caps the last sleeve
      const last = chain.joints[chain.joints.length - 1];
      expect(world(last.children[1], new THREE.Vector3(0, -chain.segLen / 2, 0)).distanceTo(world(last.children[2]))).toBeLessThan(1e-9);
    }
  });

  it('wags as a travelling wave: each joint repeats the root swing a fixed beat later', () => {
    const n = 7;
    const rate = 9;
    const lag = 0.55;
    for (const t of [0, 0.13, 0.4, 0.77]) {
      const root = tailWave(t, rate, 0.5, 0, n, lag) / 0.45;
      for (let i = 1; i < n; i++) expect(tailWave(t + (i * lag) / rate, rate, 0.5, i, n, lag)).toBeCloseTo(root, 9);
    }
  });
});

describe('dog tails (corgi nub, Goldie the retriever, Teddy the doodle)', () => {
  for (const shape of DOG_SHAPES) {
    const T = DOG_TAILS[shape.tail];

    it(`${shape.id}: the tail tapers and is a chain of ${T.segs} joints with no gaps`, () => {
      const rig = createDog(shape);
      const joints = tailOf(rig);
      expect(joints).toHaveLength(T.segs);
      for (let i = 1; i <= T.segs; i++) expect(T.radius(i / T.segs)).toBeLessThanOrEqual(T.radius((i - 1) / T.segs));
      expect(T.radius(0)).toBeGreaterThan(T.radius(1)); // a real taper, not a tube of one width
    });

    it(`${shape.id}: the root grows out of the haunch (inside it), and the tip is clear of the body`, () => {
      const rig = createDog(shape);
      const haunch = rig.root.getObjectByName('haunch') as THREE.Mesh;
      const R = (haunch.geometry as THREE.SphereGeometry).parameters.radius;
      for (const anim of ['idle', 'walk', 'run', 'happy', 'sit', 'offended', 'sleep', 'bow', 'loaf', 'tailchase']) {
        run(rig, anim, 1.2);
        const joints = tailOf(rig);
        // worldToLocal undoes the haunch's ellipsoid scale: inside it is a distance below its sphere radius
        const base = haunch.worldToLocal(world(joints[0]));
        expect(base.length(), `${anim}: base`).toBeLessThan(R * 0.95);
        const tip = haunch.worldToLocal(world(joints[joints.length - 1], new THREE.Vector3(0, 0, -T.segLen)));
        expect(tip.length(), `${anim}: tip`).toBeGreaterThan(R);
      }
    }, 30_000);

    it(`${shape.id}: the tail is carried higher when happy than when annoyed, and wags at rest`, () => {
      /** mean height of the tail's highest point above its root (a plume curls over, so not just the tip) */
      const tipY = (anim: string) => {
        const rig = createDog(shape);
        let sum = 0;
        let n = 0;
        run(rig, anim, 2, () => {
          const joints = tailOf(rig);
          const base = world(joints[0]);
          const pts = [...joints.map((j) => world(j)), world(joints[joints.length - 1], new THREE.Vector3(0, 0, -T.segLen))];
          sum += Math.max(...pts.map((q) => q.y)) - base.y;
          n++;
        }, 5);
        return sum / n;
      };
      expect(tipY('happy')).toBeGreaterThan(tipY('offended') + 0.03);
      const rig = createDog(shape);
      const yaws: number[] = [];
      run(rig, 'idle', 3, () => yaws.push(tailOf(rig)[1].rotation.y), 6);
      expect(Math.max(...yaws) - Math.min(...yaws)).toBeGreaterThan(0.02);
    });

    it(`${shape.id}: tail and legs stay above the floor (walk, run, sit, happy, annoyed, bow, sleep)`, () => {
      for (const anim of ['idle', 'walk', 'run', 'sit', 'happy', 'offended', 'bow', 'sleep', 'loaf']) {
        const rig = createDog(shape);
        let tailMin = Infinity;
        let legMin = Infinity;
        run(rig, anim, 2.5, (f) => {
          if (f < 60) return;
          tailMin = Math.min(tailMin, lowest(tailOf(rig)[0]));
          for (const leg of rig.legs ?? []) legMin = Math.min(legMin, lowest(leg));
        }, 10);
        expect(tailMin, `${anim}: tail`).toBeGreaterThan(-0.02);
        expect(legMin, `${anim}: legs`).toBeGreaterThan(anim === 'sleep' || anim === 'loaf' || anim === 'bow' ? -0.1 : -0.045);
      }
    }, 30_000);
  }

  it("Goldie's long legs bend: the hind hock flexes while walking and folds right under in a sit", () => {
    const rig = createDog(DOG_SHAPES.find((s) => s.id === 'retriever')!);
    const hind = rig.legs![2];
    const shank = hind.children.find((c) => (c as THREE.Group).isGroup) as THREE.Group;
    expect(shank).toBeTruthy();
    const bends: number[] = [];
    run(rig, 'walk', 2, () => bends.push(shank.rotation.x), 3);
    expect(Math.max(...bends) - Math.min(...bends)).toBeGreaterThan(0.2);
    run(rig, 'sit', 1.5);
    expect(shank.rotation.x).toBeGreaterThan(2.5);
  });
});

describe('other tails: one tube, tapered (Pip the dragon, Banjo the kangaroo)', () => {
  for (const id of ['dragon', 'kangaroo']) {
    it(`${id}: the tail joints carry tapered sleeves that meet with no step`, () => {
      const rig = getRig(id)!.create();
      const joints = tailOf(rig);
      expect(joints.length).toBeGreaterThanOrEqual(3);
      const radii = joints.map((j) => ((j.children[1] as THREE.Mesh).geometry as THREE.CylinderGeometry).parameters);
      for (let i = 0; i < radii.length; i++) {
        expect(radii[i].radiusBottom).toBeLessThan(radii[i].radiusTop);
        if (i > 0) expect(radii[i].radiusTop).toBeCloseTo(radii[i - 1].radiusBottom, 9);
      }
    });
  }
});

describe('nothing sinks through the floor (audit of every pet, 6 Dec 2026)', () => {
  // Paws press a little into the contact shadow and bodies flatten when lying down: a small dip is fine. These poses
  // used to push whole parts through: the lyrebird's train in a sit (0.26), the duck's feet (0.18-0.27), the
  // hamster's paws under its bedding (0.29), the frog's stretched leg (0.22), the penguin's feet in a sit (0.11),
  // the dragon's feet asleep (0.15) and every dog's front legs in a play bow (0.19-0.25).
  const ANIMS = ['idle', 'walk', 'sit', 'sleep', 'loaf', 'bow', 'stretch', 'happy'];
  for (const def of RIGS) {
    it(`${def.id}: lowest point stays within 0.1 of the floor`, () => {
      for (const anim of ANIMS) {
        const rig = def.create();
        let min = Infinity;
        run(rig, anim, 2.5, (f) => {
          if (f >= 60) min = Math.min(min, lowest(rig.root));
        }, 15);
        expect(min, `${def.id} ${anim}`).toBeGreaterThan(-0.1);
        rig.dispose();
      }
    }, 30_000);
  }
});

describe('Barnaby the hamster: paws', () => {
  /** the paw groups: the little capsule groups hung off the body (front at z 0.22, hind at z 0.05) */
  const paws = (rig: PetRig) => {
    const out: THREE.Object3D[] = [];
    rig.root.traverse((o) => {
      if ((o as THREE.Group).isGroup && o.children.length === 1 && ((o.children[0] as THREE.Mesh).geometry as THREE.BufferGeometry | undefined)?.type === 'CapsuleGeometry') out.push(o);
    });
    return out;
  };

  it('hide under the bedding while he naps (they used to poke out under the pile, through the floor)', () => {
    const rig = getRig('hamster')!.create();
    run(rig, 'sleep', 2.5);
    expect(paws(rig).length).toBe(4);
    for (const paw of paws(rig)) expect(paw.visible).toBe(false);
    run(rig, 'idle', 2);
    for (const paw of paws(rig)) expect(paw.visible).toBe(true);
  });

  it('stay hidden while he tumbles (the bedding fix must not show them on the rolling ball)', () => {
    const rig = getRig('hamster')!.create();
    run(rig, 'tumble', 1);
    for (const paw of paws(rig)) expect(paw.visible).toBe(false);
  });
});
