/**
 * How much of the words survive in each A/B file: Whisper (the app's own STT model, run locally in Node) transcribes
 * docs/screenshots/echo-voice/*.wav and counts how many of the 9 words of the three test phrases it hears.
 * A rough, objective stand-in for "can you just make out the words" (a person who knows the phrase hears more).
 *
 *   npx tsx scripts/echo-voice/intelligibility.ts
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { defaultSettings } from '../../src/shared/settings.js';
import { decodeWav } from '../../src/shared/lyrebird/wav.js';
import { asrPipelineOptions, transcribeSamples } from '../../src/renderer/voice/stt.js';

const WORDS = ['good', 'morning', 'time', 'for', 'a', 'cuppa', 'hello', 'echo'];
const dir = join(process.cwd(), 'docs/screenshots/echo-voice');

async function main(): Promise<void> {
  const tf = await import('@huggingface/transformers');
  const opts = asrPipelineOptions(false);
  const model = defaultSettings().whisperModel;
  let pipe: Awaited<ReturnType<typeof tf.pipeline>>;
  try {
    pipe = await tf.pipeline('automatic-speech-recognition', model, { ...opts, progress_callback: () => undefined });
  } catch {
    pipe = await tf.pipeline('automatic-speech-recognition', model, { ...opts, device: 'cpu', progress_callback: () => undefined });
  }
  const tmp = mkdtempSync(join(tmpdir(), 'echo-stt-'));
  try {
    for (const f of readdirSync(dir).filter((x) => x.endsWith('.wav')).sort()) {
      const wav16 = join(tmp, f);
      execFileSync('afconvert', ['-f', 'WAVE', '-d', 'LEI16@16000', '-c', '1', join(dir, f), wav16]);
      const { samples } = decodeWav(readFileSync(wav16))!;
      const text = await transcribeSamples(pipe as Parameters<typeof transcribeSamples>[0], samples);
      const heard = new Set(text.toLowerCase().match(/[a-z]+/g) ?? []);
      // "a" is too easy to count; score the 8 content-ish words (the 9th, "a", is ignored)
      const got = WORDS.filter((w) => w !== 'a' && heard.has(w));
      console.log(`${f.padEnd(34)} ${got.length}/7  "${text.trim()}"`);
    }
  } finally {
    rmSync(tmp, { recursive: true, force: true });
    await (pipe as { dispose?: () => Promise<void> }).dispose?.();
  }
}
void main();
