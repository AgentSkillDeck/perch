/**
 * Pet card links (design/desk-friends.md): a pet card as a web link anyone can open,
 * https://agentskilldeck.github.io/perch/visit/#card=<base64url>. The card rides in the URL fragment, so it never
 * reaches a server. Shared by the app ("Copy link", src/main/friends.ts) and the web page (src/web/visit), so both
 * sides encode and check a link the same way. Pure; usable from main, the browser and tests.
 *
 * A link carries the card minus its pictures: never the photo, and never the portrait (60–120 KB, far past a URL;
 * the web page draws the pet live instead). To keep a link under LINK_MAX_CHARS, the optional parts are shed in a
 * fixed order (memories, then the whole profile, then the bio, then accessories); species, colour and name always fit.
 *
 * Decoding never trusts the link: the fragment is size-capped before decoding, the alphabet is strict base64url,
 * the bytes must be valid UTF-8, and the JSON goes through parseCard, the very same check a .perchpet file gets.
 */
import { CARD_ERROR_COPY, buildCard, bytesToBase64, parseCard, type CardError, type CardInput, type CardOptions, type PetCard } from './card.js';
import { memoriesEmpty, type PetProfile } from '../my-pet/profile.js';

export const VISIT_URL = 'https://agentskilldeck.github.io/perch/visit/';
export const LINK_PARAM = 'card';
/** a whole link, comfortably inside what chat apps, browsers and QR codes take */
export const LINK_MAX_CHARS = 2000;
/** the encoded card in a fragment we will try to read (a little slack over what we write, for other bases) */
export const LINK_PAYLOAD_MAX = 2100;

const B64URL_RE = /^[A-Za-z0-9_-]+$/;

export type LinkError = CardError | 'no-card';
export type LinkResult = { ok: true; card: PetCard; dropped: string[] } | { ok: false; reason: LinkError };

export const LINK_ERROR_COPY: Record<LinkError, string> = {
  ...CARD_ERROR_COPY,
  'too-big': 'That link is too long to be a pet card.',
  'not-json': 'That link does not hold a pet card. It may have been cut short.',
  'not-a-card': 'That link does not hold a pet card. It may have been cut short.',
  'no-card': 'This link has no pet in it. Ask your friend to copy it again.',
  'newer-version': 'That card is from a newer Perch than this page. Get the latest Perch to open it.',
  'unknown-species': 'That pet is a kind this page does not know yet. Get the latest Perch to meet them.',
};

export function toBase64Url(bytes: Uint8Array): string {
  return bytesToBase64(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** Strict base64url (no padding, no other characters) → bytes, else null. */
export function fromBase64Url(s: string): Uint8Array | null {
  if (!B64URL_RE.test(s) || s.length % 4 === 1) return null;
  const b64 = s.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (s.length % 4)) % 4);
  try {
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  } catch {
    return null;
  }
}

/** A card with nothing a link must not carry: no photo, no portrait. A fresh object; the input is untouched. */
export function linkSafe(card: PetCard): PetCard {
  const out: PetCard = { kind: card.kind, version: card.version, species: card.species, color: card.color, name: card.name, bio: card.bio, accessories: [...card.accessories], portrait: null };
  if (card.profile) out.profile = card.profile;
  return out;
}

const emptyProfile = (p: PetProfile): boolean => !p.memorial && !p.dials && memoriesEmpty(p.memories);

function compactJson(card: PetCard): string {
  // same key order as serializeCard, no indent
  const out: Record<string, unknown> = { kind: card.kind, version: card.version, species: card.species, color: card.color, name: card.name, bio: card.bio, accessories: card.accessories, portrait: null };
  if (card.profile && !emptyProfile(card.profile)) out.profile = card.profile;
  return JSON.stringify(out);
}

function linkFor(card: PetCard, base: string): string {
  return `${base}#${LINK_PARAM}=${toBase64Url(new TextEncoder().encode(compactJson(card)))}`;
}

/** Smaller and smaller versions of a card, each shedding one more optional part. */
function* shrink(card: PetCard): Generator<PetCard> {
  let c = linkSafe(card);
  yield c;
  if (c.profile) {
    const p = c.profile;
    for (let n = p.memories.things.length - 1; n >= 0; n--) {
      c = { ...c, profile: { ...p, memories: { ...p.memories, things: p.memories.things.slice(0, n) } } };
      yield c;
    }
    // a profile with nothing left in it is no profile (parseCard would drop it), so skip straight past it
    if (p.memorial || p.dials) {
      c = { ...c, profile: { ...p, memories: { toy: '', food: '', spot: '', things: [] } } };
      yield c;
    }
    const { profile: _gone, ...rest } = c;
    c = rest;
    yield c;
  }
  if (c.bio) yield (c = { ...c, bio: '' });
  if (c.accessories.length) yield (c = { ...c, accessories: [] });
}

