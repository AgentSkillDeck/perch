/**
 * One-tap "Meet my Perch": the pet's best moments as a 9:16 or 1:1 video, drawn from the real 3D scene offscreen
 * (a throwaway Pet3D on a canvas that is never on screen, so the user's screen is never captured). The moments come
 * from src/shared/vertical-clip.ts meetPlan: its name with a wave and a hello, a trick, a reaction, then the end card.
 * Tricks run their own code against a recording context, so a backflip here is the same backflip as on the desktop;
 * their sparkles are drawn in 2D around the pet. Each frame is stepped at a fixed 1/30 s, faster than real time, and
 * encoded (clip-encoder.ts: H.264 MP4, else WebM). Nothing runs until the user asks for a clip, and it all stops and
 * is freed when the clip is made. Nothing is uploaded.
 */
import type { PackInfo } from '../../shared/ipc.js';
import { seededRng } from '../../shared/behaviour/clock.js';
import { getTrick, type ParticleSpec, type PetTransform, type StickerSpec, type TrickContext } from '../../shared/tricks/index.js';
import {
  beatAt, CLIP_BITRATE, clipLayout, frameCount, VERTICAL_FPS, type ClipExt, type ClipLayout, type ClipPreset, type MeetBeat, type MeetPlan, type MeetSource,
} from '../../shared/vertical-clip.js';
import { Pet3D } from '../overlay/pet3d.js';
import { breathe, ClipEncoder, pickCodec } from './clip-encoder.js';
import { caption, drawEndCard, drawPhoto, FONT, loadImage, MARK_URL, paintBackdrop, speechBubble, watermark, type Ctx } from './clip-draw.js';
import type { MadeClip } from './vertical-clip.js';

export interface MeetOptions3D {
  preset: ClipPreset;
  watermark: boolean;
  onProgress?(share: number): void;
}

const DT = 1 / VERTICAL_FPS;
const FRAME_MS = 1000 / VERTICAL_FPS;
const EMOJI_FONT = '"Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji", sans-serif';

interface Particle extends ParticleSpec {
  age: number;
  rot: number;
}

interface Sticker extends StickerSpec {
  age: number;
}

/** A trick's effects, played on the clip's own clock (ms since the beat began). */
class TrickStage {
  particles: Particle[] = [];
  stickers: Sticker[] = [];
  transforms: { start: number; ms: number; fn: (t: number) => PetTransform }[] = [];
  timers: { at: number; fn: () => void }[] = [];
  bubble: { text: string; from: number; until: number } | null = null;
  shakeUntil = 0;
  shakeAmp = 0;
  now = 0;

  constructor(
    private readonly pet3d: Pet3D,
    private readonly ctxBase: Omit<TrickContext, 'spawn' | 'sticker' | 'ball' | 'bubble' | 'petTransform' | 'shake' | 'after' | 'fetchTarget' | 'sound' | 'bubbleWrap' | 'disco' | 'runTrick'>,
  ) {}

  reset(): void {
    this.particles = [];
    this.stickers = [];
    this.transforms = [];
    this.timers = [];
    this.bubble = null;
    this.shakeUntil = 0;
    this.now = 0;
    this.transform = null;
    this.pet3d.setDisco(false);
    this.pet3d.setTransform(null);
  }

  context(): TrickContext {
    return {
      ...this.ctxBase,
      spawn: (p) => {
        if (this.particles.length < 400) this.particles.push({ ...p, age: -(p.delayMs ?? 0), rot: p.rotation ?? 0 });
      },
      sticker: (s) => this.stickers.push({ ...s, age: 0 }),
      ball: () => undefined,
      bubble: (text, ms) => (this.bubble = { text, from: this.now, until: this.now + ms }),
      petTransform: (ms, fn) => this.transforms.push({ start: this.now, ms, fn }),
      shake: (ms, amp) => {
        this.shakeUntil = this.now + ms;
        this.shakeAmp = amp;
      },
      after: (ms, fn) => this.timers.push({ at: this.now + ms, fn }),
      fetchTarget: () => undefined,
      sound: () => undefined,
      bubbleWrap: () => undefined,
      disco: (on) => this.pet3d.setDisco(on),
      runTrick: (id) => this.run(id),
    };
  }

