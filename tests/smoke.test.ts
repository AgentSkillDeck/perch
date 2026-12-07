/** The --smoke-test launch flag (src/shared/smoke.ts). */
import { describe, expect, it } from 'vitest';
import { isOverlayUrl, SMOKE_DEFAULT_SECONDS, SMOKE_EXIT, SMOKE_MAX_SECONDS, smokeSecondsFrom, spellCheckerProblem } from '../src/shared/smoke.js';

describe('smokeSecondsFrom', () => {
  it('is off without the flag', () => {
    expect(smokeSecondsFrom(['electron', '.'])).toBeNull();
    expect(smokeSecondsFrom(['electron', '.', '--demo'], {})).toBeNull();
    expect(smokeSecondsFrom([], { PERCH_SMOKE_TEST: '' })).toBeNull();
    expect(smokeSecondsFrom([], { PERCH_SMOKE_TEST: '0' })).toBeNull();
  });
  it('bare flag uses the default', () => {
    expect(smokeSecondsFrom(['Perch.exe', '--smoke-test'])).toBe(SMOKE_DEFAULT_SECONDS);
    expect(smokeSecondsFrom(['Perch.exe', '--smoke-test='])).toBe(SMOKE_DEFAULT_SECONDS);
  });
  it('takes N seconds, clamped and rounded', () => {
    expect(smokeSecondsFrom(['x', '--smoke-test=8'])).toBe(8);
    expect(smokeSecondsFrom(['x', '--smoke-test=2.6'])).toBe(3);
    expect(smokeSecondsFrom(['x', '--smoke-test=0'])).toBe(1);
    expect(smokeSecondsFrom(['x', '--smoke-test=-4'])).toBe(1);
    expect(smokeSecondsFrom(['x', '--smoke-test=9999'])).toBe(SMOKE_MAX_SECONDS);
    expect(smokeSecondsFrom(['x', '--smoke-test=soon'])).toBe(SMOKE_DEFAULT_SECONDS);
  });
  it('reads PERCH_SMOKE_TEST; the flag wins', () => {
    expect(smokeSecondsFrom([], { PERCH_SMOKE_TEST: '3' })).toBe(3);
    expect(smokeSecondsFrom(['x', '--smoke-test=7'], { PERCH_SMOKE_TEST: '3' })).toBe(7);
  });
  it('does not match look-alike flags', () => {
    expect(smokeSecondsFrom(['x', '--smoke-tests'])).toBeNull();
    expect(smokeSecondsFrom(['x', '--no-smoke-test'])).toBeNull();
  });
});

describe('isOverlayUrl', () => {
  it('matches the overlay page on every platform', () => {
    expect(isOverlayUrl('file:///Applications/Perch.app/Contents/Resources/app.asar/out/renderer/overlay/index.html')).toBe(true);
    expect(isOverlayUrl('file:///C:/Users/a/AppData/Local/Programs/Perch/resources/app.asar/out/renderer/overlay/index.html')).toBe(true);
    expect(isOverlayUrl('file:///tmp/x/out/renderer/overlay/index.html?display=2')).toBe(true);
  });
  it('ignores the Den and the popover', () => {
    expect(isOverlayUrl('file:///x/out/renderer/settings/index.html')).toBe(false);
    expect(isOverlayUrl('file:///x/out/renderer/popover/index.html')).toBe(false);
    expect(isOverlayUrl('')).toBe(false);
  });
  it('exit codes are distinct and ok is 0', () => {
    const codes = Object.values(SMOKE_EXIT);
    expect(SMOKE_EXIT.ok).toBe(0);
    expect(new Set(codes).size).toBe(codes.length);
  });
});

describe('spellCheckerProblem (no dictionary download)', () => {
  const off = { languages: [], enabled: false };
  it('passes when every session is off with no languages and nothing was downloaded', () => {
    expect(spellCheckerProblem('linux', [off], [])).toBeNull();
    expect(spellCheckerProblem('win32', [off, off], [])).toBeNull();
  });
  it('fails on a download, on a session left on, and on a language left in the list', () => {
    expect(spellCheckerProblem('linux', [off], ['en-US'])).toMatch(/download began \(en-US\)/);
    expect(spellCheckerProblem('win32', [off, { languages: [], enabled: true }], [])).toMatch(/is on/);
    expect(spellCheckerProblem('linux', [{ languages: ['en-US'], enabled: false }], [])).toMatch(/still lists .*en-US/);
  });
  it('fails when no session was seen: the check must have looked at something', () => {
    expect(spellCheckerProblem('linux', [], [])).toMatch(/no session/);
  });
  it('on macOS the language list belongs to the system, so only the switch counts', () => {
    expect(spellCheckerProblem('darwin', [{ languages: ['en-US'], enabled: false }], [])).toBeNull();
    expect(spellCheckerProblem('darwin', [{ languages: ['en-US'], enabled: true }], [])).toMatch(/is on/);
  });
});
