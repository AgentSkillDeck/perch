/**
 * Twitch chat commands (pure): which words viewers may type, and how often they may type them.
 * Commands only: no free text ever reaches the pet, a bubble or the AI brain.
 */

import { BLOCKLIST } from '../blocklist.js';

export const CHAT_COMMANDS = ['treat', 'pet', 'trick', 'dance'] as const;
export type ChatCommand = (typeof CHAT_COMMANDS)[number];

/** `!treat`, `!Pet please`, `!dance!` → the command; anything else (or a command inside a sentence) → null. */
export function parseChatCommand(text: unknown): ChatCommand | null {
  if (typeof text !== 'string') return null;
  const m = text.trim().match(/^!([a-z]+)\b/i);
  if (!m) return null;
  const word = m[1].toLowerCase();
  return (CHAT_COMMANDS as readonly string[]).includes(word) ? (word as ChatCommand) : null;
}

/** At most one chat action every 5 s across the whole chat. */
export const GLOBAL_COOLDOWN_MS = 5_000;
/** Each viewer gets one action every 30 s. */
export const USER_COOLDOWN_MS = 30_000;
/** Remembered viewers; the oldest are forgotten beyond this (a busy chat must not grow the map forever). */
export const MAX_TRACKED_USERS = 500;

export interface RateState {
  lastAny: number | null;
  /** user key → last accepted action time, oldest first (Map keeps insertion order) */
  users: Map<string, number>;
}

export interface RateOptions {
  globalMs?: number;
  userMs?: number;
  maxUsers?: number;
}

export function defaultRateState(): RateState {
  return { lastAny: null, users: new Map() };
}

export type RateVerdict = { ok: true } | { ok: false; reason: 'global' | 'user' };

/**
 * Take one action for `user` at `now` if both cooldowns allow it. Mutates and returns `state` (the map is the
 * expensive part; copying it per chat line would be wasteful). A refused attempt does not reset any cooldown.
 */
export function takeAction(state: RateState, user: string, now: number, opts: RateOptions = {}): RateVerdict {
  const globalMs = opts.globalMs ?? GLOBAL_COOLDOWN_MS;
  const userMs = opts.userMs ?? USER_COOLDOWN_MS;
  const maxUsers = opts.maxUsers ?? MAX_TRACKED_USERS;
  const last = state.users.get(user);
  if (last !== undefined && now - last < userMs && now >= last) return { ok: false, reason: 'user' };
  if (state.lastAny !== null && now - state.lastAny < globalMs && now >= state.lastAny) return { ok: false, reason: 'global' };
  state.lastAny = now;
  state.users.delete(user);
  state.users.set(user, now);
  // forget expired viewers first, then the oldest if the chat is huge
  for (const [k, t] of state.users) {
    if (state.users.size <= 1 || now - t < userMs) break;
    state.users.delete(k);
  }
  while (state.users.size > maxUsers) {
    const oldest = state.users.keys().next().value;
    if (oldest === undefined) break;
    state.users.delete(oldest);
  }
  return { ok: true };
}

/** May this chat line act? Mod-only mode lets just the broadcaster and moderators through. */
export function allowedSender(modsOnly: boolean, mod: boolean): boolean {
  return !modsOnly || mod;
}

/**
 * The "from @viewer" credit, or null when the name should not be shown: not a plain login, or it contains a
 * blocklisted word anywhere (logins have no spaces, so the whole-word list is checked as substrings here).
 */
export function viewerCredit(login: string): string | null {
  if (!/^[a-z0-9_]{1,25}$/.test(login)) return null;
  const bare = login.replace(/_/g, '');
  for (const w of BLOCKLIST) {
    const needle = w.replace(/[^a-z0-9]/g, '');
    if (needle.length >= 3 && bare.includes(needle)) return null;
  }
  return `@${login}`;
}

/** What the pet does for each command (trick ids from src/shared/tricks; `treat` feeds the favourite food). */
export const COMMAND_TRICK: Record<Exclude<ChatCommand, 'treat' | 'trick'>, string> = {
  pet: 'hearts',
  dance: 'dance',
};