  run(id: string): void {
    try {
      getTrick(id)?.run(this.context());
    } catch {
      /* a trick that needs the desktop just does less here */
    }
  }

  /** Advance to `now` (ms into the beat): fire due timers, move particles, and give the pet its transform. */
  /** the trick's transform this frame (its hop height tells the floor shadow how high the pet is) */
  transform: PetTransform | null = null;

  step(now: number): { dx: number; dy: number } {
    this.now = now;
    for (;;) {
      const due = this.timers.findIndex((t) => t.at <= now);
      if (due < 0) break;
      const [t] = this.timers.splice(due, 1);
      try {
        t.fn();
      } catch {
        /* as above */
      }
    }
    const live = this.transforms.filter((x) => now - x.start < x.ms);
    this.transforms = live;
    const tr = live.length ? live[live.length - 1] : null;
    this.transform = tr ? tr.fn(Math.min(1, (now - tr.start) / tr.ms)) : null;
    this.pet3d.setTransform(this.transform);
    for (const p of this.particles) {
      if (p.age < 0) {
        p.age += FRAME_MS;
        continue;
      }
      p.age += FRAME_MS;
      if (p.drag) {
        const f = Math.max(0, 1 - p.drag * DT);
        p.vx *= f;
        p.vy *= f;
      }
      p.vy += (p.gravity ?? 0) * DT;
      p.x += p.vx * DT;
      p.y += p.vy * DT;
      if (p.floorY !== undefined && p.y > p.floorY) {
        p.y = p.floorY;
        p.vy = -Math.abs(p.vy) * (p.bounce ?? 0.4);
      }
      p.rot += (p.spin ?? 0) * DT;
    }
    this.particles = this.particles.filter((p) => p.age < p.ttlMs);
    for (const s of this.stickers) s.age += FRAME_MS;
    this.stickers = this.stickers.filter((s) => s.age < s.ttlMs);
    if (now < this.shakeUntil) {
      const k = (this.shakeUntil - now) / 400;
      return { dx: Math.sin(now * 0.09) * this.shakeAmp * Math.min(1, k), dy: Math.cos(now * 0.13) * this.shakeAmp * 0.5 * Math.min(1, k) };
    }
    return { dx: 0, dy: 0 };
  }

