import * as THREE from 'three';

export function mat(color: number | string, opts: Partial<THREE.MeshStandardMaterialParameters> = {}): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({ color, roughness: 0.75, metalness: 0, ...opts });
}

export function glossy(color: number | string, opts: Partial<THREE.MeshPhysicalMaterialParameters> = {}): THREE.MeshPhysicalMaterial {
  return new THREE.MeshPhysicalMaterial({
    color,
    roughness: 0.25,
    metalness: 0,
    clearcoat: 0.9,
    clearcoatRoughness: 0.2,
    transmission: 0,
    ...opts,
  });
}

export function sphere(r: number, material: THREE.Material, sx = 1, sy = 1, sz = 1, segs = 20): THREE.Mesh {
  const m = new THREE.Mesh(new THREE.SphereGeometry(r, segs, Math.max(8, Math.round(segs * 0.75))), material);
  m.scale.set(sx, sy, sz);
  return m;
}

export function capsule(r: number, len: number, material: THREE.Material): THREE.Mesh {
  return new THREE.Mesh(new THREE.CapsuleGeometry(r, len, 6, 14), material);
}

export function cone(r: number, h: number, material: THREE.Material, segs = 12): THREE.Mesh {
  return new THREE.Mesh(new THREE.ConeGeometry(r, h, segs), material);
}

export function box(w: number, h: number, d: number, material: THREE.Material): THREE.Mesh {
  return new THREE.Mesh(new THREE.BoxGeometry(w, h, d), material);
}

export function cylinder(rt: number, rb: number, h: number, material: THREE.Material, segs = 12): THREE.Mesh {
  return new THREE.Mesh(new THREE.CylinderGeometry(rt, rb, h, segs), material);
}

export function torus(r: number, tube: number, material: THREE.Material, arc = Math.PI * 2): THREE.Mesh {
  return new THREE.Mesh(new THREE.TorusGeometry(r, tube, 8, 18, arc), material);
}

export const lerp = (a: number, b: number, t: number): number => a + (b - a) * Math.min(1, Math.max(0, t));
export const clamp01 = (v: number): number => Math.min(1, Math.max(0, v));
export const easeOut = (t: number): number => 1 - Math.pow(1 - clamp01(t), 3);
export const easeInOut = (t: number): number => (t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2);
/** damped spring-ish approach: moves `cur` toward `target` at rate k per second */
export const approach = (cur: number, target: number, k: number, dt: number): number => cur + (target - cur) * (1 - Math.exp(-k * dt));

/**
 * A pair of cartoon eyes with blink, happy-arc, wide, dizzy and closed states.
 * Eye = white sphere + dark pupil + small highlight. Scale Y to blink.
 */
export class Eyes {
  readonly group = new THREE.Group();
  private whites: THREE.Mesh[] = [];
  private pupils: THREE.Mesh[] = [];
  private lids: THREE.Mesh[] = [];
  private highlights: THREE.Mesh[] = [];
  private nextBlink = 2 + Math.random() * 3;
  private blinkT = -1;
  private pupilBase: THREE.Vector3[] = [];

