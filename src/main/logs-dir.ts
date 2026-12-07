/**
 * Where a run with its own profile keeps its logs.
 *
 * On macOS Electron's `logs` path is `~/Library/Logs/<app name>` whatever the profile is: it does not follow
 * `userData` (on Windows and Linux it is `<userData>/logs`). So a test copy started with `--user-data-dir=<dir>`,
 * and a `--smoke-test` run with its temp profile, wrote overlay.log and updater.log into the installed app's
 * `~/Library/Logs/Perch`, next to the real app's lines.
 *
 * A run that was given its own profile keeps its logs inside it (`<profile>/logs`, the layout Windows and Linux
 * already use). A normal run passes no profile and keeps Electron's default, so the installed app still writes to
 * `~/Library/Logs/Perch`.
 */
import path from 'node:path';

/** The folder name inside the profile. */
export const PROFILE_LOGS_FOLDER = 'logs';

const SWITCH = '--user-data-dir=';

/**
 * The value of `--user-data-dir=<dir>` in the launch arguments, or '' when it was not passed.
 * Read from the real argv on purpose, not from `app.commandLine`: Chromium adds a user-data-dir switch of its own to
 * the command lines it builds (every helper process of the installed app carries one), and the installed app must
 * never be mistaken for a test copy.
 */
export function userDataDirSwitch(argv: readonly string[]): string {
  let value = '';
  for (const a of argv) {
    if (typeof a === 'string' && a.startsWith(SWITCH)) value = a.slice(SWITCH.length).trim();
  }
  return value;
}

/**
 * The logs folder for this run, or null to keep Electron's default.
 * `argv` is `process.argv`; `userData` is `app.getPath('userData')`, which Electron has already resolved from the
 * switch (a relative folder becomes absolute; the result here is absolute either way).
 */
export function logsDirForProfile(argv: readonly string[], userData: string): string | null {
  if (userDataDirSwitch(argv) === '') return null;
  if (typeof userData !== 'string' || userData === '') return null;
  // resolve, not join: app.setAppLogsPath throws on a path that is not absolute
  return path.resolve(userData, PROFILE_LOGS_FOLDER);
}
