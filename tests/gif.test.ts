import { describe, expect, it } from 'vitest';
import { buildPalette, encodeGif, flatten, lzwEncode } from '../src/shared/gif';

/** A plain GIF LZW decoder, to check the encoder round-trips (including the 4096-code reset). */
function lzwDecode(data: Uint8Array, minCodeSize: number, count: number): Uint8Array {
  const clear = 1 << minCodeSize;
  const eoi = clear + 1;
  let size = minCodeSize + 1;
  let dict: number[][] = [];
  const reset = () => {
    dict = [];
    for (let i = 0; i < clear; i++) dict.push([i]);
    dict.push([], []);
    size = minCodeSize + 1;
  };
  reset();
  const out: number[] = [];
  let bitPos = 0;
  const read = () => {
    let v = 0;
    for (let i = 0; i < size; i++) {
      const byte = data[(bitPos + i) >> 3] ?? 0;
      v |= ((byte >> ((bitPos + i) & 7)) & 1) << i;
    }
    bitPos += size;
    return v;
  };
  let prev: number[] | null = null;
  for (;;) {
    const code = read();
    if (code === clear) {
      reset();
      prev = null;
      continue;
    }
    if (code === eoi) break;
    let entry: number[];
    if (code < dict.length) entry = dict[code];
    else if (prev && code === dict.length) entry = [...prev, prev[0]];
    else throw new Error(`bad code ${code}`);
    out.push(...entry);
    if (prev && dict.length < 4096) dict.push([...prev, entry[0]]);
    if (dict.length === 1 << size && size < 12) size++;
    prev = entry;
  }
  expect(out.length).toBe(count);
  return Uint8Array.from(out);
}

function rng(seed: number) {
  return () => ((seed = (seed * 1103515245 + 12345) >>> 0) / 2 ** 32);
}

describe('lzwEncode', () => {
  it('round-trips short, repetitive and noisy input', () => {
    const r = rng(7);
    const cases = [
      new Uint8Array([]),
      new Uint8Array([5]),
      new Uint8Array(1000).fill(3),
      Uint8Array.from({ length: 4000 }, (_, i) => i % 7),
      // noise: tens of thousands of codes, so the 4096 table fills and resets many times
      Uint8Array.from({ length: 60_000 }, () => Math.floor(r() * 256)),
    ];
    for (const c of cases) {
      const dec = lzwDecode(lzwEncode(c, 8), 8, c.length);
      expect(Buffer.from(dec).equals(Buffer.from(c))).toBe(true);
    }
  });
});

describe('encodeGif', () => {
  const W = 6;
  const H = 4;
  const solid = (r: number, g: number, b: number) => {
    const a = new Uint8Array(W * H * 4);
    for (let i = 0; i < a.length; i += 4) a.set([r, g, b, 255], i);
    return a;
  };

  it('writes a looping GIF89a and merges identical frames', () => {
    const red = solid(255, 0, 0);
    const gif = encodeGif(
      [
        { rgba: red, delayMs: 100 },
        { rgba: red.slice(), delayMs: 100 },
        { rgba: solid(0, 0, 255), delayMs: 100 },
      ],
      W,
      H,
    );
    expect(Buffer.from(gif.subarray(0, 6)).toString('latin1')).toBe('GIF89a');
    expect(gif[6] | (gif[7] << 8)).toBe(W);
    expect(gif[8] | (gif[9] << 8)).toBe(H);
    expect(Buffer.from(gif).includes(Buffer.from('NETSCAPE2.0'))).toBe(true);
    expect(gif[gif.length - 1]).toBe(0x3b);
    // two frames: the duplicate only stretched the first one's delay to 200 ms (20 cs)
    const gce = [...gif.keys()].filter((i) => gif[i] === 0x21 && gif[i + 1] === 0xf9 && gif[i + 2] === 0x04);
    expect(gce).toHaveLength(2);
    expect(gif[gce[0] + 4] | (gif[gce[0] + 5] << 8)).toBe(20);
  });

  it('rejects frames of the wrong size', () => {
    expect(() => encodeGif([{ rgba: new Uint8Array(3), delayMs: 100 }], W, H)).toThrow();
  });

  it('builds a palette that keeps distinct colours apart', () => {
    const pal = buildPalette([solid(255, 0, 0), solid(0, 0, 255), solid(250, 250, 250)]);
    const colours = [];
    for (let i = 0; i < pal.length; i += 3) colours.push([pal[i], pal[i + 1], pal[i + 2]]);
    expect(colours).toHaveLength(3);
    expect(colours.some(([r, g, b]) => r > 240 && g < 10 && b < 10)).toBe(true);
    expect(colours.some(([r, g, b]) => b > 240 && r < 10 && g < 10)).toBe(true);
  });

  it('flattens transparency onto the backdrop', () => {
    const px = flatten(new Uint8Array([0, 0, 0, 0, 255, 0, 0, 255, 0, 0, 0, 128]), { r: 200, g: 100, b: 50 });
    expect([...px]).toEqual([200, 100, 50, 255, 255, 0, 0, 255, 100, 50, 25, 255]);
    // premultiplied: a half-transparent red is stored as 128,0,0,128
    const pm = flatten(new Uint8Array([128, 0, 0, 128]), { r: 200, g: 100, b: 50 }, true);
    expect([...pm]).toEqual([228, 50, 25, 255]);
  });
});
