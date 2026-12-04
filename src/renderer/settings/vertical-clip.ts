/**
 * Vertical "Meet my Perch" clips, the Den side (src/shared/vertical-clip.ts has the maths): decode the 🎬 GIF with
 * ImageDecoder, draw 1080x1920 frames (the real pet's photo if the user asked, the pet looping, the end card), encode
 * them with WebCodecs' VideoEncoder (H.264, its own threads) and wrap them in an MP4 (src/shared/mp4.ts). It runs
 * faster than real time and yields to the page between frames, so the Den stays responsive; main does none of it,
 * so the pets keep moving. Nothing is uploaded.
 */
import { muxMp4, sampleDurations, type Mp4Sample } from '../../shared/mp4.js';
import { CLIP_BACKDROP } from '../../shared/scrapbook.js';
import {
  backdropOf, clipPetRegion, clipPlan, contentBox, END_CARD_MS, framePet, PERCH_URL_TEXT, VERTICAL_FPS, VERTICAL_H, VERTICAL_W, WATERMARK_TEXT, type Box, type VerticalSource,
} from '../../shared/vertical-clip.js';

const MARK_URL = new URL('./mark.svg', import.meta.url).href;
const FONT = '-apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif';
const rgb = (c: { r: number; g: number; b: number }) => `rgb(${c.r},${c.g},${c.b})`;
const INK = '#1a1206';
const SOFT = '#7a5a43';
const ORANGE = '#e2672b';

export interface MadeClip {
  mp4: Uint8Array;
  fileName: string;
  /** a frame from the middle, as a PNG data URL (the Den shows it) */
  poster: string;
  durationMs: number;
}

interface GifFrames {
  frames: ImageBitmap[];
  /** each frame's time on screen (ms) */
  delays: number[];
  width: number;
  height: number;
  totalMs: number;
}

/** H.264 at level 4.0 (1080x1920 needs it); the first config the encoder takes wins. */
const CODECS = ['avc1.640028', 'avc1.4d0028', 'avc1.42002a'];

export async function verticalSupported(): Promise<string | null> {
  if (typeof VideoEncoder === 'undefined' || typeof ImageDecoder === 'undefined') return null;
  for (const codec of CODECS) {
    try {
      const r = await VideoEncoder.isConfigSupported({ codec, width: VERTICAL_W, height: VERTICAL_H, bitrate: 8_000_000, framerate: VERTICAL_FPS, avc: { format: 'avc' } });
      if (r.supported) return codec;
    } catch {
      /* try the next */
    }
  }
  return null;
}

async function decodeGif(bytes: Uint8Array): Promise<GifFrames> {
  const dec = new ImageDecoder({ data: bytes, type: 'image/gif' });
  await dec.tracks.ready;
  const count = dec.tracks.selectedTrack?.frameCount ?? 1;
  const frames: ImageBitmap[] = [];
  const delays: number[] = [];
  for (let i = 0; i < count; i++) {
    const { image } = await dec.decode({ frameIndex: i });
    frames.push(await createImageBitmap(image));
    delays.push(Math.max(20, (image.duration ?? 83_333) / 1000));
    image.close();
  }
  dec.close();
  return { frames, delays, width: frames[0]?.width ?? 1, height: frames[0]?.height ?? 1, totalMs: delays.reduce((a, b) => a + b, 0) };
}

/** The pet's box across the whole clip (pixels that are not the backdrop, where the pet can be) and the backdrop. */
function petBox(g: GifFrames): { box: Box; bg: { r: number; g: number; b: number } } {
  const c = new OffscreenCanvas(g.width, g.height);
  const ctx = c.getContext('2d', { willReadFrequently: true });
  if (!ctx) return { box: clipPetRegion(g.width, g.height, 0), bg: CLIP_BACKDROP };
  const step = Math.max(1, Math.floor(g.frames.length / 8)); // a sample of frames is plenty
  const data: Uint8ClampedArray[] = [];
  for (let i = 0; i < g.frames.length; i += step) {
    ctx.clearRect(0, 0, g.width, g.height);
    ctx.drawImage(g.frames[i], 0, 0);
    data.push(ctx.getImageData(0, 0, g.width, g.height).data);
  }
  const bg = backdropOf(data[0], g.width, CLIP_BACKDROP);
  return { box: contentBox(data, g.width, g.height, bg, 24, clipPetRegion(g.width, g.height)), bg };
}

