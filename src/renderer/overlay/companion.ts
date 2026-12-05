/**
 * The other pets of the household, drawn in the same overlay as the lead (design/multi-pet/SPEC.md A.1): one
 * display-sized window, one renderer process, every pet in it. Each companion has its own rig on its own canvas, its
 * own speech bubble and its own gestures; it follows the same render tiers as the lead (src/renderer/overlay/
 * render-tiers.ts): 0 frames at rest and asleep, a twitch draws two keyframes, a walk one frame per snapshot.
 *
 * Coalescing: when the lead draws a frame, a companion with a twitch keyframe due within 150 ms draws in the same
 * task (one presented frame, not two), and the reverse. That is what keeps a second pet near +0 at rest.
 */
import type { PetCoat } from '../../shared/coat.js';
import { mouthFrom } from './mouth.js';
import { advanceGait, stepGaitShown, strideFor } from '../../shared/gait.js';
import type { CompanionInfo, PetSnapshot, Rect } from '../../shared/ipc.js';
import { DEFAULT_MICROS, defaultMicroState, dueMicros, type MicroDef, type MicroState } from '../../shared/behaviour/micro.js';
import { defaultRubState, rubStep, type RubState } from '../../shared/behaviour/rub.js';
import { boxZones, defaultStrokeState, endStroke, headZones, sleepsThrough, strokeStep, type StrokeState } from '../../shared/behaviour/touch.js';
import { getSpecies } from '../../shared/species/index.js';
import { capFps, type PowerProfile } from '../../shared/power.js';
import { derivePalette } from '../../shared/pet-palette.js';
import { placeBubble, type BubblePet } from '../../shared/household/bubble-layout.js';
import { FPS, GLANCE_RADIUS_PX, HOVER_MS, type LoopInput, microKeyframes, nextMicroAt, nextWake, planStep, scaleMicros, SETTLE_MS, targetFps as tierFps } from './render-tiers.js';
import { GestureTracker, type GestureCallbacks } from './gestures.js';
import { Pet3D } from './pet3d.js';
import { sameWear, type Wear } from '../../shared/wardrobe.js';
import { zzzPlacement } from './zzz.js';

const ZZZ_AFTER_MS = 90_000;
import { approach } from './pets/rig-utils.js';
import { FloorShadow } from './floor-shadow.js';

/** a twitch keyframe this close to another pet's drawn frame is drawn with it */
export const COALESCE_MS = 30;

export interface CompanionEnv {
  stage: HTMLElement;
  /** display-local ↔ global */
  toLocal(gx: number, gy: number): { x: number; y: number };
  low(): boolean;
  profile(): PowerProfile | undefined;
  reducedMotion(): boolean;
  quality(): 'low' | 'high';
  pointer(): { x: number; y: number };
  /** the lead's box and the lead's bubble (display-local), for bubble placement */
  leadBox(): Rect | null;
  leadBubble(): Rect | null;
  view(): Rect;
  /** a companion drew a frame: the lead may draw a due keyframe with it */
  onDrew(now: number): void;
  log(m: string): void;
}

export class CompanionView {
  info: CompanionInfo;
  snap: PetSnapshot | null = null;
  rect: Rect = { x: 0, y: 0, width: 0, height: 0 };
  visible = false;
  readonly wrap: HTMLDivElement;
  private readonly floorShadow: FloorShadow;
  private canvas: HTMLCanvasElement;
  private readonly zzz: HTMLDivElement;
  readonly bubble: HTMLDivElement;
  private pet3d: Pet3D | null = null;
  private loading: Promise<void> | null = null;
  private micro: MicroState = defaultMicroState();
  private microDefs: MicroDef[] = DEFAULT_MICROS;
  private microFor = '';
  private readonly fired: string[] = [];
  private keyframes: number[] = [];
  private settleUntil = 0;
  private timer: number | null = null;
  private dueAt = 0;
  private lastRender = 0;
  private restFps = false;
  private gait = 0;
  private gaitShown = 0;
  private speed = 0;
  private lastSnapAt = 0;
  private wrapCss = '';
  private wrapApplied = '';
  private bubbleTimer: number | null = null;
  squish = 0;
  squishHeld = false;
  rub: RubState = defaultRubState();
  private rubSent = -1;
  private petLevel = 0;
  /** headpat / belly-rub detector (src/shared/behaviour/touch.ts) */
  private stroke: StrokeState = defaultStrokeState();
  readonly gestures: GestureTracker;
  private grab = { dx: 0, dy: 0 };
  private destroyed = false;

