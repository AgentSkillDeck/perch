/**
 * Guest pets (pure): a viewer types `!perch` in Twitch chat and a small pet with their name on it joins the
 * "Perch for OBS" window for about a minute (docs/STREAMING.md). This file holds the command, the limits, the name
 * rules and the roster; src/main/stream/index.ts owns the clock and src/renderer/overlay/guests.ts draws them.
 *
 * Nothing here talks to the network: every input comes from the chat link that already exists.
 */

import { viewerCredit } from './commands.js';

// ---- the limits: change them here ----

/** Guests in the window at once; a request beyond this is dropped quietly. */
export const GUEST_MAX_ON_SCREEN = 5;
/** How long a guest stays before it waves and leaves. */
export const GUEST_STAY_MS = 60_000;
/** Each viewer may send a guest once in this long, counted from the moment their guest arrived. */
export const GUEST_COOLDOWN_MS = 120_000;
/** The longest name on a label, in characters (a Twitch login is at most 25). */
export const GUEST_NAME_MAX = 25;
/** Remembered viewers for the cooldown; the oldest are forgotten beyond this (a busy chat must not grow the map). */
export const GUEST_MAX_TRACKED = 500;
/** What a subscriber's guest wears (a found item every built-in pet has a fit for). */
export const GUEST_SUB_HAT = 'party-hat';

/** The built-in pets a guest can be (the rig ids of src/renderer/overlay/pets; a test keeps the two in step). */
export const GUEST_PETS = ['cat', 'slime', 'dog', 'dragon', 'duck', 'penguin', 'frog', 'bunny', 'hamster', 'guineapig', 'kangaroo', 'lyrebird', 'retriever', 'doodle', 'cockatoo'] as const;
export type GuestPet = (typeof GUEST_PETS)[number];

// ---- the command ----

export type GuestCommand = 'join' | 'on' | 'off';

/**
 * `!perch` (with or without more words) → join. `!perch off` / `!perch on` → the chat switch, from the broadcaster
 * or a moderator only: from anyone else it is nothing at all, never a join. `!perchy`, or `!perch` inside a
 * sentence → null.
 */
export function parseGuestCommand(text: unknown, mod: boolean): GuestCommand | null {
  if (typeof text !== 'string') return null;
  const m = text.trim().match(/^!perch(?![a-z0-9_])(?:\s+([a-z]+)(?![a-z0-9_]))?/i);
  if (!m) return null;
  const word = (m[1] ?? '').toLowerCase();
  if (word === 'on' || word === 'off') return mod ? word : null;
  return 'join';
}

// ---- names: untrusted text ----

/**
 * A viewer's name made safe to show: control and format characters go (C0/C1, zero-width, the bidi overrides that
 * can flip a label), every run of white space becomes one space, and it is cut to GUEST_NAME_MAX characters without
 * splitting a surrogate pair. '' when nothing is left. The label is still only ever set as text, never as HTML.
 */
export function sanitizeGuestName(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  // a hostile tag could be megabytes long: look at the start only
  const s = raw
    .slice(0, 400)
    .replace(/[\p{C}\u2028\u2029]/gu, '')
    .replace(/\s+/g, ' ')
    .trim();
  return Array.from(s).slice(0, GUEST_NAME_MAX).join('').trim();
}

/**
 * The name on a guest's label, or null for no label (the guest still comes). Twitch's display name is used only
 * when it is the login with different capitals; otherwise the plain login. A login that is not a plain Twitch name,
 * or one with a blocklisted word in it, gets no label (the same rule as the "from @viewer" credit).
 */
export function guestLabel(login: string, displayName?: unknown): string | null {
  if (viewerCredit(login) === null) return null;
  const shown = sanitizeGuestName(displayName);
  // plain letters only: a few look-alikes (the Kelvin sign for K) lower-case to a plain letter too
  return /^[A-Za-z0-9_]+$/.test(shown) && shown.toLowerCase() === login ? shown : login;
}

// ---- which pet: the same viewer always gets the same one ----