  draw(ctx: Ctx): void {
    for (const p of this.particles) if (p.age >= 0) drawParticle(ctx, p);
    for (const s of this.stickers) {
      const pop = Math.min(1, s.age / 160);
      const fade = Math.min(1, (s.ttlMs - s.age) / 300);
      ctx.save();
      ctx.globalAlpha = Math.max(0, fade);
      ctx.translate(s.x, s.y);
      ctx.rotate(((s.rotation ?? 0) * Math.PI) / 180);
      ctx.scale(pop, pop);
      ctx.font = `${Math.round(s.size)}px ${EMOJI_FONT}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(s.text, 0, 0);
      ctx.restore();
    }
  }
}

function heartPath(ctx: Ctx, r: number): void {
  ctx.beginPath();
  ctx.moveTo(0, r * 0.35);
  ctx.bezierCurveTo(r * 1.1, -r * 0.45, r * 0.45, -r * 1.15, 0, -r * 0.45);
  ctx.bezierCurveTo(-r * 0.45, -r * 1.15, -r * 1.1, -r * 0.45, 0, r * 0.35);
  ctx.closePath();
}

function starPath(ctx: Ctx, r: number): void {
  ctx.beginPath();
  for (let i = 0; i < 10; i++) {
    const a = (i / 10) * Math.PI * 2 - Math.PI / 2;
    const rr = i % 2 ? r * 0.45 : r;
    ctx.lineTo(Math.cos(a) * rr, Math.sin(a) * rr);
  }
  ctx.closePath();
}

function drawParticle(ctx: Ctx, p: Particle): void {
  const life = p.age / p.ttlMs;
  const alpha = p.fade === false ? 1 : life > 0.7 ? Math.max(0, (1 - life) / 0.3) : 1;
  if (alpha <= 0) return;
  const x = p.x + (p.wobble ? Math.sin(p.age / 160) * p.wobble : 0);
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.translate(x, p.y);
  ctx.rotate(p.rot);
  const s = p.size;
  ctx.fillStyle = p.color ?? '#ffffff';
  switch (p.kind) {
    case 'heart':
      ctx.fillStyle = p.color ?? '#ff5c8a';
      heartPath(ctx, s);
      ctx.fill();
      break;
    case 'confetti':
      ctx.fillRect(-s * 0.5, -s * 0.3, s, s * 0.6);
      break;
    case 'star':
      starPath(ctx, s);
      ctx.fill();
      break;
    case 'spark':
      ctx.shadowColor = p.color ?? '#ffd166';
      ctx.shadowBlur = s * 2;
      ctx.beginPath();
      ctx.arc(0, 0, s * 0.6, 0, Math.PI * 2);
      ctx.fill();
      break;
    case 'puff':
      ctx.fillStyle = p.color ?? 'rgba(255,255,255,0.85)';
      ctx.beginPath();
      ctx.arc(0, 0, s * (1 + life * 0.8), 0, Math.PI * 2);
      ctx.fill();
      break;
    case 'flame': {
      const g = ctx.createRadialGradient(0, 0, 0, 0, 0, s);
      g.addColorStop(0, '#fff3b0');
      g.addColorStop(0.5, p.color ?? '#ff9f1c');
      g.addColorStop(1, 'rgba(255,80,0,0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(0, 0, s, 0, Math.PI * 2);
      ctx.fill();
      break;
    }
    case 'note':
    case 'emoji':
      ctx.font = p.kind === 'note' ? `700 ${Math.round(s * 2.4)}px ${FONT}` : `${Math.round(s * 2.4)}px ${EMOJI_FONT}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = p.color ?? '#5b4636';
      ctx.fillText(p.kind === 'note' ? (p.text ?? '♪') : (p.text ?? '✨'), 0, 0);
      break;
    case 'sprite':
      break; // pet rain's tiny copies: not in a clip
  }
  ctx.restore();
}

/** What the body does in each beat: the anim and the pose bits that go with it. */
function animFor(beat: MeetBeat, local: number, species: string): string {
  if (beat.kind === 'name') return local < 2000 ? 'wave' : 'happy';
  if ((beat.kind === 'trick' || beat.kind === 'reaction') && beat.id) {
    const t = getTrick(beat.id);
    if (!t) return 'happy';
    return local < t.holdMs ? (t.animFor?.(species) ?? t.anim ?? 'happy') : 'idle';
  }
  return 'idle';
}

/** A soft shadow on the floor under a pet that is `height` (share of its size) in the air: smaller and fainter higher up. */
function floorShadow(ctx: Ctx, x: number, y: number, r: number, height: number): void {
  const k = Math.max(0.4, 1 - height * 1.2);
  ctx.save();
  ctx.globalAlpha = 0.35 * k;
  ctx.translate(x, y);
  ctx.scale(1, 0.22);
  const g = ctx.createRadialGradient(0, 0, 0, 0, 0, r * k);
  g.addColorStop(0, 'rgba(60,35,20,0.9)');
  g.addColorStop(1, 'rgba(60,35,20,0)');
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(0, 0, r * k, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

/**
 * Where the pet stands in its box (CSS px from the top): the lowest drawn row of a resting frame, its contact shadow
 * included. Measured once per clip, on a small copy; the box's bottom when nothing is drawn.
 */
function standY(pet3d: Pet3D, petCanvas: HTMLCanvasElement): number {
  pet3d.setPose({ anim: 'idle', facing: 1, glance: { x: 0, y: 0 }, squish: 0, squishPoint: null, pet: 0, breath: 0, dizzy: 0, tempo: 1, micro: [] });
  const r = pet3d.canvasRect();
  if (!pet3d.frame(DT) || r.height <= 0) return r.y + r.height;
  const k = Math.min(1, 256 / r.height);
  const w = Math.max(1, Math.round(r.width * k));
  const h = Math.max(1, Math.round(r.height * k));
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const x = c.getContext('2d', { willReadFrequently: true });
  if (!x) return r.y + r.height;
  x.drawImage(petCanvas, 0, 0, w, h); // same task as the render: the buffer is still there
  const a = x.getImageData(0, 0, w, h).data;
  for (let y = h - 1; y >= 0; y--) for (let i = 0; i < w; i++) if (a[(y * w + i) * 4 + 3] > 40) return r.y + (y + 0.5) / k;
  return r.y + r.height;
}

/** True when this computer can make a 3D clip (WebGL and a video encoder). */
export async function meetSupported(preset: ClipPreset): Promise<boolean> {
  const L = clipLayout(preset);
  return !!(await pickCodec(L.width, L.height, CLIP_BITRATE[preset]));
}

/**
 * Make the clip. `pack` is the pet's PackInfo from the settings snapshot (procedural or glTF). Throws 'no-encoder'
 * when this computer can't encode video, 'no-webgl' when it can't draw the pet.
 */
export async function makeMeetClip(pack: PackInfo, src: MeetSource, plan: MeetPlan, opts: MeetOptions3D): Promise<MadeClip> {
  const L = clipLayout(opts.preset);
  const codec = await pickCodec(L.width, L.height, CLIP_BITRATE[opts.preset]);
  if (!codec) throw new Error('no-encoder');

  const petCanvas = document.createElement('canvas'); // never in the page: the pet is drawn here and copied
  let pet3d: Pet3D;
  try {
    pet3d = new Pet3D(petCanvas, 'high');
  } catch {
    throw new Error('no-webgl');
  }
  const canvas = document.createElement('canvas');
  canvas.width = L.width;
  canvas.height = L.height;
  const ctx = canvas.getContext('2d', { alpha: false });
  if (!ctx) {
    pet3d.dispose();
    throw new Error('no-canvas');
  }
  const enc = new ClipEncoder(codec, L.width, L.height, CLIP_BITRATE[opts.preset]);
  try {
    pet3d.setPixelRatio(2); // supersampled: the pet's edges stay smooth at any display's scale
    pet3d.setSize(L.petPx, L.petPx);
    if (src.wear) pet3d.setWear(src.wear);
    await pet3d.load(pack, src.color ?? undefined);
    const mark = await loadImage(MARK_URL);
    const photo = src.photo ? await loadImage(URL.createObjectURL(new Blob([src.photo as Uint8Array<ArrayBuffer>], { type: 'image/jpeg' }))) : null;

    const box = { x: L.width / 2 - L.petPx / 2, y: L.feetY - L.petPx, w: L.petPx, h: L.petPx };
    // where this pet's feet really are (the rig stands above the box's bottom): the floor glow, puffs and shadow go there
    const floorY = box.y + standY(pet3d, petCanvas);
    // the backdrop is painted once and copied each frame
    const bg = document.createElement('canvas');
    bg.width = L.width;
    bg.height = L.height;
    const bgx = bg.getContext('2d');
    if (bgx) paintBackdrop(bgx, L, floorY);

    const rng = seededRng(src.seed);
    const stage = new TrickStage(pet3d, {
      pet: { x: box.x, y: box.y, width: box.w, height: floorY - box.y, cx: box.x + box.w / 2, cy: (box.y + floorY) / 2, feetY: floorY, facing: 1 },
      view: { width: L.width, height: L.height },
      scale: L.trickScale,
      quips: [],
      rng,
      species: src.species,
      mouth: { x: box.x + box.w * 0.82, y: box.y + box.h * 0.42 },
    });

    const total = frameCount(plan.totalMs);
    const trickBeat = plan.beats.find((b) => b.kind === 'trick');
    const posterFrame = Math.round(((trickBeat ? trickBeat.start + Math.min(700, trickBeat.ms / 3) : plan.totalMs / 2) / 1000) * VERTICAL_FPS);
    let poster = '';
    let current: MeetBeat | null = null;
    let nextBlink = 900;
    const pose: Parameters<Pet3D['setPose']>[0] = { anim: 'idle', facing: 1, glance: { x: 0, y: 0 }, squish: 0, squishPoint: null, pet: 0, breath: 0, dizzy: 0, tempo: 1, micro: [] };
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';

    for (let f = 0; f < total; f++) {
      const t = f * FRAME_MS;
      const { beat, local } = beatAt(plan, t);
      if (beat !== current) {
        current = beat;
        stage.reset();
        if ((beat.kind === 'trick' || beat.kind === 'reaction') && beat.id) stage.run(beat.id);
      }
      drawFrame(ctx, L, bg, beat, local, t);
      opts.onProgress?.((f + 1) / total);
      if (f === posterFrame) poster = canvas.toDataURL('image/png');
      await enc.add(canvas, f);
      if (f % 3 === 0) await breathe();
    }
    const bytes = await enc.finish(total);
    return { bytes, ext: codec.ext, fileName: src.fileNames[codec.ext as ClipExt], poster, durationMs: plan.totalMs };

    /** One frame: backdrop, pet (drawn and copied in this same task: its canvas keeps no buffer), effects, words. */
    function drawFrame(c: Ctx, Lay: ClipLayout, back: HTMLCanvasElement, beat: MeetBeat, local: number, t: number): void {
      if (beat.kind === 'end') {
        drawEndCard(c, Lay, src.petName, mark, local / beat.ms);
        return;
      }
      c.drawImage(back, 0, 0);
      if (beat.kind === 'photo' && photo) {
        drawPhoto(c, Lay, photo, src.petName);
        if (opts.watermark) watermark(c, Lay, mark);
        return;
      }
      const shake = stage.step(local);
      pose.anim = animFor(beat, local, src.species);
      pose.dizzy = pose.anim === 'dizzy' ? 1 : 0;
      const s = t / 1000;
      pose.glance = beat.kind === 'name' ? { x: 0, y: 0.1 } : { x: Math.sin(s * 0.9) * 0.35, y: Math.cos(s * 0.7) * 0.15 };
      pose.breath = Math.sin(s * 1.6);
      pose.micro = [];
      if (t >= nextBlink && pose.anim !== 'sleep') {
        pose.micro = ['blink'];
        nextBlink = t + 2400 + rng() * 1800;
      }
      pet3d.setPose(pose);
      // off the ground (a backflip's hop): the rig's own contact shadow would hop too, so a soft one stays on the floor
      const lift = Math.max(0, -(stage.transform?.dy ?? 0));
      pet3d.setAirborne(lift > 6);
      if (lift > 6) floorShadow(c, Lay.width / 2, floorY, L.petPx * 0.3, lift / L.petPx);
      if (pet3d.frame(DT)) {
        const r = pet3d.canvasRect();
        c.drawImage(petCanvas, box.x + r.x + shake.dx, box.y + r.y + shake.dy, r.width, r.height);
      }
      stage.draw(c);
      // the beat's caption fades in over 0.3 s; the name beat's bubble pops up after a moment
      caption(c, Lay, beat.caption, local / 300);
      const say = stage.bubble && local < stage.bubble.until ? stage.bubble.text : beat.kind === 'name' && local > 500 ? beat.bubble : '';
      if (say) {
        const a = pet3d.bubbleAnchor();
        speechBubble(c, Lay, say, box.x + a.x, box.y + a.y - 10, beat.kind === 'name' ? (local - 500) / 200 : 1);
      }
      if (opts.watermark) watermark(c, Lay, mark);
    }
  } finally {
    enc.close();
    pet3d.dispose();
  }
}
