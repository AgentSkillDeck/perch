import { describe, expect, it } from 'vitest';
import {
  ACCESSORIES_MAX,
  BIO_MAX,
  buildCard,
  bytesToBase64,
  CARD_KIND,
  CARD_MAX_BYTES,
  cardFileName,
  cardWear,
  parseCard,
  pngSize,
  PORTRAIT_MAX_BYTES,
  serializeCard,
} from '../../src/shared/friends/card.js';

/** A minimal PNG header (signature + IHDR) of the given size; enough for the header checks. */
function fakePng(width: number, height: number, pad = 0): Uint8Array {
  const b = new Uint8Array(33 + pad);
  b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
  const dv = new DataView(b.buffer);
  dv.setUint32(8, 13);
  b.set([0x49, 0x48, 0x44, 0x52], 12);
  dv.setUint32(16, width);
  dv.setUint32(20, height);
  return b;
}

const opts = { kidMode: false };
const card = (over: Record<string, unknown> = {}) => JSON.stringify({ kind: CARD_KIND, version: 1, species: 'cat', color: null, name: 'Mochi', bio: 'Likes boxes.', accessories: [], portrait: null, ...over });

describe('pet card: export', () => {
  it('round-trips through serialize and parse', () => {
    const c = buildCard({ species: 'dog', color: 'cream', name: 'Biscuit', bio: 'Loves walks.', accessories: ['scarf'], portraitPng: fakePng(256, 256) });
    const r = parseCard(serializeCard(c), opts);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.card).toEqual(c);
    expect(r.dropped).toEqual([]);
  });

  it('carries no personal data: only the card fields', () => {
    const c = buildCard({ species: 'cat', color: null, name: 'Mochi', ...({ id: 'p_abcdef', position: { x: 1, y: 2, displayId: 3 }, addedAt: 5, owner: 'someone' } as object) });
    expect(Object.keys(JSON.parse(serializeCard(c))).sort()).toEqual(['accessories', 'bio', 'color', 'kind', 'name', 'portrait', 'species', 'version']);
  });

  it('drops a portrait that is too large on export', () => {
    expect(buildCard({ species: 'cat', color: null, name: 'M', portraitPng: fakePng(1024, 1024) }).portrait).toBeNull();
  });

  it('suggests a safe file name', () => {
    expect(cardFileName({ name: 'Mo/chi:..', species: 'cat' })).toBe('Mochi.perchpet');
    expect(cardFileName({ name: '', species: 'cat' })).toBe('cat.perchpet');
  });
});

