import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const appOn = vi.hoisted(() => vi.fn());
vi.mock('electron', () => ({ app: { on: appOn } }));
import { disableSpellChecker, installSpellCheckerOff, type SpellSession } from '../src/main/spellcheck';

const root = path.resolve(__dirname, '..');
const read = (rel: string) => readFileSync(path.join(root, rel), 'utf8');
function sources(dir: string): string[] {
  return readdirSync(path.join(root, dir)).flatMap((name) => {
    const rel = `${dir}/${name}`;
    if (statSync(path.join(root, rel)).isDirectory()) return sources(rel);
    return /\.(ts|html)$/.test(name) ? [rel] : [];
  });
}

/** A stand-in session that records the order of the calls. */
function fakeSession() {
  const calls: string[] = [];
  const listeners = new Map<string, (event: unknown, language: string) => void>();
  const ses = {
    setSpellCheckerLanguages: vi.fn((langs: string[]) => void calls.push(`languages:${JSON.stringify(langs)}`)),
    setSpellCheckerEnabled: vi.fn((on: boolean) => void calls.push(`enabled:${on}`)),
    on: vi.fn((event: string, fn: (event: unknown, language: string) => void) => void listeners.set(event, fn)),
  };
  return { ses: ses as unknown as SpellSession, raw: ses, calls, listeners };
}

beforeEach(() => appOn.mockClear());

describe('no spell-check dictionary download', () => {
  it('empties the language list (what stops the download on Windows and Linux), then turns the checker off', () => {
    const { ses, calls } = fakeSession();
    disableSpellChecker(ses);
    expect(calls).toEqual(['languages:[]', 'enabled:false']);
  });

  it('still turns the checker off if clearing the languages throws, and the other way round', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const a = fakeSession();
    a.raw.setSpellCheckerLanguages.mockImplementation(() => {
      throw new Error('no');
    });
    disableSpellChecker(a.ses);
    expect(a.raw.setSpellCheckerEnabled).toHaveBeenCalledWith(false);
    const b = fakeSession();
    b.raw.setSpellCheckerEnabled.mockImplementation(() => {
      throw new Error('no');
    });
    expect(() => disableSpellChecker(b.ses)).not.toThrow();
    expect(b.raw.setSpellCheckerLanguages).toHaveBeenCalledWith([]);
    warn.mockRestore();
  });

  it('logs if a dictionary download ever begins', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const { ses, listeners } = fakeSession();
    disableSpellChecker(ses);
    listeners.get('spellcheck-dictionary-download-begin')?.({}, 'en-US');
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('dictionary download began'), 'en-US');
    warn.mockRestore();
  });

  it('covers every session: it is applied from session-created, in the turn the session is made', () => {
    installSpellCheckerOff();
    expect(appOn).toHaveBeenCalledTimes(1);
    expect(appOn.mock.calls[0][0]).toBe('session-created');
    const { ses, calls } = fakeSession();
    (appOn.mock.calls[0][1] as (s: SpellSession) => void)(ses);
    expect(calls).toEqual(['languages:[]', 'enabled:false']);
  });

  it('is installed at startup before the app is ready, so no session can be created first', () => {
    const src = read('src/main/index.ts');
    const install = src.indexOf('  installSpellCheckerOff();');
    const ready = src.indexOf('.whenReady()');
    expect(install).toBeGreaterThan(-1);
    expect(ready).toBeGreaterThan(-1);
    expect(install).toBeLessThan(ready);
    // nothing touches a session before it: the first session is made after the app is ready
    expect(src.slice(0, install)).not.toMatch(/session\.(defaultSession|fromPartition)/);
  });

  it('nothing in src turns spell checking on or points the checker at a download address', () => {
    const offenders: string[] = [];
    for (const rel of sources('src')) {
      if (rel === 'src/main/spellcheck.ts') continue;
      const text = read(rel);
      if (/spellcheck\s*[:=]\s*true|spellcheck="true"/i.test(text)) offenders.push(`${rel}: spellcheck on`);
      if (/setSpellChecker(Languages|Enabled|DictionaryDownloadURL)|spellCheckerEnabled\s*=/.test(text)) offenders.push(`${rel}: spell-checker call`);
    }
    expect(offenders).toEqual([]);
  });

  it('every window is created with spellcheck off', () => {
    const made = sources('src/main').filter((rel) => /new BrowserWindow\(/.test(read(rel)));
    expect(made.length).toBeGreaterThanOrEqual(4);
    for (const rel of made) {
      const text = read(rel);
      const windows = text.split('new BrowserWindow(').length - 1;
      const off = text.split('spellcheck: false').length - 1;
      expect(off, rel).toBeGreaterThanOrEqual(windows);
    }
  });
});
