/**
 * Sunny the cockatoo's own behaviour logic that the species JSON cannot say. Pure (tested in tests/cockatoo.test.ts);
 * src/main/pet-controller.ts calls it.
 *
 * 1. The upside-down hang (topHang): the cockatoo flies straight up to the top of the work area (below the menu bar,
 *    never the menu bar itself), grabs on, hangs upside down for a few seconds swinging, then lets go and flies down
 *    somewhere else. It is an ordinary `fly` action along a planned path (state-machine.ts follows it, clamped to the
 *    flight bounds) whose first waypoint, at the top, has a pause; while the pet waits there the snapshot's anim is
 *    'hang' (cockatooAnim), and the rig turns over (src/renderer/overlay/pets/cockatoo.ts).
 *
 * 2. Dancing to music. Perch cannot read macOS's Now Playing state cheaply or privately (MediaRemote answers only
 *    Apple-entitled apps since macOS 15.4, and asking Music or Spotify over AppleScript would add an Automation
 *    permission). What it can read with no permission at all is `pmset -g assertions`: coreaudiod holds an
 *    `audio-out` assertion, with its age, while any sound plays. So: sound has been playing for MUSIC_MIN_MS or more,
 *    nobody is using a microphone (no `audio-in`: not a call), Perch itself is not the one playing it, and no meeting
 *    is on → it dances now and then. This is "sound is playing", not strictly "music"; the double tap always works,
 *    on every platform. Never the microphone.
 */
import { TOP_MARGIN, type FlightBounds, type FlightPoint } from '../behaviour/temperament.js';
import type { PetState, Rng } from '../state-machine.js';

// ---------------------------------------------------------------------------------------------- the hang

export const HANG_TRICK_ID = 'cocky:hang';
/** How long it hangs at the top, ms. */
export const HANG_MS: readonly [number, number] = [3500, 6000];
/** It flies up faster than it wanders (× run speed). */
export const HANG_SPEED_MUL = 2.2;

/**
 * Upside down, the rig's feet reach this far (× the box height) above the top of its box (HANG_LIFT in the rig;
 * measured in a capture: 40 px on a 220 px box).
 */
export const HANG_GRIP = 0.18;

/**
 * The hang flight from the feet point `from`: up (drifting a little sideways) to the top of the bounds with a pause
 * there, then a glide down to the floor some way along. Every point is inside the bounds.
 */
export function planHang(from: { x: number; y: number }, b: FlightBounds, rng: Rng, height = 0): FlightPoint[] {
  const clampX = (x: number) => Math.min(b.right, Math.max(b.left, x));
  const upX = clampX(from.x + (rng() - 0.5) * 240);
  const pauseMs = Math.round(HANG_MS[0] + (HANG_MS[1] - HANG_MS[0]) * rng());
  const dir = rng() < 0.5 ? -1 : 1;
  let downX = clampX(upX + dir * (200 + rng() * 300));
  if (Math.abs(downX - upX) < 100) downX = clampX(upX - dir * (200 + rng() * 300));
  // b.top keeps an upright pet's head TOP_MARGIN below the work area; hanging, its toes should grip the work area's
  // top edge (the bottom of the menu bar) instead, so it hangs a little lower
  const topY = Math.min(b.floor, b.top + Math.max(0, Math.round(HANG_GRIP * height) - TOP_MARGIN - 2));
  const midY = topY + (b.floor - topY) * 0.55;
  return [
    { x: upX, y: topY, pauseMs },
    { x: (upX + downX) / 2, y: midY },
    { x: downX, y: b.floor },
  ];
}

/** Is the pet hanging at the top right now (waiting at the hang flight's first waypoint)? */
export function isHanging(s: Pick<PetState, 'mode' | 'trick'>): boolean {
  const t = s.trick;
  return s.mode === 'trick' && !!t && t.id === HANG_TRICK_ID && t.motion === 'flight' && t.phase === 1 && (t.waitMs ?? 0) > 0;
}

/** The anim the overlay should draw: 'hang' while a cockatoo hangs at the top, else `base`. */
export function cockatooAnim(species: string, s: Pick<PetState, 'mode' | 'trick'>, base: string): string {
  return species === 'cockatoo' && isHanging(s) ? 'hang' : base;
}

