import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  clearGuests,
  defaultGuestRoster,
  expireGuests,
  GUEST_COOLDOWN_MS,
  GUEST_GREEN_COLOURS,
  guestColour,
  GUEST_MAX_ON_SCREEN,
  GUEST_NAME_MAX,
  GUEST_PETS,
  GUEST_STAY_MS,
  GUEST_SUB_HAT,
  guestLabel,
  guestPetFor,
  guestSlotX,
  guestViews,
  nextGuestExpiry,
  parseGuestCommand,
  pickGuestSlot,
  requestGuest,
  sanitizeGuestName,
  sanitizeGuestsMessage,
} from '../../src/shared/stream/guests.js';
import { isSubscriber, parseIrcLine, toChatMessage } from '../../src/shared/stream/irc.js';
import { RIGS } from '../../src/renderer/overlay/pets/index.js';
import { BUILT_ACCESSORIES } from '../../src/renderer/overlay/accessories.js';
import { accessoryFit } from '../../src/shared/wardrobe-fit.js';
import { FOUND_ACCESSORIES } from '../../src/shared/wardrobe.js';
import { defaultSettings, sanitizeSettings } from '../../src/shared/settings.js';
import { guestsStatusLabel } from '../../src/shared/stream/status.js';

const ch = (code: number) => String.fromCodePoint(code);
const who = (login: string, extra: Partial<{ displayName: unknown; subscriber: boolean }> = {}) => ({ userKey: `login:${login}`, login, ...extra });

describe('the !perch command', () => {
  it('reads a join, case-insensitively, with or without more words', () => {
    expect(parseGuestCommand('!perch', false)).toBe('join');
    expect(parseGuestCommand('  !PERCH  ', false)).toBe('join');
    expect(parseGuestCommand('!Perch please let me in', false)).toBe('join');
    expect(parseGuestCommand('!perch!', false)).toBe('join');
    expect(parseGuestCommand('!perch offline', false)).toBe('join');
    expect(parseGuestCommand('!perch on2', false)).toBe('join');
  });

  it('ignores everything else', () => {
    for (const t of ['perch', '! perch', '!perchy', '!perch_me', '!perch2', 'hello !perch', '!treat', '', '!', 42, null, undefined, {}]) {
      expect(parseGuestCommand(t, true)).toBeNull();
    }
  });

  it('gives the off and on switch to moderators and the broadcaster only', () => {
    expect(parseGuestCommand('!perch off', true)).toBe('off');
    expect(parseGuestCommand('!PERCH ON', true)).toBe('on');
    expect(parseGuestCommand('!perch off now please', true)).toBe('off');
    // from a viewer it is nothing at all: never a join, never a switch
    expect(parseGuestCommand('!perch off', false)).toBeNull();
    expect(parseGuestCommand('!perch on', false)).toBeNull();
  });
});

