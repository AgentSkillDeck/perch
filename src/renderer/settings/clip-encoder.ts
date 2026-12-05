/**
 * The Den's video encoder for "Meet my Perch" clips: WebCodecs' VideoEncoder (its own threads, faster than real
 * time), H.264 into an MP4 (src/shared/mp4.ts) where this computer can, else VP9 or VP8 into a WebM
 * (src/shared/webm.ts). It runs only while a clip is being made and is closed afterwards. Nothing is uploaded.
 */
import { muxMp4, sampleDurations, type Mp4Sample } from '../../shared/mp4.js';
import { VERTICAL_FPS, type ClipExt } from '../../shared/vertical-clip.js';
import { muxWebm, type WebmFrame } from '../../shared/webm.js';

export interface ClipCodec {
  ext: ClipExt;
  codec: string;
}

/** H.264 at level 4.0 (1080x1920 needs it): high, main, then baseline; the first the encoder takes wins. */
const AVC = ['avc1.640028', 'avc1.4d0028', 'avc1.42002a'];
/** WebM: VP9 (profile 0, level 4.0, 8-bit), then VP8 */
const WEBM = ['vp09.00.40.08', 'vp8'];

/** Test the WebM fallback on a computer that has H.264: `localStorage.setItem("perch.clipForceWebm", "1")` in the Den. */
export function webmForced(): boolean {
  try {
    return localStorage.getItem('perch.clipForceWebm') === '1';
  } catch {
    return false;
  }
}

/** The codec to use at this size, or null when this computer can encode neither. */
export async function pickCodec(width: number, height: number, bitrate: number, forceWebm = webmForced()): Promise<ClipCodec | null> {
  if (typeof VideoEncoder === 'undefined') return null;
  const tries: ClipCodec[] = [...(forceWebm ? [] : AVC.map((codec) => ({ ext: 'mp4' as const, codec }))), ...WEBM.map((codec) => ({ ext: 'webm' as const, codec }))];
  for (const c of tries) {
    try {
      const r = await VideoEncoder.isConfigSupported(config(c, width, height, bitrate));
      if (r.supported) return c;
    } catch {
      /* try the next */
    }
  }
  return null;
}

function config(c: ClipCodec, width: number, height: number, bitrate: number): VideoEncoderConfig {
  return { codec: c.codec, width, height, bitrate, framerate: VERTICAL_FPS, latencyMode: 'quality', ...(c.ext === 'mp4' ? { avc: { format: 'avc' } } : {}) };
}

/** If the encoder makes no progress for this long, give up (the Den says so and the buttons come back). */
const STALL_MS = 20_000;

function within<T>(p: Promise<T>, ms = STALL_MS): Promise<T> {
  let t = 0;
  return Promise.race([p, new Promise<never>((_, reject) => (t = window.setTimeout(() => reject(new Error('stalled')), ms)))]).finally(() => clearTimeout(t));
}

/** Yield to the page for one task. A MessageChannel hop, which a hidden window does not throttle. */
export function breathe(): Promise<void> {
  return new Promise((resolve) => {
    const ch = new MessageChannel();
    ch.port1.onmessage = () => {
      ch.port1.close();
      resolve();
    };
    ch.port2.postMessage(0);
  });
}

export class ClipEncoder {
  private readonly enc: VideoEncoder;
  private readonly mp4: Mp4Sample[] = [];
  private readonly webm: WebmFrame[] = [];
  private readonly stamps: number[] = [];
  private avcC: Uint8Array | null = null;
  private failed: Error | null = null;
  private readonly frameUs = 1_000_000 / VERTICAL_FPS;

  constructor(
    readonly codec: ClipCodec,
    readonly width: number,
    readonly height: number,
    bitrate: number,
  ) {
    this.enc = new VideoEncoder({
      output: (chunk, meta) => {
        const data = new Uint8Array(chunk.byteLength);
        chunk.copyTo(data);
        this.stamps.push(chunk.timestamp);
        if (codec.ext === 'webm') {
          this.webm.push({ data, timestampUs: chunk.timestamp, key: chunk.type === 'key' });
          return;
        }
        this.mp4.push({ data, durationUs: chunk.duration ?? this.frameUs, key: chunk.type === 'key' });
        const d = meta?.decoderConfig?.description;
        if (d && !this.avcC) this.avcC = d instanceof ArrayBuffer ? new Uint8Array(d.slice(0)) : new Uint8Array((d as ArrayBufferView).buffer.slice(0));
      },
      error: (e) => (this.failed = e instanceof Error ? e : new Error(String(e))),
    });
    this.enc.configure(config(codec, width, height, bitrate));
  }

  /** Encode the canvas as frame `f` (a key frame every 2 s), then let the encoder catch up. */
  async add(canvas: HTMLCanvasElement | OffscreenCanvas, f: number): Promise<void> {
    if (this.failed) throw this.failed;
    const vf = new VideoFrame(canvas, { timestamp: Math.round(f * this.frameUs), duration: Math.round(this.frameUs) });
    this.enc.encode(vf, { keyFrame: f % (VERTICAL_FPS * 2) === 0 });
    vf.close();
    // not with timers: a hidden Den's timers are throttled
    while (this.enc.encodeQueueSize > 4 && !this.failed) await within(new Promise((r) => this.enc.addEventListener('dequeue', r, { once: true })));
  }

  /** Finish and wrap the file; `total` frames were added. */
  async finish(total: number): Promise<Uint8Array> {
    await within(this.enc.flush());
    this.close();
    if (this.failed) throw this.failed;
    const endUs = Math.round(total * this.frameUs);
    if (this.codec.ext === 'webm') {
      if (!this.webm.length) throw new Error('no-output');
      return muxWebm({ width: this.width, height: this.height, codecId: this.codec.codec === 'vp8' ? 'V_VP8' : 'V_VP9', frames: this.webm, durationUs: endUs });
    }
    if (!this.avcC || !this.mp4.length) throw new Error('no-output');
    sampleDurations(this.mp4, this.stamps, endUs);
    return muxMp4({ width: this.width, height: this.height, avcC: this.avcC, samples: this.mp4 });
  }

  close(): void {
    if (this.enc.state !== 'closed') this.enc.close();
  }
}
