/**
 * Hats on the procedural pets, and every pet on the floor (the PR #41 audit's open items, 6 Dec 2026):
 * - Sunny the cockatoo's crest went straight through the Santa hat (and every other hat): under a covering hat it now
 *   folds flat and tucks in under the brim in every mood, and stands up again once the hat comes off.
 * - The frog's hat sat low behind its bulging eyes and vanished behind them mid-hop, when it threw its head back: hats
 *   sit up on the crown now, and a hatted frog keeps its head level in the air.
 * - Bodies dipped 0.03-0.1 (and a faint or coma much more) into the floor while lying down: floor.ts lifts every rig
 *   so its lowest point, a hat included, rests on the floor in every pose.
 */
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { dress, undress } from '../src/renderer/overlay/accessories.js';
import { CREST_FREE_HATS, crestFor } from '../src/renderer/overlay/pets/cockatoo.js';
import { AIRBORNE_ANIMS, lowestPoint } from '../src/renderer/overlay/pets/floor.js';
import { RIGS, getRig } from '../src/renderer/overlay/pets/index.js';
import { idlePose, type PetPose, type PetRig } from '../src/renderer/overlay/pets/types.js';
import { ACCESSORIES } from '../src/shared/wardrobe.js';

const HATS = ACCESSORIES.filter((a) => a.slot === 'head').map((a) => a.id);

