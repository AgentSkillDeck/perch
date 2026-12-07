/**
 * Perch downloads no spell-check dictionary. Every window already sets `spellcheck: false`, but that only stops the
 * page from asking for corrections: on Windows and Linux, Electron's session spell checker still loads a dictionary
 * for each language in its list, and a dictionary that is not on disk is downloaded from the Chromium CDN
 * (redirector.gvt1.com). Read from Electron 45.5.0 and Chromium 156.0.8078.109:
 *
 *  - Electron fills the list with the system language each time a session's storage is opened, if it is empty
 *    (electron_browser_context.cc), so an empty list does not last from one launch to the next.
 *  - The spell-check service starts with the Session object and loads every listed dictionary without looking at the
 *    "enabled" setting (SpellcheckService::LoadDictionaries), so `setSpellCheckerEnabled(false)` alone does not stop
 *    the download.
 *  - `setSpellCheckerLanguages([])` empties the list, which drops the dictionaries that were loading (the check for
 *    the file on disk has not come back yet, and the download would only start after it), and turns the checker off.
 *
 * So: empty the list in the same turn the session is created, for every session, on every launch. `session-created`
 * is emitted from inside the session's creation, which makes it that turn, and it covers the default session and the
 * updater and gallery partitions without each of them having to remember. macOS uses the system spell checker and
 * downloads nothing; there `setSpellCheckerLanguages` does nothing and `setSpellCheckerEnabled(false)` is what
 * turns the checker off.
 */
import { app, type Session } from 'electron';

/** The part of a Session this file uses (the test passes a plain object). */
export type SpellSession = Pick<Session, 'setSpellCheckerLanguages' | 'setSpellCheckerEnabled'> & {
  on?: (event: 'spellcheck-dictionary-download-begin', listener: (event: unknown, language: string) => void) => unknown;
};

/** No dictionaries and no spell checking for `ses`. Call in the same turn the session was created. */
export function disableSpellChecker(ses: SpellSession): void {
  // first, and never skipped: this is the call that stops the download on Windows and Linux
  try {
    ses.setSpellCheckerLanguages([]);
  } catch (err) {
    console.warn('[perch] could not clear the spell-check languages', err);
  }
  try {
    ses.setSpellCheckerEnabled(false);
  } catch (err) {
    console.warn('[perch] could not turn the spell checker off', err);
  }
  // should never run; if it does, the log (and a bug report) says so
  ses.on?.('spellcheck-dictionary-download-begin', (_e, language) => {
    console.warn('[perch] a spell-check dictionary download began for', language);
  });
}

/** Call at startup, before the app is ready: no session exists yet, so none is missed. */
export function installSpellCheckerOff(): void {
  app.on('session-created', (ses) => disableSpellChecker(ses));
}