/**
 * A card → its visit link, at most `max` characters. Returns the link and which parts were left out to fit
 * (`dropped`: 'things', 'memories', 'profile', 'bio', 'accessories'; the pictures are never in a link and are not
 * listed). Species, colour and a ≤24-character name always fit.
 */
export function encodeCardLink(card: PetCard, opts: { base?: string; max?: number } = {}): { url: string; dropped: string[] } {
  const base = opts.base ?? VISIT_URL;
  const max = opts.max ?? LINK_MAX_CHARS;
  let last = '';
  let kept = linkSafe(card);
  for (const c of shrink(card)) {
    last = linkFor(c, base);
    kept = c;
    if (last.length <= max) break;
  }
  const dropped: string[] = [];
  const things = card.profile?.memories.things.length ?? 0;
  const keptProfile = kept.profile && !emptyProfile(kept.profile) ? kept.profile : undefined;
  if (card.profile && !keptProfile) dropped.push('profile');
  else if (card.profile && keptProfile) {
    const m = keptProfile.memories;
    if (m.things.length < things) dropped.push('things');
    const had = card.profile.memories;
    if ((had.toy && !m.toy) || (had.food && !m.food) || (had.spot && !m.spot)) dropped.push('memories');
  }
  if (card.bio && !kept.bio) dropped.push('bio');
  if (card.accessories.length && !kept.accessories.length) dropped.push('accessories');
  return { url: last, dropped };
}

/** The `card=` value from a fragment (`#card=…`, `card=…`) or a whole URL, else ''. */
export function cardParam(input: string): string {
  const hash = input.includes('#') ? input.slice(input.indexOf('#') + 1) : input;
  for (const part of hash.split('&')) {
    const eq = part.indexOf('=');
    if (eq > 0 && part.slice(0, eq) === LINK_PARAM) return part.slice(eq + 1);
  }
  return '';
}

/**
 * A link, fragment or bare payload → a clean card, or why not. The payload is capped before anything decodes it,
 * then checked by parseCard exactly like a card file; the result never has a photo or portrait, whatever the link held.
 */
export function decodeCardLink(input: unknown, opts: CardOptions): LinkResult {
  if (typeof input !== 'string') return { ok: false, reason: 'no-card' };
  if (input.length > LINK_PAYLOAD_MAX + 4096) return { ok: false, reason: 'too-big' };
  const payload = cardParam(input);
  if (!payload) return { ok: false, reason: 'no-card' };
  if (payload.length > LINK_PAYLOAD_MAX) return { ok: false, reason: 'too-big' };
  const bytes = fromBase64Url(payload);
  if (!bytes) return { ok: false, reason: 'not-json' };
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return { ok: false, reason: 'not-json' };
  }
  const r = parseCard(text, opts);
  if (!r.ok) return r;
  const dropped = r.dropped.filter((k) => k !== 'photo' && k !== 'portrait');
  return { ok: true, card: linkSafe(r.card), dropped };
}

/**
 * "Copy link" (the Den's Desk friends): your pet → its visit link. Built like a card file (the same cleaning and
 * kid-safe filter), but never with a photo or portrait, whatever the input holds, so nothing is captured for it.
 */
export function cardLinkFor(input: CardInput, opts: CardOptions = { kidMode: false }): { url: string; dropped: string[]; card: PetCard } {
  const card = buildCard({ ...input, portraitPng: null, photoJpeg: null, includePhoto: false }, opts);
  return { ...encodeCardLink(card), card };
}

/** The line under the button after a copy. One sentence; says what was left out, if anything. */
export function copiedMessage(name: string, dropped: readonly string[]): string {
  const who = name || 'your pet';
  if (dropped.length === 0) return `Link copied. Anyone can open it to meet ${who}; the photo stays here.`;
  const what = dropped.includes('profile') || dropped.includes('memories') || dropped.includes('things') ? 'some memories' : 'a few details';
  return `Link copied, with ${what} left out to keep it short. The card file carries everything.`;
}
