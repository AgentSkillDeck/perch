import * as THREE from 'three';
import { placeMini, wrapMini } from './mini-rig.js';
import type { BallSpec, ConsumeMode, ParticleSpec, PetTransform, StickerSpec } from '../../shared/tricks/types.js';
import type { Rect } from '../../shared/ipc.js';
import { idlePose, type PetRig } from './pets/index.js';

/** `rgba(r, g, b, a)` → `rgb(r, g, b)` (pure). */
export function rgbaToRgb(c: string): string {
  const m = /^rgba\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)\s*,/.exec(c);
  return m ? `rgb(${m[1]}, ${m[2]}, ${m[3]})` : c;
}

interface Particle extends ParticleSpec {
  age: number;
  rot: number;
  rotX: number;
  started: boolean;
  /** for sprite copies (pet rain): the rig animates inside `holder`, the loop places the holder (mini-rig.ts) */
  rig?: PetRig;
  holder?: THREE.Group;
  landed?: boolean;
}

interface Sticker extends StickerSpec {
  el: HTMLElement;
  age: number;
  dead: boolean;
}

interface Ball extends BallSpec {
  mesh: THREE.Group;
  landed: boolean;
  reported: boolean;
  carried: boolean;
  age: number;
  fadeAge: number | null;
  onLand: (x: number) => void;
  rot: number;
  /** treat: floor contacts so far (a treat bounces once) */
  bounces: number;
  /** treat: removal animation in progress */
  consume: { mode: ConsumeMode; age: number; fromX: number; fromY: number; dir: 1 | -1; pulses: number } | null;
  /** GPU resources owned by the mesh (treat texture + materials) */
  disposables: { dispose(): void }[];
}

/** Durations of the treat removal animations, ms. */
const CONSUME_MS: Record<ConsumeMode, number> = { eat: 1000, absorb: 700, push: 900, bury: 900 };