describe('viewer names are untrusted text', () => {
  it('strips control, zero-width and bidi-override characters', () => {
    expect(sanitizeGuestName(`ab${ch(0)}c${ch(7)}${ch(0x1b)}[31md`)).toBe('abc[31md');
    expect(sanitizeGuestName(`evil${ch(0x202e)}gnp.exe`)).toBe('evilgnp.exe');
    expect(sanitizeGuestName(`a${ch(0x200b)}b${ch(0x200d)}c${ch(0xfeff)}${ch(0x2066)}d${ch(0x2069)}`)).toBe('abcd');
    expect(sanitizeGuestName(`line${ch(0x2028)}two${ch(0x2029)}three`)).toBe('linetwothree');
    expect(sanitizeGuestName(`tab\tand\r\nnewline`)).toBe('tabandnewline');
    expect(sanitizeGuestName(`c1${ch(0x85)}${ch(0x9f)}x`)).toBe('c1x');
  });

  it('collapses white space and trims', () => {
    expect(sanitizeGuestName('   two   words  ')).toBe('two words');
    expect(sanitizeGuestName(`a${ch(0xa0)}${ch(0x3000)} b`)).toBe('a b');
  });

  it('limits the length without splitting a character', () => {
    expect(sanitizeGuestName('x'.repeat(500))).toHaveLength(GUEST_NAME_MAX);
    const emoji = ch(0x1f431);
    const cut = sanitizeGuestName(emoji.repeat(60));
    expect(Array.from(cut)).toHaveLength(GUEST_NAME_MAX);
    expect(cut).toBe(emoji.repeat(GUEST_NAME_MAX));
    // a megabyte of name costs nothing
    expect(sanitizeGuestName('y'.repeat(2_000_000))).toHaveLength(GUEST_NAME_MAX);
  });

  it('returns nothing for nothing', () => {
    for (const v of ['', '   ', ch(0x200b), ch(0x202e), null, undefined, 7, {}, []]) expect(sanitizeGuestName(v)).toBe('');
  });

  it('keeps markup as plain characters (the label is set as text, never as HTML)', () => {
    expect(sanitizeGuestName('<img src=x onerror=alert(1)>')).toBe('<img src=x onerror=alert(');
    const src = readFileSync(join(__dirname, '../../src/renderer/overlay/guests.ts'), 'utf8');
    expect(src).toMatch(/label\.textContent = view\.name/);
    expect(src).not.toMatch(/innerHTML\s*=|outerHTML\s*=|insertAdjacentHTML|document\.write/);
  });

  it('labels a guest with the login, or the display name when it only differs in capitals', () => {
    expect(guestLabel('coolviewer')).toBe('coolviewer');
    expect(guestLabel('coolviewer', 'CoolViewer')).toBe('CoolViewer');
    expect(guestLabel('coolviewer', 'SomeoneElse')).toBe('coolviewer');
    expect(guestLabel('coolviewer', '<b>CoolViewer</b>')).toBe('coolviewer');
    expect(guestLabel('coolviewer', `CoolViewer${ch(0x202e)}`)).toBe('CoolViewer');
    expect(guestLabel('coolviewer', 12)).toBe('coolviewer');
    expect(guestLabel('kevin', `${ch(0x212a)}evin`)).toBe('kevin'); // the Kelvin sign lower-cases to k
  });

  it('gives no label to a rude or odd login (the guest still comes)', () => {
    expect(guestLabel('shit_lord')).toBeNull();
    expect(guestLabel('Not A Login')).toBeNull();
    expect(guestLabel('<script>')).toBeNull();
    expect(guestLabel('')).toBeNull();
    expect(guestLabel('x'.repeat(26))).toBeNull();
  });
});