  constructor(
    info: CompanionInfo,
    private readonly env: CompanionEnv,
    send: (g: { type: string; x: number; y: number; vx?: number; vy?: number; value?: number }) => void,
  ) {
    this.info = info;
    this.wrap = document.createElement('div');
    this.wrap.className = 'cwrap';
    this.wrap.hidden = true;
    this.wrap.dataset.petId = info.petId;
    this.canvas = document.createElement('canvas');
    this.canvas.className = 'cpet3d';
    this.zzz = document.createElement('div');
    this.zzz.className = 'czzz';
    this.zzz.hidden = true;
    this.zzz.innerHTML = '<span>z</span><span>z</span><span>z</span>';
    this.wrap.append(this.canvas, this.zzz);
    this.bubble = document.createElement('div');
    this.bubble.className = 'cbubble bubble';
    this.bubble.hidden = true;
    env.stage.append(this.wrap, this.bubble);
    this.floorShadow = new FloorShadow(env.stage);
    const g = (type: string, x: number, y: number, extra: { vx?: number; vy?: number; value?: number } = {}) => {
      const p = this.global(x, y);
      send({ type, x: p.x, y: p.y, ...extra });
    };
    const cb: GestureCallbacks = {
      onPress: (x, y) => {
        this.pet3d?.impulse(0.06);
        g('press', x, y);
        this.schedule(true);
      },
      onTap: (x, y) => g('tap', x, y, { value: 1 }),
      onDoubleTap: (x, y) => g('doubleTap', x, y, { value: 2 }),
      onLongPress: (x, y) => {
        this.squishHeld = true;
        g('squishStart', x, y);
        this.schedule(true);
      },
      onLongPressEnd: (x, y, held) => {
        this.squishHeld = false;
        this.pet3d?.release(this.squish);
        this.squish = 0;
        g('squishEnd', x, y, { value: held });
        g('longPressEnd', x, y, { value: held });
        this.schedule(true);
      },
      onDragStart: (x, y) => {
        this.hideBubble();
        g('dragStart', x + this.grab.dx, y + this.grab.dy);
        g('dragMove', x + this.grab.dx, y + this.grab.dy);
      },
      onDragMove: (x, y) => g('dragMove', x + this.grab.dx, y + this.grab.dy),
      onDragEnd: (x, y, vx, vy) => {
        g('dragEnd', x + this.grab.dx, y + this.grab.dy, { vx, vy });
        this.schedule();
      },
    };
    this.gestures = new GestureTracker(cb);
    this.sendRub = (type, value) => {
      const p = env.pointer();
      g(type, p.x, p.y, value === undefined ? {} : { value });
    };
  }

  private readonly sendRub: (type: 'rub' | 'rubEnd' | 'headpat' | 'bellyRub', value?: number) => void;

  private global(lx: number, ly: number): { x: number; y: number } {
    const o = this.env.toLocal(0, 0);
    return { x: lx - o.x, y: ly - o.y };
  }

  get species(): string {
    const m = this.info.pack.manifest;
    return m.type === 'procedural' ? (m.model ?? 'cat') : m.id;
  }

  get name(): string {
    return this.info.name || getSpecies(this.species)?.defaultName || this.info.pack.manifest.name;
  }

  colour(): string {
    const sp = getSpecies(this.species);
    const c = this.info.color;
    if (c && typeof c === 'object' && 'custom' in c) return derivePalette(this.species, c.custom).base;
    const preset = c ?? sp?.defaultColor;
    return (sp?.colors.find((x) => x.id === preset) ?? sp?.colors[0])?.body ?? '#9a9a9a';
  }

  private wear: Wear = {};
  /** a party hat worn for the length of a birthday trick, over whatever it wears (never saved) */
  private hatUntil = 0;