  constructor(
    opts: { spacing: number; radius: number; pupil?: number; color?: number; whiteColor?: number; y?: number; z?: number; lidColor?: number } = {
      spacing: 0.2,
      radius: 0.07,
    },
  ) {
    const pupilR = opts.pupil ?? opts.radius * 0.55;
    const whiteM = mat(opts.whiteColor ?? 0xffffff, { roughness: 0.3 });
    const pupilM = mat(opts.color ?? 0x1e1a18, { roughness: 0.35 });
    const lidM = mat(opts.lidColor ?? 0x2a2320, { roughness: 0.8 });
    for (const side of [-1, 1]) {
      const eye = new THREE.Group();
      eye.position.set(side * opts.spacing, opts.y ?? 0, opts.z ?? 0);
      const w = sphere(opts.radius, whiteM, 1, 1, 0.7, 14);
      const p = sphere(pupilR, pupilM, 1, 1, 0.6, 12);
      p.position.z = opts.radius * 0.6;
      const hl = sphere(pupilR * 0.35, mat(0xffffff, { emissive: 0xffffff, emissiveIntensity: 0.6 }), 1, 1, 1, 8);
      hl.position.set(-pupilR * 0.35 * side, pupilR * 0.4, opts.radius * 0.95);
      // happy arc "lid": a torus segment shown only in happy state
      const lid = torus(opts.radius * 0.8, opts.radius * 0.18, lidM, Math.PI);
      lid.position.z = opts.radius * 0.75;
      lid.rotation.z = 0;
      lid.visible = false;
      eye.add(w, p, hl, lid);
      this.group.add(eye);
      this.whites.push(w);
      this.pupils.push(p);
      this.lids.push(lid);
      this.highlights.push(hl);
      this.pupilBase.push(p.position.clone());
    }
  }

  /**
   * @param look -1..1 gaze direction (x right, y up)
   * @param state 'open' | 'happy' | 'closed' | 'wide' | 'dizzy' | 'squint'
   */
  update(dt: number, look: { x: number; y: number } | null, state: 'open' | 'happy' | 'closed' | 'wide' | 'dizzy' | 'squint', time: number): void {
    // blink timer
    this.nextBlink -= dt;
    if (this.nextBlink <= 0 && this.blinkT < 0 && state === 'open') {
      this.blinkT = 0;
      this.nextBlink = 2.5 + Math.random() * 4;
    }
    let blink = 1;
    if (this.blinkT >= 0) {
      this.blinkT += dt;
      const k = this.blinkT / 0.16;
      blink = k < 1 ? Math.abs(Math.cos(k * Math.PI)) : 1;
      if (k >= 1) this.blinkT = -1;
    }
    for (let i = 0; i < 2; i++) {
      const w = this.whites[i];
      const p = this.pupils[i];
      const lid = this.lids[i];
      let sy = blink;
      let sx = 1;
      let pupilScale = 1;
      let showLid = false;
      let showEye = true;
      switch (state) {
        case 'happy':
          showLid = true;
          showEye = false;
          break;
        case 'closed':
          sy = 0.08;
          break;
        case 'wide':
          sy = 1.25;
          sx = 1.15;
          pupilScale = 0.7;
          break;
        case 'squint':
          sy = 0.45;
          break;
        case 'dizzy':
          pupilScale = 0.8;
          break;
      }
      w.visible = showEye;
      p.visible = showEye;
      lid.visible = showLid;
      this.highlights[i].visible = showEye && sy > 0.3;
      w.scale.set(sx, Math.max(0.05, sy), 0.7);
      p.scale.set(pupilScale, Math.max(0.05, sy * pupilScale), 0.6);
      const base = this.pupilBase[i];
      if (state === 'dizzy') {
        const a = time * 9 + i * Math.PI;
        p.position.set(base.x + Math.cos(a) * 0.03, base.y + Math.sin(a) * 0.03, base.z);
      } else if (look) {
        p.position.set(base.x + look.x * 0.03, base.y + look.y * 0.025, base.z);
      } else {
        p.position.copy(base);
      }
    }
  }
}

/** Small helper to build a smile/mouth line as a thin torus arc. */
export function smile(width: number, material: THREE.Material, open = false): THREE.Mesh {
  const m = torus(width, width * 0.14, material, Math.PI);
  m.rotation.z = Math.PI; // arc opens upward → smile
  m.scale.y = open ? 0.9 : 0.45;
  return m;
}

export function disposeGroup(g: THREE.Object3D): void {
  g.traverse((o) => {
    const m = o as THREE.Mesh;
    if (m.geometry) m.geometry.dispose();
    const mats = Array.isArray(m.material) ? m.material : m.material ? [m.material] : [];
    for (const x of mats) x.dispose();
  });
}
