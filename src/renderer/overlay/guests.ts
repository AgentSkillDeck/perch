/**
 * Guest pets in the "Perch for OBS" window (docs/STREAMING.md, src/shared/stream/guests.ts): a viewer typed `!perch`
 * and their small pet stands on the window's floor for a minute with their name over its head.
 *
 * Only the stream window builds this layer (main.ts creates it when the init says `stream`), so a guest can never
 * be on the desktop, and never between the pointer and the streamer's own pets.
 *
 * Cost (perf/REPORT.md "Platform floor": what costs is presenting a frame):
 * - one canvas and one WebGL context for every guest, created with the first guest and freed with the last;
 * - frames are drawn only while a guest arrives or leaves (about 1.5 s and 1 s), at 30 fps (20 under power saving);
 * - a guest standing there draws nothing. Every few seconds ONE guest blinks: two keyframes, as the lead pet does.
 *
 * Names are untrusted text: sanitised again here (sanitizeGuestsMessage) and only ever set with `textContent`.
 */
import * as THREE from 'three';
import { GUEST_MAX_ON_SCREEN, GUEST_SIZE_PX, guestColour, guestSlotX, pickGuestSlot, sanitizeGuestsMessage, type GuestView } from '../../shared/stream/guests.js';
import { STREAM_FLOOR_MARGIN } from '../../shared/stream/view.js';
import { dress, undress } from './accessories.js';
import { fitHeightFor } from './pets/fit.js';
import { getRig, idlePose, type PetPose, type PetRig } from './pets/index.js';
import { substeps } from './pets/rig-utils.js';
import { FIT_SHARE, LOOK_AT } from './pets/stage.js';
import { microKeyframes } from './render-tiers.js';

const NO_MICRO: string[] = [];

export interface GuestEnv {
  /** the element guests are added to (the overlay's stage) and the element they sit behind (the streamer's pet) */
  stage: HTMLElement;
  before: HTMLElement | null;
  /** the window's size, CSS px */
  view(): { width: number; height: number };
  /** the height of the streamer's pet's box, CSS px (0 = not known yet): guests stand on the line its feet are on */
  leadBoxHeight(): number;
  /** the window is on chroma green (not transparent): guests avoid green colours, which the key would cut out */
  onGreen(): boolean;
  /** power saving or the Low quality setting: fewer frames */
  low(): boolean;
  reducedMotion(): boolean;
}

/** How a guest arrives and leaves, ms. Kept short: these are the only stretches that draw frames. */
export const GUEST_DROP_MS = 480;
export const GUEST_CHEER_MS = 560;
export const GUEST_SETTLE_MS = 700;
export const GUEST_WAVE_MS = 600;
export const GUEST_POP_MS = 380;
/** Labels of neighbouring guests sit on two rows this far apart; the lower row is this far over the head (room for a hat). */
export const GUEST_LABEL_ROW_PX = 16;
/** A pet's feet above the bottom of its box, as a share of the box height (pets/stage.ts: the camera frames it so). */
export const FEET_ABOVE_BOX_BOTTOM = 0.5 - LOOK_AT * FIT_SHARE;
/** A blink somewhere among the guests this often (ms, min and spread); twice as rare under power saving. */
export const GUEST_BLINK_EVERY_MS = [5000, 4000] as const;

type Phase = 'drop' | 'cheer' | 'settle' | 'rest' | 'wave' | 'pop';

interface GuestActor {
  view: GuestView;
  slot: number;
  rig: PetRig;
  holder: THREE.Group;
  /** rig units → CSS px */
  scale: number;
  pose: PetPose;
  label: HTMLDivElement | null;
  /** the label's width, CSS px (measured once: the text never changes) */
  labelW: number;
  phase: Phase;
  /** performance.now() when the phase began */
  since: number;
  /** performance.now() of the last rig step (0 = not stepped yet) */
  stepped: number;
  /** blink keyframes still to draw (performance.now() times) */
  keys: number[];
  /** feet height above the floor and the size factor drawn last (px, 0..1) */
  lift: number;
  grow: number;
}

export class GuestLayer {
  private readonly root: HTMLDivElement;
  private canvas: HTMLCanvasElement | null = null;
  private renderer: THREE.WebGLRenderer | null = null;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.OrthographicCamera(0, 1, 0, -1, -2000, 2000);
  private readonly actors = new Map<string, GuestActor>();
  private readonly box = new THREE.Box3();
  private timer: number | null = null;
  private nextBlink = 0;
  private width = 1;
  private height = 1;
  /** frames presented since the layer was made (the perf probe reads it) */
  frames = 0;

