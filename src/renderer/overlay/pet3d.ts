import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { clone as skeletonClone } from 'three/examples/jsm/utils/SkeletonUtils.js';
import type { PackInfo } from '../../shared/ipc.js';
import type { PetTransform } from '../../shared/tricks/types.js';
import type { Quality } from '../../shared/settings.js';
import type { PetColorChoice } from '../../shared/pet-palette.js';
import { applyColorChoice } from './pets/color.js';
import { getRig, idlePose, type ColorPreset, type PetPose, type PetRig } from './pets/index.js';
import { disposeGroup, SquashSpring, squishScale, substeps } from './pets/rig-utils.js';

const NO_MICRO: string[] = [];
import { fitHeightFor } from './pets/fit.js';
import { restPointOf } from './pets/coat.js';
import type { PetCoat } from '../../shared/coat.js';
import { PetStage, visibleRegion } from './pets/stage.js';
import { dress } from './accessories.js';
import { sameWear, wearIsEmpty, type Wear } from '../../shared/wardrobe.js';
import { GltfRig } from './gltf-rig.js';

export type EyeLook = { x: number; y: number } | null;


function makeShadowTexture(): THREE.Texture {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const ctx = c.getContext('2d')!;
  const g = ctx.createRadialGradient(64, 64, 4, 64, 64, 62);
  g.addColorStop(0, 'rgba(0,0,0,0.45)');
  g.addColorStop(0.6, 'rgba(0,0,0,0.18)');
  g.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 128, 128);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Renders the pet into a small transparent WebGL canvas. The canvas is sized
 * to the pet's box and positioned by CSS like the sprite was.
 */
export class Pet3D {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  /** posed rig, in-place transform, world offset and canvas overhang (jump clipping fix) */
  private readonly stage = new PetStage();
  readonly camera = this.stage.camera;
  private rig: PetRig | null = null;
  private rigId = '';
  private shadow: THREE.Mesh;
  /** falling above its ground: the floor shadow (floor-shadow.ts) is drawn instead of the contact shadow */
  private airborne = false;
  private key: THREE.DirectionalLight;
  private rim: THREE.DirectionalLight;
  private hemi: THREE.HemisphereLight;
  private readonly box = new THREE.Box3();
  private quality: Quality = 'high';
  private transform: PetTransform | null = null;
  private pose: PetPose = idlePose();
  /** press-ack / release spring layered over the rig (volume preserving, ζ = 0.35, ω = 14) */
  private spring = new SquashSpring();
  private reducedMotion = false;
  private microUntil = 0;
  /** tempo-integrated clocks so a tempo change never jumps the phase of cyclic motion */
  private clock = 0;
  private animClock = 0;
  private lastAnim = '';
  private gltfSource: { scene: THREE.Object3D; clips: THREE.AnimationClip[]; map: Record<string, string> } | null = null;
  private loadToken = 0;
  private disco = 0;
  /** last CSS transform written to the canvas (it follows the world offset every frame) */
  private canvasCss = '';

  constructor(
    readonly canvas: HTMLCanvasElement,
    quality: Quality,
  ) {
    this.quality = quality;
    this.renderer = new THREE.WebGLRenderer({
      canvas,
      alpha: true,
      antialias: quality === 'high',
      premultipliedAlpha: true,
      powerPreference: 'low-power',
      // No preserveDrawingBuffer: it forces a buffer copy every frame on macOS. The hit test
      // re-renders right before readPixels instead (same task, so the buffer is still intact).
      preserveDrawingBuffer: false,
    });
    this.renderer.setClearColor(0x000000, 0);
    this.renderer.setClearAlpha(0);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.NoToneMapping;
    this.renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
    // while the GPU context is gone the pet is still there for the user: hit-test by rect, not pixels (review L17)
    canvas.addEventListener('webglcontextlost', (e) => {
      e.preventDefault();
      this.contextLost = true;
      window.perch?.log('3D pet: WebGL context lost');
    });
    canvas.addEventListener('webglcontextrestored', () => {
      this.contextLost = false;
      window.perch?.log('3D pet: WebGL context restored');
      this.onContextRestored?.(); // at rest nothing redraws by itself
    });

    this.hemi = new THREE.HemisphereLight(0xffffff, 0x7f8a99, 0.85);
    this.key = new THREE.DirectionalLight(0xfff1dc, 1.5);
    this.key.position.set(1.6, 3.2, 2.6);
    this.rim = new THREE.DirectionalLight(0x9ec5ff, 0.9);
    this.rim.position.set(-2.2, 2, -2.4);
    this.scene.add(this.hemi, this.key, this.rim);

    this.shadow = new THREE.Mesh(
      new THREE.PlaneGeometry(1, 1),
      new THREE.MeshBasicMaterial({ map: makeShadowTexture(), transparent: true, depthWrite: false }),
    );
    this.shadow.rotation.x = -Math.PI / 2;
    this.shadow.position.y = 0.005;
    this.shadow.scale.set(1.25, 0.8, 1);
    this.shadow.visible = quality === 'high';
    this.scene.add(this.shadow, this.stage.group);
    this.setSize(96, 96);
  }

