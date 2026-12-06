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
/** Below this distance an eased value lands on its target, so a blend factor really returns to 0. */
export const APPROACH_EPS = 1e-4;
/**
 * Exponential ease towards `target`. It lands exactly once it is within APPROACH_EPS: a pose weight that only ever
 * got asymptotically close to 0 stayed "on" for ever, and `if (sitK > 0) rx = …` then froze the walking legs.
 */
export const approach = (cur: number, target: number, k: number, dt: number): number => {
  const next = cur + (target - cur) * (1 - Math.exp(-k * dt));
  return Math.abs(target - next) < APPROACH_EPS ? target : next;
};

/** Substeps for one rig step of `dt` s: 1 at normal frame rates, ~30 Hz steps for the long gaps of a resting pet (max 24). */
export const MAX_SUBSTEP_S = 1 / 30;
export function substeps(dt: number): number {
  return dt > 0.05 ? Math.min(24, Math.ceil(dt / MAX_SUBSTEP_S)) : 1;
}

export type EyeState = 'open' | 'happy' | 'closed' | 'wide' | 'dizzy' | 'squint' | 'half';

/**
 * A pair of cartoon eyes with blink, happy-arc, wide, dizzy, half-lid and closed states.
 * Eye = white sphere + dark pupil + small highlight. Scale Y to blink.
 */
export class Eyes {
  /** the state passed to the last update (tests and the debug probe read it) */
  state: EyeState = 'open';
  readonly group = new THREE.Group();
  private whites: THREE.Mesh[] = [];
  private pupils: THREE.Mesh[] = [];
  private lids: THREE.Mesh[] = [];
  private highlights: THREE.Mesh[] = [];
  private nextBlink = 2 + Math.random() * 3;
  private blinkT = -1;
  private blinkDur = 0.16;
  /** a blink started this frame: its clock starts at 0 here, not at this frame's dt (at rest dt can be 0.6 s) */
  private blinkFresh = false;
  /** once an external scheduler has called blink(), the internal timer stays off */
  private external = false;
  private pupilBase: THREE.Vector3[] = [];
  /** -1 = none; otherwise 0..1 (0 = fully closed) forced lid openness (slow blink, half-lid) */
  lidOverride = -1;
  /** false → the blink timer never fires (stares) */
  blinkEnabled = true;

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

  /** Custom colours: the pupil colour, and optionally the white (beady-eyed rigs). Hex '#rrggbb'. */
  setColors(pupil: string, white?: string): void {
    for (const p of this.pupils) (p.material as THREE.MeshStandardMaterial).color.set(pupil);
    if (white) for (const w of this.whites) (w.material as THREE.MeshStandardMaterial).color.set(white);
  }

  /**
   * Start a blink now (the micro-idle scheduler routes `blink` here). Calling this
   * turns the internal random blink timer off, so blinks come from one place.
   * @param durS blink length; 0.12 s per §9, longer for a slow blink
   */
  blink(durS = 0.12): void {
    this.external = true;
    if (this.blinkT >= 0 || !this.blinkEnabled) return;
    this.blinkT = 0;
    this.blinkDur = durS;
    this.blinkFresh = true;
  }