  constructor(private readonly env: GuestEnv) {
    this.root = document.createElement('div');
    this.root.id = 'guests';
    this.root.setAttribute('aria-hidden', 'true');
    env.stage.insertBefore(this.root, env.before);
    this.scene.add(new THREE.HemisphereLight(0xffffff, 0x7f8a99, 0.85));
    const key = new THREE.DirectionalLight(0xfff1dc, 1.5);
    key.position.set(1.6, 3.2, 2.6);
    const rim = new THREE.DirectionalLight(0x9ec5ff, 0.9);
    rim.position.set(-2.2, 2, -2.4);
    this.scene.add(key, rim);
    this.resize();
  }

  get count(): number {
    return this.actors.size;
  }

  /** For the capture and perf harness (PERCH_DEBUG=1): who is where, and how many frames were drawn. */
  debug(): unknown {
    return {
      frames: this.frames,
      renderer: !!this.renderer,
      guests: [...this.actors.values()].map((a) => ({ id: a.view.id, pet: a.view.pet, name: a.label?.textContent ?? null, hat: a.view.hat, slot: a.slot, phase: a.phase, x: this.xOf(a), labelHtml: a.label?.innerHTML ?? null })),
    };
  }

  /** The window was resized (or the page re-inited): the same guests, laid out on the new size. */
  resize(): void {
    const v = this.env.view();
    this.width = Math.max(1, Math.round(v.width));
    this.height = Math.max(1, Math.round(v.height));
    this.camera.left = 0;
    this.camera.right = this.width;
    this.camera.top = 0;
    this.camera.bottom = -this.height;
    this.camera.position.z = 1000;
    this.camera.updateProjectionMatrix();
    this.renderer?.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
    this.renderer?.setSize(this.width, this.height, false);
    if (this.actors.size) this.wake(true);
  }

  /** The full list from main. New ids arrive, missing ids leave; `instant` skips the goodbye (paused, re-init). */
  apply(raw: unknown): void {
    const msg = sanitizeGuestsMessage(raw);
    const now = performance.now();
    const wanted = new Set(msg.guests.map((g) => g.id));
    const quick = msg.instant || this.env.reducedMotion();
    for (const a of [...this.actors.values()]) {
      if (wanted.has(a.view.id)) continue;
      if (quick) this.remove(a);
      else if (a.phase !== 'wave' && a.phase !== 'pop') this.setPhase(a, 'wave', now);
    }
    for (const g of msg.guests) {
      if (this.actors.has(g.id)) continue;
      const a = this.add(g);
      if (a) this.setPhase(a, quick ? 'rest' : 'drop', now);
    }
    if (!this.actors.size) {
      this.release();
      return;
    }
    if (!this.nextBlink) this.nextBlink = now + this.blinkGap();
    this.wake(true);
  }

  // ---- actors ----

  private add(view: GuestView): GuestActor | null {
    // a guest on its way out no longer holds a place: main has already let the next viewer in
    const staying = [...this.actors.values()].filter((a) => a.phase !== 'wave' && a.phase !== 'pop');
    if (staying.length >= GUEST_MAX_ON_SCREEN) return null;
    const def = getRig(view.pet);
    if (!def) return null;
    const taken = new Set(staying.map((a) => a.slot));
    const slot = pickGuestSlot(view.seed, taken);
    if (slot < 0) return null;
    const rig = def.create();
    rig.setColor(guestColour(view.pet, view.seed, rig.colors.map((c) => c.id), this.env.onGreen()) ?? def.defaultColor);
    // the size comes from the bare pet: a hat never shrinks it
    const scale = GUEST_SIZE_PX / fitHeightFor(rig, this.box);
    if (view.hat) dress(rig, def.id, { head: view.hat });
    const holder = new THREE.Group();
    holder.add(rig.root);
    this.scene.add(holder);
    let label: HTMLDivElement | null = null;
    if (view.name) {
      label = document.createElement('div');
      label.className = 'guest-name';
      label.textContent = view.name; // text only, never markup
      this.root.appendChild(label);
    }
    const pose = { ...idlePose(), facing: (view.seed & 1 ? 1 : -1) as 1 | -1, time: performance.now() / 1000 };
    const a: GuestActor = { view, slot, rig, holder, scale, pose, label, labelW: label?.offsetWidth ?? 0, phase: 'rest', since: 0, stepped: 0, keys: [], lift: 0, grow: 1 };
    this.actors.set(view.id, a);
    return a;
  }