  get currentRig(): PetRig | null {
    return this.rig;
  }

  /** True while the pet falls well above its ground: the contact shadow hides (the overlay draws one on the ground). */
  setAirborne(on: boolean): void {
    this.airborne = on;
  }

  setQuality(q: Quality): void {
    this.quality = q;
    this.shadow.visible = q === 'high' && !!this.rig;
    // antialias cannot change after context creation; the caller recreates Pet3D on quality change.
  }

  colors(): readonly ColorPreset[] {
    return this.rig?.colors ?? [];
  }

  /** A preset id, or a custom colour (painted through the rig's applyPalette; rigs without one keep their colours). */
  setColor(choice: PetColorChoice): void {
    if (!this.rig) return;
    // custom → preset: rebuild the procedural rig so the eyes and every preset material start clean
    if (typeof choice === 'string' && this.customColor && this.lastPack?.manifest.type === 'procedural') {
      void this.load(this.lastPack, choice);
      return;
    }
    this.customColor = typeof choice !== 'string';
    applyColorChoice(this.rig, this.rigId, choice);
  }
  private customColor = false;
  private lastPack: PackInfo | null = null;
  private wear: Wear = {};
  /** glTF `glow*` materials: 1 by day, brighter at night or in dark mode (setGlow) */
  private glowLevel = 1;

  private coat: PetCoat | null = null;

  /** Coat & markings (src/shared/coat.ts): kept across rig reloads; rigs without coats ignore it. */
  setCoat(coat: PetCoat | null | undefined): void {
    this.coat = coat ?? null;
    this.rig?.setCoat?.(this.coat);
  }

  /**
   * The markings painter: the point on the pet under canvas pixel (x, y) (CSS px from the canvas's top-left), as a
   * point on its body at rest (src/shared/coat.ts CoatPatch.p), or null when that pixel is not fur.
   */
  pickRest(x: number, y: number): [number, number, number] | null {
    if (!this.rig) return null;
    const r = this.canvas.getBoundingClientRect();
    const ndc = new THREE.Vector2((x / r.width) * 2 - 1, -(y / r.height) * 2 + 1);
    const ray = new THREE.Raycaster();
    ray.setFromCamera(ndc, this.camera);
    this.rig.root.updateMatrixWorld(true);
    for (const hit of ray.intersectObject(this.rig.root, true)) {
      const mesh = hit.object as THREE.Mesh;
      if (!mesh.visible || !mesh.userData.restMatrix) continue;
      const p = restPointOf(mesh, hit.point);
      if (p) return [p.x, p.y, p.z];
    }
    return null;
  }

  /** What the pet wears (src/shared/wardrobe.ts). Kept across rig reloads; glTF pets have no head anchor and stay bare. */
  setWear(wear: Wear): void {
    if (sameWear(wear, this.wear)) return;
    this.wear = { ...wear };
    if (this.rig) dress(this.rig, this.rigId, this.wear);
    this.bubbleLift = null; // a hat changes how tall the head is
  }