/** Step a rig through `anim` for `seconds` at 60 Hz, calling `each` every `every`-th frame (matrices updated). */
function run(rig: PetRig, anim: string, seconds: number, each?: (f: number) => void, every = 1): void {
  const p: PetPose = { ...idlePose(), anim };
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

const hatOf = (rig: PetRig) => rig.root.getObjectByName('perch-wear')?.children[0] ?? null;

/** World-space box of the visible meshes under `o` (exact, from the vertices). */
function boxOf(o: THREE.Object3D): THREE.Box3 {
  const out = new THREE.Box3();
  const b = new THREE.Box3();
  o.traverse((m) => {
    const mesh = m as THREE.Mesh;
    if (!mesh.isMesh) return;
    for (let q: THREE.Object3D | null = mesh; q; q = q.parent) if (!q.visible) return;
    out.union(b.setFromObject(mesh, true));
  });
  return out;
}

/** The exact lowest world y of every visible mesh (vertex by vertex), to check floor.ts's fast version. */
function exactLowest(o: THREE.Object3D): number {
  return boxOf(o).min.y;
}

describe('hats stay on the head bone', () => {
  const ANIMS = ['idle', 'walk', 'hop', 'happy', 'sleep', 'dance'];
  for (const def of RIGS) {
    it(`${def.id}: every head item hangs from rig.head and keeps its seat through ${ANIMS.join(', ')}`, () => {
      const rig = def.create();
      for (const id of HATS) {
        dress(rig, def.id, { head: id });
        const hat = hatOf(rig)!;
        expect(hat, `${def.id} ${id}`).toBeTruthy();
        let up: THREE.Object3D | null = hat;
        while (up && up !== rig.head) up = up.parent;
        expect(up, `${def.id} ${id}: hangs from the head`).toBe(rig.head);
        const seat = hat.position.clone();
        for (const anim of ANIMS) {
          run(rig, anim, 0.5);
          expect(hat.position.distanceTo(seat), `${def.id} ${id} ${anim}`).toBe(0);
          expect(hat.parent?.parent, `${def.id} ${id} ${anim}`).toBe(rig.head);
        }
      }
      rig.dispose();
    }, 30_000);
  }
});

describe('Pond the frog: the hat stays in view above the eyes', () => {
  const sockets = (rig: PetRig) => {
    const out: THREE.Object3D[] = [];
    rig.root.traverse((o) => o.name === 'eyeSocket' && out.push(o));
    return out;
  };

  for (const anim of ['hop', 'walk', 'run', 'idle', 'happy', 'dance', 'sit']) {
    it(`${anim}: every hat's top stays above the eye bumps (it used to drop behind them mid-hop)`, () => {
      for (const id of HATS) {
        const rig = getRig('frog')!.create();
        dress(rig, 'frog', { head: id });
        expect(sockets(rig)).toHaveLength(2);
        let worst = Infinity;
        run(rig, anim, 2.5, () => {
          const hatTop = boxOf(hatOf(rig)!).max.y;
          // the mean of the two bumps: a head roll (dance) lifts one eye above a bow on the other side
          const tops = sockets(rig).map((s) => boxOf(s).max.y);
          const eyeTop = (tops[0] + tops[1]) / 2;
          worst = Math.min(worst, hatTop - eyeTop);
        }, 3);
        expect(worst, `${anim} ${id}`).toBeGreaterThan(0);
        rig.dispose();
      }
    }, 30_000);
  }

  it('bare, it still throws its head back in the air (only a hatted frog keeps it level)', () => {
    const pitchAt = (hat: string | null) => {
      const rig = getRig('frog')!.create();
      if (hat) dress(rig, 'frog', { head: hat });
      let min = Infinity;
      run(rig, 'hop', 2.8, () => {
        min = Math.min(min, rig.head!.rotation.x);
      });
      return min;
    };
    expect(pitchAt(null)).toBeLessThan(-0.25);
    expect(pitchAt('santa-hat')).toBeGreaterThan(-0.05);
  });
});

describe('Sunny the cockatoo: the crest and the hats', () => {
  const COVERING = HATS.filter((id) => !CREST_FREE_HATS.has(id));
  /** every crest vertex, in the hat's own space */
  const crestInHat = (rig: PetRig) => {
    const crest = rig.root.getObjectByName('crest')!;
    const hat = hatOf(rig)!;
    const inv = new THREE.Matrix4().copy(hat.matrixWorld).invert();
    const pts: THREE.Vector3[] = [];
    crest.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh) return;
      const pos = mesh.geometry.getAttribute('position');
      for (let i = 0; i < pos.count; i++) pts.push(new THREE.Vector3().fromBufferAttribute(pos, i).applyMatrix4(mesh.matrixWorld).applyMatrix4(inv));
    });
    return pts;
  };

  it('covers the crown with every hat but the side bows, the clip and the crown rings', () => {
    expect(COVERING).toEqual(expect.arrayContaining(['santa-hat', 'party-hat', 'beanie', 'wizard-hat', 'chef-hat', 'bucket-hat', 'pumpkin-hat', 'acorn-cap', 'kofi-cup-hat', 'headphones', 'halo']));
    for (const id of CREST_FREE_HATS) expect(HATS).toContain(id);
  });

  for (const anim of ['idle', 'happy', 'puff', 'dance', 'reach', 'offended', 'walk']) {
    it(`${anim}: under a covering hat the crest stays folded and below the hat's crown`, () => {
      for (const id of COVERING) {
        const rig = getRig('cockatoo')!.create();
        dress(rig, 'cockatoo', { head: id });
        run(rig, anim, 2, () => {
          expect(rig.root.userData.crest as number, `${anim} ${id}`).toBeLessThan(0.02);
          expect(rig.root.userData.tuck as number, `${anim} ${id}`).toBeGreaterThan(0.98);
        }, 20);
        // the hat's own top (in hat space) is the ceiling: no crest feather reaches it
        const hat = hatOf(rig)!;
        const hatTop = new THREE.Box3().setFromObject(hat, true).applyMatrix4(new THREE.Matrix4().copy(hat.matrixWorld).invert()).max.y;
        const crestTop = Math.max(...crestInHat(rig).map((v) => v.y));
        expect(crestTop, `${anim} ${id}`).toBeLessThan(hatTop * 0.6);
        rig.dispose();
      }
    }, 30_000);
  }

  it('the Santa hat: from flat at idle to crest-up happy, no crest feather ever rises above its brim line', () => {
    const rig = getRig('cockatoo')!.create();
    dress(rig, 'cockatoo', { head: 'santa-hat' });
    for (const anim of ['idle', 'happy', 'puff', 'dance']) run(rig, anim, 1.5, () => {
      for (const v of crestInHat(rig)) expect(v.y, anim).toBeLessThan(0.06);
    }, 10);
  });

  it('stands up again once the hat comes off (happy, and crestpop, which plays puff)', () => {
    const rig = getRig('cockatoo')!.create();
    dress(rig, 'cockatoo', { head: 'santa-hat' });
    expect(crestFor(rig, 'happy')).toBeLessThan(0.02);
    expect(crestFor(rig, 'puff')).toBeLessThan(0.02);
    undress(rig);
    expect(crestFor(rig, 'happy')).toBeGreaterThan(0.95);
    expect(rig.root.userData.tuck as number).toBeLessThan(0.02);
    expect(rig.root.getObjectByName('crest')!.scale.x).toBeCloseTo(1, 2);
    expect(crestFor(rig, 'idle', 4)).toBeCloseTo(0.25, 1);
    expect(crestFor(rig, 'puff')).toBeGreaterThan(0.95);
  });

  it('a crown ring or a side bow leaves the crest free', () => {
    for (const id of CREST_FREE_HATS) {
      const rig = getRig('cockatoo')!.create();
      dress(rig, 'cockatoo', { head: id });
      expect(crestFor(rig, 'happy'), id).toBeGreaterThan(0.95);
      rig.dispose();
    }
  });
});

