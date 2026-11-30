// Minimal pixel canvas for procedural pixel art. Colours are [r,g,b,a] tuples.

import { encodePng } from './png.js';

export type Color = readonly [number, number, number, number];

export const TRANSPARENT: Color = [0, 0, 0, 0];

/** Parse '#rrggbb' or '#rrggbbaa' into a Color. */
export function hex(s: string, alpha = 255): Color {
  const h = s.replace('#', '');
  if (h.length !== 6 && h.length !== 8) throw new Error(`hex: bad colour ${s}`);
  const r = parseInt(h.slice(0, 2), 16);
  const g = parseInt(h.slice(2, 4), 16);
  const b = parseInt(h.slice(4, 6), 16);
  const a = h.length === 8 ? parseInt(h.slice(6, 8), 16) : alpha;
  return [r, g, b, a];
}

export class Pix {
  readonly width: number;
  readonly height: number;
  readonly data: Uint8Array;

  constructor(width: number, height: number) {
    this.width = width;
    this.height = height;
    this.data = new Uint8Array(width * height * 4);
  }

  inBounds(x: number, y: number): boolean {
    return x >= 0 && y >= 0 && x < this.width && y < this.height;
  }

  set(x: number, y: number, c: Color): void {
    x = Math.round(x);
    y = Math.round(y);
    if (!this.inBounds(x, y)) return;
    const i = (y * this.width + x) * 4;
    this.data[i] = c[0];
    this.data[i + 1] = c[1];
    this.data[i + 2] = c[2];
    this.data[i + 3] = c[3];
  }

  get(x: number, y: number): Color {
    if (!this.inBounds(x, y)) return TRANSPARENT;
    const i = (y * this.width + x) * 4;
    return [this.data[i]!, this.data[i + 1]!, this.data[i + 2]!, this.data[i + 3]!];
  }

  isOpaque(x: number, y: number): boolean {
    if (!this.inBounds(x, y)) return false;
    return this.data[(y * this.width + x) * 4 + 3]! > 0;
  }

  clear(c: Color = TRANSPARENT): void {
    for (let i = 0; i < this.width * this.height; i++) {
      this.data[i * 4] = c[0];
      this.data[i * 4 + 1] = c[1];
      this.data[i * 4 + 2] = c[2];
      this.data[i * 4 + 3] = c[3];
    }
  }

  fillRect(x: number, y: number, w: number, h: number, c: Color): void {
    const x0 = Math.round(x);
    const y0 = Math.round(y);
    for (let yy = y0; yy < y0 + h; yy++) {
      for (let xx = x0; xx < x0 + w; xx++) this.set(xx, yy, c);
    }
  }

  hline(x0: number, x1: number, y: number, c: Color): void {
    if (x1 < x0) [x0, x1] = [x1, x0];
    for (let x = x0; x <= x1; x++) this.set(x, y, c);
  }

  vline(x: number, y0: number, y1: number, c: Color): void {
    if (y1 < y0) [y0, y1] = [y1, y0];
    for (let y = y0; y <= y1; y++) this.set(x, y, c);
  }

  /** Bresenham line, inclusive of both endpoints. */
  line(x0: number, y0: number, x1: number, y1: number, c: Color): void {
    x0 = Math.round(x0);
    y0 = Math.round(y0);
    x1 = Math.round(x1);
    y1 = Math.round(y1);
    const dx = Math.abs(x1 - x0);
    const dy = -Math.abs(y1 - y0);
    const sx = x0 < x1 ? 1 : -1;
    const sy = y0 < y1 ? 1 : -1;
    let err = dx + dy;
    for (;;) {
      this.set(x0, y0, c);
      if (x0 === x1 && y0 === y1) break;
      const e2 = 2 * err;
      if (e2 >= dy) {
        err += dy;
        x0 += sx;
      }
      if (e2 <= dx) {
        err += dx;
        y0 += sy;
      }
    }
  }