  private remove(a: GuestActor): void {
    this.actors.delete(a.view.id);
    this.scene.remove(a.holder);
    undress(a.rig);
    a.rig.dispose();
    a.label?.remove();
  }

  private setPhase(a: GuestActor, phase: Phase, now: number): void {
    a.phase = phase;
    a.since = now;
    a.pose.t = 0;
    a.pose.anim = phase === 'drop' ? 'fall' : phase === 'cheer' ? 'happy' : phase === 'wave' ? 'wave' : phase === 'pop' ? 'hop' : 'idle';
    a.label?.classList.toggle('show', phase !== 'drop' && phase !== 'pop');
  }

  private xOf(a: GuestActor): number {
    return guestSlotX(a.slot, this.width);
  }

  /**
   * The y of the ground. The streamer's pet's box rests on the window's floor margin, and its feet are a quarter of
   * the box above that (PetStage's camera framing), so that is where guests stand: on the same line as its feet.
   */
  private floor(): number {
    const box = this.env.leadBoxHeight() || 96;
    return Math.max(GUEST_SIZE_PX + 2 * GUEST_LABEL_ROW_PX + 8, this.height - STREAM_FLOOR_MARGIN - Math.round(box * FEET_ABOVE_BOX_BOTTOM));
  }

  // ---- the loop ----

  private fps(): number {
    return this.env.low() ? 20 : 30;
  }

  private blinkGap(): number {
    const [min, spread] = GUEST_BLINK_EVERY_MS;
    return (min + Math.random() * spread) * (this.env.low() ? 2 : 1);
  }

  private busy(): boolean {
    for (const a of this.actors.values()) if (a.phase !== 'rest') return true;
    return false;
  }

  /** Run the loop now (`urgent`), or leave the pending wake-up alone. */
  private wake(urgent: boolean): void {
    if (this.timer !== null) {
      if (!urgent) return;
      clearTimeout(this.timer);
      this.timer = null;
    }
    this.tick(urgent);
  }

  private tick(force = false): void {
    this.timer = null;
    if (!this.actors.size) {
      this.release();
      return;
    }
    const now = performance.now();
    let draw = force;

    // phases
    for (const a of [...this.actors.values()]) {
      const t = now - a.since;
      if (a.phase === 'drop' && t >= GUEST_DROP_MS) this.setPhase(a, 'cheer', now);
      else if (a.phase === 'cheer' && t >= GUEST_CHEER_MS) this.setPhase(a, 'settle', now);
      else if (a.phase === 'settle' && t >= GUEST_SETTLE_MS) this.setPhase(a, 'rest', now);
      else if (a.phase === 'wave' && t >= GUEST_WAVE_MS) this.setPhase(a, 'pop', now);
      else if (a.phase === 'pop' && t >= GUEST_POP_MS) {
        this.remove(a);
        draw = true;
      }
    }
    if (!this.actors.size) {
      this.present(); // the empty window, once, then the context goes
      this.release();
      return;
    }

    // one blink among the guests at rest, never while anything else is drawing frames anyway
    const busy = this.busy();
    if (!busy && !this.env.reducedMotion() && now >= this.nextBlink) {
      const rest = [...this.actors.values()];
      const a = rest[Math.floor(Math.random() * rest.length)];
      const [peak, end] = microKeyframes('blink', a.view.pet);
      a.pose.micro = ['blink'];
      this.step(a, now);
      a.keys = [now + peak, now + end];
      this.nextBlink = now + this.blinkGap();
    } else if (busy) this.nextBlink = Math.max(this.nextBlink, now + 1500);

    for (const a of this.actors.values()) {
      const key = a.keys.length > 0 && a.keys[0] <= now + 4;
      if (key) a.keys.shift();
      if (a.phase !== 'rest' || key || force) {
        this.step(a, now);
        draw = true;
      }
    }
    if (draw) this.present();

    // next wake-up: the next frame while anyone moves, else the next blink keyframe or the next blink
    let at = this.nextBlink;
    if (this.env.reducedMotion()) at = Infinity;
    for (const a of this.actors.values()) {
      if (a.phase !== 'rest') at = Math.min(at, now + 1000 / this.fps());
      else if (a.keys.length) at = Math.min(at, a.keys[0]);
    }
    if (!Number.isFinite(at)) return;
    this.timer = window.setTimeout(() => this.tick(), Math.max(1, at - performance.now()));
  }