  /** Birthday or came-home day: a party hat for `ms`, then its own outfit again. */
  partyHat(ms: number): void {
    if (!this.pet3d) return;
    this.hatUntil = performance.now() + ms;
    this.pet3d.setWear({ ...this.wear, head: 'party-hat' });
    this.schedule(true, true);
    setTimeout(() => {
      if (performance.now() < this.hatUntil - 5) return; // a newer hat is on
      this.pet3d?.setWear(this.wear);
      this.schedule(true, true);
    }, ms);
  }

  private coat: PetCoat | null = null;

  /** Coat & markings: applied now if the rig is up, else when it loads. */
  setCoat(coat: PetCoat | null): void {
    if (JSON.stringify(coat) === JSON.stringify(this.coat)) return;
    this.coat = coat;
    if (this.pet3d) {
      this.pet3d.setCoat(coat);
      this.schedule(true, true);
    }
  }

  /** A memorial pet's day: the soft warm glow. */
  softGlow(): void {
    this.pet3d?.softGlow();
    this.schedule(true, true);
  }

  /** What this pet wears (wardrobe); applied now if the rig is up, else when it loads. */
  setWear(wear: Wear): void {
    if (sameWear(wear, this.wear)) return;
    this.wear = { ...wear };
    if (this.pet3d && performance.now() >= this.hatUntil) {
      this.pet3d.setWear(this.wear);
      this.schedule(true, true);
    }
  }

  /** New or changed config: (re)load the rig when the pack, colour or quality changed. */
  async setInfo(info: CompanionInfo, qualityChanged: boolean): Promise<void> {
    const prev = this.info;
    this.info = info;
    const packChanged = prev.pack.manifest.id !== info.pack.manifest.id || !this.pet3d;
    const colorChanged = JSON.stringify(prev.color) !== JSON.stringify(info.color);
    if (info.pack.manifest.type === 'sprite') return; // 2D companions are not drawn (3D packs only for now)
    try {
      if (!this.pet3d || qualityChanged) {
        if (this.pet3d) {
          this.pet3d.dispose();
          const fresh = this.canvas.cloneNode(false) as HTMLCanvasElement;
          this.canvas.replaceWith(fresh);
          this.canvas = fresh;
        }
        this.pet3d = new Pet3D(this.canvas, this.env.quality());
        this.pet3d.onContextRestored = () => this.schedule(true, true);
        this.pet3d.setReducedMotion(this.env.reducedMotion());
        this.pet3d.setWear(this.wear);
        this.pet3d.setCoat(this.coat);
        if (this.snap) this.pet3d.setSize(this.snap.width, this.snap.height);
        this.loading = this.pet3d.load(info.pack, info.color ?? undefined);
        await this.loading;
      } else if (packChanged) {
        await this.pet3d.load(info.pack, info.color ?? undefined);
      } else if (colorChanged) {
        this.pet3d.setColor(info.color ?? getSpecies(this.species)?.defaultColor ?? 'default');
      }
    } catch (err) {
      this.env.log(`companion 3D failed: ${(err as Error).message}`);
      this.pet3d = null;
      return;
    }
    if (this.snap) {
      this.pet3d?.setSize(this.snap.width, this.snap.height);
      this.pet3d?.setPose({ anim: this.snap.anim, facing: this.snap.facing });
    }
    this.schedule(true, true);
  }

