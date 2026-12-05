/**
 * Is sound playing? For the cockatoo's dancing (src/shared/cockatoo/behaviour.ts). macOS only: reads
 * `pmset -g assertions` (no permission, no microphone, nothing leaves the machine) at most every MUSIC_POLL_MS, and only
 * while a cockatoo asks (its tick calls senseAudio). Elsewhere, and when pmset fails, it reports nothing playing, and
 * the double tap is the way to make it dance.
 */
import { execFile } from 'node:child_process';
import { app } from 'electron';
import { MUSIC_POLL_MS, parseAssertions, type AudioState } from '../shared/cockatoo/behaviour.js';

let last: AudioState | null = null;
let lastAt = 0;
let inflight = false;

/** The last reading (refreshed in the background when stale); null when unknown or not macOS. */
export function senseAudio(now = Date.now()): AudioState | null {
  if (process.platform !== 'darwin') return null;
  if (!inflight && now - lastAt >= MUSIC_POLL_MS) {
    inflight = true;
    lastAt = now;
    execFile('/usr/bin/pmset', ['-g', 'assertions'], { timeout: 3000 }, (err, stdout) => {
      inflight = false;
      if (err) {
        last = null;
        return;
      }
      let own: number[] = [];
      try {
        own = app.getAppMetrics().map((m) => m.pid);
      } catch {
        own = [process.pid];
      }
      last = parseAssertions(String(stdout), own);
    });
  }
  // a reading older than three polls is not trusted
  return now - lastAt < MUSIC_POLL_MS * 3 ? last : null;
}
