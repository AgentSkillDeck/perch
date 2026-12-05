/**
 * A loaded glTF pet (a gallery or imported pack) adapted to the PetRig contract: clips with crossfades, the whole-model
 * squish / spin / faint motions, and the optional extras named inside the model (src/shared/gltf-extras.ts): wardrobe
 * spots (perch_hat …) and glow materials.
 */
import * as THREE from 'three';
import { resolveClip } from '../../shared/pet-format.js';
import { WEAR_SLOTS } from '../../shared/wardrobe.js';
import { isGlowMaterialName, WEAR_SPOT_NODES, wearSpotScale } from '../../shared/gltf-extras.js';
import type { PetPose, PetRig, ColorPreset } from './pets/types.js';
import { approach, disposeGroup } from './pets/rig-utils.js';

const GLOW_HALO = 'perch_glow_halo';

/** A loaded glTF model adapted to the PetRig contract (clips + crossfade). */
export class GltfRig implements PetRig {
  root = new THREE.Group();
  height = 1;
  colors: readonly ColorPreset[] = [{ id: 'default', name: 'Model colours' }];
  private mixer: THREE.AnimationMixer | null = null;
  private actions = new Map<string, THREE.AnimationAction>();
  private current: THREE.AnimationAction | null = null;
  private currentName = '';
  private yaw = 0;
  private faint = 0;
  /** pet-rain copies share geometry / materials / textures with the source scene and must not free them */
  private readonly owns: boolean;
  wearSpots?: PetRig['wearSpots'];
  /** `glow*` materials with their own emissive strength, and the soft halo shells around their meshes */
  private glow: { mat: THREE.MeshStandardMaterial; base: number }[] = [];
  private halos: THREE.Mesh[] = [];

  constructor(
    private readonly scene: THREE.Object3D,
    clips: THREE.AnimationClip[],
    private readonly clipMap: Record<string, string>,
    opts: { offset?: { x: number; y: number; z: number }; rotation?: { x: number; y: number; z: number }; owns?: boolean },
  ) {
    this.owns = opts.owns ?? true;
    // Normalise: feet at y=0, centred, 1 unit tall.
    const box = new THREE.Box3().setFromObject(scene);
    const size = new THREE.Vector3();
    box.getSize(size);
    const h = size.y || 1;
    const k = 1 / h;
    const centre = new THREE.Vector3();
    box.getCenter(centre);
    const inner = new THREE.Group();
    inner.add(scene);
    scene.position.set(-centre.x, -box.min.y, -centre.z);
    inner.scale.setScalar(k);
    if (opts.rotation) inner.rotation.set(THREE.MathUtils.degToRad(opts.rotation.x), THREE.MathUtils.degToRad(opts.rotation.y), THREE.MathUtils.degToRad(opts.rotation.z));
    if (opts.offset) inner.position.set(opts.offset.x, opts.offset.y, opts.offset.z);
    this.root.add(inner);
    this.height = 1;
    this.findWearSpots(scene);
    this.findGlow(scene);
    if (clips.length) {
      this.mixer = new THREE.AnimationMixer(scene);
      for (const c of clips) this.actions.set(c.name, this.mixer.clipAction(c));
    }
  }

  setColor(): void {
    /* glTF models keep their own materials */
  }

  /** Empty perch_hat / perch_face / perch_neck nodes in the model become wardrobe spots (src/shared/gltf-extras.ts). */
  private findWearSpots(scene: THREE.Object3D): void {
    const spots: NonNullable<PetRig['wearSpots']> = {};
    for (const slot of WEAR_SLOTS) {
      const node = scene.getObjectByName(WEAR_SPOT_NODES[slot]);
      if (!node) continue;
      const scales: number[] = [];
      for (let o = node.parent; o && o !== this.root; o = o.parent) scales.push(Math.abs(o.scale.x * o.scale.y * o.scale.z) ** (1 / 3));
      spots[slot] = { node, s: wearSpotScale(scales) };
    }
    if (Object.keys(spots).length) this.wearSpots = spots;
  }