describe('which pet a guest is', () => {
  it('is the same pet for the same viewer, every time', () => {
    for (const login of ['alice', 'bob_42', 'wombat_wanderer']) {
      expect(guestPetFor(login)).toEqual(guestPetFor(login));
      expect(guestPetFor(login.toUpperCase())).toEqual(guestPetFor(login));
    }
  });

  it('spreads viewers over every built-in pet', () => {
    const seen = new Set<string>();
    for (let i = 0; i < 400; i++) seen.add(guestPetFor(`viewer_${i}`).pet);
    expect([...seen].sort()).toEqual([...GUEST_PETS].sort());
  });

  it('only uses the pets Perch already has', () => {
    expect([...GUEST_PETS].sort()).toEqual(RIGS.map((r) => r.id).sort());
  });

  it('never gives a guest a green coat on the green background (the chroma key would cut holes in it)', () => {
    for (const def of RIGS) {
      const rig = def.create();
      const ids = rig.colors.map((c) => c.id);
      rig.dispose();
      const pet = def.id as (typeof GUEST_PETS)[number];
      const green = GUEST_GREEN_COLOURS[pet] ?? [];
      for (const g of green) expect(ids, `${pet} has ${g}`).toContain(g);
      expect(ids.filter((id) => !green.includes(id)).length, pet).toBeGreaterThan(0);
      for (let seed = 0; seed < 40; seed++) {
        const onGreen = guestColour(pet, seed, ids, true);
        expect(ids).toContain(onGreen);
        expect(green, `${pet} seed ${seed}`).not.toContain(onGreen);
        // on the transparent background every preset is fair game, and the pick is the seed's
        expect(guestColour(pet, seed, ids, false)).toBe(ids[seed % ids.length]);
      }
    }
    expect(guestColour('cat', 3, [], true)).toBeNull();
    // the pets with a green preset today; a new green coat needs adding to the list
    expect(Object.keys(GUEST_GREEN_COLOURS).sort()).toEqual(['dragon', 'duck', 'frog', 'slime']);
  });

  it('gives a subscriber a hat every pet can wear', () => {
    expect(FOUND_ACCESSORIES.some((a) => a.id === GUEST_SUB_HAT && a.slot === 'head')).toBe(true);
    expect(BUILT_ACCESSORIES).toContain(GUEST_SUB_HAT);
    for (const pet of GUEST_PETS) expect(accessoryFit(pet, GUEST_SUB_HAT), pet).toBeTruthy();
  });

  it('reads a subscriber from the badges the anonymous login already gets', () => {
    expect(isSubscriber({ badges: 'subscriber/12,premium/1' })).toBe(true);
    expect(isSubscriber({ badges: 'founder/0' })).toBe(true);
    expect(isSubscriber({ subscriber: '1' })).toBe(true);
    expect(isSubscriber({ badges: 'moderator/1', subscriber: '0' })).toBe(false);
    expect(isSubscriber({})).toBe(false);
    const m = toChatMessage(parseIrcLine('@badges=subscriber/3;display-name=Cool\\sViewer;user-id=9 :coolviewer!coolviewer@coolviewer.tmi.twitch.tv PRIVMSG #chan :!perch')!)!;
    expect(m).toMatchObject({ subscriber: true, displayName: 'Cool Viewer', login: 'coolviewer', mod: false });
  });

  it('cannot be talked into a moderator: badges come from Twitch\'s tags, never from what a viewer types', () => {
    const line = (tags: string, nick: string, text: string) => toChatMessage(parseIrcLine(`@${tags} :${nick}!${nick}@${nick}.tmi.twitch.tv PRIVMSG #chan :${text}`)!)!;
    // tags typed into the message, a display name that claims a badge or the channel's name, a name close to the channel's
    const tries = [
      line('badges=;mod=0;user-id=7', 'sneaky', '!perch off @badges=moderator/1;mod=1'),
      line('badges=;mod=0;user-id=7', 'sneaky', '@badges=broadcaster/1 :chan!chan@chan.tmi.twitch.tv PRIVMSG #chan :!perch off'),
      line('badges=;display-name=chan;mod=0;user-id=7', 'sneaky', '!perch off'),
      line('badges=;display-name=badges=moderator/1;mod=0;user-id=7', 'sneaky', '!perch off'),
      line('badges=subscriber/1,vip/1;mod=0;user-id=7', 'chan_', '!perch off'),
    ];
    for (const m of tries) {
      expect(m.mod, m.text).toBe(false);
      expect(parseGuestCommand(m.text, m.mod), m.text).not.toBe('off');
    }
    expect(parseGuestCommand(tries[0].text, tries[0].mod)).toBeNull(); // and their try is not a join either
    // the real ones
    expect(line('badges=moderator/1;mod=1;user-id=8', 'amod', '!perch off').mod).toBe(true);
    expect(line('badges=broadcaster/1;user-id=1', 'chan', '!perch off').mod).toBe(true);
  });
});

