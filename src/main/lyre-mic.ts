/**
 * Turning "Let the lyrebird copy your voice" on (the Den, settings:set). It is the only thing that asks for the
 * microphone, and only at that moment:
 *  - macOS: the system prompt appears the first time (askForMediaAccess); a refusal, now or earlier, leaves the
 *    setting off and the lyrebird says how to allow it in System Settings;
 *  - then the overlay checks there is a microphone at all (all platforms) and reports 'no-mic' otherwise, which turns
 *    it back off with a bubble (overlay:lyre-mic → PetController.lyreMicProblem).
 * Windows and Linux have no app-level mic prompt: getUserMedia is allowed for the overlay only (src/main/index.ts
 * permission handlers), and a refusal or a missing device at record time takes the same friendly path.
 */
import type { MicProblem } from '../shared/lyrebird/mic.js';

export interface LyreMicDeps {
  platform: string;
  /** systemPreferences.getMediaAccessStatus('microphone') (macOS) */
  status(): string;
  /** systemPreferences.askForMediaAccess('microphone') (macOS; may show the system prompt) */
  ask(): Promise<boolean>;
  setOn(): void;
  /** the lyrebird says what went wrong and turns the setting off */
  problem(p: MicProblem): void;
  /** ask the overlay to check there is a microphone */
  checkMic(): void;
}

/** Returns true when the setting was turned on. */
export async function enableLyreMic(d: LyreMicDeps): Promise<boolean> {
  if (d.platform === 'darwin') {
    const status = d.status();
    const ok = status === 'granted' || (status === 'not-determined' && (await d.ask().catch(() => false)));
    if (!ok) {
      d.problem('denied');
      return false;
    }
  }
  d.setOn();
  d.checkMic();
  return true;
}