  /** Load the pack's model. Resolves when the rig is in the scene. */
  async load(pack: PackInfo, colorId: PetColorChoice | undefined): Promise<void> {
    const token = ++this.loadToken;
    const m = pack.manifest;
    this.lastPack = pack;
    this.customColor = colorId !== undefined && typeof colorId !== 'string';
    this.clearRig();
    if (m.type === 'procedural') {
      const def = getRig(m.model ?? 'cat') ?? getRig('cat')!;
      const rig = def.create();
      rig.setColor(def.defaultColor);
      if (colorId !== undefined) applyColorChoice(rig, def.id, colorId);
      this.attach(rig, def.id);
      return;
    }
    if (m.type === 'gltf' && pack.modelUrl) {
      // Untrusted pack: only files next to the model (same perch-pet://<id>/ folder) and data: URIs may load;
      // anything else (another pack, absolute, protocol-relative) resolves to an empty data URI (review M3).
      const base = pack.modelUrl.replace(/[^/]+$/, '');
      const manager = new THREE.LoadingManager();
      manager.setURLModifier((u) => (u.startsWith(base) || u.startsWith('data:') || u.startsWith('blob:') ? u : 'data:,'));
      const loader = new GLTFLoader(manager);
      try {
        const gltf = await loader.loadAsync(pack.modelUrl);
        if (token !== this.loadToken) {
          disposeGroup(gltf.scene); // lost the race to a newer load: free it instead of leaking it (review M12)
          return;
        }
        this.gltfSource = { scene: gltf.scene, clips: gltf.animations, map: m.clips ?? { idle: 'idle', walk: 'walk' } };
        const rig = new GltfRig(gltf.scene, gltf.animations, this.gltfSource.map, { offset: m.offset, rotation: m.rotation, owns: true });
        this.attach(rig, 'gltf:' + m.id);
      } catch (err) {
        if (token !== this.loadToken) return; // a late failure must not attach a second fallback rig (review M12)
        window.perch?.log(`glTF load failed for ${m.id}: ${(err as Error).message}; falling back to the cat`);
        const def = getRig('cat')!;
        const rig = def.create();
        rig.setColor(def.defaultColor);
        this.attach(rig, 'cat');
      }
    }
  }

  /** Brighten a glTF pet's `glow*` parts (night or dark mode; 1 = as modelled). Built-in rigs ignore it. */
  get glow(): number {
    return this.glowLevel;
  }

  setGlow(boost: number): void {
    if (boost === this.glowLevel) return;
    this.glowLevel = boost;
    if (this.rig instanceof GltfRig) this.rig.setGlow(boost);
  }

  private attach(rig: PetRig, id: string): void {
    this.rig = rig;
    this.rigId = id;
    if (rig instanceof GltfRig) rig.setGlow(this.glowLevel);
    if (this.coat) rig.setCoat?.(this.coat);
    this.shadow.visible = this.quality === 'high';
    // camera fit height: the rig's nominal height, or more when its rest-pose box reaches higher (bunny ears, gallery issue 1)
    this.stage.attach(rig, fitHeightFor(rig, this.box));
    // dressed after the fit: a tall hat never shrinks the pet (the canvas overhang grows to show it instead)
    if (!wearIsEmpty(this.wear)) dress(rig, id, this.wear);
    this.applyCanvasSize();
  }

  private clearRig(): void {
    if (this.rig) {
      this.stage.detach();
      this.rig.dispose();
      this.rig = null;
    }
    this.gltfSource = null;
    this.shadow.visible = false;
  }

  /** A fresh copy of the current pet for mini effects (pet rain). */
  makeCopy(): PetRig | null {
    if (!this.rig) return null;
    if (this.gltfSource) {
      const scene = skeletonClone(this.gltfSource.scene);
      const copy = new GltfRig(scene, this.gltfSource.clips, this.gltfSource.map, { owns: false });
      copy.setGlow(this.glowLevel);
      return copy;
    }
    const def = getRig(this.rigId);
    if (!def) return null;
    const rig = def.create();
    const colors = this.rig.colors;
    rig.setColor(colors[0]?.id ?? def.defaultColor);
    return rig;
  }

  setSize(width: number, height: number): void {
    const w = Math.max(16, width);
    const h = Math.max(16, height);
    if (w === this.stage.baseW && h === this.stage.baseH) return;
    this.stage.setBox(w, h);
    this.applyCanvasSize();
  }

  /** Real canvas size = pet box plus the stage's overhang; the camera keeps the pet box's scale. */
  private applyCanvasSize(): void {
    this.bubbleLift = null; // a new rig, size or pixel ratio: measure the head again
    this.renderer.setSize(this.stage.canvasWidth, this.stage.canvasHeight, true);
    this.stage.applyCamera();
    this.positionCanvas();
  }

