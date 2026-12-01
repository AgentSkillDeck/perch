/**
 * End-to-end mic-pipeline check without a microphone (macOS):
 *
 *   say → aiff → afconvert → 16 kHz mono WAV → Float32 samples →
 *   the app's Whisper pipeline (same model id + options as src/renderer/voice/stt.ts) →
 *   transcribeSamples → parseIntent.
 *
 * Run: npx tsx scripts/stt-check.ts ["phrase"]
 * The model (~40 MB for whisper-tiny.en) downloads into the transformers cache on first run.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { performance } from 'node:perf_hooks';
import { defaultSettings } from '../src/shared/settings.js';
import { parseIntent } from '../src/shared/intents.js';
import { asrPipelineOptions, transcribeSamples } from '../src/renderer/voice/stt.js';

const PHRASE = process.argv[2] ?? 'can you dance for me';
const AIFF = '/tmp/perch-tts.aiff';
const WAV = '/tmp/perch-tts-16k.wav';

/** Minimal RIFF/WAVE reader for 16-bit PCM (what afconvert -d LEI16 writes). */
function decodeWav(buf: Buffer): { samples: Float32Array; sampleRate: number; channels: number } {
  if (buf.toString('ascii', 0, 4) !== 'RIFF' || buf.toString('ascii', 8, 12) !== 'WAVE') throw new Error('not a RIFF/WAVE file');
  let off = 12;
  let fmt: { format: number; channels: number; sampleRate: number; bits: number } | null = null;
  let data: Buffer | null = null;
  while (off + 8 <= buf.length) {
    const id = buf.toString('ascii', off, off + 4);
    const size = buf.readUInt32LE(off + 4);
    const body = off + 8;
    if (id === 'fmt ') {
      fmt = { format: buf.readUInt16LE(body), channels: buf.readUInt16LE(body + 2), sampleRate: buf.readUInt32LE(body + 4), bits: buf.readUInt16LE(body + 14) };
    } else if (id === 'data') {
      data = buf.subarray(body, body + size);
    }
    off = body + size + (size & 1);
  }
  if (!fmt || !data) throw new Error('WAV is missing fmt/data chunks');
  if (fmt.format !== 1 || fmt.bits !== 16) throw new Error(`expected 16-bit PCM, got format ${fmt.format} / ${fmt.bits} bit`);
  const frames = Math.floor(data.length / 2 / fmt.channels);
  const samples = new Float32Array(frames);
  for (let i = 0; i < frames; i++) {
    // downmix to mono if needed (afconvert -c 1 already did)
    let acc = 0;
    for (let c = 0; c < fmt.channels; c++) acc += data.readInt16LE((i * fmt.channels + c) * 2);
    samples[i] = acc / fmt.channels / 32768;
  }
  return { samples, sampleRate: fmt.sampleRate, channels: fmt.channels };
}

async function main(): Promise<void> {
  const settings = defaultSettings();
  const model = settings.whisperModel;
  console.log(`phrase: "${PHRASE}"`);
  console.log(`model:  ${model}`);

  execFileSync('say', ['-o', AIFF, PHRASE]);
  execFileSync('afconvert', ['-f', 'WAVE', '-d', 'LEI16@16000', '-c', '1', AIFF, WAV]);
  const { samples, sampleRate, channels } = decodeWav(readFileSync(WAV));
  if (sampleRate !== 16000 || channels !== 1) throw new Error(`expected 16 kHz mono, got ${sampleRate} Hz × ${channels}`);
  console.log(`audio:  ${(samples.length / sampleRate).toFixed(2)} s @ ${sampleRate} Hz mono`);

  const tf = await import('@huggingface/transformers');
  const opts = asrPipelineOptions(false); // no WebGPU in Node: the CPU/int8 configuration the renderer uses without it
  const t0 = performance.now();
  let pipe: Awaited<ReturnType<typeof tf.pipeline>>;
  try {
    pipe = await tf.pipeline('automatic-speech-recognition', model, { ...opts, progress_callback: () => undefined });
  } catch (err) {
    // onnxruntime-node does not expose a 'wasm' device; fall back to its CPU EP with the same dtype
    console.warn(`device '${opts.device}' unavailable in Node (${(err as Error).message.split('\n')[0]}); retrying on cpu`);
    pipe = await tf.pipeline('automatic-speech-recognition', model, { ...opts, device: 'cpu', progress_callback: () => undefined });
  }
  const tLoad = performance.now() - t0;

  const t1 = performance.now();
  const text = await transcribeSamples(pipe as Parameters<typeof transcribeSamples>[0], samples);
  const tInfer = performance.now() - t1;

  const intent = parseIntent(text);
  console.log(`load:   ${tLoad.toFixed(0)} ms`);
  console.log(`infer:  ${tInfer.toFixed(0)} ms`);
  console.log(`text:   "${text}"`);
  console.log(`intent: ${JSON.stringify(intent)}`);
  await (pipe as { dispose?: () => Promise<void> }).dispose?.();
}

main().catch((err) => {
  console.error('stt-check failed:', err);
  process.exitCode = 1;
});