  /**
   * Advance one guest's rig by the real time since its last step and place it for its phase. At rest the pose is
   * still, so a long gap is safe (and a blink's two keyframes land on its real peak and end); while it moves the
   * step is clamped, so a hitch never makes it jump.
   */
  private step(a: GuestActor, now: number): void {
    const gap = a.stepped ? (now - a.stepped) / 1000 : 1 / 30;
    const dt = Math.min(a.phase === 'rest' ? 0.6 : 0.1, gap);
    a.stepped = now;
    const t = (now - a.since) / 1000;
    // as Pet3D.frame does: a long step is split into ~30 Hz substeps so springs and eases integrate as if every
    // frame had run, and a twitch starts on the last one (at the moment of this step)
    const n = substeps(dt);
    const micro = a.pose.micro;
    for (let i = 0; i < n; i++) {
      const back = (dt / n) * (n - 1 - i);
      a.pose.t = t - back;
      a.pose.time = now / 1000 - back;
      a.pose.micro = i === n - 1 ? micro : NO_MICRO;
      a.rig.update(a.pose, dt / n);
    }
    a.pose.micro = [];
    const size = GUEST_SIZE_PX;
    let lift = 0;
    let grow = 1;
    let squash = 1;
    if (a.phase === 'drop') {
      // falls from above the window's top edge, faster and faster
      const k = Math.min(1, (now - a.since) / GUEST_DROP_MS);
      lift = (this.floor() + size) * (1 - k * k);
    } else if (a.phase === 'cheer') {
      // the landing: a quick squash that springs back
      const k = Math.min(1, (now - a.since) / 180);
      squash = 1 - 0.16 * Math.sin(Math.PI * k);
    } else if (a.phase === 'pop') {
      // a little hop up, shrinking away
      const k = Math.min(1, (now - a.since) / GUEST_POP_MS);
      lift = size * 0.9 * k;
      grow = Math.max(0.02, 1 - k * k);
    }
    a.lift = lift;
    a.grow = grow;
    const x = this.xOf(a);
    a.holder.position.set(x, -(this.floor() - lift), 0);
    a.holder.scale.set((a.scale * grow) / Math.sqrt(squash), a.scale * grow * squash, a.scale * grow);
    if (a.label) {
      // over the head, clear of a hat; neighbours' labels sit on alternate rows so long names do not collide,
      // and the label is kept inside the window
      const top = this.floor() - size - GUEST_LABEL_ROW_PX - 4 - (a.slot % 2 ? GUEST_LABEL_ROW_PX : 0);
      const half = a.labelW / 2 + 2;
      const lx = this.width > 2 * half ? Math.min(this.width - half, Math.max(half, x)) : this.width / 2;
      const css = `translate(${Math.round(lx)}px, ${Math.round(Math.max(2, top))}px) translateX(-50%)`;
      if (a.label.dataset.at !== css) {
        a.label.dataset.at = css;
        a.label.style.transform = css;
      }
    }
  }

  private present(): void {
    const r = this.ensureRenderer();
    if (!r) return;
    r.render(this.scene, this.camera);
    this.frames++;
  }

  // ---- the canvas: made for the first guest, freed after the last ----

  private ensureRenderer(): THREE.WebGLRenderer | null {
    if (this.renderer) return this.renderer;
    const canvas = document.createElement('canvas');
    canvas.className = 'guest-canvas';
    try {
      this.renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: !this.env.low(), premultipliedAlpha: true, powerPreference: 'low-power', preserveDrawingBuffer: false });
    } catch {
      return null; // no WebGL right now: the labels still show who is here
    }
    const r = this.renderer;
    r.setClearColor(0x000000, 0);
    r.outputColorSpace = THREE.SRGBColorSpace;
    r.toneMapping = THREE.NoToneMapping;
    r.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
    r.setSize(this.width, this.height, false);
    canvas.addEventListener('webglcontextlost', (e) => {
      e.preventDefault();
      // a lost context cannot be recreated on the same element: drop it, the next frame builds a new one
      if (this.canvas === canvas) this.dropRenderer();
      if (this.actors.size) this.wake(true);
    });
    this.root.insertBefore(canvas, this.root.firstChild);
    this.canvas = canvas;
    return r;
  }

  private dropRenderer(): void {
    this.renderer?.dispose();
    this.renderer = null;
    this.canvas?.remove();
    this.canvas = null;
  }

  /** Nobody left: no timer, no canvas, no GL context. */
  private release(): void {
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
    this.nextBlink = 0;
    if (this.renderer) {
      this.renderer.forceContextLoss();
      this.dropRenderer();
    }
  }
}