  /** Filled ellipse centred on (cx, cy) with radii rx, ry (pixel centres tested). */
  fillEllipse(cx: number, cy: number, rx: number, ry: number, c: Color): void {
    if (rx <= 0 || ry <= 0) return;
    const x0 = Math.floor(cx - rx - 1);
    const x1 = Math.ceil(cx + rx + 1);
    const y0 = Math.floor(cy - ry - 1);
    const y1 = Math.ceil(cy + ry + 1);
    // Slightly generous radius so small ellipses don't collapse to a dot.
    const rx2 = (rx + 0.5) * (rx + 0.5);
    const ry2 = (ry + 0.5) * (ry + 0.5);
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const dx = x - cx;
        const dy = y - cy;
        if ((dx * dx) / rx2 + (dy * dy) / ry2 <= 1) this.set(x, y, c);
      }
    }
  }

  fillCircle(cx: number, cy: number, r: number, c: Color): void {
    this.fillEllipse(cx, cy, r, r, c);
  }

  /** Filled triangle from three points (inclusive-ish, pixel-centre sampling). */
  fillTriangle(
    x0: number, y0: number,
    x1: number, y1: number,
    x2: number, y2: number,
    c: Color,
  ): void {
    const minX = Math.floor(Math.min(x0, x1, x2));
    const maxX = Math.ceil(Math.max(x0, x1, x2));
    const minY = Math.floor(Math.min(y0, y1, y2));
    const maxY = Math.ceil(Math.max(y0, y1, y2));
    const edge = (ax: number, ay: number, bx: number, by: number, px: number, py: number): number =>
      (bx - ax) * (py - ay) - (by - ay) * (px - ax);
    const area = edge(x0, y0, x1, y1, x2, y2);
    if (area === 0) {
      this.line(x0, y0, x1, y1, c);
      this.line(x1, y1, x2, y2, c);
      return;
    }
    const sign = area > 0 ? 1 : -1;
    for (let y = minY; y <= maxY; y++) {
      for (let x = minX; x <= maxX; x++) {
        const w0 = edge(x1, y1, x2, y2, x, y) * sign;
        const w1 = edge(x2, y2, x0, y0, x, y) * sign;
        const w2 = edge(x0, y0, x1, y1, x, y) * sign;
        if (w0 >= 0 && w1 >= 0 && w2 >= 0) this.set(x, y, c);
      }
    }
  }

  /** Every transparent pixel 4-adjacent to an opaque pixel becomes `c`. */
  outline(c: Color): void {
    const src = new Uint8Array(this.data);
    const opaqueAt = (x: number, y: number): boolean =>
      x >= 0 && y >= 0 && x < this.width && y < this.height && src[(y * this.width + x) * 4 + 3]! > 0;
    for (let y = 0; y < this.height; y++) {
      for (let x = 0; x < this.width; x++) {
        if (src[(y * this.width + x) * 4 + 3]! > 0) continue;
        if (opaqueAt(x - 1, y) || opaqueAt(x + 1, y) || opaqueAt(x, y - 1) || opaqueAt(x, y + 1)) {
          this.set(x, y, c);
        }
      }
    }
  }

  /** Copy opaque pixels of `src` onto this canvas at (dx, dy). */
  blit(src: Pix, dx: number, dy: number): void {
    for (let y = 0; y < src.height; y++) {
      for (let x = 0; x < src.width; x++) {
        const i = (y * src.width + x) * 4;
        if (src.data[i + 3]! === 0) continue;
        this.set(dx + x, dy + y, [src.data[i]!, src.data[i + 1]!, src.data[i + 2]!, src.data[i + 3]!]);
      }
    }
  }

  /** Mirrored copy (left-right). */
  flipX(): Pix {
    const out = new Pix(this.width, this.height);
    for (let y = 0; y < this.height; y++) {
      for (let x = 0; x < this.width; x++) out.set(this.width - 1 - x, y, this.get(x, y));
    }
    return out;
  }

  /** Copy shifted by (dx, dy); pixels falling off the edge are dropped. */
  shifted(dx: number, dy: number): Pix {
    const out = new Pix(this.width, this.height);
    out.blit(this, dx, dy);
    return out;
  }

  /** Nearest-neighbour upscale by integer factor n. */
  scaled(n: number): Pix {
    const out = new Pix(this.width * n, this.height * n);
    for (let y = 0; y < this.height; y++) {
      for (let x = 0; x < this.width; x++) {
        const i = (y * this.width + x) * 4;
        const c: Color = [this.data[i]!, this.data[i + 1]!, this.data[i + 2]!, this.data[i + 3]!];
        if (c[3] === 0) continue;
        for (let yy = 0; yy < n; yy++) {
          for (let xx = 0; xx < n; xx++) out.set(x * n + xx, y * n + yy, c);
        }
      }
    }
    return out;
  }

  /** Replace every pixel whose alpha > 0 with `c` (keeps alpha). Used for template icons. */
  tint(c: Color): void {
    for (let i = 0; i < this.width * this.height; i++) {
      if (this.data[i * 4 + 3]! === 0) continue;
      this.data[i * 4] = c[0];
      this.data[i * 4 + 1] = c[1];
      this.data[i * 4 + 2] = c[2];
    }
  }

  toPng(): Buffer {
    return encodePng(this.width, this.height, this.data);
  }
}
