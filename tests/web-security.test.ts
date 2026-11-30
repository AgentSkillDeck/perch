import { describe, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({ app: { on: vi.fn() }, shell: { openExternal: vi.fn() } }));
import { defaultSettings, IPC_READONLY_KEYS, pickIpcWritable } from '../src/shared/settings';
import { isAllowedExternalUrl } from '../src/shared/watch/settings-urls';
import { navigationAllowed } from '../src/main/web-security';

describe('pickIpcWritable (review M5)', () => {
  it('drops version, petPosition and brainConsentShown, keeps ordinary keys', () => {
    const out = pickIpcWritable({ version: 1, petPosition: { x: 1, y: 2, displayId: 3 }, brainConsentShown: true, sounds: false, kidMode: false });
    expect(out).toEqual({ sounds: false, kidMode: false });
  });
  it('drops unknown keys', () => {
    expect(pickIpcWritable({ __proto__x: 1, nope: 2, size: 'small' })).toEqual({ size: 'small' });
  });
  it('accepts every known writable key', () => {
    const all = Object.fromEntries(Object.keys(defaultSettings()).map((k) => [k, 1]));
    const out = pickIpcWritable(all);
    expect(Object.keys(out)).not.toContain('brainConsentShown');
    expect(Object.keys(out).length).toBe(Object.keys(all).length - IPC_READONLY_KEYS.length);
  });
});

describe('isAllowedExternalUrl (review M4/L8)', () => {
  it('allows the OS privacy panes, github.com and the helplines', () => {
    for (const u of [
      'x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone',
      'ms-settings:privacy-webcam',
      'https://github.com/AgentSkillDeck/keepwatch',
      'https://findahelpline.com/',
      'https://988lifeline.org/chat',
    ])
      expect(isAllowedExternalUrl(u), u).toBe(true);
  });
  it('rejects everything else, including look-alike hosts and other schemes', () => {
    for (const u of [
      'https://example.com/',
      'https://github.com.evil.tld/x',
      'https://evil.tld/github.com/',
      'http://github.com/x',
      'file:///etc/passwd',
      'javascript:alert(1)',
      'ms-settings-evil:x',
    ])
      expect(isAllowedExternalUrl(u), u).toBe(false);
  });
});

describe('navigationAllowed (review M4)', () => {
  it('allows a reload of the same document (hash ignored)', () => {
    expect(navigationAllowed('file:///app/out/renderer/overlay/index.html', 'file:///app/out/renderer/overlay/index.html')).toBe(true);
    expect(navigationAllowed('file:///app/a.html', 'file:///app/a.html#x')).toBe(true);
  });
  it('blocks any other target', () => {
    expect(navigationAllowed('file:///app/a.html', 'file:///app/b.html')).toBe(false);
    expect(navigationAllowed('file:///app/a.html', 'https://example.com/')).toBe(false);
    expect(navigationAllowed('', 'https://example.com/')).toBe(false);
  });
});