  apply(snap: PetSnapshot): void {
    const prev = this.snap;
    this.snap = snap;
    const local = this.env.toLocal(snap.x, snap.y);
    this.rect = { x: local.x - snap.width / 2, y: local.y - snap.height, width: snap.width, height: snap.height };
    const view = this.env.view();
    this.visible = snap.visible && !snap.paused && this.rect.x + this.rect.width > -4 && this.rect.x < view.width + 4 && this.rect.y + this.rect.height > -4 && this.rect.y < view.height + 4;
    this.wrap.hidden = !this.visible;
    this.wrap.style.zIndex = String(snap.z ?? 1);
    // falling: the shadow waits on the ground it will land on
    const ground = snap.groundY !== undefined ? this.env.toLocal(snap.x, snap.groundY).y : null;
    this.pet3d?.setAirborne(this.floorShadow.update(local.x, local.y, ground, snap.width, this.visible));
    const now = performance.now();
    const jump = !prev || snap.mode === 'drag' || Math.abs(prev.x - snap.x) > 200 || Math.abs(prev.y - snap.y) > 200;
    if (prev && !jump && snap.mode !== 'fall' && snap.y === prev.y) {
      const dx = snap.x - prev.x;
      this.gait = advanceGait(this.gait, dx, strideFor(this.species, snap.height));
      this.speed = Math.abs(dx) / Math.max(0.016, (now - this.lastSnapAt) / 1000);
    } else this.speed = 0;
    this.lastSnapAt = now;
    this.wrapCss = `translate3d(${this.rect.x.toFixed(2)}px, ${this.rect.y.toFixed(2)}px, 0)`;
    if (!this.pet3d || !this.visible) this.applyWrap();
    if (this.pet3d && (prev?.width !== snap.width || prev?.height !== snap.height)) this.pet3d.setSize(snap.width, snap.height);
    this.pet3d?.setPose({ anim: snap.anim, facing: snap.facing, speed: 0 });
    this.updateZzz(snap);
    if (!this.visible) this.hideBubble();
    else if (!this.bubble.hidden) this.placeBubble();
    const visual = !prev || prev.x !== snap.x || prev.y !== snap.y || prev.anim !== snap.anim || prev.mode !== snap.mode || prev.facing !== snap.facing || prev.visible !== snap.visible || prev.paused !== snap.paused || prev.width !== snap.width || prev.height !== snap.height || prev.reaction !== snap.reaction || (prev.cheeks ?? 0) !== (snap.cheeks ?? 0);
    if (visual) this.schedule(!!prev && (prev.x !== snap.x || prev.y !== snap.y), !prev || snap.anim !== prev.anim || snap.mode !== prev.mode);
  }

  private applyWrap(): void {
    if (this.wrapCss === this.wrapApplied) return;
    this.wrapApplied = this.wrapCss;
    this.wrap.style.transform = this.wrapCss;
  }

  /** Where this pet's mouth is, in window CSS px (a carried ball sits here); null when not drawn in 3D. */
  mouthAnchor(): { x: number; y: number } | null {
    if (!this.pet3d || !this.snap) return null;
    const a = this.pet3d.headAnchor();
    return mouthFrom({ x: this.rect.x + a.x, y: this.rect.y + a.y }, this.snap.facing, this.rect.width);
  }

  private placeZzz(): void {
    if (!this.pet3d || !this.snap) return;
    const top = this.pet3d.headTop();
    if (!top) return;
    const z = zzzPlacement(top, this.snap.facing);
    this.zzz.style.left = `${z.left.toFixed(1)}px`;
    this.zzz.style.top = `${z.top.toFixed(1)}px`;
    (Array.from(this.zzz.children) as HTMLElement[]).forEach((el, i) => {
      const l = z.rungs[i] ?? z.rungs[z.rungs.length - 1];
      el.style.opacity = String(l.o);
      el.style.transform = `translate(${l.x}px, ${l.y}px) scale(${l.s})`;
    });
  }

  // ---------------------------------------------------------------- render loop (same tiers as the lead)

  private drawable(): boolean {
    return !!this.snap && this.visible && !!this.pet3d && !document.hidden && !this.destroyed;
  }

  private interacting(): boolean {
    return this.squishHeld || this.squish > 0.005 || this.rub.active || this.petLevel > 0.01;
  }

  private fps(now: number): number {
    const s = this.snap;
    if (!s) return 0;
    const stride = strideFor(this.species, s.height);
    const walking = s.mode === 'walk' || s.mode === 'run';
    const f = tierFps({
      visible: this.drawable(),
      paused: s.paused,
      low: this.env.low(),
      mode: s.mode,
      anim: s.anim,
      moving: (this.speed > 0 && now - this.lastSnapAt < 250) || this.gaitShown < this.gait,
      interacting: this.interacting(),
      settled: this.pet3d?.springSettled ?? true,
      speedPx: walking ? this.speed : undefined,
      cyclesPerS: stride > 0 ? this.speed / stride : 0,
      profile: this.env.profile(),
    });
    return capFps(f, this.env.profile());
  }

