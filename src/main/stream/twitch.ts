/**
 * Read-only, anonymous Twitch chat (docs/STREAMING.md). One WebSocket to Twitch's IRC gateway, logged in as
 * justinfan<digits>: no account, no OAuth token, nothing is ever sent to the chat. It reconnects quietly with backoff
 * and reports Connecting / Connected / Reconnecting. The socket and the clock are injected so tests never touch
 * the network.
 */

import { anonNick, handshake, parseIrcLine, reconnectDelay, splitLines, toChatMessage, TWITCH_IRC_URL, type ChatMessage, type TwitchStatus } from '../../shared/stream/irc.js';

export type { TwitchStatus };

/** The slice of the WHATWG WebSocket this client uses. */
export interface SocketLike {
  onopen: ((ev: unknown) => void) | null;
  onmessage: ((ev: { data: unknown }) => void) | null;
  onclose: ((ev: unknown) => void) | null;
  onerror: ((ev: unknown) => void) | null;
  send(data: string): void;
  close(): void;
}

export interface TwitchChatDeps {
  onStatus(status: TwitchStatus): void;
  onChat(msg: ChatMessage): void;
  socket?: (url: string) => SocketLike;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (t: unknown) => void;
  random?: () => number;
  log?: (msg: string) => void;
}

/** Twitch pings about every 5 minutes; silence for longer than this means the link is dead. */
export const SILENCE_MS = 6 * 60_000;

export class TwitchChat {
  private ws: SocketLike | null = null;
  private channel = '';
  private status: TwitchStatus = 'off';
  private attempt = 0;
  private retryTimer: unknown = null;
  private silenceTimer: unknown = null;
  private readonly setTimer: (fn: () => void, ms: number) => unknown;
  private readonly clearTimer: (t: unknown) => void;
  private readonly random: () => number;

  constructor(private readonly deps: TwitchChatDeps) {
    this.setTimer = deps.setTimer ?? ((fn, ms) => {
      const t = setTimeout(fn, ms);
      t.unref?.();
      return t;
    });
    this.clearTimer = deps.clearTimer ?? ((t) => clearTimeout(t as NodeJS.Timeout));
    this.random = deps.random ?? Math.random;
  }

  get current(): TwitchStatus {
    return this.status;
  }

  get joined(): string {
    return this.channel;
  }

  /** Join `channel` (already sanitised). The same channel again is a no-op; another one reconnects. */
  connect(channel: string): void {
    if (!channel) {
      this.disconnect();
      return;
    }
    if (channel === this.channel && this.status !== 'off') return;
    this.teardown();
    this.channel = channel;
    this.attempt = 0;
    this.open('connecting');
  }

  disconnect(): void {
    this.teardown();
    this.channel = '';
    this.setStatus('off');
  }

  private open(status: TwitchStatus): void {
    this.setStatus(status);
    let ws: SocketLike;
    try {
      ws = this.deps.socket ? this.deps.socket(TWITCH_IRC_URL) : (new WebSocket(TWITCH_IRC_URL) as unknown as SocketLike);
    } catch (err) {
      this.deps.log?.(`could not open: ${(err as Error).message}`);
      this.scheduleRetry();
      return;
    }
    this.ws = ws;
    const nick = anonNick(this.random);
    const channel = this.channel;
    ws.onopen = () => {
      if (this.ws !== ws) return;
      for (const line of handshake(channel, nick)) ws.send(`${line}\r\n`);
      this.armSilence();
    };
    ws.onmessage = (ev) => {
      if (this.ws !== ws) return;
      this.armSilence();
      const data = typeof ev.data === 'string' ? ev.data : '';
      for (const raw of splitLines(data)) this.onLine(ws, raw, nick);
    };
    ws.onclose = () => {
      if (this.ws !== ws) return;
      this.ws = null;
      this.scheduleRetry();
    };
    ws.onerror = () => {
      // a close always follows; the retry is scheduled there
    };
  }

  private onLine(ws: SocketLike, raw: string, nick: string): void {
    const m = parseIrcLine(raw);
    if (!m) return;
    switch (m.command) {
      case 'PING':
        ws.send(`PONG :${m.params[m.params.length - 1] ?? 'tmi.twitch.tv'}\r\n`);
        return;
      case 'RECONNECT':
        // Twitch is restarting this server: go now, not after a timeout
        this.drop(ws);
        this.attempt = 0;
        this.open('reconnecting');
        return;
      case 'JOIN':
        if (m.nick === nick && m.params[0]?.toLowerCase() === `#${this.channel}`) {
          this.attempt = 0;
          this.setStatus('connected');
        }
        return;
      case 'ROOMSTATE':
        if (this.status !== 'connected') {
          this.attempt = 0;
          this.setStatus('connected');
        }
        return;
      case 'PRIVMSG': {
        const c = toChatMessage(m);
        if (c && c.channel === this.channel) this.deps.onChat(c);
        return;
      }
      default:
        return;
    }
  }

  private armSilence(): void {
    if (this.silenceTimer) this.clearTimer(this.silenceTimer);
    this.silenceTimer = this.setTimer(() => {
      this.silenceTimer = null;
      const ws = this.ws;
      if (!ws) return;
      this.deps.log?.('no traffic for 6 minutes; reconnecting');
      this.drop(ws);
      this.scheduleRetry();
    }, SILENCE_MS);
  }

  private scheduleRetry(): void {
    if (!this.channel) return;
    if (this.silenceTimer) this.clearTimer(this.silenceTimer);
    this.silenceTimer = null;
    this.setStatus('reconnecting');
    if (this.retryTimer) this.clearTimer(this.retryTimer);
    const wait = reconnectDelay(this.attempt++, this.random);
    this.retryTimer = this.setTimer(() => {
      this.retryTimer = null;
      if (this.channel && !this.ws) this.open('reconnecting');
    }, wait);
  }

  /** Forget a socket without letting its close handler schedule anything. */
  private drop(ws: SocketLike): void {
    if (this.ws === ws) this.ws = null;
    ws.onopen = ws.onmessage = ws.onclose = ws.onerror = null;
    try {
      ws.close();
    } catch {
      /* already closed */
    }
  }

  private teardown(): void {
    if (this.retryTimer) this.clearTimer(this.retryTimer);
    if (this.silenceTimer) this.clearTimer(this.silenceTimer);
    this.retryTimer = this.silenceTimer = null;
    if (this.ws) this.drop(this.ws);
  }

  private setStatus(s: TwitchStatus): void {
    if (s === this.status) return;
    this.status = s;
    this.deps.onStatus(s);
  }
}
