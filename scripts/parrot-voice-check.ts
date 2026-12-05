/**
 * Is the cockatoo's parrot voice still clearly words? An offline check, no microphone anywhere:
 *
 *   say → 48 kHz mono WAV (a stand-in for a mic recording) → renderParrot (src/shared/cockatoo/parrot-voice.ts) →
 *   16 kHz → the app's own Whisper pipeline (same model and options as src/renderer/voice/stt.ts) → the words heard,
 *   compared with the phrase (word recall).
 *
 * Run: npx tsx scripts/parrot-voice-check.ts ["phrase" ...]
 * Writes /tmp/perch-parrot-<n>.wav (the input) and /tmp/perch-parrot-<n>-sunny.wav (the parrot) to listen to.
 * The model (~40 MB for whisper-tiny.en) downloads into the transformers cache on first run.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { defaultSettings } from '../src/shared/settings.js';
import { asrPipelineOptions, transcribeSamples } from '../src/renderer/voice/stt.js';
import { renderParrot } from '../src/shared/cockatoo/parrot-voice.js';

const PHRASES = process.argv.slice(2).length
  ? process.argv.slice(2)
  : ['hello sunny', 'good morning', 'who wants a biscuit', 'time for a cup of tea', 'see you later', 'pretty bird'];

function decodeWav(buf: Buffer): { samples: Float32Array; sampleRate: number } {
  let off = 12;
  let rate = 0;
  let ch = 1;
  let data: Buffer | null = null;
  while (off + 8 <= buf.length) {
    const id = buf.toString('ascii', off, off + 4);
    const size = buf.readUInt32LE(off + 4);
    if (id === 'fmt ') {
      ch = buf.readUInt16LE(off + 10);
      rate = buf.readUInt32LE(off + 12);
    } else if (id === 'data') data = buf.subarray(off + 8, off + 8 + size);
    off += 8 + size + (size & 1);
  }
  if (!data) throw new Error('no data chunk');
  const n = Math.floor(data.length / 2 / ch);
  const s = new Float32Array(n);
  for (let i = 0; i < n; i++) s[i] = data.readInt16LE(i * 2 * ch) / 32768;
  return { samples: s, sampleRate: rate };
}

export function encodeWav(samples: Float32Array, sampleRate: number): Buffer {
  const b = Buffer.alloc(44 + samples.length * 2);
  b.write('RIFF', 0);
  b.writeUInt32LE(36 + samples.length * 2, 4);
  b.write('WAVEfmt ', 8);
  b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20);
  b.writeUInt16LE(1, 22);
  b.writeUInt32LE(sampleRate, 24);
  b.writeUInt32LE(sampleRate * 2, 28);
  b.writeUInt16LE(2, 32);
  b.writeUInt16LE(16, 34);
  b.write('data', 36);
  b.writeUInt32LE(samples.length * 2, 40);
  for (let i = 0; i < samples.length; i++) b.writeInt16LE(Math.round(Math.max(-1, Math.min(1, samples[i]!)) * 32767), 44 + i * 2);
  return b;
}

const words = (t: string) => t.toLowerCase().replace(/[^a-z' ]/g, ' ').split(/\s+/).filter(Boolean);

async function main(): Promise<void> {
  const tf = await import('@huggingface/transformers');
  const model = defaultSettings().whisperModel;
  const opts = asrPipelineOptions(false);
  let pipe: Awaited<ReturnType<typeof tf.pipeline>>;
  try {
    pipe = await tf.pipeline('automatic-speech-recognition', model, { ...opts, progress_callback: () => undefined });
  } catch {
    pipe = await tf.pipeline('automatic-speech-recognition', model, { ...opts, device: 'cpu', progress_callback: () => undefined });
  }
  const hear = async (wav: string): Promise<string> => {
    const w16 = wav.replace(/\.wav$/, '-16k.wav');
    execFileSync('afconvert', ['-f', 'WAVE', '-d', 'LEI16@16000', '-c', '1', wav, w16]);
    return transcribeSamples(pipe as Parameters<typeof transcribeSamples>[0], decodeWav(readFileSync(w16)).samples);
  };
  let got = 0;
  let total = 0;
  for (const [i, phrase] of PHRASES.entries()) {
    const aiff = `/tmp/perch-parrot-${i}.aiff`;
    const wav = `/tmp/perch-parrot-${i}.wav`;
    execFileSync('say', ['-o', aiff, phrase]);
    execFileSync('afconvert', ['-f', 'WAVE', '-d', 'LEI16@48000', '-c', '1', aiff, wav]);
    const rec = decodeWav(readFileSync(wav));
    // no repeat, so the transcript is just the words once
    const out = renderParrot(rec, { seed: 7, params: { repeatChance: 0 } });
    if (!out) throw new Error(`heard nothing in "${phrase}"`);
    const parrotWav = `/tmp/perch-parrot-${i}-sunny.wav`;
    writeFileSync(parrotWav, encodeWav(out.samples, out.sampleRate));
    const plain = await hear(wav);
    const parrot = await hear(parrotWav);
    const want = words(phrase);
    const heard = new Set(words(parrot));
    const hit = want.filter((w) => heard.has(w)).length;
    got += hit;
    total += want.length;
    console.log(`"${phrase}"  plain: "${plain.trim()}"  sunny: "${parrot.trim()}"  ${hit}/${want.length}`);
  }
  console.log(`word recall: ${got}/${total} = ${((got / total) * 100).toFixed(0)}%`);
  await (pipe as { dispose?: () => Promise<void> }).dispose?.();
}

if (process.argv[1]?.endsWith('parrot-voice-check.ts')) {
  main().catch((err) => {
    console.error('parrot-voice-check failed:', err);
    process.exitCode = 1;
  });
}
