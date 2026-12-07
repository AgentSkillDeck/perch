/**
 * The `--smoke-test` launch flag (CI, docs/WINDOWS_SIGNING.md "Smoke test"): Perch starts with a throwaway profile,
 * creates the overlay, waits a few seconds and quits with exit code 0. Pure parsing lives here; src/main/smoke.ts
 * does the Electron side.
 */

export const SMOKE_DEFAULT_SECONDS = 5;
export const SMOKE_MAX_SECONDS = 120;
/** How long the overlay may take to load before the smoke test fails (a cold CI runner is slow). */
export const SMOKE_LOAD_DEADLINE_SECONDS = 90;

/** Exit codes, so a CI log says which check failed. */
export const SMOKE_EXIT = {
  ok: 0,
  noOverlay: 2, // no overlay page loaded before the deadline
  overlayCrashed: 3, // an overlay renderer died
  startupFailed: 4, // the startup chain threw (Perch would have shown "Perch could not start")
  quitHung: 5, // Perch was asked to quit but was still running 30 s later
  spellChecker: 6, // a session still had the spell checker on, or a dictionary download began (src/main/spellcheck.ts)
} as const;

/**
 * Seconds to stay up after the overlay loads, or null when this is not a smoke run.
 * `--smoke-test` → 5 s, `--smoke-test=N` → N s (1..120). PERCH_SMOKE_TEST=N does the same from the environment.
 */
export function smokeSecondsFrom(argv: readonly string[], env: Record<string, string | undefined> = {}): number | null {
  let raw: string | null = null;
  for (const a of argv) {
    if (a === '--smoke-test') raw = '';
    else if (a.startsWith('--smoke-test=')) raw = a.slice('--smoke-test='.length);
  }
  if (raw === null && env.PERCH_SMOKE_TEST !== undefined && env.PERCH_SMOKE_TEST !== '' && env.PERCH_SMOKE_TEST !== '0') raw = env.PERCH_SMOKE_TEST;
  if (raw === null) return null;
  const n = raw === '' ? SMOKE_DEFAULT_SECONDS : Number(raw);
  if (!Number.isFinite(n)) return SMOKE_DEFAULT_SECONDS;
  return Math.min(SMOKE_MAX_SECONDS, Math.max(1, Math.round(n)));
}

/** Is this the overlay page? (The smoke test waits for it to finish loading.) */
export function isOverlayUrl(url: string): boolean {
  return /[\\/]renderer[\\/]overlay[\\/]index\.html(?:[?#].*)?$/.test(url.replace(/%5C/gi, '/'));
}

/** What the smoke run saw of one session's spell checker when it was about to quit. */
export interface SmokeSpellSession {
  languages: string[];
  enabled: boolean;
}

/**
 * Perch downloads no spell-check dictionary (src/main/spellcheck.ts). Null when the run agrees, else what is wrong.
 * On macOS the language list is the system's and cannot be emptied (nothing is downloaded there), so only the
 * switch is checked.
 */
export function spellCheckerProblem(platform: string, sessions: readonly SmokeSpellSession[], downloads: readonly string[]): string | null {
  if (downloads.length) return `a spell-check dictionary download began (${downloads.join(', ')})`;
  if (!sessions.length) return 'no session was seen, so the spell checker could not be checked';
  for (const s of sessions) {
    if (s.enabled) return 'the spell checker is on in a session';
    if (platform !== 'darwin' && s.languages.length) return `a session still lists spell-check languages (${s.languages.join(', ')})`;
  }
  return null;
}