  private defs(): MicroDef[] {
    const key = `${this.species}|${this.env.profile() ?? 'normal'}`;
    if (key !== this.microFor) {
      this.microFor = key;
      this.microDefs = scaleMicros(getSpecies(this.species)?.micro ?? DEFAULT_MICROS, this.env.profile());
    }
    return this.microDefs;
  }

  private loopInput(now: number): LoopInput {
    const s = this.snap;
    return {
      now,
      fps: this.fps(now),
      drawable: this.drawable(),
      settleUntil: this.settleUntil,
      wakeFps: this.env.low() ? FPS.wakeLow : FPS.wake,
      keyframes: this.keyframes,
      microAt: nextMicroAt(now, this.micro, this.defs(), { asleep: s?.mode === 'sleep', reducedMotion: this.env.reducedMotion(), busyBody: s?.mode === 'drag' || s?.mode === 'fall' }),
    };
  }

  schedule(urgent = false, settle = false): void {
    const now = performance.now();
    this.settleUntil = Math.max(this.settleUntil, now + (settle ? SETTLE_MS : HOVER_MS));
    const want = nextWake(this.loopInput(now));
    if (want === null) return;
    if (this.timer !== null && (urgent || this.dueAt > want + 20)) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    if (this.timer === null) this.tick();
  }

  /** The lead just drew: draw a due twitch keyframe with it (one presented frame for both). */
  piggyback(now: number): void {
    if (!this.drawable() || this.timer === null || !this.keyframes.length) return;
    if (this.keyframes[0] > now + COALESCE_MS) return;
    clearTimeout(this.timer);
    this.timer = null;
    this.keyframes[0] = now;
    this.tick(true);
  }

  private tick(fromPiggyback = false): void {
    this.timer = null;
    const now = performance.now();
    const step = planStep(this.loopInput(now));
    const fps = this.fps(now);
    this.restFps = fps === 0;
    if (step.draw || step.update) {
      const gap = this.lastRender ? (now - this.lastRender) / 1000 : 1 / 30;
      const dt = Math.min(this.restFps ? 0.6 : 0.1, gap);
      this.lastRender = now;
      const drew = this.frame(dt, now, step.draw);
      if (drew && !fromPiggyback) this.env.onDrew(now);
    }
    while (this.keyframes.length && this.keyframes[0] <= step.consumedUpTo) this.keyframes.shift();
    const after = performance.now();
    const want = nextWake(this.loopInput(after));
    if (want === null) {
      this.lastRender = 0;
      return;
    }
    const delay = Math.max(1, want - after);
    this.dueAt = after + delay;
    this.timer = window.setTimeout(() => this.tick(), delay);
  }

  private frame(dt: number, now: number, draw: boolean): boolean {
    const p = this.pet3d;
    const s = this.snap;
    if (!p || !s) return false;
    if (this.squishHeld) this.squish = approach(this.squish, Math.min(1, Math.max(0, (this.gestures.heldMs(now) - 500) / 1500)), 20, dt);
    else this.squish = 0;
    if (this.rub.active) {
      const was = this.rub.active;
      this.rub = rubStep(this.rub, this.rub.lastX, 0, now);
      this.syncRub(was);
    }
    // a headpat holds the petted look (eyes closed, leaning in) while main plays it
    const petTarget = Math.max(this.rub.active ? this.rub.intensity : 0, s.reaction === 'headpat' ? 0.95 : 0);
    this.petLevel = approach(this.petLevel, petTarget, petTarget > 0 ? 8 : 2, dt);
    if (petTarget === 0 && this.petLevel < 0.01) this.petLevel = 0;
    let glance: { x: number; y: number } | null = null;
    const ptr = this.env.pointer();
    const cx = this.rect.x + this.rect.width / 2;
    const cy = this.rect.y + this.rect.height * 0.4;
    const dist = Math.hypot(ptr.x - cx, cy - ptr.y);
    if (dist < GLANCE_RADIUS_PX && dist > 1) {
      const k = Math.min(1, dist / 220);
      glance = { x: ((ptr.x - cx) / dist) * k, y: ((cy - ptr.y) / dist) * k };
    }
    const rm = this.env.reducedMotion();
    const due = dueMicros(this.micro, this.defs(), now, { asleep: s.mode === 'sleep', reducedMotion: rm, busyBody: s.mode === 'drag' || s.mode === 'fall' }, Math.random);
    this.micro = due.state;
    this.fired.length = 0;
    for (const id of due.fire) this.fired.push(id);
    if (this.restFps) {
      for (const id of this.fired) {
        if (id === 'glance' && !glance) continue;
        for (const off of microKeyframes(id, this.species, s.tempo ?? 1)) this.keyframes.push(now + off);
      }
      this.keyframes.sort((a, b) => a - b);
    }
    this.gaitShown = stepGaitShown(this.gaitShown, this.gait);
    p.setPose({ anim: s.anim, facing: s.facing, glance, squish: this.squish, squishPoint: null, pet: this.petLevel, breath: 0, dizzy: s.anim === 'dizzy' ? 1 : 0, tempo: s.tempo ?? 1, micro: this.fired, gait: this.gaitShown, speed: this.speed, cheeks: s.cheeks ?? 0, asleep: sleepsThrough(s.reaction) });
    const drew = p.frame(dt, draw);
    if (!drew) return false;
    this.applyWrap();
    if (!this.zzz.hidden) this.placeZzz();
    if (!this.bubble.hidden) this.placeBubble();
    return true;
  }

