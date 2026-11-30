import type { BallSpec, ParticleSpec, PetTransform, StickerSpec } from '../../shared/tricks/types.js';
import type { Rect } from '../../shared/ipc.js';
import type { Sprite } from './sprite.js';

interface Particle extends ParticleSpec {
  age: number;
  rot: number;
  frame: number;
  started: boolean;
}

interface Sticker extends StickerSpec {
  age: number;
  rot: number;
  dead: boolean;
}

interface Ball extends BallSpec {
  landed: boolean;
  reported: boolean;
  carried: boolean;
  dropped: boolean;
  age: number;
  fadeAge: number | null;
  onLand: (x: number) => void;
  rot: number;
}

interface Timer {
  at: number;
  fn: () => void;
}

interface ActiveTransform {
  start: number;
  ms: number;
  fn: (t: number) => PetTransform;
}

export type InteractiveHit = { kind: 'sticker'; ref: Sticker } | { kind: 'ball'; ref: Ball };

/**
 * The full-screen effects canvas. The rAF loop runs only while something is
 * alive (particles, stickers, ball, shake, pet transform, pending timers) and
 * stops afterwards, so an idle overlay costs nothing.
 */
export class Effects {
  private ctx: CanvasRenderingContext2D;
  private particles: Particle[] = [];
  private stickers: Sticker[] = [];
  private ball: Ball | null = null;
  private timers: Timer[] = [];
  private shakeUntil = 0;
  private shakeAmp = 0;
  private transform: ActiveTransform | null = null;
  private raf: number | null = null;
  private lastFrame = 0;
  private alive = false;
  private dpr = 1;
  private width = 0;
  private height = 0;