function loadImage(src: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function fitText(ctx: CanvasRenderingContext2D, text: string, weight: string, size: number, max: number): void {
  let s = size;
  ctx.font = `${weight} ${s}px ${FONT}`;
  while (s > 24 && ctx.measureText(text).width > max) {
    s -= 4;
    ctx.font = `${weight} ${s}px ${FONT}`;
  }
}

function caption(ctx: CanvasRenderingContext2D, text: string, alpha: number): void {
  if (alpha <= 0) return;
  ctx.save();
  ctx.globalAlpha = Math.min(1, alpha);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = INK;
  fitText(ctx, text, '800', 72, VERTICAL_W - 160);
  ctx.fillText(text, VERTICAL_W / 2, 300);
  ctx.restore();
}

function watermark(ctx: CanvasRenderingContext2D, mark: HTMLImageElement | null): void {
  ctx.save();
  ctx.globalAlpha = 0.72;
  ctx.font = `600 30px ${FONT}`;
  ctx.textAlign = 'right';
  ctx.textBaseline = 'middle';
  const x = VERTICAL_W - 56;
  const y = VERTICAL_H - 120;
  ctx.fillStyle = SOFT;
  ctx.fillText(WATERMARK_TEXT, x, y);
  if (mark) ctx.drawImage(mark, x - ctx.measureText(WATERMARK_TEXT).width - 50, y - 21, 42, 42);
  ctx.restore();
}

/** The real pet's photo, framed like a print (it is ≤ 512 px, so it is not blown up to the full frame). */
function drawPhoto(ctx: CanvasRenderingContext2D, photo: HTMLImageElement, name: string, bg: string): void {
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, VERTICAL_W, VERTICAL_H);
  const size = 820;
  const x = (VERTICAL_W - size) / 2;
  const y = 470;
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
  caption(ctx, `This is ${name}.`, 1);
}

function drawEndCard(ctx: CanvasRenderingContext2D, name: string, mark: HTMLImageElement | null, t: number): void {
  const g = ctx.createLinearGradient(0, 0, 0, VERTICAL_H);
  g.addColorStop(0, '#fff4e8');
  g.addColorStop(1, '#ffe3cc');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, VERTICAL_W, VERTICAL_H);
  ctx.save();
  ctx.globalAlpha = Math.min(1, 0.35 + t * 3); // a quick fade in
  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
  if (mark) ctx.drawImage(mark, VERTICAL_W / 2 - 150, 560, 300, 300);
  ctx.fillStyle = INK;
  fitText(ctx, name, '800', 120, VERTICAL_W - 140);
  ctx.fillText(name, VERTICAL_W / 2, 1040);
  ctx.fillStyle = ORANGE;
  ctx.font = `800 64px ${FONT}`;
  ctx.fillText('perch', VERTICAL_W / 2, 1150);
  ctx.fillStyle = SOFT;
  fitText(ctx, PERCH_URL_TEXT, '500', 44, VERTICAL_W - 140);
  ctx.fillText(PERCH_URL_TEXT, VERTICAL_W / 2, 1240);
  ctx.restore();
}

/** If the encoder makes no progress for this long, give up (the Den says so and the buttons come back). */
const STALL_MS = 20_000;

function within<T>(p: Promise<T>, ms = STALL_MS): Promise<T> {
  let t = 0;
  return Promise.race([p, new Promise<never>((_, reject) => (t = window.setTimeout(() => reject(new Error('stalled')), ms)))]).finally(() => clearTimeout(t));
}

/** Yield to the page for one task. A MessageChannel hop, which a hidden window does not throttle. */
function breathe(): Promise<void> {
  return new Promise((resolve) => {
    const ch = new MessageChannel();
    ch.port1.onmessage = () => {
      ch.port1.close();
      resolve();
    };
    ch.port2.postMessage(0);
  });
}

export interface MakeOptions {
  watermark: boolean;
  onProgress?(share: number): void;
}