  /**
   * @param look -1..1 gaze direction (x right, y up)
   * @param state 'open' | 'happy' | 'closed' | 'wide' | 'dizzy' | 'squint' | 'half'
   */
  update(dt: number, look: { x: number; y: number } | null, state: EyeState, time: number): void {
    this.state = state;
    // blink timer (internal only until an external scheduler takes over)
    if (!this.external) {
      this.nextBlink -= dt;
      if (this.nextBlink <= 0 && this.blinkT < 0 && state === 'open' && this.blinkEnabled) {
        this.blinkT = 0;
        this.blinkDur = 0.16;
        this.nextBlink = 2.5 + Math.random() * 4;
      }
    }
    let blink = 1;
    if (this.blinkT >= 0) {
      if (this.blinkFresh) this.blinkFresh = false;
      else this.blinkT += dt;
      const k = this.blinkT / this.blinkDur;
      blink = k < 1 ? Math.abs(Math.cos(k * Math.PI)) : 1;
      if (k >= 1) this.blinkT = -1;
    }
    if (this.lidOverride >= 0) blink = Math.min(blink, this.lidOverride);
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
        case 'half':
          sy = Math.min(sy, 0.6);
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

const TEXTURE_SLOTS = ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'emissiveMap', 'aoMap', 'alphaMap', 'bumpMap', 'displacementMap', 'envMap', 'lightMap', 'specularMap'] as const;

/** Free every geometry, material and texture under `g` (glTF textures included, review M12). */
export function disposeGroup(g: THREE.Object3D): void {
  g.traverse((o) => {
    const m = o as THREE.Mesh;
    if (m.geometry) m.geometry.dispose();
    const mats = Array.isArray(m.material) ? m.material : m.material ? [m.material] : [];
    for (const x of mats) {
      const slots = x as unknown as Record<string, { dispose?: () => void } | null | undefined>;
      for (const k of TEXTURE_SLOTS) slots[k]?.dispose?.();
      x.dispose();
    }
  });
}

// ---------------------------------------------------------------------------
// BEHAVIOUR_SPEC §10 rig primitives (shared by all procedural rigs)
// ---------------------------------------------------------------------------

/** 0..1 progress of a window starting at `start` lasting `dur` seconds, or -1 when outside it. */
export const phase = (t: number, start: number, dur: number): number => (t < start || t >= start + dur ? -1 : (t - start) / dur);
/** A single smooth bump 0→1→0 over k in 0..1 (0 outside). */
export const bump = (k: number): number => (k < 0 || k > 1 ? 0 : Math.sin(k * Math.PI));
/** Smoothstep 0..1. */
export const smooth = (k: number): number => {
  const x = clamp01(k);
  return x * x * (3 - 2 * x);
};

/**
 * Body scale spring with volume preserved (sx·sy·sz ≈ 1). ζ = 0.35, ω = 14 rad/s by default.
 * `impulse(a)` with a in -1..1: positive = squash (wider, shorter). Amplitude guide: cute 0.10..0.25, comedy 0.30..0.50.
 * Read `.sy` after `step(dt)`; `sx = sz = 1/sqrt(sy)`.
 */
export class SquashSpring {
  /** deviation of the vertical scale from 1 (negative = squashed) */
  x = 0;
  v = 0;
  constructor(
    public zeta = 0.35,
    public omega = 14,
  ) {}
  impulse(a: number): void {
    // a kick in velocity so the first extreme is ≈ a (for ζ≈0.35, x_peak ≈ 0.69·v0/ω)
    this.v -= (a * this.omega) / 0.69;
  }
  /** Set the spring to rest at a given deviation (used while the user holds a squish). */
  hold(x: number): void {
    this.x = x;
    this.v = 0;
  }
  step(dt: number): void {
    const k = this.omega * this.omega;
    const c = 2 * this.zeta * this.omega;
    // semi-implicit Euler is stable for these rates at 10..60 fps
    this.v += (-k * this.x - c * this.v) * dt;
    this.x += this.v * dt;
    if (this.x < -0.9) this.x = -0.9;
  }
  get sy(): number {
    return 1 + this.x;
  }
  get sxz(): number {
    return 1 / Math.sqrt(Math.max(0.1, 1 + this.x));
  }
  get active(): boolean {
    return Math.abs(this.x) > 0.002 || Math.abs(this.v) > 0.02;
  }
  apply(obj: THREE.Object3D, mulX = 1, mulY = 1): void {
    obj.scale.set(this.sxz * mulX, this.sy * mulY, this.sxz * mulX);
  }
}

/**
 * Micro-idle twitch player: `fire(ids)` each frame with `pose.micro`, then read `k(id, durS)` for a 0..1 bump
 * (sin shaped) or `raw(id, durS)` for linear progress, both -1/0 when idle. `kind` lets one twitch id carry a variant.
 */
export class MicroTwitch {
  private start = new Map<string, number>();
  private time = 0;
  fire(ids: readonly string[], time: number): void {
    this.time = time;
    for (const id of ids) this.start.set(id, time);
  }
  /** linear 0..1 progress, or -1 when not playing */
  raw(id: string, durS: number): number {
    const s = this.start.get(id);
    if (s === undefined) return -1;
    const k = (this.time - s) / durS;
    if (k >= 1) {
      this.start.delete(id);
      return -1;
    }
    return Math.max(0, k);
  }
  /** sin bump 0→1→0 over the twitch, 0 when idle */
  k(id: string, durS: number): number {
    return bump(this.raw(id, durS));
  }
  playing(id: string, durS: number): boolean {
    return this.raw(id, durS) >= 0;
  }
}

/**
 * lookAt with staged lag: eyes first (0 ms), head second (~80 ms), body third (~250 ms, only beyond ~60° of yaw).
 * Feed a -1..1 target each frame; read `.eyes`, `.head`, `.body` (radians-ish multipliers of the target).
 */
export class LookAt {
  eyes = { x: 0, y: 0 };
  head = { x: 0, y: 0 };
  body = 0;
  constructor(
    private headLagS = 0.08,
    private bodyLagS = 0.25,
  ) {}
  update(target: { x: number; y: number } | null, dt: number): void {
    const tx = target?.x ?? 0;
    const ty = target?.y ?? 0;
    this.eyes.x = tx;
    this.eyes.y = ty;
    const kh = 1 - Math.exp(-dt / this.headLagS);
    this.head.x += (tx - this.head.x) * kh;
    this.head.y += (ty - this.head.y) * kh;
    // the body only follows when the head would have to turn more than ~60°
    const bodyTarget = Math.abs(tx) > 0.66 ? Math.sign(tx) * (Math.abs(tx) - 0.66) * 1.5 : 0;
    this.body += (bodyTarget - this.body) * (1 - Math.exp(-dt / this.bodyLagS));
  }
}

/**
 * anticipate(ms, dir): a small move opposite to the action lasting 150..500 ms, then the payoff.
 * Returns -1..1: negative during the wind-up (opposite direction), rising to +1 at the payoff, 0 before/after.
 * @param t seconds since the anim started  @param startS when the anticipation begins  @param antS wind-up length (0.15..0.5)
 * @param payS payoff length
 */
export function anticipate(t: number, startS: number, antS: number, payS: number): number {
  const a = phase(t, startS, antS);
  if (a >= 0) return -smooth(a) * 0.35; // the wind-up is small and silent
  const p = phase(t, startS + antS, payS);
  if (p >= 0) return overshoot(p, 0.1);
  return 0;
}

/**
 * overshoot(k, pct): eases 0→1 with an 8..12% overshoot and 2..3 settles. k in 0..1 (clamped), pct ≈ 0.08..0.12.
 */
export function overshoot(k: number, pct = 0.1): number {
  const x = clamp01(k);
  if (x >= 1) return 1;
  // damped oscillation around 1, tuned so the first overshoot ≈ pct and ~2.5 visible swings
  const decay = Math.exp(-5.2 * x);
  return 1 - decay * Math.cos(x * Math.PI * 2.6) + pct * 2.2 * decay * Math.sin(x * Math.PI * 2.6);
}

/** hitStop: true while the rig should freeze (call at the impact frame; `durS` = 0.05..0.08). */
export function hitStop(t: number, atS: number, durS = 0.06): boolean {
  return t >= atS && t < atS + durS;
}

/**
 * glanceAtUser(ms): the yaw multiplier to face the camera for a window; returns 0..1 "face the user" weight.
 * Rigs do `yawTarget = lerp(yawTarget, 0, w)` and point the eyes straight ahead while w > 0.
 */
export function glanceAtUser(t: number, startS: number, durS = 0.4): number {
  const k = phase(t, startS, durS);
  if (k < 0) return 0;
  // snap in (80 ms), hold, ease out (120 ms)
  const inK = Math.min(1, (k * durS) / 0.08);
  const outK = Math.min(1, ((1 - k) * durS) / 0.12);
  return Math.min(inK, outK);
}

/**
 * Shared effective squish depth: maps pose.squish (0..1) to the rig's vertical compression with a max depth
 * (0.85 default, 1.0 for the slime). Volume preserving: returns { sxz, sy }.
 */
export function squishScale(squish: number, maxDepth = 0.85): { sxz: number; sy: number } {
  const sy = 1 - 0.5 * maxDepth * clamp01(squish);
  return { sxz: 1 / Math.sqrt(sy), sy };
}

// ---------------------------------------------------------------------------
// Feeding anims (src/shared/food.ts)
// ---------------------------------------------------------------------------

/**
 * Map a feeding anim a rig has no special part for onto one it has:
 * refusePush / bury → offended, absorb → chomp. `own` lists the anims the rig implements itself.
 */
export function aliasAnim(anim: string, own: readonly string[]): string {
  if (own.includes(anim)) return anim;
  if (anim === 'refusePush' || anim === 'bury') return 'offended';
  if (anim === 'absorb') return 'chomp';
  return anim;
}

/** chomp: three head dips over ~1.2 s (0..1, 0 once done); the mouth opens with each dip. */
export function chompDip(t: number): number {
  return t < 1.2 ? Math.abs(Math.sin(t * Math.PI * 2.5)) : 0;
}

/**
 * coma: the pet lies on its back (flipped about z, belly to the camera) with a rounder torso.
 * Apply after the rig has set root.rotation.z / root.position.y for the frame.
 * @param height model height in units (the flipped body is shifted up by this so it rests on the floor)
 */
export function applyComa(root: THREE.Object3D, comaK: number, height: number): void {
  if (comaK <= 0.0005) return;
  root.rotation.z += Math.PI * comaK;
  root.rotation.y *= 1 - 0.7 * comaK; // belly turned to the camera
  root.position.y = lerp(root.position.y, height * 0.92, comaK);
}

/** Options for tailChain: a tapered tail grown back along -z from its base. */
export interface TailChainOptions {
  /** joints (each one a pivot that can bend); the tail has this many sleeves */
  segs: number;
  /** length of each sleeve, rig units */
  segLen: number;
  /** radius at 0..1 along the tail (0 = root, 1 = tip); keep it non-increasing for a taper */
  radius: (u: number) => number;
  /** material of sleeve i (a darker or paler tip) */
  material: (i: number) => THREE.Material;
  /** radial segments of the tube (smoothness) */
  sides?: number;
}

/** A tail built by tailChain: `joints[0]` is the base pivot, each next joint is a child at the end of the previous sleeve. */
export interface TailChain {
  joints: THREE.Group[];
  /** radius at each joint, root first, plus the tip (segs + 1 values) */
  radii: number[];
  segLen: number;
}

/**
 * One smooth, tapered tail on a joint chain (the cat's construction, shared): every joint holds a sphere of the tail's
 * radius there and a cone-sleeve from that radius to the next joint's. Where a joint bends, its sphere fills the crease,
 * so the tail reads as one bending tube with no beads, gaps or visible joints, and every mesh keeps its rest geometry
 * (coat patterns are baked once, coat.ts bakeRest). Bend a joint with rotation.x (+ = up) and wag with rotation.y.
 */
export function tailChain(o: TailChainOptions): TailChain {
  const sides = o.sides ?? 16;
  const radii: number[] = [];
  for (let i = 0; i <= o.segs; i++) radii.push(o.radius(i / o.segs));
  const joints: THREE.Group[] = [];
  let parent: THREE.Group | null = null;
  for (let i = 0; i < o.segs; i++) {
    const j = new THREE.Group();
    j.name = `tail${i}`;
    if (parent) {
      j.position.z = -o.segLen;
      parent.add(j);
    }
    const m = o.material(i);
    const ball = sphere(radii[i], m, 1, 1, 1, sides);
    const sleeve = cylinder(radii[i], radii[i + 1], o.segLen, m, sides);
    sleeve.rotation.x = Math.PI / 2; // +y (the radius at this joint) points at the joint, -y at the next one
    sleeve.position.z = -o.segLen / 2;
    j.add(ball, sleeve);
    if (i === o.segs - 1) {
      const tip = sphere(radii[i + 1], m, 1, 1, 1, sides);
      tip.position.z = -o.segLen;
      j.add(tip);
    }
    joints.push(j);
    parent = j;
  }
  return { joints, radii, segLen: o.segLen };
}

/**
 * A travelling wag for a tail chain: joint i swings `amp` (rad, spread over the chain) `lag` rad behind the joint before
 * it, so the tip follows the root a beat late and the tail swishes like a whip instead of swinging as a stiff stick.
 */
export function tailWave(time: number, rate: number, amp: number, i: number, n: number, lag = 0.55): number {
  const share = i === 0 ? 0.45 : 1; // the root moves least; the rest share the swing
  return (Math.sin(time * rate - i * lag) * amp * share) / Math.max(1, n * 0.55);
}
