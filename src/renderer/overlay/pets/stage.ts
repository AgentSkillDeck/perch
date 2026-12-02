/**
 * Where the posed pet sits in its canvas, and how big that canvas is (pure Three.js maths, no WebGL, unit-testable).
 *
 * Jump clipping fix: the canvas used to be exactly the pet box, and hops, binkies, flips and throws moved the model
 * inside it, so the apex left the camera frame. Now the pose is split in two:
 *  - an in-place part (squash, rotation about the body centre, limbs) rendered with a fixed camera framing, and
 *  - a world offset (the jump arc, the trick's dx/dy, any lift of the body centre) returned in CSS px; the caller
 *    moves the canvas element by it.
 * Rotated or lying poses that are bigger than the pet box grow the canvas (an overhang on each side) with
 * `camera.setViewOffset`, so the scale stays identical and nothing is cut.
 */
import * as THREE from 'three';
import type { PetTransform } from '../../../shared/tricks/types.js';
import type { PetRig } from './types.js';

/** The model fills this share of the pet box height (the camera frames the fit height with headroom). */
export const FIT_SHARE = 0.62;
/** The camera looks at this × the fit height above the feet. */
export const LOOK_AT = 0.4;
/** The camera sits this × the fit height above the feet. */
export const CAMERA_Y = 0.62;
/** Flips and tumbles rotate about this × the rig height above the feet; it is also the point kept fixed in the canvas. */
export const BODY_CENTRE = 0.45;
/** Overhangs grow in steps of this × the pet box height (few canvas reallocations), up to OVERHANG_MAX × height. */
export const OVERHANG_STEP = 0.25;
export const OVERHANG_MAX = 2;
/** Margin kept between the posed bounding box and the canvas edge, × the fit height. */
export const FIT_MARGIN = 0.08;
/** Frames in a row a smaller canvas must suffice before it shrinks. */
export const SHRINK_FRAMES = 15;

export interface Overhang {
  /** CSS px beyond the pet box on each side (left = right) */
  side: number;
  top: number;
  bottom: number;
}

export interface Region {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
}

/** Units per CSS px for a pet box `baseH` tall framing a model of fit height `fitH`. */
export function unitsPerPx(fitH: number, baseH: number): number {
  return fitH / FIT_SHARE / Math.max(1, baseH);
}

/** The region visible at z = 0 (in rig units) for a pet box plus overhang. */
export function visibleRegion(fitH: number, baseW: number, baseH: number, o: Overhang): Region {
  const upp = unitsPerPx(fitH, baseH);
  const halfW = (baseW / 2) * upp;
  const halfH = (baseH / 2) * upp;
  const cy = LOOK_AT * fitH;
  return { minX: -halfW - o.side * upp, maxX: halfW + o.side * upp, minY: cy - halfH - o.bottom * upp, maxY: cy + halfH + o.top * upp };
}

/** Overhang (CSS px, stepped, capped) that keeps `need` (a box in units) inside the visible region with a margin. */
export function overhangFor(need: Region, fitH: number, baseW: number, baseH: number): Overhang {
  const base = visibleRegion(fitH, baseW, baseH, { side: 0, top: 0, bottom: 0 });
  const upp = unitsPerPx(fitH, baseH);
  const m = FIT_MARGIN * fitH;
  const step = Math.max(4, Math.round(baseH * OVERHANG_STEP));
  const cap = Math.round(baseH * OVERHANG_MAX);
  const q = (units: number) => Math.min(cap, Math.ceil(Math.max(0, units / upp) / step) * step);
  return {
    side: q(Math.max(need.maxX + m - base.maxX, base.minX - (need.minX - m))),
    top: q(need.maxY + m - base.maxY),
    bottom: q(base.minY - (need.minY - m)),
  };
}

/** Overhang (CSS px, stepped, capped) for a posed model whose projection spans `ext` (px, relative to the pet box). */
export function overhangForPx(ext: Region, baseW: number, baseH: number): Overhang {
  const m = FIT_MARGIN * baseH * FIT_SHARE;
  const step = Math.max(4, Math.round(baseH * OVERHANG_STEP));
  const cap = Math.round(baseH * OVERHANG_MAX);
  const q = (px: number) => (Number.isFinite(px) ? Math.min(cap, Math.ceil(Math.max(0, px) / step) * step) : 0);
  return { side: q(Math.max(m - ext.minX, ext.maxX + m - baseW)), top: q(m - ext.minY), bottom: q(ext.maxY + m - baseH) };
}

