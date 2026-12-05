/**
 * The lyrebird's microphone: what a failure means and what the pet says about it. Pure (main, the overlay and tests).
 *
 * Privacy rules (enforced in src/renderer/voice/mimic.ts and the overlay):
 *  - off by default; turning "Let the lyrebird copy your voice" on is the only thing that asks for mic access;
 *  - the mic is open only while it listens (a hold, or "Copy me" in its menu; at most MAX_RECORD_MS), with a visible
 *    "listening" badge on the bird, and every track is stopped the moment it stops listening;
 *  - the recording lives in memory only, is never written to disk and never sent anywhere, and is dropped after the
 *    bird has sung it back.
 */

/** The Den row (Australian/British spelling; the help is one short line). */
export const COPY_VOICE_LABEL = 'Let the lyrebird copy your voice';
export const COPY_VOICE_HELP = 'A playful trick: hold it and talk, and it sings your words back in a bird accent. On this computer only, never saved or sent.';

export type MicProblem = 'denied' | 'no-mic' | 'busy' | 'unavailable';

/** A getUserMedia / permission error name → what went wrong. */
export function micProblemFor(errorName: string | null | undefined): MicProblem {
  switch (errorName) {
    case 'NotAllowedError':
    case 'PermissionDeniedError':
    case 'SecurityError':
    case 'denied':
      return 'denied';
    case 'NotFoundError':
    case 'DevicesNotFoundError':
    case 'OverconstrainedError':
    case 'no-mic':
      return 'no-mic';
    case 'NotReadableError':
    case 'TrackStartError':
    case 'AbortError':
      return 'busy';
    default:
      return 'unavailable';
  }
}

/** Refused or no microphone at all: the setting goes back off (it would only fail again). A busy mic may work later. */
export function micProblemDisables(p: MicProblem): boolean {
  return p === 'denied' || p === 'no-mic';
}

/** The friendly bubble the lyrebird says. */
export function micProblemBubble(p: MicProblem, platform: string): string {
  switch (p) {
    case 'denied':
      return platform === 'darwin'
        ? "I can't hear you: Perch isn't allowed to use the microphone. You can allow it in System Settings › Privacy & Security › Microphone. I've switched voice copying off for now."
        : "I can't hear you: microphone access was refused. I've switched voice copying off for now.";
    case 'no-mic':
      return "I can't find a microphone, so I've switched voice copying off. Plug one in and turn it back on in the Den.";
    case 'busy':
      return 'The microphone is busy with something else. Try me again in a moment.';
    case 'unavailable':
      return "Hmm, I couldn't listen just then. Try me again in a moment.";
  }
}

/** What it says when it listened but heard nothing to copy. */
export const HEARD_NOTHING = "I didn't catch anything. Hold me and talk a little louder?";
/** The bubble while it listens (the badge on the bird says "Listening" too). */
export const LISTENING_BUBBLE = 'Listening… 🎤';
