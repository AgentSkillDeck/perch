/// <reference lib="dom" />
/// <reference lib="dom.iterable" />
/**
 * Local push-to-talk speech-to-text for the overlay renderer.
 *
 * Runs Whisper (tiny.en / base.en) fully on-device via @huggingface/transformers
 * (ONNX Runtime Web). Nothing from this module touches the transformers
 * library until `preload()` is called, so a user who never enables the
 * microphone never downloads a model.
 *
 * Browser-only (DOM + WebAudio + getUserMedia). No Node APIs.
 */
import type { AutomaticSpeechRecognitionPipeline } from '@huggingface/transformers';

export const DEFAULT_STT_MODEL = 'onnx-community/whisper-tiny.en';
export const STT_MODELS = ['onnx-community/whisper-tiny.en', 'onnx-community/whisper-base.en'] as const;

export interface SttProgress {
  status: string;
  file?: string;
  progress?: number;
}

export interface SttOptions {
  /** 'onnx-community/whisper-tiny.en' (default) | 'onnx-community/whisper-base.en' */
  model: string;
  /** Model download / load progress. */
  onProgress?(p: SttProgress): void;
  /** Mic level 0..1, ~20 Hz, for a level meter. */
  onLevel?(rms01: number): void;
  /** Auto-stop after this much trailing silence (after speech was heard). Default 1500. */
  silenceMs?: number;
  /** Hard cap on a single capture. Default 12000. */
  maxMs?: number;
  /** Called with the transcript when silence/maxMs stopped the capture on its own. */
  onAutoStop?(text: string): void;
  /**
   * Optional base URL for the ONNX Runtime wasm files
   * (`ort-wasm-simd-threaded.asyncify.{mjs,wasm}`). When omitted, the
   * library's default (jsDelivr CDN, cached locally after first load) is used.
   */
  wasmBaseUrl?: string;
}

const TARGET_RATE = 16000;
const LEVEL_INTERVAL_MS = 50;
/** RMS above this counts as "someone is talking". */
const VOICE_RMS = 0.012;
/** Below this (after speech) counts as silence. */
const SILENCE_RMS = 0.006;
/** Never transcribe clips shorter than this. */
const MIN_CLIP_MS = 300;

type AsrPipeline = AutomaticSpeechRecognitionPipeline;

// ---------------------------------------------------------------------------
// Module-level pipeline registry (one per model id)
// ---------------------------------------------------------------------------

let anyPipelineCreated = false;
const pipelines = new Map<string, Promise<AsrPipeline>>();
let envConfigured = false;

/** Small IndexedDB-backed cache implementing the subset of the Cache API transformers.js uses. */
function createIdbCache(): { match(url: string): Promise<Response | undefined>; put(url: string, res: Response): Promise<void>; delete(url: string): Promise<boolean> } | null {
  if (typeof indexedDB === 'undefined') return null;
  const DB = 'perch-stt-cache';
  const STORE = 'files';
  let dbp: Promise<IDBDatabase> | null = null;
  const open = (): Promise<IDBDatabase> => {
    if (dbp) return dbp;
    dbp = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB, 1);
      req.onupgradeneeded = () => {
        if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE);
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error ?? new Error('indexedDB open failed'));
    });
    return dbp;
  };
  const tx = <T>(mode: IDBTransactionMode, fn: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> =>
    open().then(
      (db) =>
        new Promise<T>((resolve, reject) => {
          const t = db.transaction(STORE, mode);
          const req = fn(t.objectStore(STORE));
          req.onsuccess = () => resolve(req.result);
          req.onerror = () => reject(req.error ?? new Error('indexedDB request failed'));
        }),
    );
  interface Entry {
    body: ArrayBuffer;
    type: string;
  }
  return {
    async match(url) {
      try {
        const e = (await tx<Entry | undefined>('readonly', (s) => s.get(url))) as Entry | undefined;
        if (!e) return undefined;
        return new Response(e.body, { status: 200, headers: { 'Content-Type': e.type || 'application/octet-stream', 'Content-Length': String(e.body.byteLength) } });
      } catch {
        return undefined;
      }
    },
    async put(url, res) {
      try {
        const body = await res.clone().arrayBuffer();
        await tx('readwrite', (s) => s.put({ body, type: res.headers.get('Content-Type') ?? '' } satisfies Entry, url));
      } catch (err) {
        console.warn('[stt] cache put failed', err);
      }
    },
    async delete(url) {
      try {
        await tx('readwrite', (s) => s.delete(url));
        return true;
      } catch {
        return false;
      }
    },
  };
}

