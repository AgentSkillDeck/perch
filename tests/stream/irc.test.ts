import { describe, expect, it } from 'vitest';
import { anonNick, handshake, isModerator, parseIrcLine, reconnectDelay, sanitizeChannel, splitLines, toChatMessage, unescapeTag } from '../../src/shared/stream/irc.js';

const PRIVMSG =
  '@badge-info=;badges=moderator/1,partner/1;color=#1E90FF;display-name=Cool\\sViewer;emotes=;id=abc;mod=1;room-id=1;subscriber=0;tmi-sent-ts=1;turbo=0;user-id=123456;user-type=mod :coolviewer!coolviewer@coolviewer.tmi.twitch.tv PRIVMSG #somestreamer :!treat please';

describe('IRC line parsing', () => {
  it('parses tags, prefix, command and trailing text', () => {
    const m = parseIrcLine(PRIVMSG)!;
    expect(m.command).toBe('PRIVMSG');
    expect(m.nick).toBe('coolviewer');
    expect(m.params).toEqual(['#somestreamer', '!treat please']);
    expect(m.tags['display-name']).toBe('Cool Viewer');
    expect(m.tags['user-id']).toBe('123456');
    expect(m.tags['badge-info']).toBe('');
  });

  it('parses PING with no prefix and no tags', () => {
    const m = parseIrcLine('PING :tmi.twitch.tv\r\n')!;
    expect(m).toMatchObject({ command: 'PING', prefix: null, nick: null, params: ['tmi.twitch.tv'], tags: {} });
  });

  it('parses numerics and a JOIN echo', () => {
    expect(parseIrcLine(':tmi.twitch.tv 001 justinfan123 :Welcome, GLHF!')!.params).toEqual(['justinfan123', 'Welcome, GLHF!']);
    const j = parseIrcLine(':justinfan123!justinfan123@justinfan123.tmi.twitch.tv JOIN #somestreamer')!;
    expect(j.command).toBe('JOIN');
    expect(j.nick).toBe('justinfan123');
    expect(j.params).toEqual(['#somestreamer']);
  });

  it('keeps colons inside the trailing text', () => {
    expect(parseIrcLine(':a!a@a PRIVMSG #c :hi: there :)')!.params[1]).toBe('hi: there :)');
  });

  it('rejects empty and malformed lines', () => {
    expect(parseIrcLine('')).toBeNull();
    expect(parseIrcLine('@only-tags')).toBeNull();
    expect(parseIrcLine(':only-prefix')).toBeNull();
  });

  it('unescapes IRCv3 tag values', () => {
    expect(unescapeTag('a\\sb\\:c\\\\d\\re\\nf')).toBe('a b;c\\d\re\nf');
    expect(unescapeTag('trail\\')).toBe('trail');
    expect(unescapeTag('\\x')).toBe('x');
  });

  it('splits a frame holding several lines', () => {
    expect(splitLines('PING :a\r\n:b PRIVMSG #c :d\r\n\r\n')).toEqual(['PING :a', ':b PRIVMSG #c :d']);
  });
});

describe('chat messages', () => {
  it('turns a PRIVMSG into a chat message keyed by user-id', () => {
    expect(toChatMessage(parseIrcLine(PRIVMSG)!)).toMatchObject({ channel: 'somestreamer', userKey: 'id:123456', login: 'coolviewer', text: '!treat please', mod: true });
  });

  it('falls back to the login when user-id is missing (no tags capability)', () => {
    const c = toChatMessage(parseIrcLine(':Viewer!viewer@viewer.tmi.twitch.tv PRIVMSG #chan :!pet')!)!;
    expect(c.userKey).toBe('login:viewer');
    expect(c.mod).toBe(false);
  });

  it('ignores anything that is not a PRIVMSG', () => {
    expect(toChatMessage(parseIrcLine('PING :tmi.twitch.tv')!)).toBeNull();
    expect(toChatMessage(parseIrcLine('@room-id=1 :tmi.twitch.tv ROOMSTATE #chan')!)).toBeNull();
  });

  it('reads moderators from badges, the mod tag and the channel owner', () => {
    expect(isModerator({ badges: 'broadcaster/1,subscriber/0' })).toBe(true);
    expect(isModerator({ badges: 'moderator/1' })).toBe(true);
    expect(isModerator({ mod: '1', badges: '' })).toBe(true);
    expect(isModerator({ badges: 'subscriber/12,vip/1', mod: '0' })).toBe(false);
    expect(isModerator({}, 'chan', 'chan')).toBe(true);
    expect(isModerator({}, 'viewer', 'chan')).toBe(false);
  });
});

describe('handshake and channel names', () => {
  it('logs in anonymously: tags capability, justinfan nick, no PASS or token', () => {
    const nick = anonNick(() => 0.5);
    expect(nick).toMatch(/^justinfan\d{5,6}$/);
    const lines = handshake('SomeStreamer', nick);
    expect(lines).toEqual(['CAP REQ :twitch.tv/tags twitch.tv/commands', `NICK ${nick}`, 'JOIN #somestreamer']);
    expect(lines.some((l) => /^PASS|oauth/i.test(l))).toBe(false);
  });

  it('accepts what people paste and rejects the rest', () => {
    expect(sanitizeChannel('SomeStreamer')).toBe('somestreamer');
    expect(sanitizeChannel('#some_streamer')).toBe('some_streamer');
    expect(sanitizeChannel('@abc')).toBe('abc');
    expect(sanitizeChannel('https://www.twitch.tv/SomeStreamer?sr=a')).toBe('somestreamer');
    expect(sanitizeChannel('twitch.tv/name123/videos')).toBe('name123');
    expect(sanitizeChannel('two words')).toBe('');
    expect(sanitizeChannel('ab')).toBe('');
    expect(sanitizeChannel('x'.repeat(26))).toBe('');
    expect(sanitizeChannel('evil\r\nJOIN #other')).toBe('');
    expect(sanitizeChannel(42)).toBe('');
  });
});

describe('reconnect backoff', () => {
  it('doubles from 1 s and caps at 60 s, with jitter', () => {
    const mid = () => 0.5;
    expect(reconnectDelay(0, mid)).toBe(1000);
    expect(reconnectDelay(1, mid)).toBe(2000);
    expect(reconnectDelay(5, mid)).toBe(32_000);
    expect(reconnectDelay(6, mid)).toBe(60_000);
    expect(reconnectDelay(50, mid)).toBe(60_000);
    expect(reconnectDelay(3, () => 0)).toBe(6400);
    expect(reconnectDelay(3, () => 0.9999)).toBeLessThanOrEqual(9600);
  });
});
