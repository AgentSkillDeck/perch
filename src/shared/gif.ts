/**
 * A small animated-GIF encoder for 📸 clips: one global 256-colour palette (median cut over every frame), LZW,
 * looping forever. Frames identical to the one before only stretch its delay. Pure and dependency-free; the
 * generator form lets main encode a frame per tick without freezing the pets.
 */

export interface GifFrame {
  /** RGBA, width × height × 4, already flattened onto an opaque backdrop */
  rgba: Uint8Array;
  /** how long it shows, in ms (GIF rounds to 10 ms) */
  delayMs: number;
}

/** 5-bit-per-channel colour key */
const key5 = (r: number, g: number, b: number) => ((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3);

interface Box {
  keys: number[];
}

/** Median cut over a 5-bit histogram: up to `max` palette colours (RGB triplets), weighted by pixel count. */
export function buildPalette(frames: readonly Uint8Array[], max = 256): Uint8Array {
  const hist = new Uint32Array(32768);
  for (const f of frames) for (let i = 0; i < f.length; i += 4) hist[key5(f[i], f[i + 1], f[i + 2])]++;
  const used: number[] = [];
  for (let k = 0; k < hist.length; k++) if (hist[k]) used.push(k);
  const ch = (k: number, c: number) => (c === 0 ? k >> 10 : c === 1 ? (k >> 5) & 31 : k & 31);
  let boxes: Box[] = [{ keys: used }];
  while (boxes.length < max) {
    // split the box with the most pixels × widest range
    let best = -1;
    let bestScore = 0;
    let bestCh = 0;
    for (let b = 0; b < boxes.length; b++) {
      const keys = boxes[b].keys;
      if (keys.length < 2) continue;
      let count = 0;
      const lo = [31, 31, 31];
      const hi = [0, 0, 0];
      for (const k of keys) {
        count += hist[k];
        for (let c = 0; c < 3; c++) {
          const v = ch(k, c);
          if (v < lo[c]) lo[c] = v;
          if (v > hi[c]) hi[c] = v;
        }
      }
      const ranges = [hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]];
      const c = ranges.indexOf(Math.max(...ranges));
      const score = ranges[c] * Math.sqrt(count);
      if (score > bestScore) {
        bestScore = score;
        best = b;
        bestCh = c;
      }
    }
    if (best < 0) break;
    const keys = boxes[best].keys.slice().sort((a, b) => ch(a, bestCh) - ch(b, bestCh));
    let total = 0;
    for (const k of keys) total += hist[k];
    let acc = 0;
    let cut = 1;
    for (let i = 0; i < keys.length - 1; i++) {
      acc += hist[keys[i]];
      if (acc >= total / 2) {
        cut = i + 1;
        break;
      }
      cut = i + 1;
    }
    boxes = [...boxes.slice(0, best), { keys: keys.slice(0, cut) }, { keys: keys.slice(cut) }, ...boxes.slice(best + 1)];
  }
  const pal = new Uint8Array(Math.max(1, boxes.length) * 3);
  boxes.forEach((b, i) => {
    let n = 0;
    let r = 0;
    let g = 0;
    let bl = 0;
    for (const k of b.keys) {
      const w = hist[k];
      n += w;
      r += (((k >> 10) << 3) | 4) * w;
      g += ((((k >> 5) & 31) << 3) | 4) * w;
      bl += (((k & 31) << 3) | 4) * w;
    }
    if (n) {
      pal[i * 3] = Math.round(r / n);
      pal[i * 3 + 1] = Math.round(g / n);
      pal[i * 3 + 2] = Math.round(bl / n);
    }
  });
  return pal;
}

/** Nearest palette index per 5-bit key, computed lazily. */
function mapper(pal: Uint8Array): (r: number, g: number, b: number) => number {
  const cache = new Int16Array(32768).fill(-1);
  const n = pal.length / 3;
  return (r, g, b) => {
    const k = key5(r, g, b);
    const hit = cache[k];
    if (hit >= 0) return hit;
    const cr = ((k >> 10) << 3) | 4;
    const cg = (((k >> 5) & 31) << 3) | 4;
    const cb = ((k & 31) << 3) | 4;
    let best = 0;
    let bestD = Infinity;
    for (let i = 0; i < n; i++) {
      const dr = pal[i * 3] - cr;
      const dg = pal[i * 3 + 1] - cg;
      const db = pal[i * 3 + 2] - cb;
      const d = dr * dr * 2 + dg * dg * 4 + db * db * 3;
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    }
    cache[k] = best;
    return best;
  };
}