  // ---------------------------------------------------------------- hit test, hover rub

  /** Pixel-accurate hit (display-local). */
  hit(x: number, y: number): boolean {
    if (!this.visible || !this.snap) return false;
    const r = this.drawRect();
    if (x < r.x - 3 || x > r.x + r.width + 3 || y < r.y - 3 || y > r.y + r.height + 3) return false;
    if (!this.pet3d) return true;
    return this.pet3d.hitPixel(x - this.rect.x, y - this.rect.y);
  }

  drawRect(): Rect {
    if (!this.pet3d) return this.rect;
    const c = this.pet3d.canvasRect();
    const x = Math.min(this.rect.x, this.rect.x + c.x);
    const y = Math.min(this.rect.y, this.rect.y + c.y);
    return { x, y, width: Math.max(this.rect.x + this.rect.width, this.rect.x + c.x + c.width) - x, height: Math.max(this.rect.y + this.rect.height, this.rect.y + c.y + c.height) - y };
  }

  pointerDown(x: number, y: number): void {
    this.grab = { dx: this.rect.x + this.rect.width / 2 - x, dy: this.rect.y + this.rect.height - y };
    this.endRub();
    this.gestures.pointerDown(x, y);
  }

  /** Button-up hover over the pet's box: the rub detector (petting). */
  feedRub(x: number, y: number, now: number): void {
    const was = this.rub.active;
    this.rub = rubStep(this.rub, x, y, now);
    this.syncRub(was);
    if (this.rub.active && !was) this.schedule(true);
    const r = strokeStep(this.stroke, x - this.rect.x, y - this.rect.y, now, () => this.zones());
    this.stroke = r.state;
    if (r.fired) {
      this.sendRub(r.fired);
      this.schedule(true);
    }
  }

  /** stroke zones: around the projected head when the rig is up, box fractions otherwise */
  private zones(): ReturnType<typeof boxZones> {
    const { width, height } = this.rect;
    return this.pet3d ? headZones(width, height, this.pet3d.headAnchor().y) : boxZones(width, height);
  }

  endRub(): void {
    this.stroke = endStroke(this.stroke);
    if (this.rub.lastT < 0 && !this.rub.active) return;
    const was = this.rub.active;
    this.rub = defaultRubState();
    this.syncRub(was);
  }

  private syncRub(was: boolean): void {
    if (this.rub.active) {
      if (!was || Math.abs(this.rub.intensity - this.rubSent) >= 0.1) {
        this.rubSent = this.rub.intensity;
        this.sendRub('rub', this.rub.intensity);
      }
    } else if (was) {
      this.rubSent = -1;
      this.sendRub('rubEnd');
    }
  }

  // ---------------------------------------------------------------- the bubble

