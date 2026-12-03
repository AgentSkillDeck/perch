import { describe, expect, it } from 'vitest';
import { allowedSender, defaultRateState, GLOBAL_COOLDOWN_MS, parseChatCommand, takeAction, USER_COOLDOWN_MS, viewerCredit } from '../../src/shared/stream/commands.js';
import { defaultSettings, sanitizeSettings } from '../../src/shared/settings.js';

describe('chat command parsing', () => {
  it('reads the four commands, case-insensitively, with trailing words', () => {
    expect(parseChatCommand('!treat')).toBe('treat');
    expect(parseChatCommand('!PET')).toBe('pet');
    expect(parseChatCommand('  !trick please')).toBe('trick');
    expect(parseChatCommand('!dance!')).toBe('dance');
  });

  it('ignores everything else', () => {
    expect(parseChatCommand('treat')).toBeNull();
    expect(parseChatCommand('give it a !treat')).toBeNull();
    expect(parseChatCommand('!treats')).toBeNull();
    expect(parseChatCommand('!ban someone')).toBeNull();
    expect(parseChatCommand('!')).toBeNull();
    expect(parseChatCommand('')).toBeNull();
    expect(parseChatCommand(undefined)).toBeNull();
  });
});

describe('rate limiting', () => {
  const T = 1_000_000;

  it('allows one action every 5 s across the chat', () => {
    const s = defaultRateState();
    expect(takeAction(s, 'a', T)).toEqual({ ok: true });
    expect(takeAction(s, 'b', T + 1000)).toEqual({ ok: false, reason: 'global' });
    expect(takeAction(s, 'b', T + GLOBAL_COOLDOWN_MS - 1)).toEqual({ ok: false, reason: 'global' });
    expect(takeAction(s, 'b', T + GLOBAL_COOLDOWN_MS)).toEqual({ ok: true });
  });

  it('gives each viewer one action every 30 s', () => {
    const s = defaultRateState();
    expect(takeAction(s, 'a', T).ok).toBe(true);
    expect(takeAction(s, 'a', T + 10_000)).toEqual({ ok: false, reason: 'user' });
    expect(takeAction(s, 'b', T + 10_000).ok).toBe(true);
    expect(takeAction(s, 'a', T + USER_COOLDOWN_MS)).toEqual({ ok: true });
  });

  it('does not extend a cooldown on refused attempts (spamming does not lock you out longer)', () => {
    const s = defaultRateState();
    takeAction(s, 'a', T);
    for (let t = T + 1000; t < T + USER_COOLDOWN_MS; t += 1000) takeAction(s, 'a', t);
    expect(takeAction(s, 'a', T + USER_COOLDOWN_MS).ok).toBe(true);
  });

  it('forgets viewers whose cooldown is over and caps the map', () => {
    const s = defaultRateState();
    for (let i = 0; i < 50; i++) takeAction(s, `u${i}`, T + i * 10, { globalMs: 0, userMs: 30_000, maxUsers: 20 });
    expect(s.users.size).toBe(20);
    takeAction(s, 'late', T + 10 * 60_000, { globalMs: 0 });
    expect(s.users.size).toBe(1);
  });

  it('survives a clock that steps backwards', () => {
    const s = defaultRateState();
    takeAction(s, 'a', T);
    expect(takeAction(s, 'b', T - 60_000).ok).toBe(true);
  });

  it('mod-only lets only moderators through', () => {
    expect(allowedSender(false, false)).toBe(true);
    expect(allowedSender(true, false)).toBe(false);
    expect(allowedSender(true, true)).toBe(true);
  });
});

describe('viewer credit', () => {
  it('credits plain logins', () => {
    expect(viewerCredit('cool_viewer42')).toBe('@cool_viewer42');
  });
  it('drops names with blocklisted words hidden inside, or odd characters', () => {
    expect(viewerCredit('xx_fuck_xx')).toBeNull();
    expect(viewerCredit('bigguns')).toBeNull();
    expect(viewerCredit('Name With Space')).toBeNull();
    expect(viewerCredit('')).toBeNull();
  });
});

describe('streaming settings', () => {
  it('are off by default', () => {
    const d = defaultSettings();
    expect(d).toMatchObject({ streamerMode: false, streamBackground: 'green', twitchChat: false, twitchChannel: '', twitchModsOnly: false });
  });

  it('fall back to the defaults when missing or invalid', () => {
    const s = sanitizeSettings({ streamerMode: 'yes', streamBackground: 'purple', twitchChat: 1, twitchChannel: 'not a channel!', twitchModsOnly: null });
    expect(s).toMatchObject({ streamerMode: false, streamBackground: 'green', twitchChat: false, twitchChannel: '', twitchModsOnly: false });
    expect(sanitizeSettings({}).twitchChannel).toBe('');
  });

  it('keep valid values and normalise the channel', () => {
    const s = sanitizeSettings({ streamerMode: true, streamBackground: 'transparent', twitchChat: true, twitchChannel: 'https://twitch.tv/SomeOne', twitchModsOnly: true });
    expect(s).toMatchObject({ streamerMode: true, streamBackground: 'transparent', twitchChat: true, twitchChannel: 'someone', twitchModsOnly: true });
    expect(sanitizeSettings({ twitchChannel: '' }, s).twitchChannel).toBe('');
  });
});