/** FNV-1a, 32 bit. */
export function nameHash(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** The pet for a viewer, from their login alone. `seed` picks the colour (and where it likes to stand). */
export function guestPetFor(login: string): { pet: GuestPet; seed: number } {
  const h = nameHash(login.toLowerCase());
  return { pet: GUEST_PETS[h % GUEST_PETS.length], seed: (h >>> 8) & 0xffff };
}

/**
 * Colour presets that are green enough for OBS's Chroma Key to cut holes in them. A streamer can change their own
 * green pet's colour (docs/STREAMING.md), but a guest's colour comes from the viewer's name, so on the green
 * background a guest never gets one of these. Every pet here has other presets left.
 */
export const GUEST_GREEN_COLOURS: Readonly<Partial<Record<GuestPet, readonly string[]>>> = {
  dragon: ['jade'],
  frog: ['leaf', 'moss'],
  slime: ['green'],
  duck: ['mallard'], // the green head
};

/**
 * The colour preset for a guest: the seed's pick among the pet's presets (`presetIds`, in the rig's order). On the
 * green background the green presets are left out first. Null when the pet has no presets.
 */
export function guestColour(pet: GuestPet, seed: number, presetIds: readonly string[], onGreen: boolean): string | null {
  const avoid = onGreen ? GUEST_GREEN_COLOURS[pet] ?? [] : [];
  const safe = presetIds.filter((id) => !avoid.includes(id));
  const from = safe.length ? safe : presetIds;
  return from.length ? from[Math.abs(Math.trunc(seed)) % from.length] : null;
}

// ---- the roster ----

/** One guest as the stream window draws it. Nothing in it but what the label and the rig need. */
export interface GuestView {
  /** a counter id (`g7`), not the viewer's Twitch id */
  id: string;
  /** the label, already sanitised; null = no label */
  name: string | null;
  pet: GuestPet;
  seed: number;
  /** a wardrobe id for the head, or null */
  hat: string | null;
}

export interface Guest extends GuestView {
  /** the rate-limit key of the viewer who sent it (ChatMessage.userKey) */
  userKey: string;
  arrivedAt: number;
  leavesAt: number;
}

export interface GuestRoster {
  /** in arrival order */
  guests: Guest[];
  /** user key → when their last guest arrived, oldest first (Map keeps insertion order) */
  lastArrival: Map<string, number>;
  /** a moderator typed `!perch off`: nobody joins until `!perch on` */
  chatOff: boolean;
  seq: number;
}

export interface GuestLimits {
  max?: number;
  stayMs?: number;
  cooldownMs?: number;
  maxTracked?: number;
}

export function defaultGuestRoster(): GuestRoster {
  return { guests: [], lastArrival: new Map(), chatOff: false, seq: 0 };
}

export interface GuestRequest {
  userKey: string;
  login: string;
  displayName?: unknown;
  subscriber?: boolean;
}

export type GuestVerdict = { ok: true; guest: Guest } | { ok: false; reason: 'off' | 'present' | 'cooldown' | 'full' };

/**
 * A viewer asks for a guest at `now`. One per viewer at a time, one per viewer per cooldown, and never more than
 * the cap. A refused request changes nothing: it does not restart a cooldown. Mutates and returns into `roster`.
 */
export function requestGuest(roster: GuestRoster, who: GuestRequest, now: number, limits: GuestLimits = {}): GuestVerdict {
  const max = limits.max ?? GUEST_MAX_ON_SCREEN;
  const stayMs = limits.stayMs ?? GUEST_STAY_MS;
  const cooldownMs = limits.cooldownMs ?? GUEST_COOLDOWN_MS;
  const maxTracked = limits.maxTracked ?? GUEST_MAX_TRACKED;
  if (roster.chatOff) return { ok: false, reason: 'off' };
  if (roster.guests.some((g) => g.userKey === who.userKey)) return { ok: false, reason: 'present' };
  const last = roster.lastArrival.get(who.userKey);
  // `now >= last`: a clock that stepped backwards must not lock a viewer out
  if (last !== undefined && now >= last && now - last < cooldownMs) return { ok: false, reason: 'cooldown' };
  if (roster.guests.length >= max) return { ok: false, reason: 'full' };

  const { pet, seed } = guestPetFor(who.login);
  const guest: Guest = {
    id: `g${++roster.seq}`,
    name: guestLabel(who.login, who.displayName),
    pet,
    seed,
    hat: who.subscriber ? GUEST_SUB_HAT : null,
    userKey: who.userKey,
    arrivedAt: now,
    leavesAt: now + stayMs,
  };
  roster.guests.push(guest);
  roster.lastArrival.delete(who.userKey);
  roster.lastArrival.set(who.userKey, now);
  // forget viewers whose cooldown is over, then the oldest if the chat is huge
  for (const [k, t] of roster.lastArrival) {
    if (roster.lastArrival.size <= 1 || now - t < cooldownMs) break;
    roster.lastArrival.delete(k);
  }
  while (roster.lastArrival.size > maxTracked) {
    const oldest = roster.lastArrival.keys().next().value;
    if (oldest === undefined) break;
    roster.lastArrival.delete(oldest);
  }
  return { ok: true, guest };
}

/** Remove every guest whose minute is up at `now`; returns how many left. */
export function expireGuests(roster: GuestRoster, now: number): number {
  const before = roster.guests.length;
  // a clock that stepped back past an arrival would keep that guest for ever: it leaves too
  roster.guests = roster.guests.filter((g) => now < g.leavesAt && now >= g.arrivedAt);
  return before - roster.guests.length;
}

/** When the next guest is due to leave, or null with nobody in the window. */
export function nextGuestExpiry(roster: GuestRoster): number | null {
  let t: number | null = null;
  for (const g of roster.guests) if (t === null || g.leavesAt < t) t = g.leavesAt;
  return t;
}

/** Send every guest away. Cooldowns stay, so clearing is not an invitation to send them all again. */
export function clearGuests(roster: GuestRoster): number {
  const n = roster.guests.length;
  roster.guests = [];
  return n;
}

/** What the stream window is sent: no user keys, no times. */
export function guestViews(roster: GuestRoster): GuestView[] {
  return roster.guests.map(({ id, name, pet, seed, hat }) => ({ id, name, pet, seed, hat }));
}

/** What the stream window is told on every change: the full list, and whether leavers go at once (paused). */
export interface GuestsMessage {
  guests: GuestView[];
  /** no exit animation: the window is being hidden or Perch is paused */
  instant?: boolean;
}

/**
 * A GuestsMessage as the renderer trusts it: at most the cap, known pets only, names sanitised again. The renderer
 * runs this on what it receives, so even a wrong sender cannot put markup or a huge list on stream.
 */
export function sanitizeGuestsMessage(raw: unknown): GuestsMessage {
  const r = (raw ?? {}) as { guests?: unknown; instant?: unknown };
  const out: GuestView[] = [];
  const seen = new Set<string>();
  for (const g of Array.isArray(r.guests) ? r.guests : []) {
    if (out.length >= GUEST_MAX_ON_SCREEN) break;
    const v = (g ?? {}) as Partial<Record<keyof GuestView, unknown>>;
    if (typeof v.id !== 'string' || !/^g\d{1,12}$/.test(v.id) || seen.has(v.id)) continue;
    if (typeof v.pet !== 'string' || !(GUEST_PETS as readonly string[]).includes(v.pet)) continue;
    seen.add(v.id);
    const name = sanitizeGuestName(v.name);
    out.push({
      id: v.id,
      name: name || null,
      pet: v.pet as GuestPet,
      seed: typeof v.seed === 'number' && Number.isFinite(v.seed) ? Math.abs(Math.trunc(v.seed)) & 0xffff : 0,
      hat: v.hat === GUEST_SUB_HAT ? GUEST_SUB_HAT : null,
    });
  }
  return { guests: out, instant: r.instant === true };
}

// ---- where they stand ----

/** A guest's height in the stream window, CSS px: small next to the streamer's own pet. */
export const GUEST_SIZE_PX = 40;

/**
 * The slot (0 … slots-1) a new guest takes: the one its seed prefers, else the nearest free one. `taken` are the
 * slots in use. Returns -1 when every slot is taken.
 */
export function pickGuestSlot(seed: number, taken: ReadonlySet<number>, slots = GUEST_MAX_ON_SCREEN): number {
  const want = ((seed % slots) + slots) % slots;
  for (let d = 0; d < slots; d++) {
    for (const s of d === 0 ? [want] : [want + d, want - d]) {
      if (s >= 0 && s < slots && !taken.has(s)) return s;
    }
  }
  return -1;
}

/** The x of a slot's centre in a window `width` px wide: evenly spread, with a half-guest margin at each side. */
export function guestSlotX(slot: number, width: number, slots = GUEST_MAX_ON_SCREEN): number {
  const half = GUEST_SIZE_PX / 2;
  const span = Math.max(0, width - 2 * half);
  return Math.round(half + (span * (slot + 0.5)) / slots);
}
