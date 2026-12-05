/**
 * The system voice's audio for a learned phrase, so the lyrebird can sing it through the same bird voice as a copy of
 * your own (src/shared/lyrebird/birdsong.ts). Chromium's speechSynthesis plays straight to the speakers with no stream
 * to process, so main asks the OS voice for the samples instead.
 *
 * macOS only for now (`/usr/bin/say`, which every Mac has). Elsewhere, or on any failure, this returns null and the
 * overlay falls back to the text-modelled song (birdsong.ts textTrack) with the system voice quietly underneath.
 *
 * Safety: no shell, and the text never reaches the command line: it goes in a private temp file (`say -f`), so a phrase
 * like "-o /somewhere" is only ever words. The temp directory is removed straight after, success or not. A phrase is
 * typed text the user taught it, never microphone audio.
 */
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { decodeWav, type MonoAudio } from '../shared/lyrebird/wav.js';
import { PHRASES_MAX, sanitizePhrase } from '../shared/lyrebird/phrases.js';

/** Longest phrase audio it will hand back (a phrase is a few words). */
const MAX_SECONDS = 8;
/** `say` can take several seconds on a first call (loading the voice); the overlay does not wait that long (it sings
 * from the text model meanwhile), but the result is cached for next time. */
const TIMEOUT_MS = 20_000;
const RATE = 22050;
/** The learned phrases' audio, newest last (at most PHRASES_MAX phrases, a few seconds each: well under 2 MB). */
const cache = new Map<string, MonoAudio>();
const CACHE_MAX = PHRASES_MAX + 2;
let pending: Promise<MonoAudio | null> | null = null;
let pendingFor = '';

export async function phraseAudio(text: unknown, platform: NodeJS.Platform = process.platform): Promise<MonoAudio | null> {
  const phrase = sanitizePhrase(text);
  if (!phrase || platform !== 'darwin') return null;
  const hit = cache.get(phrase);
  if (hit) {
    cache.delete(phrase);
    cache.set(phrase, hit);
    return hit;
  }
  if (pending) return pendingFor === phrase ? pending : null;
  pendingFor = phrase;
  pending = speak(phrase).then((a) => {
    pending = null;
    if (a) {
      cache.set(phrase, a);
      while (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value!);
    }
    return a;
  });
  return pending;
}

/**
 * Fill the cache in the background, one phrase at a time (a minute after launch, when a lyrebird knows phrases), so an
 * unprompted phrase later sings from the system voice's audio rather than the text model.
 */
export async function warmPhraseAudio(phrases: readonly string[], platform: NodeJS.Platform = process.platform): Promise<void> {
  if (platform !== 'darwin') return;
  for (const p of phrases.slice(0, PHRASES_MAX)) {
    while (pending) await pending.catch(() => null);
    await phraseAudio(p, platform);
  }
}

/** Forget the cached audio (tests). */
export function clearPhraseAudio(): void {
  cache.clear();
}

async function speak(phrase: string): Promise<MonoAudio | null> {
  let dir: string | null = null;
  try {
    dir = await mkdtemp(join(tmpdir(), 'perch-lyre-'));
    const txt = join(dir, 'phrase.txt');
    const wav = join(dir, 'phrase.wav');
    await writeFile(txt, phrase, { encoding: 'utf8', mode: 0o600 });
    await new Promise<void>((res, rej) =>
      execFile('/usr/bin/say', ['-f', txt, '-o', wav, '--file-format=WAVE', `--data-format=LEI16@${RATE}`], { timeout: TIMEOUT_MS }, (err) => (err ? rej(err) : res())),
    );
    const audio = decodeWav(await readFile(wav));
    if (!audio || !audio.samples.length) return null;
    if (audio.samples.length > MAX_SECONDS * audio.sampleRate) audio.samples = audio.samples.slice(0, MAX_SECONDS * audio.sampleRate);
    return audio;
  } catch (err) {
    console.warn('[perch lyrebird] phrase voice failed:', (err as Error).message);
    return null;
  } finally {
    if (dir) await rm(dir, { recursive: true, force: true }).catch(() => undefined);
  }
}