export function overhangEq(a: Overhang, b: Overhang): boolean {
  return a.side === b.side && a.top === b.top && a.bottom === b.bottom;
}

/**
 * The flip group holding the rig, its in-place transform, the world offset taken out of it, and the canvas overhang.
 * Pet3D owns one; tests drive one directly with a rig and a camera.
 */
export class PetStage {
  readonly group = new THREE.Group();
  readonly camera = new THREE.PerspectiveCamera(28, 1, 0.05, 60);
  rig: PetRig | null = null;
  fitH = 1;
  baseW = 96;
  baseH = 96;
  over: Overhang = { side: 0, top: 0, bottom: 0 };
  /** world offset taken out of the scene, in CSS px (+x right, +y down); the caller translates the canvas by it */
  readonly offset = { x: 0, y: 0 };
  /** the same offset in rig units (+y up), for the contact shadow */
  readonly offsetUnits = { x: 0, y: 0 };
  /** rest-pose radius about the body centre in the y-z plane (flips rotate about x) */
  private flipRadius = 0.7;
  private shrink = 0;
  private readonly box = new THREE.Box3();
  private readonly v = new THREE.Vector3();

  attach(rig: PetRig, fitH: number): void {
    this.rig = rig;
    this.fitH = fitH;
    this.group.add(rig.root);
    this.group.updateMatrixWorld(true);
    this.box.setFromObject(rig.root);
    const c = BODY_CENTRE * rig.height;
    let r = 0;
    if (!this.box.isEmpty()) {
      for (const y of [this.box.min.y, this.box.max.y]) for (const z of [this.box.min.z, this.box.max.z]) r = Math.max(r, Math.hypot(y - c, z));
    }
    this.flipRadius = r || 0.7 * rig.height;
    this.over = { side: 0, top: 0, bottom: 0 };
    this.shrink = 0;
  }

  detach(): void {
    if (this.rig) this.group.remove(this.rig.root);
    this.rig = null;
  }

  setBox(w: number, h: number): void {
    this.baseW = w;
    this.baseH = h;
  }

  get canvasWidth(): number {
    return Math.round(this.baseW + 2 * this.over.side);
  }

  get canvasHeight(): number {
    return Math.round(this.baseH + this.over.top + this.over.bottom);
  }

  /** The canvas rect relative to the pet box's top-left, in CSS px (includes the world offset). */
  canvasRect(): { x: number; y: number; width: number; height: number } {
    return { x: -this.over.side + this.offset.x, y: -this.over.top + this.offset.y, width: this.canvasWidth, height: this.canvasHeight };
  }

  /** A world point projected through the framed camera, in CSS px relative to the pet box's top-left. */
  projectPx(p: THREE.Vector3): { x: number; y: number } {
    const r = this.canvasRect();
    this.v.copy(p).project(this.camera);
    return { x: ((this.v.x + 1) / 2) * r.width + r.x, y: ((1 - this.v.y) / 2) * r.height + r.y };
  }

  /**
   * The rig's head group: an explicit `head`, else the parent of its mouth anchor (every built-in rig parents the
   * mouth to the head), else null.
   */
  headObject(): THREE.Object3D | null {
    const rig = this.rig as (PetRig & { head?: THREE.Object3D }) | null;
    if (!rig) return null;
    return rig.head ?? rig.mouth?.parent ?? null;
  }

  /**
   * The top-centre of the head as drawn (the head group's bounding box, ears included), in CSS px relative to the pet
   * box's top-left; the top of the whole model when the rig has no head. Call after place()/applyCamera(). The
   * sleeping pet's Zzz hangs off this (zzz.ts).
   */
  headTopPx(): { x: number; y: number } | null {
    const rig = this.rig;
    if (!rig) return null;
    const head = this.headObject() ?? rig.root;
    this.group.updateMatrixWorld(true);
    const b = new THREE.Box3().setFromObject(head);
    if (b.isEmpty()) return null;
    const c = b.getCenter(new THREE.Vector3());
    return this.projectPx(new THREE.Vector3(c.x, b.max.y, c.z));
  }

