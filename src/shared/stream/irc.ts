/**
 * Twitch chat over IRC (read-only, anonymous). Pure: parsing and the handshake lines, no sockets.
 *
 * Anonymous login: NICK justinfan<digits>, no PASS and no OAuth token. With the `twitch.tv/tags` capability Twitch
 * sends IRCv3 tags (badges, user-id, display-name) on every PRIVMSG, so the mod-only switch works without a login.
 * https://dev.twitch.tv/docs/chat/irc/
 */

export const TWITCH_IRC_URL = 'wss://irc-ws.chat.twitch.tv:443';

/** What the Den shows for the chat link. */
export type TwitchStatus = 'off' | 'connecting' | 'connected' | 'reconnecting';

export interface IrcMessage {
  tags: Record<string, string>;
  /** the prefix without the leading ':' (e.g. `nick!nick@nick.tmi.twitch.tv`), or null */
  prefix: string | null;
  /** the nick part of the prefix, lowercased, or null */
  nick: string | null;
  command: string;
  /** middle params plus the trailing one (without its ':') last */
  params: string[];
}

/** One WebSocket frame can carry several IRC lines; blank ones are dropped. */
export function splitLines(data: string): string[] {
  return data.split(/\r?\n/).filter((l) => l.length > 0);
}

/** IRCv3 tag-value unescaping: `\s` space, `\:` semicolon, `\\` backslash, `\r`, `\n`; a lone trailing `\` is dropped. */
export function unescapeTag(v: string): string {
  let out = '';
  for (let i = 0; i < v.length; i++) {
    const c = v[i];
    if (c !== '\\') {
      out += c;
      continue;
    }
    const n = v[i + 1];
    i++;
    if (n === undefined) break;
    out += n === 's' ? ' ' : n === ':' ? ';' : n === 'r' ? '\r' : n === 'n' ? '\n' : n;
  }
  return out;
}

/** Parse one IRC line (with or without the trailing CRLF). Returns null for an empty or malformed line. */
export function parseIrcLine(raw: string): IrcMessage | null {
  let line = raw.replace(/\r?\n$/, '');
  if (!line) return null;
  const tags: Record<string, string> = {};
  if (line.startsWith('@')) {
    const sp = line.indexOf(' ');
    if (sp < 0) return null;
    for (const part of line.slice(1, sp).split(';')) {
      if (!part) continue;
      const eq = part.indexOf('=');
      if (eq < 0) tags[part] = '';
      else tags[part.slice(0, eq)] = unescapeTag(part.slice(eq + 1));
    }
    line = line.slice(sp + 1).trimStart();
  }
  let prefix: string | null = null;
  if (line.startsWith(':')) {
    const sp = line.indexOf(' ');
    if (sp < 0) return null;
    prefix = line.slice(1, sp);
    line = line.slice(sp + 1).trimStart();
  }
  const params: string[] = [];
  let trailing: string | null = null;
  const t = line.indexOf(' :');
  if (t >= 0) {
    trailing = line.slice(t + 2);
    line = line.slice(0, t);
  }
  const words = line.split(' ').filter(Boolean);
  const command = words.shift();
  if (!command) return null;
  params.push(...words);
  if (trailing !== null) params.push(trailing);
  const nick = prefix ? (prefix.split('!')[0] ?? '').toLowerCase() || null : null;
  return { tags, prefix, nick, command: command.toUpperCase(), params };
}

/** A chat line from a viewer: who and what. */
export interface ChatMessage {
  channel: string;
  /** stable rate-limit key: the Twitch user-id tag, else the login */
  userKey: string;
  /** the viewer's login ([a-z0-9_]), from the prefix */
  login: string;
  text: string;
  /** broadcaster or moderator (from the badges / mod tags) */
  mod: boolean;
  /** a subscriber or founder (from the badges / subscriber tags); absent = not one */
  subscriber?: boolean;
  /** Twitch's display-name tag as sent: untrusted text, only ever used through guestLabel (stream/guests.ts) */
  displayName?: string;
}

/** A PRIVMSG as a ChatMessage, or null for anything else. */
export function toChatMessage(m: IrcMessage): ChatMessage | null {
  if (m.command !== 'PRIVMSG' || m.params.length < 2 || !m.nick) return null;
  const channel = m.params[0].replace(/^#/, '').toLowerCase();
  const login = m.nick;
  const userId = m.tags['user-id'];
  return {
    channel,
    userKey: userId && /^\d{1,20}$/.test(userId) ? `id:${userId}` : `login:${login}`,
    login,
    text: m.params[m.params.length - 1],
    mod: isModerator(m.tags, login, channel),
    subscriber: isSubscriber(m.tags),
    displayName: m.tags['display-name'] || undefined,
  };
}

/** A subscriber or founder. The anonymous login already gets these badges with the tags capability: no new scope. */
export function isSubscriber(tags: Record<string, string>): boolean {
  if (tags.subscriber === '1') return true;
  const badges = (tags.badges ?? '').split(',').map((b) => b.split('/')[0]);
  return badges.includes('subscriber') || badges.includes('founder');
}

/** Broadcaster or moderator. Read from the badges tag (and the `mod` tag); the channel owner always counts. */
export function isModerator(tags: Record<string, string>, login?: string, channel?: string): boolean {
  if (login && channel && login === channel) return true;
  if (tags.mod === '1') return true;
  const badges = (tags.badges ?? '').split(',').map((b) => b.split('/')[0]);
  return badges.includes('broadcaster') || badges.includes('moderator');
}

/** An anonymous nick: justinfan plus 5–6 digits. */
export function anonNick(rand: () => number = Math.random): string {
  return `justinfan${10_000 + Math.floor(rand() * 989_999)}`;
}

/** The lines to send after the socket opens: tags capability, anonymous nick, join. No PASS, no token. */
export function handshake(channel: string, nick: string): string[] {
  return ['CAP REQ :twitch.tv/tags twitch.tv/commands', `NICK ${nick}`, `JOIN #${channel.toLowerCase()}`];
}

/**
 * Twitch login names: 4–25 of [a-z0-9_] (a few very old ones are 3). Accepts what people paste:
 * `#name`, `@name`, `twitch.tv/name`, `https://www.twitch.tv/name`. Returns '' when it is not a channel name.
 */
export function sanitizeChannel(input: unknown): string {
  if (typeof input !== 'string') return '';
  let s = input.trim().toLowerCase();
  const url = s.match(/^(?:https?:\/\/)?(?:www\.|m\.)?twitch\.tv\/([^/?#\s]+)/);
  if (url) s = url[1];
  s = s.replace(/^[#@]/, '');
  return /^[a-z0-9_]{3,25}$/.test(s) ? s : '';
}

/** Reconnect wait: 1 s, 2 s, 4 s … capped at 60 s, with ±20 % jitter so many clients do not retry in step. */
export function reconnectDelay(attempt: number, rand: () => number = Math.random): number {
  const base = Math.min(60_000, 1000 * 2 ** Math.max(0, Math.min(attempt, 6)));
  return Math.round(base * (0.8 + rand() * 0.4));
}