  /** Place the canvas over the pet box: overhang plus the world offset (jump arcs move the canvas, not the model). */
  private positionCanvas(): void {
    const r = this.stage.canvasRect();
    const css = `translate(${r.x.toFixed(1)}px, ${r.y.toFixed(1)}px)`;
    if (css !== this.canvasCss) {
      this.canvasCss = css;
      this.canvas.style.transform = css;
    }
  }

  /** The canvas rect relative to the pet box's top-left, CSS px (it can be bigger than the box and offset from it). */
  canvasRect(): { x: number; y: number; width: number; height: number } {
    return this.stage.canvasRect();
  }

  /** Update the animated pose. An `anim` change resets the per-anim clock at the next frame. `micro` is consumed by the next frame. */
  setPose(p: Partial<Omit<PetPose, 't' | 'time'>>): void {
    const { micro, ...rest } = p;
    Object.assign(this.pose, rest);
    if (micro && micro.length) {
      this.microUntil = performance.now() + 400; // the longest twitch (glance) is 400 ms
      this.pose.micro = [...this.pose.micro, ...micro]; // accumulate until the next frame consumes them
    }
  }

  /**
   * Kick the body spring: a in -1..1, positive = squash. 0.06 = the pointerdown ack (BEHAVIOUR_SPEC §6),
   * ~0.3 = a squish release with 3 visible overshoots. Halved under reduced motion.
   */
  impulse(a: number): void {
    this.spring.impulse(this.reducedMotion ? a * 0.5 : a);
  }

  /**
   * Squish release: start the body spring from the depth the rig was squashed to so it pops back
   * past rest and settles in ~3 visible overshoots (ζ = 0.35). Call it on the same frame the
   * caller snaps pose.squish to 0. `squish` is the raw 0..1 value that was held.
   */
  release(squish: number): void {
    const depth = this.rigId === 'slime' ? 1 : 0.85;
    const s = this.reducedMotion ? squish * 0.5 : squish;
    this.spring.hold(squishScale(s, depth).sy - 1);
  }

  /** Reduced motion (§7.3): halves squash amplitude; rigs read it through pose scaling, main caps particles/tumble. */
  setReducedMotion(on: boolean): void {
    this.reducedMotion = on;
  }

  get isReducedMotion(): boolean {
    return this.reducedMotion;
  }

  /** PERCH_DEBUG probe: each leg joint's rotation.x (empty when the rig exposes none). */
  debugLegs(): number[] {
    return (this.rig?.legs ?? []).map((l) => Math.round(l.rotation.x * 1000) / 1000);
  }

  /** True when the spring and any recent micro twitch have come to rest (safe to render at a low fps). */
  get settled(): boolean {
    return !this.spring.active && performance.now() > this.microUntil && !this.glowing;
  }

  /** Called after a lost WebGL context comes back (the render loop draws at once). */
  onContextRestored: (() => void) | null = null;

  /** True when the body spring is still (micro twitches are drawn as keyframes by the render loop instead). */
  get springSettled(): boolean {
    return !this.spring.active;
  }

  setTransform(t: PetTransform | null): void {
    this.transform = t;
  }

  /** 0 = off; otherwise hue cycles for party mode */
  /** Slime body tint after a treat (src/shared/food.ts); rigs without setTint ignore it. */
  setTint(hex: string | null): void {
    this.rig?.setTint?.(hex);
  }

  /**
   * A memorial pet's remembrance day (tricks/seasonal.ts remembrance): a soft, warm light on the pet that swells and
   * fades over `ms`. Lights only, so nothing is rebuilt; `settled` stays false meanwhile so the loop keeps drawing.
   */
  softGlow(ms = 4200): void {
    this.warmFrom = performance.now();
    this.warmMs = ms;
  }
  private warmFrom = 0;
  private warmMs = 0;
  private warmK = 0;
  private static readonly WARM = new THREE.Color(0xffd9a0);
  private static readonly WHITE = new THREE.Color(0xffffff);

  /** 0..1 how warm the light is now (0 when no glow is running). */
  private warmth(now: number): number {
    if (!this.warmMs) return 0;
    const u = (now - this.warmFrom) / this.warmMs;
    if (u >= 1 || u < 0) {
      this.warmMs = 0;
      return 0;
    }
    return Math.sin(Math.PI * u) ** 2;
  }

  /** Is a soft glow still running (the render loop keeps drawing while it is)? */
  get glowing(): boolean {
    return this.warmMs > 0 && performance.now() - this.warmFrom < this.warmMs;
  }

