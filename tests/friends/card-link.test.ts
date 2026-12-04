import { describe, expect, it } from 'vitest';
import { buildCard, CARD_KIND, type PetCard } from '../../src/shared/friends/card.js';
import { cardLinkFor, copiedMessage, cardParam, decodeCardLink, encodeCardLink, fromBase64Url, LINK_ERROR_COPY, LINK_MAX_CHARS, LINK_PAYLOAD_MAX, toBase64Url, VISIT_URL } from '../../src/shared/friends/card-link.js';

const opts = { kidMode: false };
const enc = (o: unknown) => toBase64Url(new TextEncoder().encode(JSON.stringify(o)));
const raw = (over: Record<string, unknown> = {}) => ({ kind: CARD_KIND, version: 1, species: 'cat', color: null, name: 'Mochi', bio: 'Likes boxes.', accessories: [], portrait: null, ...over });

/** A minimal PNG header (signature + IHDR), enough for the card's header checks. */
function fakePng(side: number, pad = 0): Uint8Array {
  const b = new Uint8Array(33 + pad);
  b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
  const dv = new DataView(b.buffer);
  dv.setUint32(8, 13);
  b.set([0x49, 0x48, 0x44, 0x52], 12);
  dv.setUint32(16, side);
  dv.setUint32(20, side);
  return b;
}
/** A minimal JPEG: SOI + SOF0 header, enough for the photo checks. */
function fakeJpeg(side: number): Uint8Array {
  return new Uint8Array([0xff, 0xd8, 0xff, 0xc0, 0x00, 0x11, 0x08, side >> 8, side & 0xff, side >> 8, side & 0xff, 3, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0xff, 0xd9]);
}

const fullProfile = {
  memorial: true,
  dials: { energy: 0.8, cuddly: 0.3, cheeky: 0.65 },
  memories: { toy: 'the red mouse', food: 'roast chicken', spot: 'the sunny window', things: ['stole socks', 'sang at five in the morning', 'sat on the keyboard'] },
};

describe('card link: base64url', () => {
  it('round-trips bytes of every length', () => {
    for (let n = 0; n < 40; n++) {
      const b = new Uint8Array(n).map((_, i) => (i * 37 + n) & 0xff);
      const s = toBase64Url(b);
      expect(s).toMatch(/^[A-Za-z0-9_-]*$/);
      if (n > 0) expect(fromBase64Url(s)).toEqual(b);
    }
  });

  it('refuses padding, plus, slash, spaces and impossible lengths', () => {
    expect(fromBase64Url('YQ==')).toBeNull();
    expect(fromBase64Url('a+b/')).toBeNull();
    expect(fromBase64Url('ab cd')).toBeNull();
    expect(fromBase64Url('abcde')).toBeNull();
    expect(fromBase64Url('')).toBeNull();
  });
});

describe('card link: encode and decode', () => {
  it('round-trips a card, minus its pictures', () => {
    const c = buildCard({ species: 'dog', color: 'cream', name: 'Biscuit', bio: 'Loves walks.', accessories: ['scarf'], portraitPng: fakePng(256), photoJpeg: fakeJpeg(400), includePhoto: true, profile: fullProfile });
    expect(c.photo).toBeTruthy();
    expect(c.portrait).toBeTruthy();
    const { url, dropped } = encodeCardLink(c);
    expect(url.startsWith(`${VISIT_URL}#card=`)).toBe(true);
    expect(dropped).toEqual([]);
    const r = decodeCardLink(url, opts);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.card).toEqual({ ...c, portrait: null, photo: undefined });
    expect('photo' in r.card).toBe(false);
    expect(r.dropped).toEqual([]);
  });

  it('round-trips names and bios outside ASCII, and custom colours', () => {
    const c = buildCard({ species: 'cat', color: { custom: { body: '#a0522d', eyes: '#ffffff' } } as never, name: 'Zoë Ōkami', bio: 'Café naps, 🐟 dreams.' });
    const r = decodeCardLink(encodeCardLink(c).url, opts);
    expect(r.ok && r.card).toEqual(c);
  });

  it('reads a fragment, a bare payload, or a whole URL with other params', () => {
    const { url } = encodeCardLink(buildCard({ species: 'frog', color: null, name: 'Pip' }));
    const payload = cardParam(url);
    expect(decodeCardLink(`#card=${payload}`, opts).ok).toBe(true);
    expect(decodeCardLink(`card=${payload}`, opts).ok).toBe(true);
    expect(decodeCardLink(`https://example.org/x?y=1#ref=a&card=${payload}&z=2`, opts).ok).toBe(true);
  });

  it('never carries a photo or portrait, even when a hand-made link holds one', () => {
    const photo = btoa(String.fromCharCode(...fakeJpeg(300)));
    const portrait = btoa(String.fromCharCode(...fakePng(128)));
    const r = decodeCardLink(`#card=${enc(raw({ photo, portrait }))}`, opts);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.card.portrait).toBeNull();
    expect('photo' in r.card).toBe(false);
  });
});

