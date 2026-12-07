/**
 * Dev aid for guest pets (unpackaged builds only; src/main/index.ts checks app.isPackaged before reading the
 * variable). `PERCH_DEBUG_GUESTS=<n>[,<delay ms>[,<stay ms>]]` sends n made-up `!perch` chat lines through
 * StreamMode.onChat after the delay, so the capture and CPU harness can fill the "Perch for OBS" window without a
 * Twitch connection. The lines include a subscriber, a moderator, a name that tries to flip the label with a bidi
 * override, markup in a display name and a second request from the same viewer (which must be dropped).
 */
import type { ChatMessage } from '../../shared/stream/irc.js';

export interface DebugGuests {
  count: number;
  delayMs: number;
  /** 0 = the normal stay */
  stayMs: number;
}

export function parseDebugGuests(raw: string | undefined): DebugGuests | null {
  if (!raw) return null;
  const [n, delay, stay] = raw.split(',').map((x) => Number(x));
  if (!Number.isFinite(n) || n < 1) return null;
  return {
    count: Math.min(40, Math.floor(n)),
    delayMs: Number.isFinite(delay) && delay >= 0 ? Math.min(600_000, delay) : 4000,
    stayMs: Number.isFinite(stay) && stay > 0 ? Math.min(3_600_000, stay) : 0,
  };
}

const VIEWERS: readonly { login: string; displayName?: string; subscriber?: boolean; mod?: boolean }[] = [
  { login: 'lamington_lou', displayName: 'Lamington_Lou', subscriber: true },
  { login: 'kookaburra_kev', displayName: 'Kookaburra_Kev' },
  { login: 'night_owl_nina', displayName: 'Night_Owl_Nina\u202Egnp.exe', mod: true },
  { login: 'bilby_bea', displayName: '<b>Bilby</b>' },
  { login: 'tim_tam_tess', displayName: 'Tim_Tam_Tess', subscriber: true },
  { login: 'possum_pete' },
  { login: 'gumnut_gus' },
];

/** `count` chat lines, each `!perch`, from made-up viewers; the first viewer asks twice. */
export function debugGuestLines(count: number): ChatMessage[] {
  const out: ChatMessage[] = [];
  for (let i = 0; i < count; i++) {
    const v = VIEWERS[i % VIEWERS.length];
    const login = i < VIEWERS.length ? v.login : `${v.login}${Math.floor(i / VIEWERS.length)}`;
    out.push({ channel: 'debug', userKey: `login:${login}`, login, text: '!perch', mod: !!v.mod, subscriber: !!v.subscriber, displayName: v.displayName });
    if (i === 0) out.push({ channel: 'debug', userKey: `login:${login}`, login, text: '!perch again', mod: false });
  }
  return out;
}
