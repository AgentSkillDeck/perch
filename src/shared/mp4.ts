/**
 * A small MP4 writer for one H.264 video track (the vertical clips, src/shared/vertical-clip.ts). WebCodecs gives
 * the encoded chunks and the avcC record; this wraps them in ftyp + moov + mdat so QuickTime, phones and the social
 * apps can play the file. No ffmpeg, no dependency. Pure.
 */

export interface Mp4Sample {
  data: Uint8Array;
  /** microseconds */
  durationUs: number;
  key: boolean;
}

export interface Mp4Track {
  width: number;
  height: number;
  /** the AVCDecoderConfigurationRecord (VideoEncoder's decoderConfig.description with avc format "avc") */
  avcC: Uint8Array;
  samples: readonly Mp4Sample[];
}

const TIMESCALE = 90_000;

/**
 * Each sample lasts until the next one starts; the first from 0, the last until `endUs`. An encoder that drops a
 * frame (OpenH264 sometimes drops the first) then cannot shorten the video. `stamps` are the samples' timestamps (µs).
 */
export function sampleDurations(samples: Mp4Sample[], stamps: readonly number[], endUs: number): void {
  for (let i = 0; i < samples.length; i++) {
    const start = i === 0 ? 0 : stamps[i];
    const next = i + 1 < stamps.length ? stamps[i + 1] : endUs;
    samples[i].durationUs = Math.max(1, next - start);
  }
}

function u32(n: number): number[] {
  return [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
}
function u16(n: number): number[] {
  return [(n >>> 8) & 255, n & 255];
}
function str(s: string): number[] {
  return [...s].map((c) => c.charCodeAt(0) & 255);
}

type Part = number[] | Uint8Array;

function box(type: string, ...parts: Part[]): Uint8Array {
  const len = 8 + parts.reduce((a, p) => a + p.length, 0);
  const out = new Uint8Array(len);
  out.set([...u32(len), ...str(type)], 0);
  let o = 8;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

function full(type: string, version: number, flags: number, ...parts: Part[]): Uint8Array {
  return box(type, [version, (flags >>> 16) & 255, (flags >>> 8) & 255, flags & 255], ...parts);
}

const MATRIX = [...u32(0x00010000), ...u32(0), ...u32(0), ...u32(0), ...u32(0x00010000), ...u32(0), ...u32(0), ...u32(0), ...u32(0x40000000)];

/** Build the whole file. Samples are in decode order (no B-frames), all in one chunk. */
export function muxMp4(t: Mp4Track): Uint8Array {
  const ticks = t.samples.map((s) => Math.max(1, Math.round((s.durationUs * TIMESCALE) / 1_000_000)));
  const duration = ticks.reduce((a, b) => a + b, 0);
  const dataLen = t.samples.reduce((a, s) => a + s.data.length, 0);

  // stts: runs of equal durations
  const runs: [number, number][] = [];
  for (const d of ticks) {
    const last = runs[runs.length - 1];
    if (last && last[1] === d) last[0]++;
    else runs.push([1, d]);
  }
  const stts = full('stts', 0, 0, u32(runs.length), runs.flatMap(([c, d]) => [...u32(c), ...u32(d)]));
  const keys = t.samples.flatMap((s, i) => (s.key ? [i + 1] : []));
  const stss = full('stss', 0, 0, u32(keys.length), keys.flatMap((k) => u32(k)));
  const stsc = full('stsc', 0, 0, u32(1), [...u32(1), ...u32(t.samples.length), ...u32(1)]);
  const stsz = full('stsz', 0, 0, u32(0), u32(t.samples.length), t.samples.flatMap((s) => u32(s.data.length)));

  const avc1 = box(
    'avc1',
    [0, 0, 0, 0, 0, 0, ...u16(1)], // reserved, data reference index
    [...u16(0), ...u16(0), ...u32(0), ...u32(0), ...u32(0)], // pre-defined, reserved
    [...u16(t.width), ...u16(t.height), ...u32(0x00480000), ...u32(0x00480000), ...u32(0), ...u16(1)],
    new Array(32).fill(0), // compressor name
    [...u16(0x0018), ...u16(0xffff)],
    box('avcC', t.avcC),
  );
  const stsd = full('stsd', 0, 0, u32(1), avc1);

  const build = (chunkOffset: number) => {
    const stco = full('stco', 0, 0, u32(1), u32(chunkOffset));
    const stbl = box('stbl', stsd, stts, stss, stsc, stsz, stco);
    const dinf = box('dinf', full('dref', 0, 0, u32(1), full('url ', 0, 1)));
    const minf = box('minf', full('vmhd', 0, 1, [0, 0, 0, 0, 0, 0, 0, 0]), dinf, stbl);
    const hdlr = full('hdlr', 0, 0, u32(0), str('vide'), u32(0), u32(0), u32(0), [...str('VideoHandler'), 0]);
    const mdhd = full('mdhd', 0, 0, u32(0), u32(0), u32(TIMESCALE), u32(duration), u16(0x55c4), u16(0));
    const mdia = box('mdia', mdhd, hdlr, minf);
    const tkhd = full('tkhd', 0, 3, u32(0), u32(0), u32(1), u32(0), u32(duration), u32(0), u32(0), u16(0), u16(0), u16(0), u16(0), MATRIX, u32(t.width << 16), u32(t.height << 16));
    const trak = box('trak', tkhd, mdia);
    const mvhd = full('mvhd', 0, 0, u32(0), u32(0), u32(TIMESCALE), u32(duration), u32(0x00010000), u16(0x0100), new Array(10).fill(0), MATRIX, new Array(24).fill(0), u32(2));
    return box('moov', mvhd, trak);
  };

  const ftyp = box('ftyp', str('isom'), u32(0x200), str('isom'), str('iso2'), str('avc1'), str('mp41'));
  const moovLen = build(0).length;
  const moov = build(ftyp.length + moovLen + 8);
  const out = new Uint8Array(ftyp.length + moov.length + 8 + dataLen);
  out.set(ftyp, 0);
  out.set(moov, ftyp.length);
  let o = ftyp.length + moov.length;
  out.set([...u32(8 + dataLen), ...str('mdat')], o);
  o += 8;
  for (const s of t.samples) {
    out.set(s.data, o);
    o += s.data.length;
  }
  return out;
}

/** Read the top-level boxes (type and size); for tests and sanity checks. */
export function topBoxes(b: Uint8Array): { type: string; size: number }[] {
  const out: { type: string; size: number }[] = [];
  let o = 0;
  while (o + 8 <= b.length) {
    const size = ((b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]) >>> 0;
    const type = String.fromCharCode(b[o + 4], b[o + 5], b[o + 6], b[o + 7]);
    if (size < 8) break;
    out.push({ type, size });
    o += size;
  }
  return out;
}