// ---------------------------------------------------------------------------------------------- music

/** Sound must have been playing this long before it counts as music. */
export const MUSIC_MIN_MS = 20_000;
/** At most one music dance in this long. */
export const MUSIC_DANCE_GAP_MS = 10 * 60_000;
/** How often pmset is read while a cockatoo is about (a ~10 ms process). */
export const MUSIC_POLL_MS = 30_000;

export interface AudioState {
  /** the longest-running audio-out assertion that is not Perch's own, ms (0 = none) */
  playingMs: number;
  /** a microphone is in use (audio-in): a call, a recording, dictation */
  micInUse: boolean;
  /** Perch's own processes hold a long "Playing audio" assertion: the sound is ours */
  ours: boolean;
}

function ageMs(s: string): number {
  const m = /^(\d+):(\d{2}):(\d{2})$/.exec(s);
  return m ? ((+m[1]! * 60 + +m[2]!) * 60 + +m[3]!) * 1000 : 0;
}

/**
 * Read `pmset -g assertions` output. Each assertion is a line `pid N(name): [id] HH:MM:SS Type named: "…"`, followed
 * by indented detail lines; one of them may be `Resources: …` naming audio-out / audio-in (on macOS 26 a
 * `Created for PID: N.` line comes first). `ownPids` are Perch's own processes.
 *
 * Sound playing: coreaudiod's audio-out assertion, or another app's Chromium "Playing audio" (Spotify, a browser).
 * A microphone in use: audio-in, except Siri's voice trigger (corespeechd opens an AVVC aggregate device, in and
 * out, whenever sound plays, so it is a sign of sound, not of a call).
 */
export function parseAssertions(text: string, ownPids: readonly number[] = []): AudioState {
  const out: AudioState = { playingMs: 0, micInUse: false, ours: false };
  const lines = text.split('\n');
  const head = /^\s*pid (\d+)\(([^)]*)\):\s*\[[^\]]*\]\s*(\d+:\d{2}:\d{2})\s+(\S+)\s+named:\s*"([^"]*)"/;
  for (let i = 0; i < lines.length; i++) {
    const m = head.exec(lines[i]!);
    if (!m) continue;
    const pid = +m[1]!;
    const age = ageMs(m[3]!);
    const named = m[5]!;
    let res = '';
    for (let j = i + 1; j < lines.length && !head.exec(lines[j]!) && /^\s/.test(lines[j]!); j++) {
      const r = /^\s*Resources:\s*(.*)$/.exec(lines[j]!);
      if (r) res = r[1]!;
    }
    const words = res.split(/\s+/);
    const playingAudio = /^playing audio$/i.test(named.trim());
    if (ownPids.includes(pid)) {
      if (playingAudio && age >= MUSIC_MIN_MS / 2) out.ours = true;
      continue;
    }
    const voiceTrigger = /AVVCAggregateDevice/i.test(named);
    if (words.includes('audio-in') && !voiceTrigger) out.micInUse = true;
    if (words.includes('audio-out') || playingAudio) out.playingMs = Math.max(out.playingMs, age);
  }
  return out;
}

/** Is it music time: sound for a while, no mic in use, not ours, no meeting? */
export function musicPlaying(a: AudioState | null, meeting: boolean): boolean {
  return !!a && a.playingMs >= MUSIC_MIN_MS && !a.micInUse && !a.ours && !meeting;
}

/** Should the cockatoo start a music dance now? It must be idle, allowed to move, and not have danced lately. */
export function musicDanceDue(o: { playing: boolean; now: number; lastDanceAt: number; idle: boolean; reducedMotion: boolean; hushed: boolean }): boolean {
  return o.playing && o.idle && !o.reducedMotion && !o.hushed && o.now - o.lastDanceAt >= MUSIC_DANCE_GAP_MS;
}

/** Per-pet timers the controller keeps for the cockatoo. */
export class CockatooTimers {
  lastMusicDanceAt = 0;
  lastHangAt = 0;
}
