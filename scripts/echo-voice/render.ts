/**
 * The A/B for Echo's voice (docs/screenshots/echo-voice): the same three test phrases, spoken by macOS `say` (no
 * microphone anywhere), sung back by each candidate bird voice. Writes one WAV per variant with the three phrases in
 * a row, the per-phrase WAVs, and a spectrogram per variant (ffmpeg, if installed).
 *
 *   npx tsx scripts/echo-voice/render.ts            # Karen (en-AU); add --voice Daniel for a deeper voice
 *
 * The v0.1.9 baseline needs Web Audio, so it is rendered separately by baseline-main.cjs (see README.md there).
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { renderBirdsong } from '../../src/shared/lyrebird/birdsong.js';
import { decodeWav, encodeWav } from '../../src/shared/lyrebird/wav.js';

export const PHRASES = ['good morning', 'time for a cuppa', 'hello Echo'] as const;
export const VARIANTS = [
  { id: 'B-whistler', birdiness: 0.9, note: 'nearly all whistle; the words are a ghost' },
  { id: 'C-lyrebird-default', birdiness: 0.7, note: 'the default: a bird first, the words faintly under it' },
  { id: 'D-parrot', birdiness: 0.45, note: 'more parrot: the words clearer, still whistled' },
] as const;
const SEED = 7;
const RATE = 24000;
const GAP_S = 0.7;

const args = process.argv.slice(2);
const voice = args.includes('--voice') ? args[args.indexOf('--voice') + 1]! : 'Karen';
const out = join(process.cwd(), 'docs/screenshots/echo-voice');
const per = args.includes('--phrases') ? join(out, 'phrases') : null;
mkdirSync(per ?? out, { recursive: true });

function speak(text: string): { samples: Float32Array; sampleRate: number } {
  const dir = mkdtempSync(join(tmpdir(), 'echo-say-'));
  try {
    writeFileSync(join(dir, 't.txt'), text);
    execFileSync('/usr/bin/say', ['-v', voice, '-f', join(dir, 't.txt'), '-o', join(dir, 'o.wav'), '--file-format=WAVE', `--data-format=LEI16@${RATE}`]);
    return decodeWav(readFileSync(join(dir, 'o.wav')))!;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function join3(parts: Float32Array[]): Float32Array {
  const gap = Math.round(GAP_S * RATE);
  const all = new Float32Array(parts.reduce((n, p) => n + p.length + gap, gap));
  let o = Math.round(0.2 * RATE);
  for (const p of parts) {
    all.set(p, o);
    o += p.length + gap;
  }
  return all;
}

const tag = voice === 'Karen' ? '' : `-${voice.toLowerCase()}`;
const sources = PHRASES.map((p) => speak(p));
const slug = (p: string) => p.replace(/\W+/g, '-');
if (per) sources.forEach((s, i) => writeFileSync(join(per, `${i + 1}-${slug(PHRASES[i]!)}${tag}-source.wav`), encodeWav(s.samples, s.sampleRate)));
writeFileSync(join(out, `0-source-speech${tag}.wav`), encodeWav(join3(sources.map((s) => s.samples)), RATE));
const files = [`0-source-speech${tag}.wav`];
for (const v of VARIANTS) {
  const songs = sources.map((s, i) => {
    const song = renderBirdsong(s.samples, s.sampleRate, { seed: SEED + i, params: { birdiness: v.birdiness } });
    if (!song) throw new Error(`nothing heard in "${PHRASES[i]}"`);
    if (per) writeFileSync(join(per, `${i + 1}-${slug(PHRASES[i]!)}${tag}-${v.id}.wav`), encodeWav(song.samples, song.sampleRate));
    return song.samples;
  });
  const name = `${v.id}${tag}.wav`;
  writeFileSync(join(out, name), encodeWav(join3(songs), RATE));
  files.push(name);
}
const hasFfmpeg = (() => {
  try {
    execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
})();
if (hasFfmpeg) {
  for (const f of [...files, `A-v0.1.9-baseline${tag}.wav`]) {
    if (!existsSync(join(out, f))) continue;
    execFileSync('ffmpeg', ['-loglevel', 'error', '-y', '-i', join(out, f), '-lavfi', 'showspectrumpic=s=1000x320:legend=1:scale=log:stop=6000', join(out, f.replace(/\.wav$/, '.png'))]);
  }
}
console.log(`wrote ${files.join(', ')} to ${out}`);