async function loadTransformers(): Promise<typeof import('@huggingface/transformers')> {
  return import('@huggingface/transformers');
}

function configureEnv(tf: typeof import('@huggingface/transformers'), wasmBaseUrl?: string): void {
  if (envConfigured) return;
  envConfigured = true;
  const env = tf.env as unknown as Record<string, unknown> & {
    backends?: { onnx?: { wasm?: Record<string, unknown>; webgpu?: Record<string, unknown> } };
  };
  env.allowLocalModels = false;
  env.allowRemoteModels = true;
  env.useBrowserCache = true;
  // The overlay is served from file://, where the Cache API is unavailable;
  // a custom IndexedDB cache is consulted first and makes the model + wasm offline after one download.
  const idb = createIdbCache();
  if (idb) {
    env.useCustomCache = true;
    env.customCache = idb;
  }
  const wasm = env.backends?.onnx?.wasm;
  if (wasm) {
    if (wasmBaseUrl) {
      const base = wasmBaseUrl.endsWith('/') ? wasmBaseUrl : `${wasmBaseUrl}/`;
      wasm.wasmPaths = {
        mjs: `${base}ort-wasm-simd-threaded.asyncify.mjs`,
        wasm: `${base}ort-wasm-simd-threaded.asyncify.wasm`,
      };
    }
    // No SharedArrayBuffer without cross-origin isolation; be explicit so ORT never tries to spawn pthread workers.
    if (typeof crossOriginIsolated === 'undefined' || !crossOriginIsolated) wasm.numThreads = 1;
    wasm.proxy = false;
  }
}

function hasWebGpu(): boolean {
  return typeof navigator !== 'undefined' && 'gpu' in navigator && !!(navigator as unknown as { gpu?: unknown }).gpu;
}

/**
 * The model/dtype options the app passes to `pipeline('automatic-speech-recognition', …)`.
 * Exported so scripts/stt-check.ts runs the exact same configuration outside the renderer.
 * WebGPU: fp32 encoder for accuracy on the GPU, q8 decoder keeps the download small.
 * CPU (wasm in the renderer, onnxruntime-node in Node): everything int8 (~40 MB for tiny.en).
 */
export function asrPipelineOptions(webgpu: boolean): { device: 'webgpu' | 'wasm'; dtype: 'q8' | { encoder_model: 'fp32'; decoder_model_merged: 'q8' } } {
  return {
    device: webgpu ? 'webgpu' : 'wasm',
    dtype: webgpu ? { encoder_model: 'fp32', decoder_model_merged: 'q8' } : 'q8',
  };
}

/** Generation options for one clip (the app never asks for timestamps; clips are ≤ 12 s). */
export const ASR_CALL_OPTIONS = { chunk_length_s: 30, return_timestamps: false } as const;

/**
 * Pure transcription step shared by the renderer and scripts/stt-check.ts:
 * 16 kHz mono Float32 samples in, cleaned transcript out.
 */
export async function transcribeSamples(pipe: AsrPipeline, samples: Float32Array): Promise<string> {
  const out = await pipe(samples, { ...ASR_CALL_OPTIONS });
  const text = Array.isArray(out) ? out.map((o) => o.text).join(' ') : out.text;
  return cleanTranscript(text ?? '');
}