describe('guest limits', () => {
  const T = 1_000_000;

  it('lets a viewer in with their pet, name and minute', () => {
    const r = defaultGuestRoster();
    const v = requestGuest(r, who('alice', { displayName: 'Alice' }), T);
    expect(v.ok).toBe(true);
    if (!v.ok) return;
    expect(v.guest).toMatchObject({ name: 'Alice', hat: null, arrivedAt: T, leavesAt: T + GUEST_STAY_MS, ...guestPetFor('alice') });
    expect(requestGuest(defaultGuestRoster(), who('sub', { subscriber: true }), T)).toMatchObject({ ok: true, guest: { hat: GUEST_SUB_HAT } });
  });

  it('allows one guest per viewer at a time', () => {
    const r = defaultGuestRoster();
    expect(requestGuest(r, who('alice'), T).ok).toBe(true);
    expect(requestGuest(r, who('alice'), T + 1000)).toEqual({ ok: false, reason: 'present' });
    expect(r.guests).toHaveLength(1);
  });

  it('gives each viewer a cooldown counted from their arrival', () => {
    const r = defaultGuestRoster();
    expect(requestGuest(r, who('alice'), T).ok).toBe(true);
    expireGuests(r, T + GUEST_STAY_MS);
    expect(r.guests).toHaveLength(0);
    expect(requestGuest(r, who('alice'), T + GUEST_STAY_MS + 1)).toEqual({ ok: false, reason: 'cooldown' });
    expect(requestGuest(r, who('alice'), T + GUEST_COOLDOWN_MS - 1)).toEqual({ ok: false, reason: 'cooldown' });
    // refused attempts did not push the cooldown out
    expect(requestGuest(r, who('alice'), T + GUEST_COOLDOWN_MS).ok).toBe(true);
    // someone else is not held up by alice's cooldown
    expect(requestGuest(r, who('bob'), T + GUEST_COOLDOWN_MS + 1).ok).toBe(true);
  });

  it('caps the guests on screen and drops the extra request without using up a turn', () => {
    const r = defaultGuestRoster();
    for (let i = 0; i < GUEST_MAX_ON_SCREEN; i++) expect(requestGuest(r, who(`v${i}`), T + i).ok).toBe(true);
    expect(requestGuest(r, who('late'), T + 10)).toEqual({ ok: false, reason: 'full' });
    expect(r.guests).toHaveLength(GUEST_MAX_ON_SCREEN);
    // a place frees up: the viewer who was turned away has no cooldown to wait out
    expireGuests(r, T + GUEST_STAY_MS);
    expect(requestGuest(r, who('late'), T + GUEST_STAY_MS).ok).toBe(true);
  });

  it('takes the limits as options', () => {
    const r = defaultGuestRoster();
    const limits = { max: 2, stayMs: 1000, cooldownMs: 3000 };
    expect(requestGuest(r, who('a'), T, limits)).toMatchObject({ ok: true, guest: { leavesAt: T + 1000 } });
    expect(requestGuest(r, who('b'), T, limits).ok).toBe(true);
    expect(requestGuest(r, who('c'), T, limits)).toEqual({ ok: false, reason: 'full' });
    expireGuests(r, T + 1000);
    expect(requestGuest(r, who('a'), T + 2999, limits)).toEqual({ ok: false, reason: 'cooldown' });
    expect(requestGuest(r, who('a'), T + 3000, limits).ok).toBe(true);
  });

  it('forgets viewers whose cooldown is over and caps the map', () => {
    const r = defaultGuestRoster();
    for (let i = 0; i < 50; i++) {
      requestGuest(r, who(`u${i}`), T + i, { max: 1000, maxTracked: 10 });
    }
    expect(r.lastArrival.size).toBe(10);
    clearGuests(r);
    requestGuest(r, who('later'), T + GUEST_COOLDOWN_MS * 2);
    expect([...r.lastArrival.keys()]).toEqual(['login:later']);
  });

  it('survives a clock that steps backwards', () => {
    const r = defaultGuestRoster();
    requestGuest(r, who('a'), T);
    expireGuests(r, T - 5000); // the guest's arrival is now in the future: it leaves rather than staying for ever
    expect(r.guests).toHaveLength(0);
    expect(requestGuest(r, who('a'), T - 5000).ok).toBe(true);
  });
});

describe('guest lifetime', () => {
  const T = 5_000_000;

  it('stays about a minute, then leaves', () => {
    const r = defaultGuestRoster();
    requestGuest(r, who('a'), T);
    requestGuest(r, who('b'), T + 20_000);
    expect(GUEST_STAY_MS).toBe(60_000);
    expect(nextGuestExpiry(r)).toBe(T + GUEST_STAY_MS);
    expect(expireGuests(r, T + GUEST_STAY_MS - 1)).toBe(0);
    expect(expireGuests(r, T + GUEST_STAY_MS)).toBe(1);
    expect(r.guests.map((g) => g.name)).toEqual(['b']);
    expect(nextGuestExpiry(r)).toBe(T + 20_000 + GUEST_STAY_MS);
    expect(expireGuests(r, T + 20_000 + GUEST_STAY_MS)).toBe(1);
    expect(nextGuestExpiry(r)).toBeNull();
  });

  it('clears everyone at once and keeps their cooldowns', () => {
    const r = defaultGuestRoster();
    requestGuest(r, who('a'), T);
    requestGuest(r, who('b'), T);
    expect(clearGuests(r)).toBe(2);
    expect(r.guests).toEqual([]);
    expect(requestGuest(r, who('a'), T + 1000)).toEqual({ ok: false, reason: 'cooldown' });
  });

  it('refuses everyone while the chat switch is off', () => {
    const r = defaultGuestRoster();
    r.chatOff = true;
    expect(requestGuest(r, who('a'), T)).toEqual({ ok: false, reason: 'off' });
    expect(r.lastArrival.size).toBe(0);
    r.chatOff = false;
    expect(requestGuest(r, who('a'), T).ok).toBe(true);
  });

  it('sends the window no user keys and no times', () => {
    const r = defaultGuestRoster();
    requestGuest(r, { userKey: 'id:987654', login: 'alice', subscriber: true }, T);
    const views = guestViews(r);
    expect(views).toEqual([{ id: 'g1', name: 'alice', hat: GUEST_SUB_HAT, ...guestPetFor('alice') }]);
    expect(JSON.stringify(views)).not.toContain('987654');
  });
});