  /** `glow*` materials: remember their strength and give each glowing mesh a soft halo (shown at night / in dark mode). */
  private findGlow(scene: THREE.Object3D): void {
    const seen = new Set<THREE.Material>();
    const meshes: THREE.Mesh[] = [];
    scene.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh || mesh.name === GLOW_HALO) return;
      const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      let glows = false;
      for (const m of mats) {
        const std = m as THREE.MeshStandardMaterial;
        if (!std?.isMeshStandardMaterial || !isGlowMaterialName(std.name)) continue;
        glows = true;
        if (!seen.has(std)) {
          seen.add(std);
          this.glow.push({ mat: std, base: std.emissiveIntensity });
        }
      }
      if (glows) meshes.push(mesh);
    });
    for (const mesh of meshes) {
      // a pet-rain copy is cloned with the halos already in it
      const existing = mesh.children.filter((c): c is THREE.Mesh => c.name === GLOW_HALO && (c as THREE.Mesh).isMesh);
      if (existing.length) {
        this.halos.push(...existing);
        continue;
      }
      if (!mesh.geometry.boundingSphere) mesh.geometry.computeBoundingSphere();
      const bs = mesh.geometry.boundingSphere;
      if (!bs || !(bs.radius > 0)) continue;
      const std = (Array.isArray(mesh.material) ? mesh.material : [mesh.material]).find((m) => isGlowMaterialName(m.name)) as THREE.MeshStandardMaterial;
      const colour = std.emissive.clone();
      for (const [k, opacity] of [[1.25, 0.3], [1.6, 0.13]] as const) {
        const halo = new THREE.Mesh(
          new THREE.SphereGeometry(bs.radius * k, 16, 12),
          new THREE.MeshBasicMaterial({ color: colour, transparent: true, opacity, depthWrite: false }),
        );
        halo.name = GLOW_HALO;
        halo.position.copy(bs.center);
        halo.visible = false;
        halo.renderOrder = 2;
        mesh.add(halo);
        this.halos.push(halo);
      }
    }
  }

  /** 1 = as modelled; more = brighter, with the halo (night or dark mode; src/shared/gltf-extras.ts glowBoost). */
  setGlow(boost: number): void {
    for (const g of this.glow) g.mat.emissiveIntensity = g.base * boost;
    for (const h of this.halos) h.visible = boost > 1;
  }

  update(p: PetPose, dt: number): void {
    const clipName = resolveClip(this.clipMap, p.anim);
    if (this.mixer && clipName !== this.currentName) {
      const next = this.actions.get(clipName) ?? this.actions.values().next().value ?? null;
      if (next && next !== this.current) {
        next.reset().setEffectiveWeight(1).play();
        if (this.current) this.current.crossFadeTo(next, 0.25, false);
        this.current = next;
      }
      this.currentName = clipName;
    }
    if (this.mixer) this.mixer.update(p.anim === 'sleep' ? dt * 0.5 : dt);
    let yawTarget = p.facing === 1 ? 0.75 : -0.75;
    if (p.anim !== 'walk' && p.anim !== 'run') yawTarget *= 0.45;
    if (p.anim === 'spin' || p.anim === 'tailchase') yawTarget = this.yaw + dt * (p.anim === 'spin' ? 11 : 6);
    this.yaw = p.anim === 'spin' || p.anim === 'tailchase' ? yawTarget : approach(this.yaw, yawTarget, 7, dt);
    this.root.rotation.y = this.yaw;
    const faintTarget = p.anim === 'faint' && p.t > 0.5 ? Math.PI / 2 : 0;
    this.faint = approach(this.faint, faintTarget, 6, dt);
    this.root.rotation.z = this.faint + (p.anim === 'dizzy' ? Math.sin(p.time * 5) * 0.12 : 0);
    this.root.position.y = this.faint > 0.3 ? 0.3 * (this.faint / (Math.PI / 2)) : p.anim === 'happy' ? Math.abs(Math.sin(p.t * 9)) * 0.15 : 0;
    const sq = p.squish;
    const breathe = p.anim === 'breathe' ? 1 + 0.12 * p.breath : 1;
    this.root.scale.set((1 + 0.45 * sq) * breathe, (1 - 0.5 * sq) * breathe, (1 + 0.45 * sq) * breathe);
  }

  dispose(): void {
    this.mixer?.stopAllAction();
    this.mixer?.uncacheRoot(this.scene);
    if (this.owns) disposeGroup(this.scene);
  }
}