describe('card link: size caps', () => {
  const huge = (): PetCard =>
    buildCard({
      species: 'dragon',
      color: { custom: { body: '#336699', eyes: '#ffcc00' } } as never,
      name: '猫'.repeat(24),
      bio: '猫は箱が好き '.repeat(12),
      accessories: ['party-hat', 'scarf', 'sunglasses', 'bow', 'flower-crown', 'bandana'],
      profile: {
        memorial: true,
        dials: { energy: 1, cuddly: 0, cheeky: 1 },
        memories: { toy: 'ねずみ'.repeat(10), food: 'さかな'.repeat(10), spot: 'まど'.repeat(16), things: Array.from({ length: 6 }, (_, i) => `${i} 靴下を盗んだ`.repeat(6)) },
      },
    });

  it('keeps every link at or under the cap, shedding optional parts in order', () => {
    const c = huge();
    const { url, dropped } = encodeCardLink(c);
    expect(url.length).toBeLessThanOrEqual(LINK_MAX_CHARS);
    expect(dropped.length).toBeGreaterThan(0);
    const r = decodeCardLink(url, opts);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.card.species).toBe('dragon');
    expect(r.card.name).toBe(c.name);
    expect(r.card.color).toEqual(c.color);
  });

  it('sheds things first, then memories, then the profile, then the bio, then accessories', () => {
    const c = huge();
    const order: string[][] = [];
    for (let max = 2000; max >= 200; max -= 25) order.push(encodeCardLink(c, { max }).dropped);
    const firstSeen = (k: string) => order.findIndex((d) => d.includes(k));
    expect(firstSeen('things')).toBeGreaterThanOrEqual(0);
    expect(firstSeen('things')).toBeLessThanOrEqual(firstSeen('profile'));
    expect(firstSeen('profile')).toBeLessThan(firstSeen('bio'));
    expect(firstSeen('bio')).toBeLessThan(firstSeen('accessories'));
  });

  it('a short card keeps everything', () => {
    const c = buildCard({ species: 'cat', color: 'grey', name: 'Mochi', bio: 'Likes boxes.', accessories: ['scarf'], profile: fullProfile });
    const { url, dropped } = encodeCardLink(c);
    expect(dropped).toEqual([]);
    expect(url.length).toBeLessThan(700);
  });

  it('refuses an oversized payload before decoding it', () => {
    expect(decodeCardLink(`#card=${'A'.repeat(LINK_PAYLOAD_MAX + 1)}`, opts)).toEqual({ ok: false, reason: 'too-big' });
    expect(decodeCardLink('x'.repeat(1_000_000), opts)).toEqual({ ok: false, reason: 'too-big' });
  });
});

