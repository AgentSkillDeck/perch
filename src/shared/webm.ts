/**
 * A small WebM writer for one VP9 or VP8 video track: the "Meet my Perch" clip's fallback when this computer can't
 * encode H.264 (src/shared/mp4.ts is the first choice). WebCodecs gives the encoded chunks; this wraps them in EBML:
 * the header, then a Segment with Info (with the duration, so players show the length), Tracks and Clusters of
 * SimpleBlocks. A new Cluster starts at each key frame. No dependency, no ffmpeg. Pure.
 */

export interface WebmFrame {
  data: Uint8Array;
  /** microseconds from the start */
  timestampUs: number;
  key: boolean;
}

export interface WebmTrack {
  width: number;
  height: number;
  /** 'V_VP9' or 'V_VP8' */
  codecId: 'V_VP9' | 'V_VP8';
  frames: readonly WebmFrame[];
  /** the whole clip's length, µs */
  durationUs: number;
}

type Bytes = number[] | Uint8Array;

/** An EBML element id: its bytes as written (ids carry their own length marker). */
function idBytes(id: number): number[] {
  const out: number[] = [];
  for (let v = id; v > 0; v = Math.floor(v / 256)) out.unshift(v & 255);
  return out;
}

/** An EBML size: the shortest variable-length integer that holds `n`. */
export function vint(n: number): number[] {
  for (let len = 1; len <= 8; len++) {
    if (n < 2 ** (7 * len) - 1) {
      const out = new Array<number>(len).fill(0);
      let v = n;
      for (let i = len - 1; i >= 0; i--) {
        out[i] = v & 255;
        v = Math.floor(v / 256);
      }
      out[0] |= 1 << (8 - len);
      return out;
    }
  }
  throw new Error('too big');
}

function uint(n: number): number[] {
  if (n === 0) return [0];
  const out: number[] = [];
  for (let v = n; v > 0; v = Math.floor(v / 256)) out.unshift(v & 255);
  return out;
}

function float64(n: number): number[] {
  const b = new Uint8Array(8);
  new DataView(b.buffer).setFloat64(0, n);
  return [...b];
}

function str(s: string): number[] {
  return [...s].map((c) => c.charCodeAt(0) & 255);
}

function concat(parts: readonly Bytes[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((a, p) => a + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

function el(id: number, ...body: Bytes[]): Uint8Array {
  const data = concat(body);
  return concat([idBytes(id), vint(data.length), data]);
}

const ID = {
  EBML: 0x1a45dfa3,
  EBMLVersion: 0x4286,
  EBMLReadVersion: 0x42f7,
  EBMLMaxIDLength: 0x42f2,
  EBMLMaxSizeLength: 0x42f3,
  DocType: 0x4282,
  DocTypeVersion: 0x4287,
  DocTypeReadVersion: 0x4285,
  Segment: 0x18538067,
  Info: 0x1549a966,
  TimecodeScale: 0x2ad7b1,
  Duration: 0x4489,
  MuxingApp: 0x4d80,
  WritingApp: 0x5741,
  Tracks: 0x1654ae6b,
  TrackEntry: 0xae,
  TrackNumber: 0xd7,
  TrackUID: 0x73c5,
  TrackType: 0x83,
  FlagLacing: 0x9c,
  CodecID: 0x86,
  Video: 0xe0,
  PixelWidth: 0xb0,
  PixelHeight: 0xba,
  Cluster: 0x1f43b675,
  Timecode: 0xe7,
  SimpleBlock: 0xa3,
} as const;

/** Timecodes are in milliseconds (TimecodeScale 1,000,000 ns). */
const MS = 1000;
/** A block's time is a signed 16-bit offset from its cluster's: start a new cluster well before it overflows. */
const MAX_CLUSTER_MS = 30_000;

export function muxWebm(t: WebmTrack): Uint8Array {
  const header = el(
    ID.EBML,
    el(ID.EBMLVersion, uint(1)),
    el(ID.EBMLReadVersion, uint(1)),
    el(ID.EBMLMaxIDLength, uint(4)),
    el(ID.EBMLMaxSizeLength, uint(8)),
    el(ID.DocType, str('webm')),
    el(ID.DocTypeVersion, uint(4)),
    el(ID.DocTypeReadVersion, uint(2)),
  );
  const info = el(ID.Info, el(ID.TimecodeScale, uint(1_000_000)), el(ID.MuxingApp, str('Perch')), el(ID.WritingApp, str('Perch')), el(ID.Duration, float64(t.durationUs / MS)));
  const tracks = el(
    ID.Tracks,
    el(
      ID.TrackEntry,
      el(ID.TrackNumber, uint(1)),
      el(ID.TrackUID, uint(1)),
      el(ID.TrackType, uint(1)),
      el(ID.FlagLacing, uint(0)),
      el(ID.CodecID, str(t.codecId)),
      el(ID.Video, el(ID.PixelWidth, uint(t.width)), el(ID.PixelHeight, uint(t.height))),
    ),
  );
  const clusters: Uint8Array[] = [];
  let start = -1;
  let blocks: Uint8Array[] = [];
  const close = () => {
    if (start >= 0 && blocks.length) clusters.push(el(ID.Cluster, el(ID.Timecode, uint(start)), ...blocks));
    blocks = [];
  };
  for (const f of t.frames) {
    const ms = Math.max(0, Math.round(f.timestampUs / MS));
    if (start < 0 || f.key || ms - start > MAX_CLUSTER_MS) {
      close();
      start = ms;
    }
    const rel = ms - start;
    // track number 1 (as a vint), the 16-bit relative time, flags (0x80 = key frame), then the frame
    blocks.push(el(ID.SimpleBlock, [0x81, (rel >> 8) & 255, rel & 255, f.key ? 0x80 : 0], f.data));
  }
  close();
  const segment = el(ID.Segment, info, tracks, ...clusters);
  return concat([header, segment]);
}

/** Read an element's id and size at `o` (for tests and sanity checks). */
export function readElement(b: Uint8Array, o: number): { id: number; size: number; dataAt: number } | null {
  if (o >= b.length) return null;
  const idLen = Math.clz32(b[o]) - 23;
  if (idLen < 1 || idLen > 4) return null;
  let id = 0;
  for (let i = 0; i < idLen; i++) id = id * 256 + b[o + i];
  const s0 = b[o + idLen];
  const sLen = Math.clz32(s0) - 23;
  if (sLen < 1 || sLen > 8) return null;
  let size = s0 & (0xff >> sLen);
  for (let i = 1; i < sLen; i++) size = size * 256 + b[o + idLen + i];
  return { id, size, dataAt: o + idLen + sLen };
}

export const WEBM_IDS = ID;