describe('what the stream window accepts', () => {
  it('keeps a well-formed list', () => {
    const guests = [{ id: 'g1', name: 'alice', pet: 'cat', seed: 7, hat: null }, { id: 'g2', name: null, pet: 'frog', seed: 9, hat: GUEST_SUB_HAT }];
    expect(sanitizeGuestsMessage({ guests })).toEqual({ guests, instant: false });
    expect(sanitizeGuestsMessage({ guests: [], instant: true })).toEqual({ guests: [], instant: true });
  });

  it('drops what it does not know and cleans the rest', () => {
    const out = sanitizeGuestsMessage({
      guests: [
        { id: 'g1', name: `<b>x</b>${ch(0x202e)}`, pet: 'cat', seed: -3.7, hat: 'opal-tiara' },
        { id: 'g1', name: 'twice', pet: 'cat', seed: 1, hat: null },
        { id: '../etc', name: 'a', pet: 'cat', seed: 1, hat: null },
        { id: 'g2', name: 'a', pet: 'unicorn', seed: 1, hat: null },
        null,
        'g3',
        { id: 'g4', name: 42, pet: 'duck', seed: Number.NaN, hat: null },
      ],
    });
    expect(out.guests).toEqual([
      { id: 'g1', name: '<b>x</b>', pet: 'cat', seed: 3, hat: null },
      { id: 'g4', name: null, pet: 'duck', seed: 0, hat: null },
    ]);
  });

  it('never takes more than the cap, and survives junk', () => {
    const many = Array.from({ length: 40 }, (_, i) => ({ id: `g${i}`, name: 'n', pet: 'cat', seed: i, hat: null }));
    expect(sanitizeGuestsMessage({ guests: many }).guests).toHaveLength(GUEST_MAX_ON_SCREEN);
    for (const junk of [null, undefined, 3, 'x', [], { guests: 'no' }]) expect(sanitizeGuestsMessage(junk)).toEqual({ guests: [], instant: false });
  });
});

describe('where guests stand', () => {
  it('takes the slot the seed prefers, else the nearest free one', () => {
    expect(pickGuestSlot(7, new Set())).toBe(2);
    expect(pickGuestSlot(7, new Set([2]))).toBe(3);
    expect(pickGuestSlot(7, new Set([2, 3]))).toBe(1);
    expect(pickGuestSlot(0, new Set([0, 1, 2, 3]))).toBe(4);
    expect(pickGuestSlot(0, new Set([0, 1, 2, 3, 4]))).toBe(-1);
  });

  it('spreads the slots across the window and keeps them inside it', () => {
    const xs = [0, 1, 2, 3, 4].map((s) => guestSlotX(s, 480));
    expect(xs).toEqual([...xs].sort((a, b) => a - b));
    expect(xs[0]).toBeGreaterThanOrEqual(20);
    expect(xs[4]).toBeLessThanOrEqual(480 - 20);
    for (const s of [0, 4]) {
      const x = guestSlotX(s, 200);
      expect(x).toBeGreaterThanOrEqual(20);
      expect(x).toBeLessThanOrEqual(200 - 20);
    }
  });
});

describe('guest settings and Den words', () => {
  it('is off by default and only a real boolean turns it on', () => {
    expect(defaultSettings().twitchGuests).toBe(false);
    expect(sanitizeSettings({}).twitchGuests).toBe(false);
    expect(sanitizeSettings({ twitchGuests: 'yes' }).twitchGuests).toBe(false);
    expect(sanitizeSettings({ twitchGuests: true }).twitchGuests).toBe(true);
  });

  it('says who is on stream, or why nobody can come', () => {
    const base = { enabled: true, chat: true, streamerMode: true, count: 0, chatOff: false, max: 5 };
    expect(guestsStatusLabel({ ...base, enabled: false })).toBe('Off');
    expect(guestsStatusLabel({ ...base, streamerMode: false })).toMatch(/Streamer mode/);
    expect(guestsStatusLabel({ ...base, chat: false })).toMatch(/Chat commands/);
    expect(guestsStatusLabel({ ...base, chatOff: true })).toMatch(/moderator/);
    expect(guestsStatusLabel(base)).toBe('None right now.');
    expect(guestsStatusLabel({ ...base, count: 3 })).toBe('3 of 5 on stream now.');
  });
});
