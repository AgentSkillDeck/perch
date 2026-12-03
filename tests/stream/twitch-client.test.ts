import { describe, expect, it } from 'vitest';
import { SILENCE_MS, TwitchChat, type SocketLike, type TwitchStatus } from '../../src/main/stream/twitch.js';
import type { ChatMessage } from '../../src/shared/stream/irc.js';

/** A fake socket and a manual clock: no network, no real timers. */
function harness() {
  const sockets: (SocketLike & { sent: string[]; closed: boolean; url: string })[] = [];
  const timers: { fn: () => void; at: number; id: number }[] = [];
  let now = 0;
  let nextId = 1;
  const statuses: TwitchStatus[] = [];
  const chats: ChatMessage[] = [];
  const chat = new TwitchChat({
    onStatus: (s) => statuses.push(s),
    onChat: (c) => chats.push(c),
    random: () => 0.5,
    socket: (url) => {
      const s = { url, sent: [] as string[], closed: false, onopen: null, onmessage: null, onclose: null, onerror: null, send(d: string) { this.sent.push(d); }, close() { this.closed = true; } } as SocketLike & { sent: string[]; closed: boolean; url: string };
      sockets.push(s);
      return s;
    },
    setTimer: (fn, ms) => {
      const t = { fn, at: now + ms, id: nextId++ };
      timers.push(t);
      return t.id;
    },
    clearTimer: (id) => {
      const i = timers.findIndex((t) => t.id === id);
      if (i >= 0) timers.splice(i, 1);
    },
  });
  const advance = (ms: number) => {
    now += ms;
    for (;;) {
      timers.sort((a, b) => a.at - b.at);
      const t = timers[0];
      if (!t || t.at > now) break;
      timers.shift();
      t.fn();
    }
  };
  const last = () => sockets[sockets.length - 1];
  const recv = (data: string) => last().onmessage?.({ data });
  return { chat, sockets, statuses, chats, advance, last, recv };
}

const nickOf = (sent: string[]) => sent.find((l) => l.startsWith('NICK '))!.slice(5).trim();

describe('Twitch chat client', () => {
  it('logs in anonymously and reports Connected on its own JOIN', () => {
    const h = harness();
    h.chat.connect('somestreamer');
    expect(h.last().url).toBe('wss://irc-ws.chat.twitch.tv:443');
    h.last().onopen?.({});
    const sent = h.last().sent;
    expect(sent[0]).toBe('CAP REQ :twitch.tv/tags twitch.tv/commands\r\n');
    expect(nickOf(sent)).toMatch(/^justinfan\d+$/);
    expect(sent.some((l) => /PASS|oauth/i.test(l))).toBe(false);
    expect(h.chat.current).toBe('connecting');
    const nick = nickOf(sent);
    h.recv(`:${nick}!${nick}@${nick}.tmi.twitch.tv JOIN #somestreamer\r\n`);
    expect(h.chat.current).toBe('connected');
  });

  it('answers PING and passes chat lines for its channel only', () => {
    const h = harness();
    h.chat.connect('chan');
    h.last().onopen?.({});
    h.recv('PING :tmi.twitch.tv\r\n:a!a@a PRIVMSG #chan :!treat\r\n:b!b@b PRIVMSG #other :!pet\r\n');
    expect(h.last().sent).toContain('PONG :tmi.twitch.tv\r\n');
    expect(h.chats.map((c) => c.text)).toEqual(['!treat']);
  });

  it('reconnects quietly with backoff after a drop', () => {
    const h = harness();
    h.chat.connect('chan');
    h.last().onclose?.({});
    expect(h.chat.current).toBe('reconnecting');
    expect(h.sockets).toHaveLength(1);
    h.advance(999);
    expect(h.sockets).toHaveLength(1);
    h.advance(1);
    expect(h.sockets).toHaveLength(2);
    h.last().onclose?.({});
    h.advance(1999);
    expect(h.sockets).toHaveLength(2);
    h.advance(1);
    expect(h.sockets).toHaveLength(3);
  });

  it('reconnects at once on RECONNECT', () => {
    const h = harness();
    h.chat.connect('chan');
    h.last().onopen?.({});
    const first = h.last();
    h.recv(':tmi.twitch.tv RECONNECT\r\n');
    expect(first.closed).toBe(true);
    expect(h.sockets).toHaveLength(2);
    expect(h.chat.current).toBe('reconnecting');
  });

  it('reconnects after six minutes of silence', () => {
    const h = harness();
    h.chat.connect('chan');
    h.last().onopen?.({});
    h.advance(SILENCE_MS - 1);
    expect(h.sockets).toHaveLength(1);
    h.advance(1);
    expect(h.sockets[0].closed).toBe(true);
    h.advance(1000);
    expect(h.sockets).toHaveLength(2);
  });

  it('stops cleanly: no retries after disconnect, switching channels reconnects', () => {
    const h = harness();
    h.chat.connect('one');
    h.chat.connect('one');
    expect(h.sockets).toHaveLength(1);
    h.chat.connect('two');
    expect(h.sockets[0].closed).toBe(true);
    expect(h.sockets).toHaveLength(2);
    h.chat.disconnect();
    expect(h.chat.current).toBe('off');
    h.advance(10 * 60_000);
    expect(h.sockets).toHaveLength(2);
    expect(h.statuses.at(-1)).toBe('off');
  });
});
