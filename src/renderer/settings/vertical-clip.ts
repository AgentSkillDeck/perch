/**
 * A "Meet my Perch" clip from a Scrapbook 🎬 GIF (src/shared/vertical-clip.ts has the maths), and the path for sprite
 * pets, which have no 3D rig (the 3D clip is meet-clip.ts): decode the GIF with ImageDecoder, draw the frames (the
 * real pet's photo if the user asked, the pet looping, the end card) and encode them (clip-encoder.ts: H.264 MP4, else
 * WebM). It runs faster than real time and yields to the page between frames, so the Den stays responsive; main does
 * none of it, so the pets keep moving. Nothing is uploaded.
 */
import { CLIP_BACKDROP } from '../../shared/scrapbook.js';
import {
  backdropOf, CLIP_BITRATE, clipLayout, clipPetRegion, clipPlan, contentBox, END_CARD_MS, framePet, VERTICAL_FPS, verticalFileName, type Box, type ClipExt, type ClipPreset,
  type VerticalSource,
} from '../../shared/vertical-clip.js';
import { breathe, ClipEncoder, pickCodec } from './clip-encoder.js';
import { caption, drawEndCard, drawPhoto, loadImage, MARK_URL, watermark } from './clip-draw.js';

const rgb = (c: { r: number; g: number; b: number }) => `rgb(${c.r},${c.g},${c.b})`;

export interface MadeClip {
  /** the video: an MP4 (H.264), or a WebM where this computer can't make H.264 */
  bytes: Uint8Array;
  ext: ClipExt;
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

/** True when this computer can make a clip at all (an H.264 or VP9/VP8 encoder, and a GIF decoder for this path). */
export async function verticalSupported(preset: ClipPreset = 'vertical'): Promise<boolean> {
  const L = clipLayout(preset);
  return typeof ImageDecoder !== 'undefined' && !!(await pickCodec(L.width, L.height, CLIP_BITRATE[preset]));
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

export interface MakeOptions {
  watermark: boolean;
  preset?: ClipPreset;
  onProgress?(share: number): void;
}

/** Make the video from a 🎬 GIF. Throws 'no-encoder' when this computer can't encode video (the Den says so). */
export async function makeVerticalClip(src: VerticalSource, opts: MakeOptions): Promise<MadeClip> {
  const preset = opts.preset ?? 'vertical';
  const L = clipLayout(preset);
  const codec = await pickCodec(L.width, L.height, CLIP_BITRATE[preset]);
  if (!codec || typeof ImageDecoder === 'undefined') throw new Error('no-encoder');
  const gif = await decodeGif(src.gif);
  if (!gif.frames.length) throw new Error('empty');
  const photo = src.photo ? await loadImage(URL.createObjectURL(new Blob([src.photo as Uint8Array<ArrayBuffer>], { type: 'image/jpeg' }))) : null;
  const mark = await loadImage(MARK_URL);
  const plan = clipPlan(gif.totalMs, !!photo);
  const found = petBox(gif);
  const place = framePet(found.box, gif.width, gif.height, L.width, L.height);
  const BG = rgb(found.bg);

  const canvas = document.createElement('canvas');
  canvas.width = L.width;
  canvas.height = L.height;
  const ctx = canvas.getContext('2d', { alpha: false });
  if (!ctx) throw new Error('no-canvas');
  const enc = new ClipEncoder(codec, L.width, L.height, CLIP_BITRATE[preset]);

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
  const midFrame = Math.round(((plan.introMs + plan.petMs / 2) / 1000) * VERTICAL_FPS);
  let poster = '';
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  let bytes: Uint8Array;
  try {
    for (let f = 0; f < total; f++) {
      const t = (f * 1000) / VERTICAL_FPS;
      if (photo && t < plan.introMs) {
        ctx.fillStyle = BG;
        ctx.fillRect(0, 0, L.width, L.height);
        drawPhoto(ctx, L, photo, src.petName);
      } else if (t < plan.introMs + plan.petMs) {
        const tp = t - plan.introMs;
        ctx.fillStyle = BG;
        ctx.fillRect(0, 0, L.width, L.height);
        ctx.drawImage(gifFrameAt(tp), place.dx, place.dy, place.dw, place.dh);
        if (photo) caption(ctx, L, `…and their Perch twin`, tp < 2200 ? 1 : 1 - (tp - 2200) / 400);
        if (opts.watermark) watermark(ctx, L, mark);
      } else {
        drawEndCard(ctx, L, src.petName, mark, (t - plan.introMs - plan.petMs) / END_CARD_MS);
      }
      if (f === midFrame) poster = canvas.toDataURL('image/png');
      await enc.add(canvas, f);
      if (f % 3 === 0) await breathe();
      opts.onProgress?.((f + 1) / total);
    }
    bytes = await enc.finish(total);
  } finally {
    enc.close();
    for (const b of gif.frames) b.close();
  }
  const fileName = codec.ext === 'mp4' && preset === 'vertical' ? src.fileName : verticalFileName(src.petName, src.species, Date.now(), preset, codec.ext);
  return { bytes, ext: codec.ext, fileName, poster, durationMs: plan.totalMs };
}