  say(text: string, emoji?: string[]): void {
    if (!text || !this.visible) return;
    const name = document.createElement('div');
    name.className = 'sender';
    const dot = document.createElement('i');
    dot.className = 'dot';
    dot.style.background = this.colour();
    const nm = document.createElement('span');
    nm.textContent = this.name;
    name.append(dot, nm);
    const body = document.createElement('div');
    body.className = 'ctext';
    body.textContent = emoji?.length ? `${text} ${emoji.join(' ')}` : text;
    this.bubble.replaceChildren(name, body);
    this.bubble.hidden = false;
    this.bubble.classList.remove('show');
    void this.bubble.offsetWidth;
    this.bubble.classList.add('show');
    this.placeBubble();
    if (this.bubbleTimer !== null) clearTimeout(this.bubbleTimer);
    this.bubbleTimer = window.setTimeout(() => this.hideBubble(), Math.min(7000, Math.max(2500, 1500 + 60 * text.length)));
  }

  hideBubble(): void {
    if (this.bubbleTimer !== null) clearTimeout(this.bubbleTimer);
    this.bubbleTimer = null;
    this.bubble.hidden = true;
  }

  /** Never over the lead's face or bubble (bubble-layout.ts placeBubble). */
  placeBubble(): void {
    const size = { width: this.bubble.offsetWidth || 160, height: this.bubble.offsetHeight || 44 };
    const pets: BubblePet[] = [{ id: this.info.petId, box: this.rect }];
    const lead = this.env.leadBox();
    if (lead) pets.push({ id: 'lead', box: lead });
    const visible: Rect[] = [];
    const lb = this.env.leadBubble();
    if (lb) visible.push(lb);
    const view = this.env.view();
    const p = placeBubble(this.info.petId, pets, visible, size, { x: 4, y: 4, width: view.width - 8, height: view.height - 8 });
    this.bubble.style.transform = `translate(${Math.round(p.rect.x)}px, ${Math.round(p.rect.y)}px)`;
    this.bubble.dataset.side = p.side;
  }

  bubbleRect(): Rect | null {
    if (this.bubble.hidden) return null;
    const r = this.bubble.getBoundingClientRect();
    return { x: r.left, y: r.top, width: r.width, height: r.height };
  }

  setReducedMotion(on: boolean): void {
    this.pet3d?.setReducedMotion(on);
  }

  setPixelRatio(r: number): void {
    this.pet3d?.setPixelRatio(r);
  }

  /** A trick's pet transform (backflip, spin) is the lead's only for now; a companion just plays its anim. */
  impulse(a: number): void {
    this.pet3d?.impulse(a);
    this.schedule(true);
  }

  setTint(hex: string | null): void {
    this.pet3d?.setTint(hex);
  }

  /** The lead's rule (main.ts zzzDue): Zzz for hard sleep (no behaviourId) at once, for a behaviour nap after 90 s. */
  private sleepSince = 0;
  private zzzTimer: number | null = null;
  private updateZzz(snap: { mode: string; paused: boolean; behaviourId?: string }): void {
    if (this.zzzTimer !== null) clearTimeout(this.zzzTimer);
    this.zzzTimer = null;
    let due = false;
    if (snap.mode !== 'sleep' || snap.paused) this.sleepSince = 0;
    else {
      const now = performance.now();
      if (!this.sleepSince) this.sleepSince = now;
      const left = ZZZ_AFTER_MS - (now - this.sleepSince);
      due = !snap.behaviourId || left <= 0;
      // a nap gets no new snapshot when it turns 90 s: re-check once then
      if (!due) this.zzzTimer = window.setTimeout(() => this.snap && this.updateZzz(this.snap), left + 50);
    }
    const wasHidden = this.zzz.hidden;
    this.zzz.hidden = !due || !this.visible;
    if (wasHidden && !this.zzz.hidden) this.placeZzz();
  }

  destroy(): void {
    if (this.zzzTimer !== null) clearTimeout(this.zzzTimer);
    this.destroyed = true;
    if (this.timer !== null) clearTimeout(this.timer);
    if (this.bubbleTimer !== null) clearTimeout(this.bubbleTimer);
    this.pet3d?.dispose();
    this.floorShadow.remove();
    this.wrap.remove();
    this.bubble.remove();
  }
}