  setDisco(on: boolean): void {
    this.disco = on ? 1 : 0;
    if (!on) {
      this.key.color.setHex(0xfff1dc);
      this.hemi.color.setHex(0xffffff);
    }
  }

  /**
   * Advance the rig and, with `draw`, present one frame. Without `draw` nothing is presented (no WebGL draw, no style
   * write) unless the canvas had to be resized, which clears the drawing buffer: then it draws anyway, or the pet
   * would vanish. Returns whether a frame was drawn.
   */
  frame(dt: number, draw = true): boolean {
    const rig = this.rig;
    if (!rig) return false;
    const now = performance.now();
    // Rigs compute `time = p.time * p.tempo`. Integrate dt·tempo here and hand them clock/tempo, so the
    // product is a smooth clock even when the body mood changes tempo mid-cycle.
    const tempo = this.pose.tempo > 0 ? this.pose.tempo : 1;
    if (this.pose.anim !== this.lastAnim) {
      this.lastAnim = this.pose.anim;
      this.animClock = 0;
    }
    if (this.clock === 0) this.clock = (now / 1000) * tempo;
    const squish = this.pose.squish;
    const anim = this.pose.anim;
    if (this.reducedMotion) {
      // §7.3: half squash, and nothing spins
      this.pose.squish = squish * 0.5;
      if (anim === 'tumble') this.pose.anim = 'fall';
      else if (anim === 'spin' || anim === 'tailchase') this.pose.anim = 'happy';
    }
    // At rest the render loop steps the rig rarely (a twitch's keyframes are 60-600 ms apart): long steps are split
    // into ~30 Hz substeps so springs (slime jelly, body spring) and eases integrate as if every frame had run.
    // Twitches start on the last substep: at the moment of this step, so their keyframes land on their peak and end.
    const n = substeps(dt);
    const sub = dt / n;
    const micro = this.pose.micro;
    for (let i = 0; i < n; i++) {
      this.clock += sub * tempo;
      this.animClock += sub * tempo;
      this.pose.time = this.clock / tempo;
      this.pose.t = this.animClock / tempo;
      this.pose.micro = i === n - 1 ? micro : NO_MICRO;
      rig.update(this.pose, sub);
      this.spring.step(sub);
    }
    this.pose.micro = [];
    this.pose.squish = squish;
    this.pose.anim = anim;

    // in-place transform (backflip = X flip about the body centre, spin = Y turntable); the jump arc, dx/dy and any
    // lift of the body centre come out of the scene as a canvas offset, so the camera framing never clips them
    if (this.stage.place(this.transform, this.spring.sxz, this.spring.sy)) {
      this.renderer.setSize(this.stage.canvasWidth, this.stage.canvasHeight, true);
      draw = true;
    }
    this.stage.applyCamera();
    if (!draw) return false;
    this.positionCanvas();

    // contact shadow: stays on the floor (counter to the offset), shrinks and fades with height, hidden below the canvas
    const off = this.stage.offsetUnits;
    const lift = Math.max(0, off.y);
    const k = Math.max(0.35, 1 - lift * 0.8);
    this.shadow.position.set(-off.x, 0.005 - off.y, 0);
    this.shadow.scale.set(1.25 * k * rig.root.scale.x, 0.8 * k * rig.root.scale.x, 1);
    (this.shadow.material as THREE.MeshBasicMaterial).opacity = Math.max(0.25, 1 - lift * 0.7);
    const bottom = visibleRegion(this.stage.fitH, this.stage.baseW, this.stage.baseH, this.stage.over).minY;
    this.shadow.visible = this.quality === 'high' && !this.airborne && 0.005 - off.y > bottom + 0.05;

    const warm = this.disco ? 0 : this.warmth(now);
    if (warm > 0 || this.warmK > 0) {
      this.warmK = warm;
      this.hemi.color.copy(Pet3D.WHITE).lerp(Pet3D.WARM, 0.85 * warm);
      this.hemi.intensity = 0.85 * (1 + 0.45 * warm);
    }
    if (this.disco) {
      const hue = (this.pose.time * 0.5) % 1;
      this.key.color.setHSL(hue, 0.9, 0.6);
      this.hemi.color.setHSL((hue + 0.5) % 1, 0.8, 0.7);
    }

    this.renderer.render(this.scene, this.camera);
    return true;
  }