describe('pet card: import validation', () => {
  it('accepts a good card', () => {
    const r = parseCard(card(), opts);
    expect(r.ok && r.card.name).toBe('Mochi');
  });

  it('refuses files over the size limit before parsing', () => {
    expect(parseCard(' '.repeat(CARD_MAX_BYTES + 1), opts)).toEqual({ ok: false, reason: 'too-big' });
  });

  it('refuses non-JSON, non-objects, arrays and other kinds', () => {
    expect(parseCard('not json', opts)).toEqual({ ok: false, reason: 'not-json' });
    expect(parseCard(42 as unknown as string, opts)).toEqual({ ok: false, reason: 'not-json' });
    expect(parseCard('null', opts)).toEqual({ ok: false, reason: 'not-a-card' });
    expect(parseCard('[1,2]', opts)).toEqual({ ok: false, reason: 'not-a-card' });
    expect(parseCard(card({ kind: 'something-else' }), opts)).toEqual({ ok: false, reason: 'not-a-card' });
    expect(parseCard(card({ version: '1' }), opts)).toEqual({ ok: false, reason: 'not-a-card' });
    expect(parseCard(card({ version: 0 }), opts)).toEqual({ ok: false, reason: 'not-a-card' });
  });

  it('refuses cards from a newer format', () => {
    expect(parseCard(card({ version: 2 }), opts)).toEqual({ ok: false, reason: 'newer-version' });
  });

  it('refuses unknown species', () => {
    expect(parseCard(card({ species: 'unicorn' }), opts)).toEqual({ ok: false, reason: 'unknown-species' });
    expect(parseCard(card({ species: '../../etc' }), opts)).toEqual({ ok: false, reason: 'unknown-species' });
    expect(parseCard(card({ species: 42 }), opts)).toEqual({ ok: false, reason: 'unknown-species' });
    expect(parseCard(card({ species: 'cat' }), { kidMode: false, knownSpecies: () => false })).toEqual({ ok: false, reason: 'unknown-species' });
  });

  it('strips unknown and malicious fields', () => {
    const text = card({ __proto__: { polluted: true }, constructor: { prototype: { polluted: true } }, script: '<script>', path: '/etc/passwd', id: 'p_000000', position: { x: 1 } }).replace('"kind"', '"__proto__":{"polluted":true},"kind"');
    const r = parseCard(text, opts);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(Object.keys(r.card).sort()).toEqual(['accessories', 'bio', 'color', 'kind', 'name', 'portrait', 'species', 'version']);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    expect(Object.getPrototypeOf(r.card)).toBe(Object.prototype);
  });

  it('cleans names: length, markup and control characters', () => {
    const r = parseCard(card({ name: '<b>Mo\u0000chi‮</b>' + 'x'.repeat(100) }), opts);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.card.name.length).toBeLessThanOrEqual(24);
    expect(r.card.name).not.toMatch(/[<>\u0000‮]/);
  });

  it('cleans the bio: one line, capped, no control characters or links', () => {
    const long = parseCard(card({ bio: 'a '.repeat(500) }), opts);
    expect(long.ok && long.card.bio.length).toBeLessThanOrEqual(BIO_MAX);
    const ctl = parseCard(card({ bio: 'Hi\nthere\u0007​ friend' }), opts);
    expect(ctl.ok && ctl.card.bio).toBe('Hi there friend');
    const link = parseCard(card({ bio: 'visit https://example.com now' }), opts);
    expect(link.ok && link.card.bio).toBe('');
    expect(link.ok && link.dropped).toContain('bio');
    const bad = parseCard(card({ bio: 'I have a gun' }), opts);
    expect(bad.ok && bad.card.bio).toBe('');
  });

  it('drops a bad colour, keeps a good one', () => {
    const bad = parseCard(card({ color: { custom: { body: 'red; background:url(x)' } } }), opts);
    expect(bad.ok && bad.card.color).toBeNull();
    expect(bad.ok && bad.dropped).toContain('color');
    const good = parseCard(card({ color: 'cream' }), opts);
    expect(good.ok && good.card.color).toBe('cream');
  });

  it('caps and validates accessories', () => {
    const many = Array.from({ length: 20 }, (_, i) => `hat${i}`);
    const r = parseCard(card({ accessories: [...many, '../x', 7, 'hat0'] }), opts);
    expect(r.ok && r.card.accessories.length).toBe(ACCESSORIES_MAX);
    const bad = parseCard(card({ accessories: ['ok', 'Not OK', { a: 1 }] }), opts);
    expect(bad.ok && bad.card.accessories).toEqual(['ok']);
    expect(parseCard(card({ accessories: 'hat' }), opts).ok && true).toBe(true);
  });

  it('validates the portrait: PNG only, within size limits', () => {
    const ok = parseCard(card({ portrait: bytesToBase64(fakePng(256, 256)) }), opts);
    expect(ok.ok && ok.card.portrait).toBeTruthy();
    const big = parseCard(card({ portrait: bytesToBase64(fakePng(2000, 10)) }), opts);
    expect(big.ok && big.card.portrait).toBeNull();
    expect(big.ok && big.dropped).toContain('portrait');
    const heavy = parseCard(card({ portrait: bytesToBase64(fakePng(64, 64, PORTRAIT_MAX_BYTES)) }), opts);
    expect(heavy.ok && heavy.card.portrait).toBeNull();
    const notPng = parseCard(card({ portrait: bytesToBase64(new TextEncoder().encode('GIF89a'.repeat(20))) }), opts);
    expect(notPng.ok && notPng.card.portrait).toBeNull();
    const notB64 = parseCard(card({ portrait: 'data:image/png;base64,AAAA' }), opts);
    expect(notB64.ok && notB64.card.portrait).toBeNull();
  });

  it('kid-safe mode filters stricter words in names and bios', () => {
    const adult = parseCard(card({ bio: 'Hates Mondays, loves naps.' }), { kidMode: true });
    expect(adult.ok && adult.card.bio).toBe('Hates Mondays, loves naps.');
    const sw = parseCard(card({ name: 'Damn', bio: 'damn good cat' }), { kidMode: true });
    expect(sw.ok && sw.card.name).toBe('');
    expect(sw.ok && sw.card.bio).toBe('');
  });

  it('turns accessory ids into what the visitor wears: known items, one per slot', () => {
    expect(cardWear(['golden-bow', 'heart-pin', 'no-such-hat'])).toEqual({ head: 'golden-bow', neck: 'heart-pin' });
    const two = cardWear(['golden-bow', 'golden-bow']);
    expect(Object.keys(two)).toEqual(['head']);
  });

  it('reads PNG sizes', () => {
    expect(pngSize(fakePng(12, 34))).toEqual({ width: 12, height: 34 });
    expect(pngSize(new Uint8Array(40))).toBeNull();
  });
});
