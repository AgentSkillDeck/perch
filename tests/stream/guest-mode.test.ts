import { describe, expect, it, vi } from 'vitest';

/** A stand-in for the "Perch for OBS" window: it records what main sends to its page and nothing else. */
const wins = vi.hoisted(() => ({ all: [] as { sent: [string, ...unknown[]][]; load(): void; closed: boolean }[] }));
vi.mock('electron', () => {
  class FakeWindow {
    sent: [string, ...unknown[]][] = [];
    closed = false;
    private handlers: Record<string, () => void> = {};
    webContents = {
      on: (ev: string, fn: () => void) => void (this.handlers[ev] = fn),
      send: (ch: string, ...args: unknown[]) => void this.sent.push([ch, ...args]),
      reload: () => undefined,
    };
    constructor() {
      wins.all.push(this);
    }
    load(): void {
      this.handlers['did-finish-load']?.();
    }
    setMenu(): void {}
    on(): void {}
    loadFile(): Promise<void> {
      return Promise.resolve();
    }
    show(): void {}
    showInactive(): void {}
    focus(): void {}
    close(): void {
      this.closed = true;
    }
    isDestroyed(): boolean {
      return this.closed;
    }
    getContentSize(): [number, number] {
      return [480, 360];
    }
  }
  return { app: { isPackaged: false }, BrowserWindow: FakeWindow };
});

import { StreamMode, type StreamPet } from '../../src/main/stream/index.js';
import { debugGuestLines, parseDebugGuests } from '../../src/main/stream/debug-guests.js';
import { defaultSettings, type Settings } from '../../src/shared/settings.js';
import { GUEST_COOLDOWN_MS, GUEST_MAX_ON_SCREEN, GUEST_STAY_MS, GUEST_SUB_HAT, type GuestsMessage } from '../../src/shared/stream/guests.js';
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