  /** The projected top of the head (ears included), CSS px relative to the pet box; for the sleeping pet's Zzz. */
  headTop(): { x: number; y: number } | null {
    return this.stage.headTopPx();
  }

  /**
   * Where the head is on the canvas, in CSS px. Uses a `head` anchor if the rig exposes one,
   * else a point at 80% of the rig height on the body axis; both pass through the current
   * flip/transform so the bubble tail follows hops and flips.
   */
  headAnchor(): { x: number; y: number } {
    const rig = this.rig;
    const r = this.stage.canvasRect();
    if (!rig) return { x: this.stage.baseW / 2, y: this.stage.baseH * 0.2 };
    const head = (rig as PetRig & { head?: THREE.Object3D }).head;
    const v = new THREE.Vector3();
    if (head) {
      head.updateWorldMatrix(true, false);
      v.setFromMatrixPosition(head.matrixWorld);
    } else {
      rig.root.updateWorldMatrix(true, false);
      v.set(0, rig.height * 0.8, 0).applyMatrix4(rig.root.matrixWorld);
    }
    v.project(this.camera);
    const x = ((v.x + 1) / 2) * r.width + r.x;
    const y = ((1 - v.y) / 2) * r.height + r.y;
    const clamp = (n: number, lo: number, hi: number) => (Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : (lo + hi) / 2);
    return { x: clamp(x, r.x, r.x + r.width), y: clamp(y, r.y, r.y + r.height) };
  }

  /** head anchor to the top of the head (ears and hat included), CSS px; measured once, null = measure again */
  private bubbleLift: number | null = null;

  /**
   * Where a speech bubble's tail points: the head anchor (the head group's centre) lifted to the top of the head, so
   * the tail sits above the ears and any hat instead of on them. The lift comes from the head's bounding box, measured
   * on the first call after a rig, size or wear change and cached, so a bubble that follows the pet each frame
   * costs one projection, as before.
   */
  bubbleAnchor(): { x: number; y: number } {
    const a = this.headAnchor();
    if (this.bubbleLift === null) {
      const top = this.rig ? this.stage.headTopPx() : null;
      if (!top && this.rig) return a; // nothing measurable yet: try again next time
      this.bubbleLift = top ? Math.max(0, a.y - top.y) : 0;
    }
    return { x: a.x, y: a.y - this.bubbleLift };
  }

  private readonly hitBuf = new Uint8Array(4 * 9);
  private contextLost = false;

  get isContextLost(): boolean {
    return this.contextLost;
  }

  /** The display's scale changed (overlay:init after a move between screens): re-rasterise at the new ratio (review L18). */
  setPixelRatio(ratio: number): void {
    const r = Math.min(2, Math.max(1, ratio || 1));
    if (r === this.renderer.getPixelRatio()) return;
    this.renderer.setPixelRatio(r);
    this.applyCanvasSize();
  }

  /**
   * Pixel-ish hit test: reads the alpha of the rendered pixel (CSS px coords within the pet box). With
   * `rerender` false the caller promises the frame was just rendered in this task (the buffer is still valid,
   * no second render, review M15).
   */
  hitPixel(x: number, y: number, rerender = true): boolean {
    const gl = this.renderer.getContext();
    const dpr = this.renderer.getPixelRatio();
    const r = this.stage.canvasRect();
    const px = Math.floor((x - r.x) * dpr);
    const py = Math.floor((r.height - (y - r.y)) * dpr);
    if (px < 0 || py < 0 || px >= r.width * dpr || py >= r.height * dpr) return false;
    if (this.contextLost) return true; // the rect is the best we have (review L17)
    const buf = this.hitBuf;
    try {
      if (rerender) this.renderer.render(this.scene, this.camera);
      gl.readPixels(Math.max(0, px - 1), Math.max(0, py - 1), 3, 3, gl.RGBA, gl.UNSIGNED_BYTE, buf);
    } catch {
      return true;
    }
    for (let i = 3; i < buf.length; i += 4) if (buf[i] > 30) return true;
    return false;
  }

  dispose(): void {
    this.clearRig();
    this.shadow.geometry.dispose();
    const sm = this.shadow.material as THREE.MeshBasicMaterial;
    sm.map?.dispose();
    sm.dispose();
    this.renderer.dispose();
    this.renderer.forceContextLoss(); // the caller swaps in a fresh canvas; let the GPU drop this context now
  }
}
