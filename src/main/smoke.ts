/**
 * `--smoke-test[=N]` (src/shared/smoke.ts): start with a throwaway profile, wait for the overlay page to load, stay up
 * N seconds, then quit with exit code 0. CI runs it on the packaged Windows and Linux builds (.github/workflows/ci.yml).
 *
 * It must be installed before app.requestSingleInstanceLock(): the lock lives in userData, so the temp profile also
 * keeps a smoke run from colliding with (or opening the Den of) a Perch that is already running.
 *
 * In smoke mode Perch does not check for updates and does not start the privacy watch (see src/main/index.ts), so it
 * touches no network and nothing outside its temp profile.
 *
 * It also checks that no spell-check dictionary download began and that every session ends with the spell checker
 * off and no languages (src/main/spellcheck.ts). The profile is new, so no dictionary is on disk: this is the run
 * where Windows or Linux would fetch one.
 */
import { app, dialog, type BrowserWindow, type Session } from 'electron';
import { mkdtempSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { distribution } from './distribution.js';
import { PROFILE_LOGS_FOLDER } from './logs-dir.js';
import { isOverlayUrl, SMOKE_EXIT, SMOKE_LOAD_DEADLINE_SECONDS, spellCheckerProblem, type SmokeSpellSession } from '../shared/smoke.js';

/** PERCH_SMOKE_RESULT=<file>: also write the outcome there as JSON (a GUI .exe's stdout is not always captured). */
const RESULT_ENV = 'PERCH_SMOKE_RESULT';

export interface SmokeHandle {
  /** The startup chain failed: report and exit non-zero instead of showing a modal dialog. */
  fail(code: number, why: string): void;
}

export function installSmokeTest(seconds: number): SmokeHandle {
  const started = Date.now();
  sweepOldProfiles();
  const profile = mkdtempSync(path.join(os.tmpdir(), 'perch-smoke-'));
  app.setPath('userData', profile);
  app.setPath('sessionData', profile);
  // macOS keeps logs in ~/Library/Logs/Perch whatever the profile is: move them into the temp profile too
  app.setAppLogsPath(path.join(profile, PROFILE_LOGS_FOLDER));
  log(`starting; profile ${profile}; quitting ${seconds} s after the overlay loads`);

  // every session of this run, and any dictionary download that begins in one
  const sessions: Session[] = [];
  const dictionaryDownloads: string[] = [];
  app.on('session-created', (ses) => {
    sessions.push(ses);
    ses.on('spellcheck-dictionary-download-begin', (_e, language) => dictionaryDownloads.push(language));
  });
  const spellSessions = (): SmokeSpellSession[] => sessions.map((ses) => ({ languages: ses.getSpellCheckerLanguages(), enabled: ses.isSpellCheckerEnabled() }));

  let done = false;
  const result = (ok: boolean, code: number, why: string) => {
    const file = process.env[RESULT_ENV];
    if (!file) return;
    try {
      const d = distribution();
      writeFileSync(file, JSON.stringify({ ok, code, why, ms: Date.now() - started, platform: process.platform, arch: process.arch, version: app.getVersion(), distribution: d.distribution, steamSignal: d.signal, spellChecker: { sessions: spellSessions(), downloads: dictionaryDownloads } }) + '\n');
    } catch (err) {
      console.error('[perch smoke] could not write the result file:', err);
    }
  };
  const cleanup = () => {
    try {
      rmSync(profile, { recursive: true, force: true });
    } catch {
      /* Chromium may still hold a file on Windows; the OS temp cleaner gets it */
    }
  };
  const fail = (code: number, why: string) => {
    if (done) return;
    done = true;
    console.error(`[perch smoke] FAILED (${code}): ${why}`);
    result(false, code, why);
    app.exit(code);
  };

  // A modal error box would hang CI forever: log and fail instead.
  dialog.showErrorBox = (title: string, content: string) => fail(SMOKE_EXIT.startupFailed, `${title}: ${content}`.slice(0, 2000));

  const deadline = setTimeout(() => fail(SMOKE_EXIT.noOverlay, `no overlay loaded within ${SMOKE_LOAD_DEADLINE_SECONDS} s`), SMOKE_LOAD_DEADLINE_SECONDS * 1000);
  let loaded = false;
  const succeedAfter = (secs: number) => {
    log(`overlay loaded after ${Date.now() - started} ms; ${distribution().distribution} build; staying up ${secs} s`);
    setTimeout(() => {
      if (done) return;
      const spell = spellSessions();
      log(`spell checker: ${JSON.stringify(spell)}; dictionary downloads begun: ${dictionaryDownloads.length ? dictionaryDownloads.join(', ') : 'none'}`);
      const problem = spellCheckerProblem(process.platform, spell, dictionaryDownloads);
      if (problem) return fail(SMOKE_EXIT.spellChecker, problem);
      done = true;
      log('ok; quitting');
      result(true, SMOKE_EXIT.ok, 'overlay loaded and Perch quit cleanly');
      app.quit();
      setTimeout(() => {
        console.error('[perch smoke] FAILED: still running 30 s after quit');
        result(false, SMOKE_EXIT.quitHung, 'still running 30 s after quit');
        app.exit(SMOKE_EXIT.quitHung);
      }, 30_000).unref();
    }, secs * 1000);
  };
  const watch = (win: BrowserWindow) => {
    const wc = win.webContents;
    // A missing or broken overlay page still fires did-finish-load (for Chromium's error page), so also watch for the
    // main-frame load failure and check that the real overlay markup is there.
    wc.on('did-fail-load', (_e, code, desc, url, isMainFrame) => {
      if (isMainFrame && code !== -3 /* ERR_ABORTED: a reload or redirect */ && isOverlayUrl(url)) fail(SMOKE_EXIT.noOverlay, `overlay page failed to load: ${desc} (${code})`);
    });
    wc.on('console-message', (e) => {
      if (e.level === 'error' && isOverlayUrl(wc.getURL())) console.error('[perch smoke] overlay console error:', String(e.message).slice(0, 300));
    });
    wc.on('did-finish-load', () => {
      if (loaded || done || !isOverlayUrl(wc.getURL())) return;
      void wc
        .executeJavaScript("!!document.getElementById('pet3d')", true)
        .catch(() => false)
        .then((hasPet) => {
          if (loaded || done) return;
          if (!hasPet) return fail(SMOKE_EXIT.noOverlay, 'the overlay finished loading without its pet canvas (an error page?)');
          loaded = true;
          clearTimeout(deadline);
          succeedAfter(seconds);
        });
    });
    wc.on('render-process-gone', (_e, details) => {
      if (isOverlayUrl(wc.getURL())) fail(SMOKE_EXIT.overlayCrashed, `overlay renderer gone: ${details.reason}`);
    });
  };
  app.on('browser-window-created', (_e, win) => watch(win));
  // Chromium writes a few last files after 'quit', so this can leave a near-empty folder; the next run sweeps it.
  app.on('quit', cleanup);
  return { fail };
}

/** Remove smoke profiles older than ten minutes that an earlier run could not delete. */
function sweepOldProfiles(): void {
  const tmp = os.tmpdir();
  try {
    for (const name of readdirSync(tmp)) {
      if (!/^perch-smoke-[A-Za-z0-9]{6}$/.test(name)) continue;
      const dir = path.join(tmp, name);
      if (Date.now() - statSync(dir).mtimeMs > 10 * 60_000) rmSync(dir, { recursive: true, force: true });
    }
  } catch {
    /* best effort */
  }
}

function log(msg: string): void {
  console.log(`[perch smoke] ${msg}`);
}