function getPipeline(model: string, onProgress?: (p: SttProgress) => void, wasmBaseUrl?: string): Promise<AsrPipeline> {
  let p = pipelines.get(model);
  if (p) return p;
  p = (async () => {
    const tf = await loadTransformers();
    configureEnv(tf, wasmBaseUrl);
    const pipe = (await tf.pipeline('automatic-speech-recognition', model, {
      ...asrPipelineOptions(hasWebGpu()),
      progress_callback: (info: unknown) => {
        const i = info as { status?: string; file?: string; progress?: number };
        onProgress?.({ status: i.status ?? 'unknown', file: i.file, progress: i.progress });
      },
    })) as AsrPipeline;
    anyPipelineCreated = true;
    return pipe;
  })();
  pipelines.set(model, p);
  p.catch(() => pipelines.delete(model));
  return p;
}

// ---------------------------------------------------------------------------
// Audio capture helpers
// ---------------------------------------------------------------------------

/** Inline AudioWorklet processor: forwards mono frames to the main thread. */
const WORKLET_SRC = `
class PerchCapture extends AudioWorkletProcessor {
  process(inputs) {
    const ch = inputs[0] && inputs[0][0];
    if (ch && ch.length) this.port.postMessage(ch.slice(0));
    return true;
  }
}
registerProcessor('perch-capture', PerchCapture);
`;

/** Linear-interpolation resampler, good enough for speech → 16 kHz. */
function resample(input: Float32Array, from: number, to: number): Float32Array {
  if (from === to) return input;
  const ratio = from / to;
  const outLen = Math.floor(input.length / ratio);
  const out = new Float32Array(outLen);
  for (let i = 0; i < outLen; i++) {
    const pos = i * ratio;
    const i0 = Math.floor(pos);
    const i1 = Math.min(i0 + 1, input.length - 1);
    const t = pos - i0;
    out[i] = input[i0] * (1 - t) + input[i1] * t;
  }
  return out;
}

function concat(chunks: Float32Array[], total: number): Float32Array {
  const out = new Float32Array(total);
  let off = 0;
  for (const c of chunks) {
    out.set(c, off);
    off += c.length;
  }
  return out;
}

function rmsOf(buf: Float32Array): number {
  let s = 0;
  for (let i = 0; i < buf.length; i++) s += buf[i] * buf[i];
  return Math.sqrt(s / Math.max(1, buf.length));
}

export function cleanTranscript(raw: string): string {
  return raw
    .replace(/\[[^\]]*\]/g, ' ') // [BLANK_AUDIO], [MUSIC]
    .replace(/\([^)]*\)/g, ' ') // (silence), (laughs)
    .replace(/\s+/g, ' ')
    .trim();
}

// ---------------------------------------------------------------------------
// Stt
// ---------------------------------------------------------------------------

export class Stt {
  private readonly opts: SttOptions;
  private stream: MediaStream | null = null;
  private ctx: AudioContext | null = null;
  private source: MediaStreamAudioSourceNode | null = null;
  private worklet: AudioWorkletNode | null = null;
  private processor: ScriptProcessorNode | null = null;
  private sink: GainNode | null = null;
  private chunks: Float32Array[] = [];
  private totalSamples = 0;
  private captureRate = TARGET_RATE;
  private levelTimer: ReturnType<typeof setInterval> | null = null;
  private watchdog: ReturnType<typeof setInterval> | null = null;
  private smoothedLevel = 0;
  private lastRms = 0;
  private startedAt = 0;
  private lastVoiceAt = 0;
  private heardVoice = false;
  private _listening = false;
  /** set by stop(); a start() still awaiting the mic or the model gives the stream back untouched (review H5) */
  private aborted = false;
  private stopping: Promise<string> | null = null;
  private disposed = false;
  private limits: { silenceMs?: number; maxMs?: number } = {};

  constructor(opts: SttOptions) {
    this.opts = { ...opts, model: opts.model || DEFAULT_STT_MODEL };
  }

  /** True once any transformers pipeline has been created in this renderer. */
  static get loaded(): boolean {
    return anyPipelineCreated;
  }

  get listening(): boolean {
    return this._listening;
  }

  /** Download (first time) + initialise the model. Only call after the user turned the mic on. */
  async preload(): Promise<void> {
    await getPipeline(this.opts.model, this.opts.onProgress, this.opts.wasmBaseUrl);
  }

