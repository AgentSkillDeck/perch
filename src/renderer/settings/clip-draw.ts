/**
 * Drawing for "Meet my Perch" clips (both the 3D clip, meet-clip.ts, and the GIF one, vertical-clip.ts): the soft
 * backdrop, the caption, the small watermark, the pet's speech bubble, the real pet's photo and the end card. Sizes
 * follow the preset's layout (src/shared/vertical-clip.ts clipLayout), so 9:16 and 1:1 both look right.
 */
import { PERCH_URL_TEXT, WATERMARK_TEXT, type ClipLayout } from '../../shared/vertical-clip.js';

export const MARK_URL = new URL('./mark.svg', import.meta.url).href;
export const FONT = '-apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif';
const INK = '#1a1206';
const SOFT = '#7a5a43';
const ORANGE = '#e2672b';

export type Ctx = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

export function loadImage(src: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

export function roundRect(ctx: Ctx, x: number, y: number, w: number, h: number, r: number): void {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

export function fitText(ctx: Ctx, text: string, weight: string, size: number, max: number): number {
  let s = size;
  ctx.font = `${weight} ${s}px ${FONT}`;
  while (s > 24 && ctx.measureText(text).width > max) {
    s -= 4;
    ctx.font = `${weight} ${s}px ${FONT}`;
  }
  return s;
}

/** The warm studio backdrop with a soft floor glow where the pet stands (`floorY`; drawn once per clip, then copied). */
export function paintBackdrop(ctx: Ctx, L: ClipLayout, floorY = L.feetY): void {
  const g = ctx.createLinearGradient(0, 0, 0, L.height);
  g.addColorStop(0, '#fff6ec');
  g.addColorStop(0.62, '#ffe9d6');
  g.addColorStop(1, '#ffd9bd');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, L.width, L.height);
  const r = L.petPx * 0.9;
  const glow = ctx.createRadialGradient(L.width / 2, floorY, 0, L.width / 2, floorY, r);
  glow.addColorStop(0, 'rgba(255,255,255,0.75)');
  glow.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = glow;
  ctx.save();
  ctx.translate(L.width / 2, floorY);
  ctx.scale(1, 0.28);
  ctx.translate(-L.width / 2, -floorY);
  ctx.beginPath();
  ctx.arc(L.width / 2, floorY, r, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

/** The line at the top of the frame; `alpha` fades it (and slides it up a touch as it comes in). */
export function caption(ctx: Ctx, L: ClipLayout, text: string, alpha: number): void {
  if (!text || alpha <= 0) return;
  const a = Math.min(1, alpha);
  ctx.save();
  ctx.globalAlpha = a;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = INK;
  fitText(ctx, text, '800', L.captionPx, L.width - 160);
  ctx.fillText(text, L.width / 2, L.captionY + (1 - a) * 18);
  ctx.restore();
}

/** "Perch · free desktop pet" with the mark, small and quiet, bottom centre. */
export function watermark(ctx: Ctx, L: ClipLayout, mark: HTMLImageElement | null): void {
  ctx.save();
  ctx.globalAlpha = 0.62;
  ctx.font = `600 30px ${FONT}`;
  ctx.textBaseline = 'middle';
  const w = ctx.measureText(WATERMARK_TEXT).width;
  const icon = mark ? 40 : 0;
  const gap = mark ? 12 : 0;
  const x = (L.width - (icon + gap + w)) / 2;
  if (mark) ctx.drawImage(mark, x, L.watermarkY - icon / 2, icon, icon);
  ctx.fillStyle = SOFT;
  ctx.textAlign = 'left';
  ctx.fillText(WATERMARK_TEXT, x + icon + gap, L.watermarkY);
  ctx.restore();
}

/** The pet's speech bubble, its tail pointing at (x, y) (the top of the head), kept inside the frame. */
export function speechBubble(ctx: Ctx, L: ClipLayout, text: string, x: number, y: number, alpha: number): void {
  if (!text || alpha <= 0) return;
  ctx.save();
  ctx.globalAlpha = Math.min(1, alpha);
  const size = Math.round(L.captionPx * 0.62);
  ctx.font = `700 ${size}px ${FONT}`;
  const tw = ctx.measureText(text).width;
  const padX = size * 0.8;
  const padY = size * 0.55;
  const bw = tw + padX * 2;
  const bh = size + padY * 2;
  const tail = size * 0.6;
  const bx = Math.min(L.width - bw - 30, Math.max(30, x - bw / 2));
  const by = Math.max(30, y - tail - bh);
  ctx.shadowColor = 'rgba(122,90,67,0.22)';
  ctx.shadowBlur = 24;
  ctx.shadowOffsetY = 6;
  ctx.fillStyle = '#ffffff';
  roundRect(ctx, bx, by, bw, bh, bh / 2);
  ctx.fill();
  const tx = Math.min(bx + bw - bh / 2, Math.max(bx + bh / 2, x));
  ctx.beginPath();
  ctx.moveTo(tx - tail * 0.6, by + bh - 1);
  ctx.lineTo(tx, by + bh + tail);
  ctx.lineTo(tx + tail * 0.6, by + bh - 1);
  ctx.closePath();
  ctx.fill();
  ctx.shadowColor = 'transparent';
  ctx.fillStyle = INK;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, bx + bw / 2, by + bh / 2 + 1);
  ctx.restore();
}

/** The real pet's photo, framed like a print (it is ≤ 512 px, so it is not blown up to the full frame). */
export function drawPhoto(ctx: Ctx, L: ClipLayout, photo: HTMLImageElement, name: string): void {
  const size = Math.round(Math.min(L.width * 0.76, L.height * 0.55));
  const x = (L.width - size) / 2;
  const y = Math.round(L.captionY + (L.height - L.captionY - size) * 0.42);
  ctx.save();
  ctx.shadowColor = 'rgba(122,90,67,0.28)';
  ctx.shadowBlur = 40;
  ctx.shadowOffsetY = 14;
  ctx.fillStyle = '#ffffff';
  roundRect(ctx, x - 22, y - 22, size + 44, size + 44, 48);
  ctx.fill();
  ctx.restore();
  ctx.save();
  roundRect(ctx, x, y, size, size, 32);
  ctx.clip();
  const k = Math.max(size / photo.width, size / photo.height);
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(photo, x + (size - photo.width * k) / 2, y + (size - photo.height * k) / 2, photo.width * k, photo.height * k);
  ctx.restore();
  caption(ctx, L, `This is ${name}.`, 1);
}

/** The end card: the mark, the pet's name, "Perch · free desktop pet" and the website. `t` 0..1 through it. */
export function drawEndCard(ctx: Ctx, L: ClipLayout, name: string, mark: HTMLImageElement | null, t: number): void {
  const g = ctx.createLinearGradient(0, 0, 0, L.height);
  g.addColorStop(0, '#fff4e8');
  g.addColorStop(1, '#ffe3cc');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, L.width, L.height);
  ctx.save();
  ctx.globalAlpha = Math.min(1, 0.3 + t * 4); // a quick fade in
  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
  const markPx = Math.round(Math.min(300, L.height * 0.2));
  const block = markPx + 360;
  const top = Math.round((L.height - block) / 2);
  if (mark) ctx.drawImage(mark, L.width / 2 - markPx / 2, top, markPx, markPx);
  ctx.fillStyle = INK;
  fitText(ctx, name, '800', 112, L.width - 140);
  ctx.fillText(name, L.width / 2, top + markPx + 140);
  ctx.fillStyle = ORANGE;
  fitText(ctx, WATERMARK_TEXT, '800', 56, L.width - 140);
  ctx.fillText(WATERMARK_TEXT, L.width / 2, top + markPx + 240);
  ctx.fillStyle = SOFT;
  fitText(ctx, PERCH_URL_TEXT, '600', 46, L.width - 140);
  ctx.fillText(PERCH_URL_TEXT, L.width / 2, top + markPx + 320);
  ctx.restore();
}
