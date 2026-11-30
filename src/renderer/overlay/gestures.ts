/**
 * Pointer gesture recogniser for the pet: press, tap, double tap, long press
 * (+ its release), drag. Pure-ish (DOM events in, callbacks out) so it is
 * easy to reason about. BEHAVIOUR_SPEC §6.
 */

export const DRAG_THRESHOLD_PX = 4;
export const LONG_PRESS_MS = 500;
export const DOUBLE_TAP_MS = 260;

export interface GestureCallbacks {
  /** pointerdown on the pet: the rig acknowledges within one frame (6% squash) */
  onPress(x: number, y: number): void;
  onTap(x: number, y: number): void;
  onDoubleTap(x: number, y: number): void;
  /** the hold crossed LONG_PRESS_MS without moving: squish begins */
  onLongPress(x: number, y: number): void;
  /** release after a long press; heldMs is measured from pointerdown */
  onLongPressEnd(x: number, y: number, heldMs: number): void;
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

  /** true between onLongPress and its release */
  get isLongPressed(): boolean {
    return this.longPressed && this.down !== null;
  }

  /** ms since pointerdown, or 0 when the pointer is up */
  heldMs(now = performance.now()): number {
    return this.down ? Math.max(0, now - this.down.t) : 0;
  }

  pointerDown(x: number, y: number, now = performance.now()): void {
    this.down = { x, y, t: now };
    this.dragging = false;
    this.longPressed = false;
    this.samples = [{ x, y, t: now }];
    this.clearLongPress();
    this.cb.onPress(x, y);
    this.longPressTimer = window.setTimeout(() => {
      this.longPressTimer = null;
      if (this.down && !this.dragging) {
        this.longPressed = true;
        this.cancelPendingTap();
        this.cb.onLongPress(this.down.x, this.down.y);
      }
    }, LONG_PRESS_MS);
  }

  pointerMove(x: number, y: number, now = performance.now()): void {
    if (!this.down) return;
    this.samples.push({ x, y, t: now });
    if (this.samples.length > 6) this.samples.shift();
    if (!this.dragging) {
      if (this.longPressed) return; // a held squish never turns into a drag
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
    const held = now - this.down.t;
    this.clearLongPress();
    this.down = null;
    this.dragging = false;
    this.longPressed = false;
    if (wasDragging) {
      const v = this.velocity(now);
      this.cb.onDragEnd(x, y, v.vx, v.vy);
      return;
    }
    if (wasLong) {
      this.cb.onLongPressEnd(x, y, held);
      return;
    }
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

  /** Abort the current gesture (blur, pointercancel). A held squish is released; a drag is dropped in place. */
  cancel(now = performance.now()): void {
    this.clearLongPress();
    this.cancelPendingTap();
    const last = this.samples[this.samples.length - 1];
    if (this.dragging) {
      this.cb.onDragEnd(last?.x ?? 0, last?.y ?? 0, 0, 0);
    } else if (this.longPressed && this.down) {
      this.cb.onLongPressEnd(last?.x ?? this.down.x, last?.y ?? this.down.y, now - this.down.t);
    }
    this.down = null;
    this.dragging = false;
    this.longPressed = false;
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