  /**
   * Call after `rig.update`: apply the in-place part of the trick transform and the body spring, take the world
   * offset out of the scene, and refit the overhang. Returns true when the canvas size changed.
   */
  place(t: PetTransform | null, sxz = 1, sy = 1): boolean {
    const rig = this.rig;
    const g = this.group;
    if (!rig) return false;
    const rot = THREE.MathUtils.degToRad(t?.rotate ?? 0);
    g.rotation.set(-rot, THREE.MathUtils.degToRad(t?.spin ?? 0), 0);
    g.scale.set((t?.scaleX ?? 1) * sxz, (t?.scaleY ?? 1) * sy, (t?.scaleX ?? 1) * sxz);
    // flips rotate about the body centre, not the feet
    const c = BODY_CENTRE * rig.height;
    g.position.set(0, c - c * Math.cos(rot), 0);
    g.updateMatrixWorld(true);
    // the body centre's displacement is the world offset: jump arcs, lifts, faint roll-ups
    this.v.set(0, c, 0);
    rig.root.localToWorld(this.v);
    const ox = this.v.x;
    const oy = this.v.y - c;
    g.position.x -= ox;
    g.position.y -= oy;
    g.updateMatrixWorld(true);
    const upp = unitsPerPx(this.fitH, this.baseH);
    this.offsetUnits.x = ox;
    this.offsetUnits.y = oy;
    this.offset.x = ox / upp + (t?.dx ?? 0);
    this.offset.y = -oy / upp + (t?.dy ?? 0);
    return this.refit(rot !== 0);
  }

  private refit(rotating: boolean): boolean {
    const rig = this.rig;
    if (!rig) return false;
    this.box.setFromObject(this.group);
    if (this.box.isEmpty() || !Number.isFinite(this.box.min.x) || !Number.isFinite(this.box.max.y)) return false;
    const b = this.box;
    // project the box through the un-extended camera: perspective makes near corners bigger than the z = 0 plane
    this.frameCamera(false);
    const ext = { minX: Infinity, maxX: -Infinity, minY: Infinity, maxY: -Infinity };
    const add = (x: number, y: number, z: number) => {
      this.v.set(x, y, z).project(this.camera);
      const px = ((this.v.x + 1) / 2) * this.baseW;
      const py = ((1 - this.v.y) / 2) * this.baseH;
      if (px < ext.minX) ext.minX = px;
      if (px > ext.maxX) ext.maxX = px;
      if (py < ext.minY) ext.minY = py;
      if (py > ext.maxY) ext.maxY = py;
    };
    for (const x of [b.min.x, b.max.x]) for (const y of [b.min.y, b.max.y]) for (const z of [b.min.z, b.max.z]) add(x, y, z);
    if (rotating) {
      // a flip in progress: room for the whole turn now, so the canvas is not reallocated mid-flip
      const c = BODY_CENTRE * rig.height;
      const r = this.flipRadius;
      for (const x of [b.min.x, b.max.x]) for (const y of [c - r, c + r]) for (const z of [-r, r]) add(x, y, z);
    }
    const want = overhangForPx(ext, this.baseW, this.baseH);
    const grow = want.side > this.over.side || want.top > this.over.top || want.bottom > this.over.bottom;
    if (grow) {
      this.over = { side: Math.max(want.side, this.over.side), top: Math.max(want.top, this.over.top), bottom: Math.max(want.bottom, this.over.bottom) };
      this.shrink = 0;
      return true;
    }
    if (!overhangEq(want, this.over)) {
      if (++this.shrink >= SHRINK_FRAMES) {
        this.over = want;
        this.shrink = 0;
        return true;
      }
    } else {
      this.shrink = 0;
    }
    return false;
  }

  /** Frame the camera for the pet box plus overhang (same scale whatever the overhang). */
  applyCamera(camera: THREE.PerspectiveCamera = this.camera): void {
    this.frameCamera(true, camera);
  }

  private frameCamera(extended: boolean, camera: THREE.PerspectiveCamera = this.camera): void {
    const h = this.rig ? this.fitH : 1;
    const visible = h / FIT_SHARE;
    const d = visible / 2 / Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
    camera.aspect = this.baseW / this.baseH;
    camera.position.set(0, h * CAMERA_Y, d);
    camera.lookAt(0, h * LOOK_AT, 0);
    if (extended) camera.setViewOffset(this.baseW, this.baseH, -this.over.side, -this.over.top, this.canvasWidth, this.canvasHeight);
    else camera.clearViewOffset();
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld(true);
  }
}