/** Make the MP4. Throws when this computer can't encode H.264 (the Den says so). */
export async function makeVerticalClip(src: VerticalSource, opts: MakeOptions): Promise<MadeClip> {
  const codec = await verticalSupported();
  if (!codec) throw new Error('no-encoder');
  const gif = await decodeGif(src.gif);
  if (!gif.frames.length) throw new Error('empty');
  const photo = src.photo ? await loadImage(URL.createObjectURL(new Blob([src.photo as Uint8Array<ArrayBuffer>], { type: 'image/jpeg' }))) : null;
  const mark = await loadImage(MARK_URL);
  const plan = clipPlan(gif.totalMs, !!photo);
  const found = petBox(gif);
  const place = framePet(found.box, gif.width, gif.height);
  const BG = rgb(found.bg);

  const canvas = document.createElement('canvas');
  canvas.width = VERTICAL_W;
  canvas.height = VERTICAL_H;
  const ctx = canvas.getContext('2d', { alpha: false });
  if (!ctx) throw new Error('no-canvas');

  const samples: Mp4Sample[] = [];
  const stamps: number[] = [];
  let avcC: Uint8Array | null = null;
  let failed: Error | null = null;
  const enc = new VideoEncoder({
    output: (chunk, meta) => {
      const data = new Uint8Array(chunk.byteLength);
      chunk.copyTo(data);
      samples.push({ data, durationUs: chunk.duration ?? 1_000_000 / VERTICAL_FPS, key: chunk.type === 'key' });
      stamps.push(chunk.timestamp);
      const d = meta?.decoderConfig?.description;
      if (d && !avcC) avcC = d instanceof ArrayBuffer ? new Uint8Array(d.slice(0)) : new Uint8Array((d as ArrayBufferView).buffer.slice(0));
    },
    error: (e) => (failed = e instanceof Error ? e : new Error(String(e))),
  });
  enc.configure({ codec, width: VERTICAL_W, height: VERTICAL_H, bitrate: 8_000_000, framerate: VERTICAL_FPS, avc: { format: 'avc' }, latencyMode: 'quality' });

  // which GIF frame is on screen at time t (ms into the pet part)
  const starts: number[] = [];
  gif.delays.reduce((a, d, i) => ((starts[i] = a), a + d), 0);
  const gifFrameAt = (t: number) => {
    const m = t % gif.totalMs;
    let i = 0;
    while (i + 1 < starts.length && starts[i + 1] <= m) i++;
    return gif.frames[i];
  };

  const total = Math.round((plan.totalMs / 1000) * VERTICAL_FPS);
  const frameUs = 1_000_000 / VERTICAL_FPS;
  const midFrame = Math.round(((plan.introMs + plan.petMs / 2) / 1000) * VERTICAL_FPS);
  let poster = '';
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  try {
    for (let f = 0; f < total; f++) {
      if (failed) throw failed;
      const t = (f * 1000) / VERTICAL_FPS;
      if (photo && t < plan.introMs) {
        drawPhoto(ctx, photo, src.petName, BG);
      } else if (t < plan.introMs + plan.petMs) {
        const tp = t - plan.introMs;
        ctx.fillStyle = BG;
        ctx.fillRect(0, 0, VERTICAL_W, VERTICAL_H);
        ctx.drawImage(gifFrameAt(tp), place.dx, place.dy, place.dw, place.dh);
        if (photo) caption(ctx, `…and their Perch twin`, tp < 2200 ? 1 : 1 - (tp - 2200) / 400);
        if (opts.watermark) watermark(ctx, mark);
      } else {
        drawEndCard(ctx, src.petName, mark, (t - plan.introMs - plan.petMs) / END_CARD_MS);
      }
      if (f === midFrame) poster = canvas.toDataURL('image/png');
      const vf = new VideoFrame(canvas, { timestamp: Math.round(f * frameUs), duration: Math.round(frameUs) });
      enc.encode(vf, { keyFrame: f % (VERTICAL_FPS * 2) === 0 });
      vf.close();
      // let the encoder catch up and the page breathe (not with timers: a hidden Den's timers are throttled)
      while (enc.encodeQueueSize > 4 && !failed) await within(new Promise((r) => enc.addEventListener('dequeue', r, { once: true })));
      if (f % 3 === 0) await breathe();
      opts.onProgress?.((f + 1) / total);
    }
    await within(enc.flush());
  } finally {
    if (enc.state !== 'closed') enc.close();
    for (const b of gif.frames) b.close();
  }
  if (failed) throw failed;
  if (!avcC || !samples.length) throw new Error('no-output');
  sampleDurations(samples, stamps, Math.round(total * frameUs));
  const mp4 = muxMp4({ width: VERTICAL_W, height: VERTICAL_H, avcC, samples });
  return { mp4, fileName: src.fileName, poster, durationMs: plan.totalMs };
}
