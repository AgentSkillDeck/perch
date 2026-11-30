/**
 * Pointer gesture recogniser for the pet: tap, double tap, long press, drag.
 * Pure-ish (DOM events in, callbacks out) so it is easy to reason about.
 */

export const DRAG_THRESHOLD_PX = 4;
export const LONG_PRESS_MS = 500;
export const DOUBLE_TAP_MS = 260;

export interface GestureCallbacks {
  onTap(x: number, y: number): void;
  onDoubleTap(x: number, y: number): void;
  onLongPress(x: number, y: number): void;
  onDragStart(x: number, y: number): void;
  onDragMove(x: number, y: number): void;
  onDragEnd(x: number, y: number, vx: number, vy: number): void;
}

interface Sample {
  x: number;
  y: number;
  t: number;
}

export class GestureTracker {
  private down: Sample | null = null;
  private dragging = false;
  private longPressTimer: number | null = null;
  private longPressed = false;
  private tapTimer: number | null = null;
  private lastTapAt = 0;
  private samples: Sample[] = [];

  constructor(private readonly cb: GestureCallbacks) {}

  get isDragging(): boolean {
    return this.dragging;
  }

  get isDown(): boolean {
    return this.down !== null;
  }

  pointerDown(x: number, y: number, now = performance.now()): void {
    this.down = { x, y, t: now };
    this.dragging = false;
    this.longPressed = false;
    this.samples = [{ x, y, t: now }];
    this.clearLongPress();
    this.longPressTimer = window.setTimeout(() => {
      this.longPressTimer = null;
      if (this.down && !this.dragging) {
        this.longPressed = true;
        this.cb.onLongPress(this.down.x, this.down.y);
      }
    }, LONG_PRESS_MS);
  }

  pointerMove(x: number, y: number, now = performance.now()): void {
    if (!this.down) return;
    this.samples.push({ x, y, t: now });
    if (this.samples.length > 6) this.samples.shift();
    if (!this.dragging) {
      if (this.longPressed) return;
      const dx = x - this.down.x;
      const dy = y - this.down.y;
      if (Math.hypot(dx, dy) < DRAG_THRESHOLD_PX) return;
      this.dragging = true;
      this.clearLongPress();
      this.cancelPendingTap();
      this.cb.onDragStart(x, y);
    }
    this.cb.onDragMove(x, y);
  }

  pointerUp(x: number, y: number, now = performance.now()): void {
    if (!this.down) return;
    const wasDragging = this.dragging;
    const wasLong = this.longPressed;
    this.clearLongPress();
    this.down = null;
    this.dragging = false;
    if (wasDragging) {
      const v = this.velocity(now);
      this.cb.onDragEnd(x, y, v.vx, v.vy);
      return;
    }
    if (wasLong) return;
    // tap vs double tap
    if (this.tapTimer !== null && now - this.lastTapAt <= DOUBLE_TAP_MS) {
      this.cancelPendingTap();
      this.lastTapAt = 0;
      this.cb.onDoubleTap(x, y);
      return;
    }
    this.lastTapAt = now;
    this.tapTimer = window.setTimeout(() => {
      this.tapTimer = null;
      this.cb.onTap(x, y);
    }, DOUBLE_TAP_MS);
  }

  cancel(): void {
    this.clearLongPress();
    this.cancelPendingTap();
    if (this.dragging) {
      const last = this.samples[this.samples.length - 1];
      this.cb.onDragEnd(last?.x ?? 0, last?.y ?? 0, 0, 0);
    }
    this.down = null;
    this.dragging = false;
  }

  private velocity(now: number): { vx: number; vy: number } {
    const recent = this.samples.filter((s) => now - s.t <= 120);
    if (recent.length < 2) return { vx: 0, vy: 0 };
    const a = recent[0];
    const b = recent[recent.length - 1];
    const dt = Math.max(16, b.t - a.t) / 1000;
    return { vx: (b.x - a.x) / dt, vy: (b.y - a.y) / dt };
  }

  private clearLongPress(): void {
    if (this.longPressTimer !== null) {
      clearTimeout(this.longPressTimer);
      this.longPressTimer = null;
    }
  }

  private cancelPendingTap(): void {
    if (this.tapTimer !== null) {
      clearTimeout(this.tapTimer);
      this.tapTimer = null;
    }
  }
}