/** A StreamMode with no window, no socket and a hand-wound clock: nothing here can reach Twitch. */
function setup(init: Partial<Settings> = {}) {
  const calls: string[] = [];
  let quiet = false;
  const pet: StreamPet = {
    feed: () => calls.push('feed'),
    startTrick: (id) => (calls.push(`trick:${id}`), true),
    randomTrick: () => (calls.push('random'), true),
    say: () => undefined,
    dnd: () => quiet,
  };
  let t = 1_000_000;
  const sent: GuestsMessage[] = [];
  const sockets: unknown[] = [];
  let timer: { fn: () => void; at: number } | null = null;
  const store = fakeStore({ twitchChat: true, twitchChannel: 'chan', twitchGuests: true, streamerMode: true, ...init });
  const overlaySends: string[] = [];
  const snap = { x: 0, y: 0, width: 96, height: 96, displayId: 1, paused: false };
  const mode = new StreamMode({
    store: store as never,
    // the desktop overlays: anything sent to them is recorded, and a guest must never be
    overlays: { setMirror: () => undefined, currentConfig: () => ({ settings: {}, companions: [] }), currentPet: () => snap, displays: () => [], send: (ch: string) => overlaySends.push(ch), sendAll: (ch: string) => overlaySends.push(ch) } as never,
    pet,
    preloadPath: '',
    htmlPath: '',
    demo: false,
    onStatus: () => undefined,
    now: () => t,
    onGuests: (m) => sent.push(m),
    setTimer: (fn, ms) => (timer = { fn, at: t + ms }),
    clearTimer: () => (timer = null),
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
  const win = () => wins.all[wins.all.length - 1];
  if (store.get().streamerMode) win().load();
  const msg = (text: string, login = 'viewer', extra: Partial<ChatMessage> = {}): ChatMessage => ({ channel: 'chan', userKey: `login:${login}`, login, text, mod: false, ...extra });
  return {
    mode,
    calls,
    sent,
    store,
    sockets,
    msg,
    names: () => (sent.length ? sent[sent.length - 1].guests.map((g) => g.name) : []),
    count: () => mode.status().guests,
    /** move the clock; a due expiry timer fires, as the real one would */
    tick(ms: number) {
      const end = t + ms;
      while (timer && timer.at <= end) {
        const due = timer;
        timer = null;
        t = due.at;
        due.fn();
      }
      t = end;
    },
    hasTimer: () => timer !== null,
    /** move the clock without letting the timer fire (a busy main process: the timer is late) */
    jump: (ms: number) => (t += ms),
    setQuiet: (q: boolean) => (quiet = q),
    win,
    overlaySends,
    /** the guest lists the stream window's page was sent */
    toWindow: () => win().sent.filter(([ch]) => ch === 'overlay:guests').map(([, m]) => m as GuestsMessage),
  };
}

describe('guest pets: joining', () => {
  it('is off by default: !perch does nothing until the streamer turns it on', () => {
    const h = setup({ twitchGuests: false });
    h.mode.onChat(h.msg('!perch', 'alice'));
    expect(h.count()).toBe(0);
    expect(h.sent).toEqual([]);
    expect(h.hasTimer()).toBe(false);
    h.store.update({ twitchGuests: true });
    h.mode.onChat(h.msg('!perch', 'alice'));
    expect(h.names()).toEqual(['alice']);
  });

  it('drops a guest in with the viewer name, and a hat for a subscriber', () => {
    const h = setup();
    h.mode.onChat(h.msg('!perch', 'alice', { displayName: 'Alice' }));
    h.mode.onChat(h.msg('!perch', 'bob', { subscriber: true }));
    expect(h.sent[h.sent.length - 1].guests).toMatchObject([{ name: 'Alice', hat: null }, { name: 'bob', hat: GUEST_SUB_HAT }]);
    // a guest is not one of the lead pet's actions: it uses none of them and none of their cooldowns
    expect(h.calls).toEqual([]);
    h.mode.onChat(h.msg('!treat', 'alice'));
    expect(h.calls).toEqual(['feed']);
  });

  it('never appears while streamer mode is off', () => {
    const h = setup({ streamerMode: false });
    h.mode.onChat(h.msg('!perch', 'alice'));
    expect(h.count()).toBe(0);
    expect(h.sent).toEqual([]);
    // and the dropped request cost the viewer nothing
    h.store.update({ streamerMode: true });
    h.win().load();
    h.mode.onChat(h.msg('!perch', 'alice'));
    expect(h.count()).toBe(1);
    // streamer mode goes off: the window closes and the guests go with it, at once
    h.store.update({ streamerMode: false });
    expect(h.count()).toBe(0);
    expect(h.sent[h.sent.length - 1]).toEqual({ guests: [], instant: true });
    expect(h.hasTimer()).toBe(false);
  });

  it('goes to the Perch for OBS window only, never to a desktop overlay', () => {
    const h = setup();
    h.mode.onChat(h.msg('!perch', 'alice'));
    expect(h.toWindow().map((m) => m.guests.map((g) => g.name))).toEqual([[], ['alice']]); // the empty list came with the page's init
    expect(h.overlaySends).toEqual([]);
    // the page re-inits (a resize, a reload): it is told who is here again, with no replayed goodbyes
    h.win().load();
    expect(h.toWindow().pop()).toMatchObject({ guests: [{ name: 'alice' }], instant: true });
  });

  it('needs chat commands on, and honours moderators-only', () => {
    const off = setup({ twitchChat: false });
    off.mode.onChat(off.msg('!perch', 'alice'));
    expect(off.count()).toBe(0);

    const mods = setup({ twitchModsOnly: true });
    mods.mode.onChat(mods.msg('!perch', 'alice'));
    expect(mods.count()).toBe(0);
    mods.mode.onChat(mods.msg('!perch', 'amod', { mod: true }));
    expect(mods.names()).toEqual(['amod']);
  });

  it('gives a rude name a guest with no label', () => {
    const h = setup();
    h.mode.onChat(h.msg('!perch', 'shit_lord'));
    expect(h.sent[h.sent.length - 1].guests).toMatchObject([{ name: null }]);
  });

  it('shows untrusted display names only as the plain login', () => {
    const h = setup();
    h.mode.onChat(h.msg('!perch', 'alice', { displayName: '<img src=x onerror=alert(1)>' }));
    h.mode.onChat(h.msg('!perch', 'bob', { displayName: `bob${String.fromCodePoint(0x202e)}exe` }));
    expect(h.names()).toEqual(['alice', 'bob']);
  });
});

describe('guest pets: limits', () => {
  it('one guest per viewer at a time, then a cooldown', () => {
    const h = setup();
    h.mode.onChat(h.msg('!perch', 'alice'));
    h.tick(1000);
    h.mode.onChat(h.msg('!perch', 'alice'));
    expect(h.count()).toBe(1);
    h.tick(GUEST_STAY_MS); // alice's guest has left
    expect(h.count()).toBe(0);
    h.mode.onChat(h.msg('!perch', 'alice'));
    expect(h.count()).toBe(0); // still cooling down
    h.tick(GUEST_COOLDOWN_MS - GUEST_STAY_MS - 1000);
    h.mode.onChat(h.msg('!perch', 'alice'));
    expect(h.count()).toBe(1);
  });

  it('caps the guests on screen and drops the rest quietly', () => {
    const h = setup();
    for (let i = 0; i < GUEST_MAX_ON_SCREEN + 4; i++) h.mode.onChat(h.msg('!perch', `viewer${i}`));
    expect(h.count()).toBe(GUEST_MAX_ON_SCREEN);
    expect(h.sent).toHaveLength(GUEST_MAX_ON_SCREEN); // the extra requests sent nothing to the window
    expect(h.calls).toEqual([]);
  });

  it('takes other limits when they are passed in', () => {
    const h = setup();
    (h.mode as unknown as { deps: { guestLimits: unknown } }).deps.guestLimits = { max: 2, stayMs: 5000, cooldownMs: 6000 };
    for (const v of ['a', 'b', 'c']) h.mode.onChat(h.msg('!perch', v));
    expect(h.count()).toBe(2);
    h.tick(5000);
    expect(h.count()).toBe(0);
  });
});

describe('guest pets: lifetime', () => {
  it('each guest leaves after about a minute; one timer, and none with nobody there', () => {
    const h = setup();
    expect(h.hasTimer()).toBe(false);
    h.mode.onChat(h.msg('!perch', 'alice'));
    h.tick(20_000);
    h.mode.onChat(h.msg('!perch', 'bob'));
    expect(h.hasTimer()).toBe(true);
    h.tick(GUEST_STAY_MS - 20_000 - 1);
    expect(h.names()).toEqual(['alice', 'bob']);
    h.tick(1);
    expect(h.names()).toEqual(['bob']);
    expect(h.sent[h.sent.length - 1].instant).toBeUndefined(); // it leaves with its goodbye
    h.tick(20_000);
    expect(h.names()).toEqual([]);
    expect(h.hasTimer()).toBe(false);
  });

  it('a late timer never leaves a guest on stream past its minute once chat moves', () => {
    const h = setup();
    h.mode.onChat(h.msg('!perch', 'alice'));
    h.jump(30_000);
    h.mode.onChat(h.msg('!perch', 'bob'));
    h.jump(GUEST_STAY_MS - 30_000 + 500); // alice's minute is up, the timer has not fired yet
    h.mode.onChat(h.msg('!perch', 'bob')); // refused (bob is still here), but the window still hears alice left
    expect(h.names()).toEqual(['bob']);
    h.tick(0);
    expect(h.names()).toEqual(['bob']);
    expect(h.hasTimer()).toBe(true);
  });

  it('the streamer can clear everyone from the Den; cooldowns stay', () => {
    const h = setup();
    h.mode.onChat(h.msg('!perch', 'alice'));
    h.mode.onChat(h.msg('!perch', 'bob'));
    h.mode.clearGuests();
    expect(h.count()).toBe(0);
    expect(h.sent[h.sent.length - 1]).toEqual({ guests: [] });
    expect(h.hasTimer()).toBe(false);
    h.mode.onChat(h.msg('!perch', 'alice'));
    expect(h.count()).toBe(0);
    h.mode.onChat(h.msg('!perch', 'carol'));
    expect(h.names()).toEqual(['carol']);
  });

  it('everyone leaves when a switch they need goes off', () => {
    for (const patch of [{ twitchGuests: false }, { twitchChat: false }, { twitchChannel: 'other' }] as Partial<Settings>[]) {
      const h = setup();
      h.mode.onChat(h.msg('!perch', 'alice'));
      h.store.update(patch);
      expect(h.count(), JSON.stringify(patch)).toBe(0);
      expect(h.hasTimer()).toBe(false);
    }
  });

  it('stopping Perch leaves no timer behind', () => {
    const h = setup();
    h.mode.onChat(h.msg('!perch', 'alice'));
    h.mode.stop();
    expect(h.hasTimer()).toBe(false);
    expect(h.count()).toBe(0);
  });
});

describe('guest pets: the moderator switch', () => {
  it('a moderator or the broadcaster turns guests off and on from chat', () => {
    const h = setup();
    h.mode.onChat(h.msg('!perch', 'alice'));
    h.mode.onChat(h.msg('!perch off', 'amod', { mod: true }));
    expect(h.count()).toBe(0); // the guests on screen leave
    expect(h.mode.status().guestsOff).toBe(true);
    h.mode.onChat(h.msg('!perch', 'bob'));
    expect(h.count()).toBe(0);
    h.mode.onChat(h.msg('!perch on', 'thestreamer', { mod: true }));
    expect(h.mode.status().guestsOff).toBe(false);
    h.mode.onChat(h.msg('!perch', 'bob'));
    expect(h.names()).toEqual(['bob']);
  });

  it('a viewer cannot use the switch, and their try is not a join either', () => {
    const h = setup();
    h.mode.onChat(h.msg('!perch off', 'alice'));
    expect(h.mode.status().guestsOff).toBe(false);
    expect(h.count()).toBe(0);
    h.mode.onChat(h.msg('!perch off', 'amod', { mod: true }));
    h.mode.onChat(h.msg('!perch on', 'alice'));
    expect(h.mode.status().guestsOff).toBe(true);
  });

  it('the switch works while Perch is paused or in Quiet, and cannot turn on what the streamer has off', () => {
    const h = setup({ paused: true });
    h.mode.onChat(h.msg('!perch off', 'amod', { mod: true }));
    expect(h.mode.status().guestsOff).toBe(true);

    const off = setup({ twitchGuests: false });
    off.mode.onChat(off.msg('!perch on', 'amod', { mod: true }));
    off.mode.onChat(off.msg('!perch', 'alice'));
    expect(off.count()).toBe(0);
  });

  it("another channel starts fresh: its guests go, and so does the last channel's !perch off", () => {
    const h = setup();
    h.mode.onChat(h.msg('!perch', 'alice'));
    h.store.update({ twitchChannel: 'otherchan' });
    expect(h.count()).toBe(0);
    h.mode.onChat(h.msg('!perch off', 'amod', { mod: true }));
    h.store.update({ twitchChannel: 'chan' });
    expect(h.mode.status().guestsOff).toBe(false);
    h.mode.onChat(h.msg('!perch', 'bob'));
    expect(h.names()).toEqual(['bob']);
  });

  it("the streamer's own switch starts fresh", () => {
    const h = setup();
    h.mode.onChat(h.msg('!perch off', 'amod', { mod: true }));
    h.store.update({ twitchGuests: false });
    h.store.update({ twitchGuests: true });
    expect(h.mode.status().guestsOff).toBe(false);
    h.mode.onChat(h.msg('!perch', 'alice'));
    expect(h.count()).toBe(1);
  });
});

describe('guest pets: pause and Quiet', () => {
  it('nobody joins while Perch is paused, and pausing sends everyone away at once', () => {
    const h = setup();
    h.mode.onChat(h.msg('!perch', 'alice'));
    h.store.update({ paused: true });
    expect(h.count()).toBe(0);
    expect(h.sent[h.sent.length - 1]).toEqual({ guests: [], instant: true });
    h.mode.onChat(h.msg('!perch', 'bob'));
    expect(h.count()).toBe(0);
    h.store.update({ paused: false });
    h.mode.onChat(h.msg('!perch', 'bob')); // the dropped request used up nothing
    expect(h.names()).toEqual(['bob']);
  });

  it('nobody joins in Quiet, and turning Quiet on sends everyone away', () => {
    const h = setup();
    h.mode.onChat(h.msg('!perch', 'alice'));
    h.setQuiet(true);
    h.store.update({ dndUntil: 2_000_000 } as Partial<Settings>);
    expect(h.count()).toBe(0);
    expect(h.sent[h.sent.length - 1]).toEqual({ guests: [] }); // with their goodbye, no sound either way
    h.mode.onChat(h.msg('!perch', 'bob'));
    expect(h.count()).toBe(0);
    h.setQuiet(false);
    h.mode.onChat(h.msg('!perch', 'bob'));
    expect(h.names()).toEqual(['bob']);
  });

  it('a Quiet that starts another way (a focus session) is noticed by the next expiry at the latest', () => {
    const h = setup();
    h.mode.onChat(h.msg('!perch', 'alice'));
    h.tick(30_000);
    h.mode.onChat(h.msg('!perch', 'bob'));
    h.setQuiet(true);
    h.tick(30_000); // alice's minute is up: bob goes too
    expect(h.count()).toBe(0);
    expect(h.hasTimer()).toBe(false);
  });
});

describe('the capture aid (unpackaged builds only)', () => {
  it('reads PERCH_DEBUG_GUESTS', () => {
    expect(parseDebugGuests(undefined)).toBeNull();
    expect(parseDebugGuests('0')).toBeNull();
    expect(parseDebugGuests('nope')).toBeNull();
    expect(parseDebugGuests('5')).toEqual({ count: 5, delayMs: 4000, stayMs: 0 });
    expect(parseDebugGuests('5,1000,90000')).toEqual({ count: 5, delayMs: 1000, stayMs: 90_000 });
    expect(parseDebugGuests('9999')!.count).toBe(40);
  });

  it('goes through the same door as chat: the limits and the name rules apply', () => {
    const h = setup();
    for (const m of debugGuestLines(9)) h.mode.onChat(m);
    expect(h.count()).toBe(GUEST_MAX_ON_SCREEN);
    expect(h.names()).toEqual(['Lamington_Lou', 'Kookaburra_Kev', 'night_owl_nina', 'bilby_bea', 'Tim_Tam_Tess']);
    const src = require('node:fs').readFileSync(require('node:path').join(__dirname, '../../src/main/index.ts'), 'utf8') as string;
    expect(src).toMatch(/!app\.isPackaged \? parseDebugGuests\(process\.env\.PERCH_DEBUG_GUESTS\) : null/);
  });
});