describe('card link: bad links', () => {
  it('no card at all', () => {
    expect(decodeCardLink('', opts)).toEqual({ ok: false, reason: 'no-card' });
    expect(decodeCardLink('#', opts)).toEqual({ ok: false, reason: 'no-card' });
    expect(decodeCardLink('#card=', opts)).toEqual({ ok: false, reason: 'no-card' });
    expect(decodeCardLink('#other=abc', opts)).toEqual({ ok: false, reason: 'no-card' });
    expect(decodeCardLink(42, opts)).toEqual({ ok: false, reason: 'no-card' });
  });

  it('broken base64, broken UTF-8, not JSON', () => {
    expect(decodeCardLink('#card=@@@@', opts)).toEqual({ ok: false, reason: 'not-json' });
    expect(decodeCardLink('#card=YQ==', opts)).toEqual({ ok: false, reason: 'not-json' });
    expect(decodeCardLink(`#card=${toBase64Url(new Uint8Array([0xff, 0xfe, 0x7b]))}`, opts)).toEqual({ ok: false, reason: 'not-json' });
    expect(decodeCardLink(`#card=${toBase64Url(new TextEncoder().encode('{"kind":'))}`, opts)).toEqual({ ok: false, reason: 'not-json' });
  });

  it('a cut-short link fails cleanly', () => {
    const { url } = encodeCardLink(buildCard({ species: 'cat', color: null, name: 'Mochi', bio: 'Likes boxes.' }));
    for (let cut = url.length - 1; cut > url.indexOf('=') + 1; cut -= 7) {
      const r = decodeCardLink(url.slice(0, cut), opts);
      expect(r.ok === false || r.card.species === 'cat').toBe(true);
    }
  });

  it('wrong kind, newer version, unknown species', () => {
    expect(decodeCardLink(`#card=${enc(raw({ kind: 'nope' }))}`, opts)).toEqual({ ok: false, reason: 'not-a-card' });
    expect(decodeCardLink(`#card=${enc([1, 2])}`, opts)).toEqual({ ok: false, reason: 'not-a-card' });
    expect(decodeCardLink(`#card=${enc(raw({ version: 9 }))}`, opts)).toEqual({ ok: false, reason: 'newer-version' });
    expect(decodeCardLink(`#card=${enc(raw({ species: 'unicorn' }))}`, opts)).toEqual({ ok: false, reason: 'unknown-species' });
    expect(decodeCardLink(`#card=${enc(raw({ species: '../cat' }))}`, opts)).toEqual({ ok: false, reason: 'unknown-species' });
  });

  it('bad colours, markup in names, and __proto__ keys are cleaned away', () => {
    const json = `{"__proto__":{"evil":1},"kind":"${CARD_KIND}","version":1,"species":"cat","color":"javascript:alert(1)","name":"<img src=x onerror=alert(1)>","bio":"<script>hi</script>","accessories":["../../x","ok-id"],"portrait":null,"constructor":{"prototype":{"x":1}}}`;
    const r = decodeCardLink(`#card=${toBase64Url(new TextEncoder().encode(json))}`, opts);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.card.color).toBeNull();
    expect(r.card.name).not.toMatch(/[<>=]/);
    expect(r.card.bio).not.toMatch(/[<>]/);
    expect(r.card.accessories).toEqual(['ok-id']);
    expect(Object.keys(r.card).sort()).toEqual(['accessories', 'bio', 'color', 'kind', 'name', 'portrait', 'species', 'version']);
    expect(({} as Record<string, unknown>).evil).toBeUndefined();
    expect(r.dropped).toContain('color');
  });

  it('has warm copy for every refusal', () => {
    for (const reason of ['no-card', 'too-big', 'not-json', 'not-a-card', 'newer-version', 'unknown-species'] as const) expect(LINK_ERROR_COPY[reason].length).toBeGreaterThan(10);
  });
});

describe('card link: Copy link in the app', () => {
  it('never puts the photo or portrait in, even with Include the photo ticked', () => {
    const { url, card } = cardLinkFor({ species: 'cat', color: 'grey', name: 'Sock', portraitPng: fakePng(256), photoJpeg: fakeJpeg(300), includePhoto: true });
    expect(card.portrait).toBeNull();
    expect('photo' in card).toBe(false);
    const json = new TextDecoder().decode(fromBase64Url(cardParam(url))!);
    expect(json).not.toContain('photo');
    expect(JSON.parse(json).portrait).toBeNull();
  });

  it('applies the kid-safe filter like a card file', () => {
    const { card } = cardLinkFor({ species: 'cat', color: null, name: 'Sock', bio: 'visit https://example.com now' }, { kidMode: true });
    expect(card.bio).toBe('');
  });

  it('says what happened in one warm sentence', () => {
    expect(copiedMessage('Sock', [])).toBe('Link copied. Anyone can open it to meet Sock; the photo stays here.');
    expect(copiedMessage('', ['things'])).toMatch(/some memories left out/);
    expect(copiedMessage('Sock', ['bio'])).toMatch(/a few details left out/);
  });
});