  /** `limits` override silenceMs / maxMs for this capture only (conversation-mode follow-up window). */
  async start(limits: { silenceMs?: number; maxMs?: number } = {}): Promise<void> {
    if (this.disposed) throw new Error('Stt disposed');
    if (this._listening) return;
    if (this.stopping) await this.stopping.catch(() => undefined);
    this.limits = limits;
    this.aborted = false;

    // Kick off the model load in parallel with the mic prompt; stop() awaits it.
    void this.preload().catch(() => undefined);

    const stream = await navigator.mediaDevices.getUserMedia({
      audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true },
    });
    if (this.disposed || this.aborted) {
      // stop() ran while the permission prompt or model load was pending: never keep the mic (review H5)
      for (const t of stream.getTracks()) t.stop();
      if (this.disposed) throw new Error('Stt disposed');
      return;
    }
    this.stream = stream;
    try {
      this.openGraph(stream);
    } catch (err) {
      this.teardownCapture();
      throw err;
    }
  }

  /** Builds the capture graph on an open stream; any throw leaves nothing behind (the caller tears down). */
  private openGraph(stream: MediaStream): void {

    let ctx: AudioContext;
    try {
      ctx = new AudioContext({ sampleRate: TARGET_RATE });
    } catch {
      ctx = new AudioContext();
    }
    this.ctx = ctx;
    this.captureRate = ctx.sampleRate;
    if (ctx.state === 'suspended') void ctx.resume().catch(() => undefined);

    this.chunks = [];
    this.totalSamples = 0;
    this.smoothedLevel = 0;
    this.lastRms = 0;
    this.heardVoice = false;
    this.startedAt = performance.now();
    this.lastVoiceAt = this.startedAt;

    this.source = ctx.createMediaStreamSource(stream);
    // A muted sink keeps the graph alive without echoing the mic to the speakers.
    this.sink = ctx.createGain();
    this.sink.gain.value = 0;
    this.sink.connect(ctx.destination);

    const onFrame = (frame: Float32Array) => {
      if (!this._listening) return;
      this.chunks.push(frame);
      this.totalSamples += frame.length;
      const rms = rmsOf(frame);
      this.lastRms = rms;
      if (rms > VOICE_RMS) {
        this.heardVoice = true;
        this.lastVoiceAt = performance.now();
      } else if (rms > SILENCE_RMS && this.heardVoice) {
        // still trailing off, keep the clock running but don't count as hard silence
        this.lastVoiceAt = Math.max(this.lastVoiceAt, performance.now() - (this.limits.silenceMs ?? this.opts.silenceMs ?? 1500) / 2);
      }
    };

    // The worklet module is added asynchronously below; capture starts on the ScriptProcessor path only when the
    // worklet is unavailable. Either way _listening is set synchronously here so a stop() always tears down.
    const source = this.source;
    const sink = this.sink;
    const useWorklet = !!ctx.audioWorklet && typeof Blob !== 'undefined' && typeof URL?.createObjectURL === 'function';
    if (useWorklet) {
      const url = URL.createObjectURL(new Blob([WORKLET_SRC], { type: 'application/javascript' }));
      void ctx.audioWorklet
        .addModule(url)
        .then(() => {
          if (!this._listening || this.ctx !== ctx) return; // stopped meanwhile
          const node = new AudioWorkletNode(ctx, 'perch-capture', { numberOfInputs: 1, numberOfOutputs: 1, channelCount: 1 });
          node.port.onmessage = (ev: MessageEvent<Float32Array>) => onFrame(ev.data);
          source.connect(node);
          node.connect(sink);
          this.worklet = node;
        })
        .catch((err) => {
          console.warn('[stt] AudioWorklet unavailable, falling back to ScriptProcessor', err);
          if (!this._listening || this.ctx !== ctx) return;
          this.attachScriptProcessor(ctx, source, sink, onFrame);
        })
        .finally(() => URL.revokeObjectURL(url));
    } else {
      this.attachScriptProcessor(ctx, source, sink, onFrame);
    }

    this._listening = true;

    this.levelTimer = setInterval(() => {
      // Map RMS (~0..0.3 for speech) onto 0..1 with a soft knee, smoothed for a meter.
      const target = Math.min(1, Math.sqrt(this.lastRms * 6));
      this.smoothedLevel += (target - this.smoothedLevel) * (target > this.smoothedLevel ? 0.6 : 0.25);
      this.opts.onLevel?.(this.smoothedLevel);
    }, LEVEL_INTERVAL_MS);

    const silenceMs = this.limits.silenceMs ?? this.opts.silenceMs ?? 1500;
    const maxMs = this.limits.maxMs ?? this.opts.maxMs ?? 12000;
    const noSpeechMs = Math.min(maxMs, Math.max(silenceMs * 2, 3000));
    this.watchdog = setInterval(() => {
      if (!this._listening) return;
      const now = performance.now();
      const elapsed = now - this.startedAt;
      const quietFor = now - this.lastVoiceAt;
      const trailingSilence = this.heardVoice && quietFor >= silenceMs;
      const neverSpoke = !this.heardVoice && elapsed >= noSpeechMs;
      if (elapsed >= maxMs || trailingSilence || neverSpoke) {
        void this.stop().then(
          (text) => this.opts.onAutoStop?.(text),
          (err) => {
            console.warn('[stt] auto-stop failed', err);
            this.opts.onAutoStop?.('');
          },
        );
      }
    }, 100);
  }

  private attachScriptProcessor(ctx: AudioContext, source: MediaStreamAudioSourceNode, sink: GainNode, onFrame: (f: Float32Array) => void): void {
    const sp = ctx.createScriptProcessor(2048, 1, 1);
    sp.onaudioprocess = (ev) => onFrame(ev.inputBuffer.getChannelData(0).slice(0));
    source.connect(sp);
    sp.connect(this.sink ?? sink);
    this.processor = sp;
  }

  /** Stop capturing, release the mic immediately, then transcribe. A stop during start() aborts the start. */
  stop(): Promise<string> {
    this.aborted = true;
    if (this.stopping) return this.stopping;
    if (!this._listening) {
      this.teardownCapture(); // releases anything a half-finished start left behind
      return Promise.resolve('');
    }
    this.stopping = this.finish().finally(() => {
      this.stopping = null;
    });
    return this.stopping;
  }

  private async finish(): Promise<string> {
    const audio = this.teardownCapture();
    if (!audio || !this.heardVoice) return '';
    const durationMs = (audio.length / TARGET_RATE) * 1000;
    if (durationMs < MIN_CLIP_MS) return '';
    const pipe = await getPipeline(this.opts.model, this.opts.onProgress, this.opts.wasmBaseUrl);
    if (this.disposed) return '';
    return transcribeSamples(pipe, audio);
  }

  /** Synchronously releases mic + audio graph and returns the captured 16 kHz mono clip. */
  private teardownCapture(): Float32Array | null {
    this._listening = false;
    if (this.levelTimer) clearInterval(this.levelTimer);
    if (this.watchdog) clearInterval(this.watchdog);
    this.levelTimer = this.watchdog = null;

    // Release tracks first so the OS mic indicator goes off right away.
    if (this.stream) for (const t of this.stream.getTracks()) t.stop();
    this.stream = null;

    try {
      this.source?.disconnect();
      this.worklet?.disconnect();
      if (this.worklet) this.worklet.port.onmessage = null;
      this.processor?.disconnect();
      if (this.processor) this.processor.onaudioprocess = null;
      this.sink?.disconnect();
    } catch {
      /* ignore */
    }
    this.source = this.worklet = this.processor = this.sink = null;
    const ctx = this.ctx;
    this.ctx = null;
    if (ctx) void ctx.close().catch(() => undefined);

    this.opts.onLevel?.(0);

    if (this.totalSamples === 0) return null;
    const raw = concat(this.chunks, this.totalSamples);
    this.chunks = [];
    this.totalSamples = 0;
    return resample(raw, this.captureRate, TARGET_RATE);
  }

  dispose(): void {
    this.disposed = true;
    this.teardownCapture();
    this.chunks = [];
  }
}
