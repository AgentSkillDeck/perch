import type { PetManifest } from '../../shared/pet-format.js';
import { resolveAnimation } from '../../shared/pet-format.js';

/**
 * Loads a sprite sheet and draws single frames onto the pet canvas at the
 * sheet's native frame size. CSS scales the canvas (image-rendering: pixelated).
 * Frame stepping runs at the animation's own fps with setTimeout, not rAF.
 */
export class Sprite {
  readonly canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private image: HTMLImageElement | null = null;
  private manifest: PetManifest | null = null;
  private url = '';
  private animName = 'idle';
  private frame = 0;
  private timer: number | null = null;
  private paused = false;
  private onFrameDrawn: (() => void) | null = null;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) throw new Error('2d context unavailable');
    this.ctx = ctx;
    this.ctx.imageSmoothingEnabled = false;
  }

  get ready(): boolean {
    return !!this.image && !!this.manifest;
  }

  get sheet(): HTMLImageElement | null {
    return this.image;
  }

  get pack(): PetManifest | null {
    return this.manifest;
  }

  get frameWidth(): number {
    return this.manifest?.frameWidth ?? 64;
  }

  get frameHeight(): number {
    return this.manifest?.frameHeight ?? 64;
  }

  setFrameListener(cb: () => void): void {
    this.onFrameDrawn = cb;
  }

  load(manifest: PetManifest, url: string): void {
    this.manifest = manifest;
    this.canvas.width = manifest.frameWidth ?? 64;
    this.canvas.height = manifest.frameHeight ?? 64;
    this.ctx.imageSmoothingEnabled = false;
    if (url === this.url && this.image) {
      this.restart();
      return;
    }
    this.url = url;
    this.image = null;
    const img = new Image();
    // the sheet comes from perch-pet:// (cross-origin to file://); without this the canvas is tainted and
    // getImageData throws, so the pixel pets could not be clicked (review H2)
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      if (this.url !== url) return;
      this.image = img;
      this.restart();
    };
    img.onerror = () => window.perch.log(`failed to load sheet ${url}`);
    img.src = url;
  }

  /** Switch animation (no-op if unchanged). Falls back per the pack format rules. */
  setAnimation(name: string): void {
    const resolved = this.manifest ? resolveAnimation(this.manifest, name) : 'idle';
    if (resolved === this.animName) return;
    this.animName = resolved;
    this.frame = 0;
    this.restart();
  }

  setPaused(paused: boolean): void {
    if (this.paused === paused) return;
    this.paused = paused;
    if (paused) this.stopTimer();
    else this.restart();
  }

  private restart(): void {
    this.stopTimer();
    this.draw();
    if (!this.paused) this.scheduleNext();
  }

  private stopTimer(): void {
    if (this.timer !== null) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  }

  private scheduleNext(): void {
    const a = this.manifest?.animations?.[this.animName];
    if (!a || a.frames <= 1) return;
    const loop = a.loop !== false;
    if (!loop && this.frame >= a.frames - 1) return;
    this.timer = window.setTimeout(() => {
      this.timer = null;
      this.frame = (this.frame + 1) % a.frames;
      this.draw();
      this.scheduleNext();
    }, 1000 / a.fps);
  }

  private draw(): void {
    const m = this.manifest;
    const img = this.image;
    this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    if (!m || !img) return;
    const anims = m.animations ?? {};
    const a = anims[this.animName] ?? anims.idle;
    if (!a) return;
    const fw = m.frameWidth ?? 64;
    const fh = m.frameHeight ?? 64;
    const col = Math.min(this.frame, a.frames - 1);
    this.ctx.drawImage(img, col * fw, a.row * fh, fw, fh, 0, 0, fw, fh);
    this.onFrameDrawn?.();
  }

  /** Draw a frame of an animation into another context (used by pet rain). */
  drawFrameTo(ctx: CanvasRenderingContext2D, anim: string, frame: number, x: number, y: number, w: number, h: number): void {
    const m = this.manifest;
    const img = this.image;
    if (!m || !img) return;
    const a = (m.animations ?? {})[resolveAnimation(m, anim)];
    if (!a) return;
    const fw = m.frameWidth ?? 64;
    const fh = m.frameHeight ?? 64;
    const col = frame % a.frames;
    ctx.drawImage(img, col * fw, a.row * fh, fw, fh, x, y, w, h);
  }

  /**
   * Pixel-precise hit test in frame coordinates (0..frameWidth, 0..frameHeight),
   * already un-mirrored by the caller. Counts a 3×3 neighbourhood so thin
   * outlines are easy to grab.
   */
  hitPixel(fx: number, fy: number): boolean {
    const w = this.canvas.width;
    const h = this.canvas.height;
    const x0 = Math.max(0, Math.floor(fx) - 1);
    const y0 = Math.max(0, Math.floor(fy) - 1);
    const x1 = Math.min(w - 1, Math.floor(fx) + 1);
    const y1 = Math.min(h - 1, Math.floor(fy) + 1);
    if (x1 < x0 || y1 < y0) return false;
    let data: Uint8ClampedArray;
    try {
      data = this.ctx.getImageData(x0, y0, x1 - x0 + 1, y1 - y0 + 1).data;
    } catch {
      return true; // a tainted canvas degrades to a bounding-box hit instead of breaking input
    }
    for (let i = 3; i < data.length; i += 4) if (data[i] > 40) return true;
    return false;
  }
}