  /** Called when the loop starts/stops (Linux shape + CPU accounting). */
  onAliveChange: ((alive: boolean) => void) | null = null;
  /** Called every frame while alive, with the pet transform to apply (or null). */
  onFrame: ((petTransform: PetTransform | null, shake: { x: number; y: number } | null) => void) | null = null;
  /** Pet centre (overlay px) for ball pickup, updated by the main module. */
  petCenter: { x: number; y: number; feetY: number; facing: 1 | -1; width: number; height: number; mode: string } = {
    x: 0,
    y: 0,
    feetY: 0,
    facing: 1,
    width: 64,
    height: 64,
    mode: 'idle',
  };

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly sprite: Sprite,
  ) {
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('2d context unavailable');
    this.ctx = ctx;
    this.resize();
    window.addEventListener('resize', () => this.resize());
  }

  resize(): void {
    this.dpr = Math.min(2, window.devicePixelRatio || 1);
    this.width = window.innerWidth;
    this.height = window.innerHeight;
    this.canvas.width = Math.round(this.width * this.dpr);
    this.canvas.height = Math.round(this.height * this.dpr);
    this.ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
  }

  get isAlive(): boolean {
    return this.alive;
  }

  // ---------- TrickContext capabilities ----------

  spawn(p: ParticleSpec): void {
    this.particles.push({ ...p, age: -(p.delayMs ?? 0), rot: p.rotation ?? 0, frame: 0, started: false });
    this.wake();
  }

  sticker(s: StickerSpec): void {
    this.stickers.push({ ...s, age: 0, rot: s.rotation ?? 0, dead: false });
    this.wake();
  }

  throwBall(b: BallSpec, onLand: (x: number) => void): void {
    this.ball = { ...b, landed: false, reported: false, carried: false, dropped: false, age: 0, fadeAge: null, onLand, rot: 0 };
    this.wake();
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
    this.particles = [];
    this.stickers = [];
    this.ball = null;
    this.timers = [];
    this.transform = null;
    this.shakeUntil = 0;
    this.ctx.clearRect(0, 0, this.width, this.height);
    this.onFrame?.(null, null);
  }

  // ---------- interaction ----------

  interactiveRects(): Rect[] {
    const rects: Rect[] = [];
    for (const s of this.stickers) if (!s.dead) rects.push({ x: s.x - s.size / 2, y: s.y - s.size / 2, width: s.size, height: s.size });
    const b = this.ball;
    if (b && !b.carried && b.fadeAge === null) rects.push({ x: b.x - b.radius * 2, y: b.y - b.radius * 2, width: b.radius * 4, height: b.radius * 4 });
    return rects;
  }

  hitObject(x: number, y: number): InteractiveHit | null {
    const b = this.ball;
    if (b && !b.carried && b.fadeAge === null) {
      const d = Math.hypot(x - b.x, y - b.y);
      if (d <= b.radius * 2) return { kind: 'ball', ref: b };
    }
    for (let i = this.stickers.length - 1; i >= 0; i--) {
      const s = this.stickers[i];
      if (s.dead) continue;
      if (Math.abs(x - s.x) <= s.size / 2 && Math.abs(y - s.y) <= s.size / 2) return { kind: 'sticker', ref: s };
    }
    return null;
  }

  click(hit: InteractiveHit): void {
    if (hit.kind === 'sticker') {
      hit.ref.dead = true;
      for (let i = 0; i < 6; i++) {
        this.spawn({
          kind: 'star',
          x: hit.ref.x,
          y: hit.ref.y,
          vx: Math.cos((i / 6) * Math.PI * 2) * 90,
          vy: Math.sin((i / 6) * Math.PI * 2) * 90,
          ttlMs: 400,
          size: 4,
          color: '#ffd166',
        });
      }
    } else {
      const b = hit.ref;
      const dir = this.petCenter.x < b.x ? 1 : -1;
      b.vx = dir * (260 + Math.random() * 200);
      b.vy = -(360 + Math.random() * 180);
      b.landed = false;
      this.wake();
    }
  }

  // ---------- loop ----------

  private wake(): void {
    if (this.raf !== null) return;
    this.lastFrame = performance.now();
    this.setAlive(true);
    this.raf = requestAnimationFrame((t) => this.frame(t));
  }

  private setAlive(v: boolean): void {
    if (this.alive === v) return;
    this.alive = v;
    this.onAliveChange?.(v);
  }

  private hasWork(now: number): boolean {
    return (
      this.particles.length > 0 ||
      this.stickers.length > 0 ||
      this.ball !== null ||
      this.timers.length > 0 ||
      this.transform !== null ||
      now < this.shakeUntil
    );
  }

  private frame(now: number): void {
    this.raf = null;
    const dtMs = Math.min(50, now - this.lastFrame);
    this.lastFrame = now;
    const dt = dtMs / 1000;

    // timers
    if (this.timers.length) {
      const due = this.timers.filter((t) => t.at <= now);
      this.timers = this.timers.filter((t) => t.at > now);
      for (const t of due) t.fn();
    }

    this.updateParticles(dt, dtMs);
    this.updateStickers(dtMs);
    this.updateBall(dt, dtMs);

    // pet transform
    let pt: PetTransform | null = null;
    if (this.transform) {
      const t = Math.min(1, (now - this.transform.start) / this.transform.ms);
      pt = this.transform.fn(t);
      if (t >= 1) {
        this.transform = null;
        pt = null;
      }
    }

    // shake
    let shake: { x: number; y: number } | null = null;
    if (now < this.shakeUntil) {
      const k = (this.shakeUntil - now) / 650;
      shake = { x: (Math.random() * 2 - 1) * this.shakeAmp * k, y: (Math.random() * 2 - 1) * this.shakeAmp * k };
    }
    this.onFrame?.(pt, shake);

    this.draw();

    if (this.hasWork(now)) {
      this.raf = requestAnimationFrame((t) => this.frame(t));
    } else {
      this.ctx.clearRect(0, 0, this.width, this.height);
      this.onFrame?.(null, null);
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
      if (p.age >= p.ttlMs) continue;
      if (p.gravity) p.vy += p.gravity * dt;
      if (p.drag) {
        const f = Math.max(0, 1 - p.drag * dt);
        p.vx *= f;
        p.vy *= f;
      }
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      if (p.spin) p.rot += p.spin * dt;
      if (p.floorY !== undefined) {
        const bottom = p.kind === 'sprite' ? p.y + p.size / 2 : p.y;
        if (bottom > p.floorY && p.vy > 0) {
          const over = bottom - p.floorY;
          p.y -= over;
          p.vy = -p.vy * (p.bounce ?? 0.4);
          p.vx *= 0.8;
          if (p.spin) p.spin *= 0.6;
          if (Math.abs(p.vy) < 30) p.vy = 0;
        }
      }
      if (p.kind === 'sprite') p.frame = Math.floor(p.age / 120);
      if (p.y > this.height + 100 || p.x < -200 || p.x > this.width + 200) continue;
      keep.push(p);
    }
    this.particles = keep;
  }

  private updateStickers(dtMs: number): void {
    for (const s of this.stickers) s.age += dtMs;
    this.stickers = this.stickers.filter((s) => !s.dead && s.age < s.ttlMs);
  }

  private updateBall(dt: number, dtMs: number): void {
    const b = this.ball;
    if (!b) return;
    b.age += dtMs;
    const pet = this.petCenter;
    if (b.fadeAge !== null) {
      b.fadeAge += dtMs;
      if (b.fadeAge > 1200) this.ball = null;
      return;
    }
    if (b.carried) {
      b.x = pet.x + pet.facing * pet.width * 0.42;
      b.y = pet.feetY - pet.height * 0.35;
      // The state machine ends fetch with a sit: drop the ball then.
      if (pet.mode !== 'trick') {
        b.carried = false;
        b.dropped = true;
        b.y = b.floorY - b.radius;
        b.vx = 0;
        b.vy = 0;
        b.fadeAge = 0;
      }
      return;
    }
    b.vy += 1500 * dt;
    b.x += b.vx * dt;
    b.y += b.vy * dt;
    b.rot += (b.vx / b.radius) * dt;
    const floor = b.floorY - b.radius;
    if (b.y >= floor) {
      b.y = floor;
      if (Math.abs(b.vy) > 60) {
        b.vy = -b.vy * 0.55;
      } else {
        b.vy = 0;
      }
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
    // Pickup when the pet arrives.
    if (b.landed && pet.mode === 'trick' && Math.abs(pet.x - b.x) < pet.width * 0.5 && Math.abs(pet.feetY - b.floorY) < 40) {
      b.carried = true;
    }
    // Nobody came: fade away.
    if (b.age > 14000) b.fadeAge = 0;
  }

  // ---------- drawing ----------

  private draw(): void {
    const ctx = this.ctx;
    ctx.clearRect(0, 0, this.width, this.height);

    for (const s of this.stickers) {
      const fadeIn = Math.min(1, s.age / 200);
      const fadeOut = Math.min(1, Math.max(0, (s.ttlMs - s.age) / 1200));
      ctx.save();
      ctx.globalAlpha = fadeIn * fadeOut;
      ctx.translate(s.x, s.y);
      ctx.rotate(s.rot);
      ctx.scale(0.9 + 0.1 * fadeIn, 0.9 + 0.1 * fadeIn);
      ctx.font = `${s.size}px "Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji", sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(s.text, 0, 0);
      ctx.restore();
    }

    for (const p of this.particles) {
      if (p.age < 0) continue;
      const life = p.age / p.ttlMs;
      const fade = p.fade === false ? 1 : life < 0.7 ? 1 : 1 - (life - 0.7) / 0.3;
      ctx.save();
      ctx.globalAlpha = Math.max(0, fade);
      const wobble = p.wobble ? Math.sin(p.age / 180) * p.wobble : 0;
      ctx.translate(p.x + wobble, p.y);
      ctx.rotate(p.rot);
      this.drawParticle(p);
      ctx.restore();
    }

    const b = this.ball;
    if (b) {
      ctx.save();
      ctx.globalAlpha = b.fadeAge === null ? 1 : Math.max(0, 1 - b.fadeAge / 1200);
      ctx.translate(b.x, b.y);
      ctx.rotate(b.rot);
      ctx.fillStyle = b.color;
      ctx.beginPath();
      ctx.arc(0, 0, b.radius, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = 'rgba(0,0,0,0.65)';
      ctx.lineWidth = Math.max(1.5, b.radius * 0.22);
      ctx.stroke();
      ctx.fillStyle = 'rgba(255,255,255,0.75)';
      ctx.beginPath();
      ctx.arc(-b.radius * 0.35, -b.radius * 0.35, b.radius * 0.28, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = 'rgba(0,0,0,0.45)';
      ctx.beginPath();
      ctx.moveTo(-b.radius, 0);
      ctx.lineTo(b.radius, 0);
      ctx.stroke();
      ctx.restore();
    }
  }

  private drawParticle(p: Particle): void {
    const ctx = this.ctx;
    const s = p.size;
    switch (p.kind) {
      case 'heart': {
        ctx.fillStyle = p.color ?? '#ff5c8a';
        ctx.strokeStyle = 'rgba(0,0,0,0.55)';
        ctx.lineWidth = Math.max(1, s * 0.12);
        ctx.beginPath();
        const r = s / 4;
        ctx.moveTo(0, s / 2);
        ctx.bezierCurveTo(-s / 2, 0, -s / 2 + r, -s / 2, 0, -s / 6);
        ctx.bezierCurveTo(s / 2 - r, -s / 2, s / 2, 0, 0, s / 2);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
        break;
      }
      case 'confetti':
        ctx.fillStyle = p.color ?? '#fc0';
        ctx.fillRect(-s / 2, -s / 4, s, s / 2);
        break;
      case 'spark':
        ctx.fillStyle = p.color ?? '#fff';
        ctx.shadowColor = p.color ?? '#fff';
        ctx.shadowBlur = s * 2;
        ctx.beginPath();
        ctx.arc(0, 0, s / 2, 0, Math.PI * 2);
        ctx.fill();
        break;
      case 'puff': {
        const g = ctx.createRadialGradient(0, 0, 0, 0, 0, s);
        g.addColorStop(0, p.color ?? 'rgba(255,255,255,0.8)');
        g.addColorStop(1, 'rgba(255,255,255,0)');
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(0, 0, s, 0, Math.PI * 2);
        ctx.fill();
        break;
      }
      case 'star': {
        ctx.fillStyle = p.color ?? '#ffd166';
        ctx.strokeStyle = 'rgba(0,0,0,0.5)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        for (let i = 0; i < 10; i++) {
          const rr = i % 2 === 0 ? s : s * 0.45;
          const a = (i / 10) * Math.PI * 2 - Math.PI / 2;
          const x = Math.cos(a) * rr;
          const y = Math.sin(a) * rr;
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
        break;
      }
      case 'emoji':
        ctx.font = `${s}px "Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji", sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(p.text ?? '✨', 0, 0);
        break;
      case 'sprite': {
        ctx.imageSmoothingEnabled = false;
        const w = s;
        const h = (s * this.sprite.frameHeight) / this.sprite.frameWidth;
        this.sprite.drawFrameTo(ctx, 'fall', p.frame, -w / 2, -h / 2, w, h);
        break;
      }
    }
  }
}
