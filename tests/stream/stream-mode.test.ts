import { describe, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({ app: { isPackaged: false }, BrowserWindow: class {} }));

import { StreamMode, type StreamPet } from '../../src/main/stream/index.js';
import { defaultSettings, type Settings } from '../../src/shared/settings.js';
import { twitchStatusLabel } from '../../src/shared/stream/status.js';
import type { ChatMessage } from '../../src/shared/stream/irc.js';

function fakeStore(init: Partial<Settings>) {
  let s: Settings = { ...defaultSettings(), ...init };
  const listeners = new Set<(s: Settings, changed: (keyof Settings)[]) => void>();
  return {
    get: () => s,
    update(p: Partial<Settings>) {
      s = { ...s, ...p };
      for (const l of listeners) l(s, Object.keys(p) as (keyof Settings)[]);
      return s;
    },
    onChange(l: (s: Settings, changed: (keyof Settings)[]) => void) {
      listeners.add(l);
      return () => listeners.delete(l);
    },
  };
}

function setup(init: Partial<Settings> = {}) {
  const calls: string[] = [];
  const said: string[] = [];
  let quiet = false;
  const pet: StreamPet = {
    feed: () => calls.push('feed'),
    startTrick: (id) => (calls.push(`trick:${id}`), true),
    randomTrick: () => (calls.push('random'), true),
    say: (m) => said.push(m.text),
    dnd: () => quiet,
  };
  let t = 1_000_000;
  const store = fakeStore({ twitchChat: true, twitchChannel: 'chan', ...init });
  const sockets: unknown[] = [];
  const mode = new StreamMode({
    store: store as never,
    overlays: { setMirror: () => undefined } as never,
    pet,
    preloadPath: '',
    htmlPath: '',
    demo: false,
    onStatus: () => undefined,
    now: () => t,
    twitch: {
      socket: () => {
        const s = { onopen: null, onmessage: null, onclose: null, onerror: null, send: () => undefined, close: () => undefined };
        sockets.push(s);
        return s;
      },
      setTimer: () => 0,
      clearTimer: () => undefined,
    },
  });
  const msg = (text: string, login = 'viewer', mod = false): ChatMessage => ({ channel: 'chan', userKey: `login:${login}`, login, text, mod });
  return { mode, calls, said, store, sockets, msg, tick: (ms: number) => (t += ms), setQuiet: (q: boolean) => (quiet = q) };
}

describe('stream mode chat commands', () => {
  it('runs the four commands with the viewer credited', () => {
    const h = setup();
    h.mode.onChat(h.msg('!treat', 'alice'));
    h.tick(5000);
    h.mode.onChat(h.msg('!pet', 'bob'));
    h.tick(5000);
    h.mode.onChat(h.msg('!trick', 'carol'));
    h.tick(5000);
    h.mode.onChat(h.msg('!dance', 'dave'));
    expect(h.calls).toEqual(['feed', 'trick:hearts', 'random', 'trick:dance']);
    expect(h.said).toEqual(['A treat from @alice!', '@bob gave me pets!', 'A trick for @carol!', 'Dancing for @dave!']);
  });

  it('ignores plain chat and rate-limits commands', () => {
    const h = setup();
    h.mode.onChat(h.msg('hello pet'));
    h.mode.onChat(h.msg('!treat', 'a'));
    h.mode.onChat(h.msg('!treat', 'b'));
    h.tick(5000);
    h.mode.onChat(h.msg('!dance', 'a'));
    expect(h.calls).toEqual(['feed']);
  });

  it('honours mods-only, pause, quiet, disabled tricks and speech bubbles', () => {
    const h = setup({ twitchModsOnly: true });
    h.mode.onChat(h.msg('!treat', 'viewer', false));
    expect(h.calls).toEqual([]);
    h.mode.onChat(h.msg('!treat', 'mod', true));
    expect(h.calls).toEqual(['feed']);

    const p = setup({ paused: true });
    p.mode.onChat(p.msg('!treat'));
    expect(p.calls).toEqual([]);

    const q = setup();
    q.setQuiet(true);
    q.mode.onChat(q.msg('!treat'));
    expect(q.calls).toEqual([]);
    q.setQuiet(false);
    q.mode.onChat(q.msg('!treat')); // a refused command did not use up the viewer's turn
    expect(q.calls).toEqual(['feed']);

    const d = setup({ disabledTricks: ['dance'], speechBubbles: false });
    d.mode.onChat(d.msg('!dance'));
    d.mode.onChat(d.msg('!pet'));
    expect(d.calls).toEqual(['trick:hearts']);
    expect(d.said).toEqual([]);
  });

  it('drops a blocklisted name from the credit but still acts', () => {
    const h = setup();
    h.mode.onChat(h.msg('!treat', 'shit_lord'));
    expect(h.calls).toEqual(['feed']);
    expect(h.said).toEqual([]);
  });

  it('connects only with chat on and a channel set, and disconnects when chat goes off', () => {
    const h = setup({ twitchChat: false });
    expect(h.sockets).toHaveLength(0);
    expect(h.mode.status().twitch).toBe('off');
    h.store.update({ twitchChat: true });
    expect(h.sockets).toHaveLength(1);
    expect(h.mode.status().twitch).toBe('connecting');
    h.store.update({ twitchChat: false });
    expect(h.mode.status().twitch).toBe('off');
    h.store.update({ twitchChat: true, twitchChannel: '' });
    expect(h.mode.status().twitch).toBe('off');
    expect(h.sockets).toHaveLength(1);
  });
});

describe('Den status words', () => {
  it('says what the link is doing', () => {
    expect(twitchStatusLabel(false, 'chan', 'connected')).toBe('Off');
    expect(twitchStatusLabel(true, '', 'off')).toMatch(/channel name/);
    expect(twitchStatusLabel(true, 'chan', 'connected')).toBe('Connected to #chan');
    expect(twitchStatusLabel(true, 'chan', 'reconnecting')).toMatch(/^Reconnecting/);
    expect(twitchStatusLabel(true, 'chan', 'connecting')).toBe('Connecting to #chan…');
  });
});

describe('stream mode credits', () => {
  it('credits only a trick that started', () => {
    const said: string[] = [];
    const store = { get: () => ({ ...defaultSettings(), twitchChat: true }), onChange: () => () => undefined, update: () => undefined };
    const mode = new StreamMode({
      store: store as never,
      overlays: { setMirror: () => undefined } as never,
      pet: { feed: () => undefined, startTrick: () => false, randomTrick: () => false, say: (m) => said.push(m.text), dnd: () => false },
      preloadPath: '',
      htmlPath: '',
      demo: false,
      onStatus: () => undefined,
    });
    mode.onChat({ channel: 'c', userKey: 'login:a', login: 'a', text: '!dance', mod: false });
    expect(said).toEqual([]);
  });
});