/** Render an emoji to a square canvas texture using the colour emoji font stack. */
function emojiTexture(emoji: string, size = 128): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const g = canvas.getContext('2d');
  if (g) {
    g.clearRect(0, 0, size, size);
    g.font = `${Math.round(size * 0.72)}px "Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji", "Twemoji Mozilla", sans-serif`;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(emoji, size / 2, size / 2 + size * 0.04);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

interface Timer {
  at: number;
  fn: () => void;
}

export type InteractiveHit = { kind: 'sticker'; ref: Sticker } | { kind: 'ball'; ref: Ball };

type InstKind = 'heart' | 'confetti' | 'spark' | 'puff' | 'star' | 'note' | 'flame';
const INST_CAP: Record<InstKind, number> = { heart: 96, confetti: 400, spark: 600, puff: 160, star: 120, note: 64, flame: 200 };

function heartShape(): THREE.Shape {
  const s = new THREE.Shape();
  s.moveTo(0, -0.5);
  s.bezierCurveTo(-0.55, -0.1, -0.5, 0.45, 0, 0.2);
  s.bezierCurveTo(0.5, 0.45, 0.55, -0.1, 0, -0.5);
  return s;
}

function starShape(): THREE.Shape {
  const s = new THREE.Shape();
  for (let i = 0; i < 10; i++) {
    const r = i % 2 === 0 ? 0.5 : 0.22;
    const a = (i / 10) * Math.PI * 2 - Math.PI / 2;
    const x = Math.cos(a) * r;
    const y = Math.sin(a) * r;
    if (i === 0) s.moveTo(x, y);
    else s.lineTo(x, y);
  }
  s.closePath();
  return s;
}

function noteGeometry(): THREE.BufferGeometry {
  const head = new THREE.SphereGeometry(0.22, 10, 8);
  head.scale(1.2, 0.8, 0.6);
  head.translate(-0.12, -0.3, 0);
  const stem = new THREE.BoxGeometry(0.07, 0.8, 0.07);
  stem.translate(0.12, 0.05, 0);
  const flag = new THREE.BoxGeometry(0.28, 0.08, 0.07);
  flag.translate(0.22, 0.42, 0);
  flag.rotateZ(-0.6);
  const geos = [head, stem, flag];
  // simple merge (no shared attributes needed)
  const merged = mergeGeometries(geos);
  for (const g of geos) g.dispose();
  return merged;
}

function mergeGeometries(geos: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const positions: number[] = [];
  const normals: number[] = [];
  const indices: number[] = [];
  let offset = 0;
  for (const g of geos) {
    const ng = g.index ? g.toNonIndexed() : g;
    const p = ng.getAttribute('position');
    const n = ng.getAttribute('normal');
    for (let i = 0; i < p.count; i++) {
      positions.push(p.getX(i), p.getY(i), p.getZ(i));
      normals.push(n.getX(i), n.getY(i), n.getZ(i));
      indices.push(offset++);
    }
    if (ng !== g) ng.dispose();
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  out.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  out.setIndex(indices);
  return out;
}

/**
 * Full-screen Three.js effects layer. The render loop runs only while
 * something is alive; the canvas is cleared and the loop stopped otherwise.
 * Coordinates are overlay CSS pixels: scene x = px, scene y = -px.
 */
export class Effects3D {
  private renderer: THREE.WebGLRenderer | null = null;
  private scene = new THREE.Scene();
  private camera = new THREE.OrthographicCamera(0, 1, 0, -1, -2000, 2000);
  private inst = new Map<InstKind, THREE.InstancedMesh>();
  private particles: Particle[] = [];
  private stickers: Sticker[] = [];
  private ball: Ball | null = null;
  private timers: Timer[] = [];
  private shakeUntil = 0;
  private shakeAmp = 0;
  private transform: { start: number; ms: number; fn: (t: number) => PetTransform } | null = null;
  private raf: number | null = null;
  private lastFrame = 0;
  private alive = false;
  private width = 0;
  private height = 0;
  private dummy = new THREE.Object3D();
  private color = new THREE.Color();
  private miniCount = 0;
  /** max simultaneous particles (reduced motion caps this at 3) */
  particleCap = Infinity;

  onAliveChange: ((alive: boolean) => void) | null = null;
  onFrame: ((petTransform: PetTransform | null, shake: { x: number; y: number } | null) => void) | null = null;
  onSfx: ((id: string) => void) | null = null;
  petCenter = { x: 0, y: 0, feetY: 0, facing: 1 as 1 | -1, width: 64, height: 64, mode: 'idle' };
  /** the layer's size in CSS px: the display, not the (pet-sized) window */
  viewSize: () => { width: number; height: number } = () => ({ width: window.innerWidth, height: window.innerHeight });

  constructor(
    private canvas: HTMLCanvasElement,
    private readonly stickerRoot: HTMLElement,
    private readonly makeMini: () => PetRig | null,
    private antialias: boolean,
  ) {
    this.scene.add(new THREE.HemisphereLight(0xffffff, 0x667788, 0.9));
    const key = new THREE.DirectionalLight(0xfff2dd, 1.4);
    key.position.set(200, 400, 600);
    this.scene.add(key);
    const rim = new THREE.DirectionalLight(0xa9c8ff, 0.8);
    rim.position.set(-300, 200, -300);
    this.scene.add(rim);
    this.resize();
    window.addEventListener('resize', () => this.resize());
    this.canvas.style.display = 'none'; // no layer for the compositor until an effect needs it
  }

  /** A full-screen particle layer reads fine at 1-1.25x; dpr 2 made it a 2940x1912 target (perf/REPORT.md fix 4). */
  static readonly MAX_DPR = 1.25;
  /** The GL context (and its full-screen buffers) is dropped this long after the last effect, recreated on demand. */
  static readonly RELEASE_MS = 10_000;
  private releaseTimer: number | null = null;

  private static dpr(): number {
    return Math.min(Effects3D.MAX_DPR, window.devicePixelRatio || 1);
  }

  get hasRenderer(): boolean {
    return this.renderer !== null;
  }

  /**
   * Free the GL context: dispose the instanced meshes and the renderer, lose the context and swap in a fresh <canvas>
   * (a lost context cannot be recreated on the same element). ensureRenderer() builds everything again.
   */
  releaseRenderer(): void {
    if (this.releaseTimer !== null) clearTimeout(this.releaseTimer);
    this.releaseTimer = null;
    if (!this.renderer || this.alive) return;
    for (const m of this.inst.values()) {
      this.scene.remove(m);
      m.geometry.dispose();
      (Array.isArray(m.material) ? m.material : [m.material]).forEach((x) => x.dispose());
      m.dispose();
    }
    this.inst.clear();
    this.renderer.dispose();
    this.renderer.forceContextLoss();
    this.renderer = null;
    const fresh = this.canvas.cloneNode(false) as HTMLCanvasElement;
    fresh.style.display = 'none';
    this.canvas.replaceWith(fresh);
    this.canvas = fresh;
  }

  private ensureRenderer(): THREE.WebGLRenderer {
    if (this.renderer) return this.renderer;
    const r = new THREE.WebGLRenderer({ canvas: this.canvas, alpha: true, antialias: this.antialias, premultipliedAlpha: true, powerPreference: 'low-power' });
    r.setClearColor(0x000000, 0);
    r.setClearAlpha(0);
    r.outputColorSpace = THREE.SRGBColorSpace;
    r.setPixelRatio(Effects3D.dpr());
    r.setSize(this.width, this.height, true);
    this.renderer = r;
    this.buildInstances();
    return r;
  }

  private buildInstances(): void {
    const mk = (kind: InstKind, geo: THREE.BufferGeometry, mat: THREE.Material) => {
      const m = new THREE.InstancedMesh(geo, mat, INST_CAP[kind]);
      m.count = 0;
      m.frustumCulled = false;
      m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      this.scene.add(m);
      this.inst.set(kind, m);
    };
    const extrude = { depth: 0.25, bevelEnabled: true, bevelThickness: 0.06, bevelSize: 0.05, bevelSegments: 2 };
    mk('heart', new THREE.ExtrudeGeometry(heartShape(), extrude), new THREE.MeshStandardMaterial({ roughness: 0.4, color: 0xffffff }));
    mk('confetti', new THREE.BoxGeometry(1, 0.55, 0.1), new THREE.MeshStandardMaterial({ roughness: 0.5, side: THREE.DoubleSide, color: 0xffffff }));
    mk('spark', new THREE.SphereGeometry(0.5, 8, 6), new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false }));
    mk('flame', new THREE.SphereGeometry(0.5, 8, 6), new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.85, toneMapped: false }));
    mk('puff', new THREE.SphereGeometry(0.5, 8, 6), new THREE.MeshStandardMaterial({ color: 0xffffff, transparent: true, opacity: 0.7, roughness: 1 }));
    mk('star', new THREE.ExtrudeGeometry(starShape(), extrude), new THREE.MeshStandardMaterial({ roughness: 0.35, color: 0xffffff }));
    mk('note', noteGeometry(), new THREE.MeshStandardMaterial({ roughness: 0.45, color: 0xffffff }));
  }

  resize(): void {
    const v = this.viewSize();
    this.width = v.width;
    this.height = v.height;
    this.renderer?.setPixelRatio(Effects3D.dpr()); // display scale can change (review L18)
    this.camera.left = 0;
    this.camera.right = this.width;
    this.camera.top = 0;
    this.camera.bottom = -this.height;
    this.camera.position.z = 1000;
    this.camera.updateProjectionMatrix();
    this.renderer?.setSize(this.width, this.height, true);
  }

  get isAlive(): boolean {
    return this.alive;
  }

  // ---------- TrickContext capabilities ----------

  /** Cap live particles (BEHAVIOUR_SPEC §7.3: 3 under reduced motion). */
  setParticleCap(n: number): void {
    this.particleCap = n;
  }

  spawn(p: ParticleSpec): void {
    if (this.particles.length >= this.particleCap) return;
    const part: Particle = { ...p, age: -(p.delayMs ?? 0), rot: p.rotation ?? 0, rotX: Math.random() * Math.PI * 2, started: false };
    // THREE.Color ignores (and warns about) an rgba() alpha on every frame; particles fade by life instead
    if (part.color?.startsWith('rgba')) part.color = rgbaToRgb(part.color);
    if (p.kind === 'sprite') {
      if (this.miniCount >= 14) return;
      const rig = this.makeMini();
      if (!rig) return;
      part.rig = rig;
      part.holder = wrapMini(rig);
      this.scene.add(part.holder);
      this.miniCount++;
    }
    this.particles.push(part);
    this.dirty = true;
    this.wake();
  }

  sticker(s: StickerSpec): void {
    const el = document.createElement('div');
    el.className = 'sticker';
    el.textContent = s.text;
    el.style.left = `${s.x}px`;
    el.style.top = `${s.y}px`;
    el.style.fontSize = `${s.size}px`;
    el.style.transform = `translate(-50%, -50%) rotate(${s.rotation ?? 0}rad)`;
    this.stickerRoot.appendChild(el);
    requestAnimationFrame(() => el.classList.add('show'));
    this.stickers.push({ ...s, el, age: 0, dead: false });
    this.wake();
  }

  throwBall(b: BallSpec, onLand: (x: number) => void): void {
    this.ensureRenderer();
    if (this.ball) this.removeBall();
    const g = new THREE.Group();
    const disposables: { dispose(): void }[] = [];
    if (b.kind === 'treat') {
      // a small puck lying face-on to the camera with the emoji printed on both faces
      const r = b.radius;
      const face = emojiTexture(b.emoji ?? '🍪');
      const back = face.clone();
      back.wrapS = THREE.RepeatWrapping;
      back.repeat.x = -1;
      back.offset.x = 1;
      back.needsUpdate = true;
      const side = new THREE.MeshStandardMaterial({ color: b.color, roughness: 0.6 });
      const top = new THREE.MeshStandardMaterial({ color: 0xffffff, map: face, transparent: true, roughness: 0.5 });
      const bottom = new THREE.MeshStandardMaterial({ color: 0xffffff, map: back, transparent: true, roughness: 0.5 });
      const puckBase = new THREE.Mesh(new THREE.CylinderGeometry(r, r, r * 0.45, 28), [side, new THREE.MeshStandardMaterial({ color: b.color, roughness: 0.6 }), new THREE.MeshStandardMaterial({ color: b.color, roughness: 0.6 })]);
      puckBase.rotation.x = Math.PI / 2;
      // emoji faces as thin discs just above each cap (so the tinted puck shows around the glyph)
      const puck = new THREE.Mesh(new THREE.CylinderGeometry(r * 0.92, r * 0.92, r * 0.47, 28), [new THREE.MeshStandardMaterial({ color: b.color, roughness: 0.6, transparent: true, opacity: 0 }), top, bottom]);
      puck.rotation.x = Math.PI / 2;
      g.add(puckBase, puck);
      disposables.push(face, back, side, top, bottom, puckBase.geometry, puck.geometry);
      for (const m of puckBase.material as THREE.Material[]) disposables.push(m);
      disposables.push((puck.material as THREE.Material[])[0]); // the invisible side band (review M12)
    } else {
      const sphere = new THREE.Mesh(new THREE.SphereGeometry(b.radius, 18, 14), new THREE.MeshStandardMaterial({ color: b.color, roughness: 0.4 }));
      const stripe = new THREE.Mesh(new THREE.TorusGeometry(b.radius * 0.98, b.radius * 0.1, 6, 24), new THREE.MeshStandardMaterial({ color: 0x2b2b2b, roughness: 0.6 }));
      stripe.rotation.y = Math.PI / 2;
      g.add(sphere, stripe);
      disposables.push(sphere.geometry, sphere.material as THREE.Material, stripe.geometry, stripe.material as THREE.Material);
    }
    this.scene.add(g);
    this.ball = { ...b, mesh: g, landed: false, reported: false, carried: false, age: 0, fadeAge: null, onLand, rot: 0, bounces: 0, consume: null, disposables };
    this.wake();
  }

  /** Is a ball / treat on screen right now (and not already being removed)? */
  get hasBall(): boolean {
    return this.ball !== null && this.ball.consume === null;
  }

  /**
   * Remove the current treat (or ball) with an animation:
   * eat = shrink in three pulses with crumbs, absorb = shrink and slide into the pet then pop,
   * push = slide sideways off-screen with a tumble, bury = sink under the floor in a puff of dust.
   * Returns false when there is nothing to consume.
   */
  consumeBall(mode: ConsumeMode): boolean {
    const b = this.ball;
    if (!b || b.consume) return false;
    const pet = this.petCenter;
    const dir: 1 | -1 = b.x >= pet.x ? 1 : -1;
    b.consume = { mode, age: 0, fromX: b.x, fromY: b.y, dir, pulses: 0 };
    b.carried = false;
    b.vx = 0;
    b.vy = 0;
    if (mode === 'eat') this.crumbs(b, 8);
    if (mode === 'bury') this.dust(b, 10);
    if (mode === 'push') this.onSfx?.('boing');
    if (mode === 'absorb') this.onSfx?.('pop');
    this.wake();
    return true;
  }

  private removeBall(): void {
    const b = this.ball;
    if (!b) return;
    this.scene.remove(b.mesh);
    for (const d of b.disposables) d.dispose();
    this.ball = null;
  }

  private crumbs(b: Ball, n: number): void {
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2;
      const sp = 60 + Math.random() * 120;
      this.spawn({
        kind: 'confetti',
        x: b.x + (Math.random() - 0.5) * b.radius,
        y: b.y - b.radius * 0.3,
        vx: Math.cos(a) * sp,
        vy: -Math.abs(Math.sin(a)) * sp - 80,
        gravity: 900,
        ttlMs: 700 + Math.random() * 400,
        size: Math.max(2, b.radius * (0.18 + Math.random() * 0.2)),
        color: b.color,
        spin: 6 + Math.random() * 6,
        floorY: b.floorY,
        bounce: 0.3,
      });
    }
  }

  private dust(b: Ball, n: number): void {
    for (let i = 0; i < n; i++) {
      const a = Math.PI + Math.random() * Math.PI; // upward half
      const sp = 40 + Math.random() * 90;
      this.spawn({
        kind: 'puff',
        x: b.x + (Math.random() - 0.5) * b.radius * 2,
        y: b.floorY - 2,
        vx: Math.cos(a) * sp,
        vy: Math.sin(a) * sp * 0.6,
        drag: 2.5,
        ttlMs: 500 + Math.random() * 400,
        size: b.radius * (0.5 + Math.random() * 0.5),
        color: '#c9b79c',
      });
    }
  }

  shake(ms: number, amplitude: number): void {
    this.shakeUntil = performance.now() + ms;
    this.shakeAmp = amplitude;
    this.wake();
  }

  petTransform(ms: number, fn: (t: number) => PetTransform): void {
    this.transform = { start: performance.now(), ms, fn };
    this.wake();
  }

  after(ms: number, fn: () => void): void {
    this.timers.push({ at: performance.now() + ms, fn });
    this.wake();
  }

  clear(): void {
    for (const p of this.particles) {
      if (!p.rig) continue;
      this.scene.remove(p.holder ?? p.rig.root);
      p.rig.dispose(); // pet-rain copies own their geometry / materials (review M12)
    }
    this.miniCount = 0;
    this.particles = [];
    for (const s of this.stickers) s.el.remove();
    this.stickers = [];
    this.removeBall();
    this.timers = [];
    this.transform = null;
    this.shakeUntil = 0;
    this.onFrame?.(null, null);
    if (this.renderer) this.renderer.clear();
    this.syncLayer();
  }

  // ---------- interaction ----------

  interactiveRects(): Rect[] {
    const rects: Rect[] = [];
    for (const s of this.stickers) if (!s.dead) rects.push({ x: s.x - s.size / 2, y: s.y - s.size / 2, width: s.size, height: s.size });
    const b = this.ball;
    if (b && !b.carried && b.fadeAge === null && !b.consume) rects.push({ x: b.x - b.radius * 2, y: b.y - b.radius * 2, width: b.radius * 4, height: b.radius * 4 });
    return rects;
  }

  hitObject(x: number, y: number): InteractiveHit | null {
    const b = this.ball;
    if (b && !b.carried && b.fadeAge === null && !b.consume && Math.hypot(x - b.x, y - b.y) <= b.radius * 2) return { kind: 'ball', ref: b };
    for (let i = this.stickers.length - 1; i >= 0; i--) {
      const s = this.stickers[i];
      if (!s.dead && Math.abs(x - s.x) <= s.size / 2 && Math.abs(y - s.y) <= s.size / 2) return { kind: 'sticker', ref: s };
    }
    return null;
  }

  click(hit: InteractiveHit): void {
    if (hit.kind === 'sticker') {
      hit.ref.dead = true;
      hit.ref.el.remove();
      this.onSfx?.('pop');
      for (let i = 0; i < 8; i++) {
        this.spawn({ kind: 'star', x: hit.ref.x, y: hit.ref.y, vx: Math.cos((i / 8) * Math.PI * 2) * 120, vy: Math.sin((i / 8) * Math.PI * 2) * 120, ttlMs: 450, size: 7, color: '#ffd166', spin: 8 });
      }
    } else {
      const b = hit.ref;
      const dir = this.petCenter.x < b.x ? 1 : -1;
      b.vx = dir * (260 + Math.random() * 200);
      b.vy = -(360 + Math.random() * 180);
      b.landed = false;
      this.onSfx?.('boing');
      this.wake();
    }
  }

  // ---------- loop ----------

  private wake(): void {
    if (this.releaseTimer !== null) clearTimeout(this.releaseTimer);
    this.releaseTimer = null;
    this.syncLayer();
    if (this.raf !== null) return;
    // no GL context yet: a trick that only moves the pet (backflip, spin) never needs the full-screen canvas
    this.lastFrame = performance.now();
    this.setAlive(true);
    this.raf = requestAnimationFrame((t) => this.frame(t));
  }

  /**
   * Something is on the full-screen layer (particles, stickers, the ball, a screen shake): the overlay window must
   * cover the whole display. A pet transform alone (backflip, spin) does not need it: the pet-sized window follows.
   */
  get needsLayer(): boolean {
    return this.particles.length > 0 || this.stickers.length > 0 || this.ball !== null || performance.now() < this.shakeUntil;
  }

  onLayerChange: ((on: boolean) => void) | null = null;
  private layer = false;
  private syncLayer(): void {
    const v = this.needsLayer;
    if (v === this.layer) return;
    this.layer = v;
    this.onLayerChange?.(v);
  }

  private setAlive(v: boolean): void {
    if (this.alive === v) return;
    this.alive = v;
    // the display-sized canvas is only a compositor layer while something can be on it
    this.canvas.style.display = v ? '' : 'none';
    if (!v && this.renderer) {
      if (this.releaseTimer !== null) clearTimeout(this.releaseTimer);
      this.releaseTimer = window.setTimeout(() => this.releaseRenderer(), Effects3D.RELEASE_MS);
    }
    this.onAliveChange?.(v);
  }

  private hasWork(now: number): boolean {
    return this.particles.length > 0 || this.stickers.length > 0 || this.ball !== null || this.timers.length > 0 || this.transform !== null || now < this.shakeUntil;
  }

  /** something was added or removed since the last draw */
  private dirty = true;
  private lastDrawAt = 0;
  /** the GPU canvas is redrawn at most this often; DOM stickers and timers never need it (review M14) */
  static readonly DRAW_MIN_GAP_MS = 30;

  /**
   * Does the WebGL picture change this frame? Not while every particle rests before its fade, the ball sits still
   * and nothing is spinning: a treat left on the floor used to cost a full-screen render per refresh (review M14).
   */
  private needsDraw(now: number): boolean {
    if (this.dirty || this.transform !== null || now < this.shakeUntil) return true;
    const b = this.ball;
    if (b && (!b.landed || b.carried || b.consume !== null || b.fadeAge !== null)) return true;
    for (const p of this.particles) {
      if (p.age < 0) continue;
      if (!p.landed || p.rig || (p.fade !== false && p.age >= p.ttlMs * 0.7)) return true;
    }
    return false;
  }

  private frame(now: number): void {
    this.raf = null;
    const dtMs = Math.min(50, now - this.lastFrame);
    this.lastFrame = now;
    const dt = dtMs / 1000;

    if (this.timers.length) {
      const due = this.timers.filter((t) => t.at <= now);
      this.timers = this.timers.filter((t) => t.at > now);
      for (const t of due) t.fn();
    }
    this.updateParticles(dt, dtMs);
    this.updateStickers(dtMs);
    this.updateBall(dt, dtMs);

    let pt: PetTransform | null = null;
    if (this.transform) {
      const t = Math.min(1, (now - this.transform.start) / this.transform.ms);
      pt = this.transform.fn(t);
      if (t >= 1) {
        this.transform = null;
        pt = null;
      }
    }
    let shake: { x: number; y: number } | null = null;
    if (now < this.shakeUntil) {
      const k = (this.shakeUntil - now) / 650;
      shake = { x: (Math.random() * 2 - 1) * this.shakeAmp * k, y: (Math.random() * 2 - 1) * this.shakeAmp * k };
    }
    this.onFrame?.(pt, shake);
    this.syncLayer();

    if (this.needsDraw(now) && now - this.lastDrawAt >= Effects3D.DRAW_MIN_GAP_MS) {
      this.draw();
      this.lastDrawAt = now;
      this.dirty = false;
    }

    if (this.hasWork(now)) {
      this.raf = requestAnimationFrame((t) => this.frame(t));
    } else {
      this.renderer?.clear();
      this.onFrame?.(null, null);
      this.syncLayer();
      this.setAlive(false);
    }
  }

  private updateParticles(dt: number, dtMs: number): void {
    const keep: Particle[] = [];
    for (const p of this.particles) {
      p.age += dtMs;
      if (p.age < 0) {
        keep.push(p);
        continue;
      }
      if (p.age >= p.ttlMs) {
        if (p.rig) {
          this.scene.remove(p.holder ?? p.rig.root);
          p.rig.dispose();
          this.miniCount--;
        }
        continue;
      }
      if (p.gravity) p.vy += p.gravity * dt;
      if (p.drag) {
        const f = Math.max(0, 1 - p.drag * dt);
        p.vx *= f;
        p.vy *= f;
      }
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      if (p.spin) {
        p.rot += p.spin * dt;
        p.rotX += p.spin * 0.7 * dt;
      }
      if (p.floorY !== undefined) {
        const bottom = p.kind === 'sprite' ? p.y + p.size / 2 : p.y;
        if (bottom > p.floorY && p.vy > 0) {
          p.y -= bottom - p.floorY;
          p.vy = -p.vy * (p.bounce ?? 0.4);
          p.vx *= 0.8;
          if (p.spin) p.spin *= 0.6;
          if (Math.abs(p.vy) < 30) {
            p.vy = 0;
            p.landed = true;
          }
        }
      }
      if (p.y > this.height + 100 || p.x < -200 || p.x > this.width + 200) {
        if (p.rig) {
          this.scene.remove(p.holder ?? p.rig.root);
          p.rig.dispose();
          this.miniCount--;
        }
        continue;
      }
      keep.push(p);
    }
    if (keep.length !== this.particles.length) this.dirty = true;
    this.particles = keep;
  }

  private updateStickers(dtMs: number): void {
    for (const s of this.stickers) {
      s.age += dtMs;
      const fadeOut = Math.min(1, Math.max(0, (s.ttlMs - s.age) / 1200));
      s.el.style.opacity = String(fadeOut);
      if (s.age >= s.ttlMs) {
        s.dead = true;
        s.el.remove();
      }
    }
    this.stickers = this.stickers.filter((s) => !s.dead);
  }

  private updateBall(dt: number, dtMs: number): void {
    const b = this.ball;
    if (!b) return;
    b.age += dtMs;
    const pet = this.petCenter;
    const treat = b.kind === 'treat';
    if (b.consume) {
      if (this.updateConsume(b, dt, dtMs)) this.removeBall();
      return;
    }
    if (b.fadeAge !== null) {
      b.fadeAge += dtMs;
      const k = Math.max(0, 1 - b.fadeAge / 1200);
      b.mesh.scale.setScalar(Math.max(0.01, k));
      if (b.fadeAge > 1200) this.removeBall();
      return;
    }
    if (treat && !b.landed) {
      // dropped from above: gravity, one bounce, then it rests on floorY
      b.vy += 1500 * dt;
      b.x += b.vx * dt;
      b.y += b.vy * dt;
      b.rot += 2.5 * dt * (b.bounces === 0 ? 1 : 0.4);
      const floor = b.floorY - b.radius * 0.5;
      if (b.y >= floor) {
        b.y = floor;
        if (b.bounces === 0 && Math.abs(b.vy) > 60) {
          b.vy = -b.vy * 0.42;
          b.bounces = 1;
          this.onSfx?.('thud');
        } else {
          b.vy = 0;
          b.vx = 0;
          b.landed = true;
          b.rot = 0;
          if (!b.reported) {
            b.reported = true;
            b.onLand(b.x);
          }
        }
      }
      b.x = Math.max(b.radius, Math.min(this.width - b.radius, b.x));
      b.mesh.position.set(b.x, -b.y, 50);
      b.mesh.rotation.z = -b.rot;
      return;
    }
    if (treat && b.landed) {
      // never carried; a kick (click) re-launches it through the regular ball physics below
      if (b.vx === 0 && b.vy === 0) {
        b.mesh.position.set(b.x, -b.y, 50);
        b.mesh.rotation.z = 0;
        if (b.age > 30000) b.fadeAge = 0;
        return;
      }
    }
    if (b.carried) {
      b.x = pet.x + pet.facing * pet.width * 0.42;
      b.y = pet.feetY - pet.height * 0.35;
      if (pet.mode !== 'trick') {
        b.carried = false;
        b.y = b.floorY - b.radius;
        b.vx = 0;
        b.vy = 0;
        b.fadeAge = 0;
      }
    } else {
      b.vy += 1500 * dt;
      b.x += b.vx * dt;
      b.y += b.vy * dt;
      b.rot += (b.vx / b.radius) * dt;
      const floor = b.floorY - b.radius;
      if (b.y >= floor) {
        b.y = floor;
        if (Math.abs(b.vy) > 60) {
          b.vy = -b.vy * 0.55;
          this.onSfx?.('thud');
        } else b.vy = 0;
        b.vx *= 1 - 2.5 * dt;
      }
      if (b.x < b.radius) {
        b.x = b.radius;
        b.vx = Math.abs(b.vx) * 0.6;
      }
      if (b.x > this.width - b.radius) {
        b.x = this.width - b.radius;
        b.vx = -Math.abs(b.vx) * 0.6;
      }
      const resting = b.y >= floor - 0.5 && Math.abs(b.vy) < 1 && Math.abs(b.vx) < 8;
      if (resting && !b.landed) {
        b.landed = true;
        b.vx = 0;
        if (!b.reported) {
          b.reported = true;
          b.onLand(b.x);
        }
      }
      if (!treat && b.landed && pet.mode === 'trick' && Math.abs(pet.x - b.x) < pet.width * 0.5 && Math.abs(pet.feetY - b.floorY) < 40) b.carried = true;
      if (!treat && b.age > 14000) b.fadeAge = 0;
    }
    b.mesh.position.set(b.x, -b.y, 50);
    b.mesh.rotation.z = -b.rot;
  }

  /** Advance a treat removal animation; returns true when it is finished. */
  private updateConsume(b: Ball, dt: number, dtMs: number): boolean {
    const c = b.consume!;
    c.age += dtMs;
    const total = CONSUME_MS[c.mode];
    const k = Math.min(1, c.age / total);
    const pet = this.petCenter;
    switch (c.mode) {
      case 'eat': {
        // three pulses while shrinking; a crumb burst on each pulse
        const pulse = Math.sin(k * Math.PI * 3);
        const s = Math.max(0.01, (1 - k) * (1 + 0.18 * Math.abs(pulse)));
        b.mesh.scale.setScalar(s);
        b.mesh.position.set(b.x, -(b.y - (1 - s) * b.radius * 0.3), 50);
        b.mesh.rotation.z = pulse * 0.25;
        const stage = Math.floor(k * 3);
        if (stage > c.pulses && stage < 3) {
          c.pulses = stage;
          this.crumbs(b, 5);
          this.onSfx?.('boop');
        }
        return k >= 1;
      }
      case 'absorb': {
        // shrink to 0.6 and slide into the pet, then pop
        const slide = Math.min(1, k / 0.7);
        const e = 1 - Math.pow(1 - slide, 3);
        const tx = pet.x;
        const ty = pet.feetY - pet.height * 0.4;
        b.x = c.fromX + (tx - c.fromX) * e;
        b.y = c.fromY + (ty - c.fromY) * e;
        let s = 1 - 0.4 * e;
        if (k > 0.7) {
          const pop = (k - 0.7) / 0.3;
          s = 0.6 * (1 + 0.5 * Math.sin(pop * Math.PI)) * (1 - pop);
          if (c.pulses === 0) {
            c.pulses = 1;
            for (let i = 0; i < 6; i++) {
              const a = (i / 6) * Math.PI * 2;
              this.spawn({ kind: 'puff', x: b.x, y: b.y, vx: Math.cos(a) * 90, vy: Math.sin(a) * 90, drag: 3, ttlMs: 420, size: b.radius * 0.5, color: b.color });
            }
          }
        }
        b.mesh.scale.setScalar(Math.max(0.01, s));
        b.mesh.position.set(b.x, -b.y, 50);
        b.mesh.rotation.z = -e * 1.5;
        return k >= 1;
      }
      case 'push': {
        // slides sideways with a little tumble until it leaves the screen
        const speed = 520 + 300 * k;
        b.x += c.dir * speed * dt;
        b.y = c.fromY - Math.abs(Math.sin(k * Math.PI * 2)) * b.radius * 0.8;
        b.rot += c.dir * 9 * dt;
        b.mesh.position.set(b.x, -b.y, 50);
        b.mesh.rotation.z = -b.rot;
        const off = b.x < -b.radius * 2 || b.x > this.width + b.radius * 2;
        return off || c.age > 2500;
      }
      case 'bury': {
        // sinks below the floor while dust puffs
        const e = k * k;
        b.y = c.fromY + (b.floorY + b.radius * 2.2 - c.fromY) * e;
        b.mesh.position.set(b.x, -b.y, 50);
        b.mesh.rotation.z = Math.sin(k * Math.PI * 4) * 0.15;
        const stage = Math.floor(k * 3);
        if (stage > c.pulses && stage < 3) {
          c.pulses = stage;
          this.dust(b, 6);
        }
        // hide the part that is under the floor: scale the mesh down vertically as it sinks
        const visible = Math.max(0.02, 1 - Math.max(0, (b.y + b.radius - b.floorY) / (b.radius * 2)));
        b.mesh.scale.set(1, visible, 1);
        return k >= 1;
      }
    }
  }

  // ---------- drawing ----------

  private draw(): void {
    if (!this.renderer && !this.particles.length && !this.ball) return; // nothing on the GL layer yet
    const r = this.ensureRenderer();
    const counts = new Map<InstKind, number>();
    for (const m of this.inst.values()) m.count = 0;
    for (const p of this.particles) {
      if (p.age < 0) continue;
      const life = p.age / p.ttlMs;
      const fade = p.fade === false ? 1 : life < 0.7 ? 1 : 1 - (life - 0.7) / 0.3;
      const wobble = p.wobble ? Math.sin(p.age / 180) * p.wobble : 0;
      if (p.kind === 'sprite') {
        const rig = p.rig;
        if (!rig || !p.holder) continue;
        placeMini(p.holder, rig, p, wobble, fade);
        rig.update(
          { ...idlePose(), anim: p.landed ? 'happy' : 'fall', facing: p.vx >= 0 ? 1 : -1, t: p.age / 1000, time: performance.now() / 1000 },
          1 / 60,
        );
        continue;
      }
      const kind = (p.kind === 'emoji' ? 'star' : p.kind) as InstKind;
      const mesh = this.inst.get(kind);
      if (!mesh) continue;
      const i = counts.get(kind) ?? 0;
      if (i >= INST_CAP[kind]) continue;
      counts.set(kind, i + 1);
      const size = p.size * Math.max(0.05, fade);
      this.dummy.position.set(p.x + wobble, -p.y, kind === 'spark' || kind === 'flame' ? 30 : 10);
      this.dummy.rotation.set(kind === 'confetti' ? p.rotX : 0, kind === 'confetti' || kind === 'star' ? p.rot * 0.5 : 0, kind === 'heart' || kind === 'note' ? Math.sin(p.age / 250) * 0.25 : p.rot);
      this.dummy.scale.setScalar(kind === 'spark' || kind === 'flame' ? size * 1.6 : kind === 'puff' ? size * 2 : size);
      this.dummy.updateMatrix();
      mesh.setMatrixAt(i, this.dummy.matrix);
      this.color.set(p.color ?? '#ffffff');
      mesh.setColorAt(i, this.color);
      mesh.count = i + 1;
    }
    for (const m of this.inst.values()) {
      m.instanceMatrix.needsUpdate = true;
      if (m.instanceColor) m.instanceColor.needsUpdate = true;
    }
    r.render(this.scene, this.camera);
  }
}