describe('every pet stays on the floor in every pose (lying down included)', () => {
  /** every anim in the vocabulary that keeps the pet on the ground */
  const ANIMS = ['idle', 'walk', 'run', 'sit', 'sleep', 'loaf', 'bow', 'stretch', 'happy', 'hop', 'breathe', 'melt', 'coma', 'faint', 'groom', 'yawn', 'dance', 'wave', 'spin', 'knead', 'shrug', 'dizzy', 'listen', 'think', 'stare', 'sniff', 'offended', 'puff', 'flap', 'peck', 'chomp', 'gulp', 'tongue', 'reach', 'shiver', 'slide', 'split', 'absorb', 'bury', 'tailchase', 'squish'];
  /** paws may press a hair into the contact shadow, no more */
  const TOL = 0.01;

  for (const def of RIGS) {
    it(`${def.id}: lowest point within ${TOL} of the floor (bare, ${ANIMS.length} anims)`, () => {
      for (const anim of ANIMS) {
        const rig = def.create();
        let min = Infinity;
        run(rig, anim, 3, (f) => {
          if (f >= 30) min = Math.min(min, exactLowest(rig.root));
        }, 5);
        expect(min, `${def.id} ${anim}`).toBeGreaterThan(-TOL);
        rig.dispose();
      }
    }, 60_000);

    it(`${def.id}: and in every hat while it sleeps, sploots and faints`, () => {
      for (const id of HATS) {
        const rig = def.create();
        dress(rig, def.id, { head: id });
        for (const anim of ['sleep', 'loaf', 'faint', 'coma']) {
          let min = Infinity;
          run(rig, anim, 2.5, (f) => {
            if (f >= 30) min = Math.min(min, exactLowest(rig.root));
          }, 10);
          expect(min, `${def.id} ${id} ${anim}`).toBeGreaterThan(-TOL);
        }
        rig.dispose();
      }
    }, 60_000);
  }

  it('only lifts: a pet already above the floor (a hop) is left where it is, and held or falling pets are not touched', () => {
    const rig = getRig('kangaroo')!.create();
    let maxLow = -Infinity;
    run(rig, 'hop', 3, () => {
      maxLow = Math.max(maxLow, lowestPoint(rig.root));
    });
    expect(maxLow).toBeGreaterThan(0.05);
    for (const anim of ['drag', 'fall', 'fly', 'hang', 'tumble']) expect(AIRBORNE_ANIMS.has(anim)).toBe(true);
  });

  it('the lift never accumulates: idle for 10 s, the pet stays put', () => {
    for (const def of RIGS) {
      const rig = def.create();
      run(rig, 'sleep', 2);
      const y = rig.root.position.y;
      run(rig, 'sleep', 10);
      expect(Math.abs(rig.root.position.y - y), def.id).toBeLessThan(0.05);
      expect(exactLowest(rig.root), def.id).toBeLessThan(0.05);
      rig.dispose();
    }
  }, 60_000);
});
