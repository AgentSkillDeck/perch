/**
 * One voice at a time (design/multi-pet/SPEC.md §2.7). Pure, owned by the household.
 *
 * Vocal clips are exclusive (a second one waits until vocalUntil + 350 ms). A direct-interaction request (priority 0)
 * may wait up to 700 ms, else it pre-empts an unprompted (priority 2) clip, never a 0 or 1. Priority 1/2 requests that
 * can't start within 700 ms are dropped (and spend no budget token). Sfx may overlap, at most 2, identical clips
 * ≥ 120 ms apart. One loop (purr, pant) household-wide.
 */

export type VoiceKind = 'vocal' | 'sfx' | 'loop';
/** 0 direct interaction, 1 joint behaviour, 2 unprompted solo */
export type VoicePriority = 0 | 1 | 2;

export interface LaneState {
  vocalUntil: number;
  vocalOwner: string | null;
  vocalPriority: VoicePriority | null;
  /** when the owner's clip starts (later than now while it is queued behind the clip before it) */
  vocalStart: number;
  loopOwner: string | null;
  sfx: { clip: string; until: number; startedAt: number }[];
}

export interface VoiceRequest {
  petId: string;
  kind: VoiceKind;
  priority: VoicePriority;
  clip: string;
  durMs: number;
}

export interface VoiceGrant {
  state: LaneState;
  play: boolean;
  /** start after this many ms (vocal queueing) */
  delayMs: number;
  /** the clip being cut short (fade out over 120 ms), if any */
  preempted: string | null;
}

export const VOCAL_GAP_MS = 350;
export const MAX_WAIT_MS = 700;
export const MAX_SFX = 2;
export const SAME_SFX_GAP_MS = 120;

export function emptyLane(): LaneState {
  return { vocalUntil: 0, vocalOwner: null, vocalPriority: null, vocalStart: 0, loopOwner: null, sfx: [] };
}

export function requestVoice(s: LaneState, req: VoiceRequest, now: number): VoiceGrant {
  const deny = (state: LaneState = s): VoiceGrant => ({ state, play: false, delayMs: 0, preempted: null });
  switch (req.kind) {
    case 'loop': {
      if (s.loopOwner !== null && s.loopOwner !== req.petId) return deny();
      return { state: { ...s, loopOwner: req.petId }, play: true, delayMs: 0, preempted: null };
    }
    case 'sfx': {
      const live = s.sfx.filter((x) => x.until > now);
      if (live.length >= MAX_SFX) return deny({ ...s, sfx: live });
      const same = live.filter((x) => x.clip === req.clip).map((x) => x.startedAt);
      const delayMs = same.length ? Math.max(0, Math.max(...same) + SAME_SFX_GAP_MS - now) : 0;
      if (delayMs > MAX_WAIT_MS) return deny({ ...s, sfx: live });
      const start = now + delayMs;
      return { state: { ...s, sfx: [...live, { clip: req.clip, startedAt: start, until: start + req.durMs }] }, play: true, delayMs, preempted: null };
    }
    case 'vocal': {
      if (req.priority === 0 && s.vocalOwner === req.petId) {
        // the same pet reacting to the next touch (a tap, then the bonk ladder): the newer reaction replaces its own
        // clip at once instead of queueing behind it, so rapid taps are never dropped or late (the controller already
        // keeps one-shots 120 ms apart). A clip of its own still queued behind another pet keeps that queued slot.
        const start = Math.max(now, s.vocalStart);
        return { state: { ...s, vocalUntil: start + req.durMs, vocalOwner: req.petId, vocalPriority: 0, vocalStart: start }, play: true, delayMs: start - now, preempted: req.petId };
      }
      const freeAt = s.vocalOwner === null ? now : s.vocalUntil + VOCAL_GAP_MS;
      const wait = Math.max(0, freeAt - now);
      if (wait <= MAX_WAIT_MS) {
        const start = now + wait;
        return { state: { ...s, vocalUntil: start + req.durMs, vocalOwner: req.petId, vocalPriority: req.priority, vocalStart: start }, play: true, delayMs: wait, preempted: null };
      }
      if (req.priority === 0 && s.vocalPriority === 2) {
        const cut = s.vocalOwner;
        // a queued clip is cancelled and the direct one takes its slot (after the clip still playing before it);
        // a playing clip fades out over 120 ms and the direct one starts now
        const start = Math.max(now, s.vocalStart);
        return { state: { ...s, vocalUntil: start + req.durMs, vocalOwner: req.petId, vocalPriority: 0, vocalStart: start }, play: true, delayMs: start - now, preempted: cut };
      }
      return deny();
    }
  }
}

/** A loop ended (petting stopped). */
export function releaseLoop(s: LaneState, petId: string): LaneState {
  return s.loopOwner === petId ? { ...s, loopOwner: null } : s;
}

/** Housekeeping: forget finished clips. */
export function tidyLane(s: LaneState, now: number): LaneState {
  const vocalDone = s.vocalOwner !== null && now >= s.vocalUntil + VOCAL_GAP_MS;
  return { ...s, vocalOwner: vocalDone ? null : s.vocalOwner, vocalPriority: vocalDone ? null : s.vocalPriority, sfx: s.sfx.filter((x) => x.until > now) };
}

/** Stereo pan for a speaker: ±0.3 across its display, so you can tell who spoke. */
export function panFor(x: number, displayLeft: number, displayWidth: number): number {
  const centre = displayLeft + displayWidth / 2;
  const p = (x - centre) / (displayWidth / 2);
  return Math.max(-1, Math.min(1, p)) * 0.3;
}