/** GIF LZW: `minCodeSize`-bit indices to the packed code stream (without sub-block framing). */
export function lzwEncode(indices: Uint8Array, minCodeSize: number): Uint8Array {
  const clear = 1 << minCodeSize;
  const eoi = clear + 1;
  const out: number[] = [];
  let cur = 0;
  let bits = 0;
  let size = minCodeSize + 1;
  const emit = (code: number) => {
    cur |= code << bits;
    bits += size;
    while (bits >= 8) {
      out.push(cur & 0xff);
      cur >>>= 8;
      bits -= 8;
    }
  };
  let dict = new Map<number, number>();
  let next = eoi + 1;
  emit(clear);
  if (indices.length === 0) {
    emit(eoi);
    if (bits > 0) out.push(cur & 0xff);
    return Uint8Array.from(out);
  }
  let prefix = indices[0];
  for (let i = 1; i < indices.length; i++) {
    const c = indices[i];
    const k = (prefix << 8) | c;
    const hit = dict.get(k);
    if (hit !== undefined) {
      prefix = hit;
      continue;
    }
    emit(prefix);
    if (next < 4096) {
      dict.set(k, next++);
      // the decoder widens one code later than the encoder adds: widen once `next` passes the current width
      if (next > 1 << size && size < 12) size++;
    } else {
      emit(clear);
      dict = new Map();
      next = eoi + 1;
      size = minCodeSize + 1;
    }
    prefix = c;
  }
  emit(prefix);
  emit(eoi);
  if (bits > 0) out.push(cur & 0xff);
  return Uint8Array.from(out);
}

class Bytes {
  private parts: Uint8Array[] = [];
  private buf: number[] = [];
  push(...b: number[]) {
    for (const x of b) this.buf.push(x & 0xff);
  }
  u16(n: number) {
    this.push(n & 0xff, (n >> 8) & 0xff);
  }
  str(s: string) {
    for (let i = 0; i < s.length; i++) this.push(s.charCodeAt(i));
  }
  raw(a: Uint8Array) {
    this.flush();
    this.parts.push(a);
  }
  private flush() {
    if (this.buf.length) this.parts.push(Uint8Array.from(this.buf));
    this.buf = [];
  }
  done(): Uint8Array {
    this.flush();
    const len = this.parts.reduce((n, p) => n + p.length, 0);
    const out = new Uint8Array(len);
    let o = 0;
    for (const p of this.parts) {
      out.set(p, o);
      o += p.length;
    }
    return out;
  }
}

function sameFrame(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

/**
 * Encode step by step: yields after the palette and after each frame, returns the file. Use `encodeGif` for the
 * one-shot form.
 */
export function* gifSteps(frames: readonly GifFrame[], width: number, height: number): Generator<void, Uint8Array, void> {
  if (!(width > 0 && height > 0 && width < 65536 && height < 65536)) throw new Error('bad GIF size');
  // merge runs of identical frames into one longer frame
  const merged: GifFrame[] = [];
  for (const f of frames) {
    if (f.rgba.length !== width * height * 4) throw new Error('bad GIF frame');
    const last = merged[merged.length - 1];
    if (last && sameFrame(last.rgba, f.rgba)) last.delayMs += f.delayMs;
    else merged.push({ rgba: f.rgba, delayMs: f.delayMs });
  }
  const pal = buildPalette(merged.map((f) => f.rgba));
  yield;
  const map = mapper(pal);
  const b = new Bytes();
  b.str('GIF89a');
  b.u16(width);
  b.u16(height);
  b.push(0xf7, 0, 0); // global colour table, 8 bits, 256 entries
  const table = new Uint8Array(768);
  table.set(pal.subarray(0, 768));
  b.raw(table);
  // loop forever
  b.push(0x21, 0xff, 0x0b);
  b.str('NETSCAPE2.0');
  b.push(0x03, 0x01, 0, 0, 0);
  for (const f of merged) {
    const idx = new Uint8Array(width * height);
    for (let p = 0, i = 0; p < idx.length; p++, i += 4) idx[p] = map(f.rgba[i], f.rgba[i + 1], f.rgba[i + 2]);
    b.push(0x21, 0xf9, 0x04, 0x04); // graphic control: disposal "leave in place", no transparency
    b.u16(Math.max(2, Math.min(65535, Math.round(f.delayMs / 10))));
    b.push(0, 0);
    b.push(0x2c);
    b.u16(0);
    b.u16(0);
    b.u16(width);
    b.u16(height);
    b.push(0);
    b.push(8);
    const data = lzwEncode(idx, 8);
    for (let o = 0; o < data.length; o += 255) {
      const n = Math.min(255, data.length - o);
      b.push(n);
      b.raw(data.subarray(o, o + n));
    }
    b.push(0);
    yield;
  }
  b.push(0x3b);
  return b.done();
}

export function encodeGif(frames: readonly GifFrame[], width: number, height: number): Uint8Array {
  const it = gifSteps(frames, width, height);
  for (;;) {
    const r = it.next();
    if (r.done) return r.value;
  }
}

/** Flatten RGBA onto an opaque backdrop. `premultiplied`: the colour is already multiplied by alpha (Skia bitmaps). */
export function flatten(rgba: Uint8Array, bg: { r: number; g: number; b: number }, premultiplied = false): Uint8Array {
  const out = new Uint8Array(rgba.length);
  for (let i = 0; i < rgba.length; i += 4) {
    const a = rgba[i + 3] / 255;
    const m = premultiplied ? 1 : a;
    out[i] = Math.min(255, Math.round(rgba[i] * m + bg.r * (1 - a)));
    out[i + 1] = Math.min(255, Math.round(rgba[i + 1] * m + bg.g * (1 - a)));
    out[i + 2] = Math.min(255, Math.round(rgba[i + 2] * m + bg.b * (1 - a)));
    out[i + 3] = 255;
  }
  return out;
}
