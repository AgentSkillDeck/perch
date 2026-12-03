/**
 * The seasonal decoration along the bottom of the work area (src/shared/seasons/events.ts EdgeKind): snow settled on
 * the edge, a string of fairy lights, a few pumpkins in the corners, little Christmas trees in the corners (on the
 * lights, or on the snow), or New Year streamers and confetti (on the snow in the north).
 *
 * Cost: it is a static 2D canvas, drawn ONCE when the kind, the work box or the pixel ratio changes, and never again
 * (no CSS animation, no timer, no per-frame work), so a pet at rest still presents 0 frames (render-tiers.ts). It
 * takes no clicks (`pointer-events: none`, never in the hit regions). The one-off snowfall that settles it is the
 * effects layer's ordinary particles, skipped under reduced motion and on Low quality / battery.
 */
import type { EdgeKind } from '../../shared/seasons/events.js';

export interface EdgeBox {
  left: number;
  right: number;
  bottom: number;
}

/** Strip height per kind, CSS px. */
export const EDGE_HEIGHT: Readonly<Record<EdgeKind, number>> = {
  snow: 18,
  lights: 22,
  pumpkins: 30,
  christmas: 30,
  'christmas-snow': 30,
  newyear: 28,
  'newyear-snow': 28,
};

/** Deterministic 0..1 noise so a redraw (resize, display change) gives the same drift. */
function rand(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Snow drift top edge, y offset from the strip's top for each x step (pure, tested): low rolling hills, thicker at
 * the corners where snow piles up, never thinner than a few px so the edge reads as snow.
 */
export function driftProfile(width: number, height: number, step = 6, seed = 7): number[] {
  const r = rand(seed);
  const p1 = r() * Math.PI * 2;
  const p2 = r() * Math.PI * 2;
  const out: number[] = [];
  for (let x = 0; x <= width + step; x += step) {
    const u = width > 0 ? x / width : 0;
    const corner = Math.max(0, 1 - Math.min(u, 1 - u) * 8); // 1 at the corners, 0 from 12 % in
    const hills = 0.5 + 0.25 * Math.sin(x / 90 + p1) + 0.15 * Math.sin(x / 37 + p2) + 0.1 * (r() - 0.5);
    const depth = Math.min(1, 0.35 + 0.4 * hills + 0.35 * corner); // fraction of the strip that is snow
    out.push(Math.round((1 - depth) * height * 10) / 10);
  }
  return out;
}

function drawSnow(g: CanvasRenderingContext2D, w: number, h: number): void {
  const step = 6;
  const prof = driftProfile(w, h, step);
  g.beginPath();
  g.moveTo(0, h);
  prof.forEach((y, i) => g.lineTo(i * step, y));
  g.lineTo(w, h);
  g.closePath();
  const grad = g.createLinearGradient(0, 0, 0, h);
  grad.addColorStop(0, '#ffffff');
  grad.addColorStop(0.45, '#f1f5fb');
  grad.addColorStop(1, '#d5e0ee');
  g.fillStyle = grad;
  g.fill();
  // a soft blue-grey rim so the snow reads on a white desktop too
  g.beginPath();
  prof.forEach((y, i) => (i === 0 ? g.moveTo(0, y) : g.lineTo(i * step, y)));
  g.strokeStyle = 'rgba(95, 120, 160, 0.55)';
  g.lineWidth = 1.2;
  g.stroke();
  // a few flakes resting on top
  const r = rand(11);
  g.fillStyle = 'rgba(255, 255, 255, 0.95)';
  for (let x = 20; x < w; x += 40 + r() * 80) {
    const i = Math.min(prof.length - 1, Math.round(x / step));
    g.beginPath();
    g.arc(x, prof[i] - 1.5 - r() * 3, 1 + r() * 1.2, 0, Math.PI * 2);
    g.fill();
  }
}

const BULBS = ['#ff5d5d', '#ffd166', '#5ad17a', '#5bc0ff', '#c792ea'];

function drawLights(g: CanvasRenderingContext2D, w: number, h: number): void {
  const span = 120;
  const top = 3;
  const sag = 7;
  const wireY = (x: number) => top + sag * Math.sin(((x % span) / span) * Math.PI);
  g.beginPath();
  for (let x = 0; x <= w; x += 4) (x === 0 ? g.moveTo(x, wireY(x)) : g.lineTo(x, wireY(x)));
  g.strokeStyle = 'rgba(60, 70, 60, 0.7)';
  g.lineWidth = 1.2;
  g.stroke();
  let n = 0;
  for (let x = 15; x < w; x += 30, n++) {
    const y = wireY(x) + 6;
    const c = BULBS[n % BULBS.length];
    const glow = g.createRadialGradient(x, y, 0, x, y, 8);
    glow.addColorStop(0, `${c}aa`);
    glow.addColorStop(1, `${c}00`);
    g.fillStyle = glow;
    g.beginPath();
    g.arc(x, y, 8, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = c;
    g.beginPath();
    g.ellipse(x, y, 2.6, 3.6, 0, 0, Math.PI * 2);
    g.fill();
  }
}

function drawPumpkins(g: CanvasRenderingContext2D, w: number, h: number): void {
  g.font = `${Math.round(h * 0.8)}px "Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji", sans-serif`;
  g.textBaseline = 'bottom';
  g.textAlign = 'center';
  // a few in each corner, clear of the middle where the pet usually walks
  const spots = [18, 46, 70].flatMap((d) => [d, w - d]);
  spots.forEach((x, i) => {
    const s = i % 3 === 1 ? 0.75 : 1;
    g.save();
    g.translate(x, h);
    g.scale(s, s);
    g.fillText('🎃', 0, 0);
    g.restore();
  });
}

/** A few emoji standing on a baseline in both corners, clear of the middle where the pet usually walks. */
function cornerEmoji(g: CanvasRenderingContext2D, w: number, base: number, size: number, glyphs: readonly string[], insets: readonly number[]): void {
  g.font = `${Math.round(size)}px "Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji", sans-serif`;
  g.textBaseline = 'bottom';
  g.textAlign = 'center';
  insets.forEach((d, i) => {
    const glyph = glyphs[i % glyphs.length];
    const s = i % 2 === 1 ? 0.72 : 1;
    for (const x of [d, w - d]) {
      g.save();
      g.translate(x, base);
      g.scale(s, s);
      g.fillText(glyph, 0, 0);
      g.restore();
    }
  });
}

/** Christmas: little trees (and a present) in the corners, on the fairy lights or on the snow. */
function drawChristmas(g: CanvasRenderingContext2D, w: number, h: number, snow: boolean): void {
  const snowH = EDGE_HEIGHT.snow;
  if (snow) {
    g.save();
    g.translate(0, h - snowH);
    drawSnow(g, w, snowH);
    g.restore();
  } else {
    drawLights(g, w, EDGE_HEIGHT.lights);
  }
  // trees stand in the snow (a few px in), or on the floor of the strip
  cornerEmoji(g, w, snow ? h - 4 : h, h * 0.8, ['🎄', '🎁', '🎄'], [18, 42, 66]);
}

const CONFETTI = ['#ff5d8f', '#ffd166', '#5ad17a', '#5bc0ff', '#c792ea', '#ff9f43'];

/** New Year: two scalloped streamers along the top of the strip and confetti scattered below (or on the snow). */
function drawNewYear(g: CanvasRenderingContext2D, w: number, h: number, snow: boolean): void {
  const snowH = EDGE_HEIGHT.snow;
  if (snow) {
    g.save();
    g.translate(0, h - snowH);
    drawSnow(g, w, snowH);
    g.restore();
  }
  const streamer = (span: number, sag: number, phase: number, color: string) => {
    const y = (x: number) => 2 + sag * Math.sin((((x + phase) % span) / span) * Math.PI);
    g.beginPath();
    for (let x = 0; x <= w; x += 4) (x === 0 ? g.moveTo(x, y(x)) : g.lineTo(x, y(x)));
    g.strokeStyle = color;
    g.lineWidth = 2.4;
    g.lineCap = 'round';
    g.stroke();
  };
  streamer(140, 7, 0, 'rgba(255, 209, 102, 0.95)');
  streamer(110, 5, 55, 'rgba(199, 146, 234, 0.9)');
  // confetti: small rotated bits, denser in the corners, resting on the snow or the floor of the strip
  const r = rand(23);
  const top = snow ? h - snowH + 6 : 12;
  for (let x = 6; x < w; x += 7 + r() * 22) {
    const u = w > 0 ? x / w : 0;
    const corner = Math.max(0, 1 - Math.min(u, 1 - u) * 6);
    if (r() > 0.45 + 0.5 * corner) continue;
    const y = top + r() * (h - top - 3);
    g.save();
    g.translate(x, y);
    g.rotate(r() * Math.PI);
    g.fillStyle = CONFETTI[Math.floor(r() * CONFETTI.length)];
    g.fillRect(-2.2, -1.1, 4.4, 2.2);
    g.restore();
  }
  cornerEmoji(g, w, h, h * 0.7, ['🎉', '🎈'], [18, 42]);
}

/** The edge canvas: mount once, `apply` on every config / layout change; it redraws only when something changed. */
export class SeasonEdge {
  private readonly canvas: HTMLCanvasElement;
  private key = '';

  constructor(parent: HTMLElement) {
    this.canvas = document.createElement('canvas');
    this.canvas.id = 'season-edge';
    this.canvas.hidden = true;
    this.canvas.setAttribute('aria-hidden', 'true');
    parent.prepend(this.canvas);
  }

  get kind(): EdgeKind | null {
    return this.canvas.hidden ? null : ((this.canvas.dataset.kind as EdgeKind) ?? null);
  }

  apply(kind: EdgeKind | null, box: EdgeBox, dpr: number): void {
    const width = Math.max(0, Math.round(box.right - box.left));
    const key = kind ? `${kind}|${Math.round(box.left)}|${width}|${Math.round(box.bottom)}|${dpr}` : '';
    if (key === this.key) return;
    this.key = key;
    if (!kind || width === 0) {
      this.canvas.hidden = true;
      return;
    }
    const h = EDGE_HEIGHT[kind];
    const c = this.canvas;
    c.dataset.kind = kind;
    c.style.left = `${Math.round(box.left)}px`;
    c.style.top = `${Math.round(box.bottom - h)}px`;
    c.style.width = `${width}px`;
    c.style.height = `${h}px`;
    c.width = Math.round(width * dpr);
    c.height = Math.round(h * dpr);
    const g = c.getContext('2d');
    if (g) {
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      g.clearRect(0, 0, width, h);
      if (kind === 'snow') drawSnow(g, width, h);
      else if (kind === 'lights') drawLights(g, width, h);
      else if (kind === 'pumpkins') drawPumpkins(g, width, h);
      else if (kind === 'christmas' || kind === 'christmas-snow') drawChristmas(g, width, h, kind === 'christmas-snow');
      else if (kind === 'newyear' || kind === 'newyear-snow') drawNewYear(g, width, h, kind === 'newyear-snow');
    }
    c.hidden = false;
  }
}
