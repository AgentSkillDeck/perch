import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { seededRng } from '../src/shared/behaviour/clock';
import { MENU_ACTION_TYPES, parseMenuAction } from '../src/shared/popover';
import { SCRAPBOOK_CH } from '../src/shared/scrapbook';
import { getTrick } from '../src/shared/tricks/index';
import {
  beatAt, CLIP_BITRATE, CLIP_PRESETS, CLIP_REACTIONS, CLIP_TRICKS, clipLayout, frameCount, isWebm, MEET_END_MS, MEET_MAX_MS, MEET_MIN_MS, meetPlan, NAME_MS,
  parseMeetOptions, PERCH_URL_TEXT, PHOTO_INTRO_MS, pickClipTrick, PRESET_INFO, REACTION_MS, TRICK_MS, VERTICAL_FILE, verticalFileName, videoKind, WATERMARK_TEXT,
  type MeetInput,
} from '../src/shared/vertical-clip';
import { muxWebm, readElement, vint, WEBM_IDS } from '../src/shared/webm';

const trick = (id: string) => getTrick(id);
const input = (over: Partial<MeetInput> = {}): MeetInput => ({ petName: 'Biscuit', trick, disabled: [], favourite: null, withPhoto: false, rng: seededRng(7), ...over });

describe('Meet my Perch: the moments', () => {
  it('name, trick, reaction, end card, back to back, in that order', () => {
    const p = meetPlan(input());
    expect(p.beats.map((b) => b.kind)).toEqual(['name', 'trick', 'reaction', 'end']);
    let at = 0;
    for (const b of p.beats) {
      expect(b.start).toBe(at);
      at += b.ms;
    }
    expect(p.totalMs).toBe(at);
    expect(p.beats[0]).toMatchObject({ caption: 'Meet Biscuit', bubble: "Hi, I'm Biscuit!" });
    expect(CLIP_TRICKS).toContain(p.beats[1].id);
    expect(p.beats[1].caption).toBe(`${getTrick(p.beats[1].id!)!.name}!`);
    expect(Object.keys(CLIP_REACTIONS)).toContain(p.beats[2].id);
    expect(p.beats[2].caption).toBe(CLIP_REACTIONS[p.beats[2].id!]);
    expect(p.beats[3].ms).toBe(MEET_END_MS);
  });

  it('every clip lasts 8–15 s, whatever the trick, reaction and photo', () => {
    for (let seed = 0; seed < 200; seed++)
      for (const withPhoto of [false, true]) {
        const p = meetPlan(input({ rng: seededRng(seed), withPhoto }));
        expect(p.totalMs, `${seed} ${withPhoto}`).toBeGreaterThanOrEqual(MEET_MIN_MS);
        expect(p.totalMs, `${seed} ${withPhoto}`).toBeLessThanOrEqual(MEET_MAX_MS);
        const t = p.beats.find((b) => b.kind === 'trick')!;
        const r = p.beats.find((b) => b.kind === 'reaction')!;
        expect(t.ms).toBeGreaterThanOrEqual(TRICK_MS.min);
        expect(t.ms).toBeLessThanOrEqual(TRICK_MS.max);
        expect(r.ms).toBeGreaterThanOrEqual(REACTION_MS.min);
        expect(r.ms).toBeLessThanOrEqual(REACTION_MS.max);
      }
  });

  it("each trick gets at least its own time (so it isn't cut off), up to the beat's cap", () => {
    for (const id of CLIP_TRICKS) {
      const p = meetPlan(input({ favourite: id }));
      const b = p.beats.find((x) => x.kind === 'trick')!;
      expect(b.id).toBe(id);
      expect(b.ms).toBeGreaterThanOrEqual(Math.min(TRICK_MS.max, getTrick(id)!.holdMs));
    }
  });

  it('the photo opens it, and the name beat becomes the cut to the twin', () => {
    const p = meetPlan(input({ withPhoto: true }));
    expect(p.beats[0]).toMatchObject({ kind: 'photo', start: 0, ms: PHOTO_INTRO_MS, caption: 'This is Biscuit.' });
    expect(p.beats[1]).toMatchObject({ kind: 'name', caption: '…and their Perch twin' });
  });

  it('the same seed makes the same clip; different seeds vary it', () => {
    const a = meetPlan(input({ rng: seededRng(42) }));
    const b = meetPlan(input({ rng: seededRng(42) }));
    expect(a).toEqual(b);
    const tricks = new Set(Array.from({ length: 40 }, (_, s) => meetPlan(input({ rng: seededRng(s) })).beats[1].id));
    expect(tricks.size).toBeGreaterThan(2);
  });

  it('the favourite trick leads when it suits a clip and is on; switched-off tricks are skipped', () => {
    expect(pickClipTrick({ trick, disabled: [], favourite: 'backflip', rng: seededRng(1) })).toBe('backflip');
    // fetch needs the desktop: not a clip trick, so a random clip trick instead
    expect(CLIP_TRICKS).toContain(pickClipTrick({ trick, disabled: [], favourite: 'fetch', rng: seededRng(1) }));
    expect(pickClipTrick({ trick, disabled: ['backflip'], favourite: 'backflip', rng: seededRng(1) })).not.toBe('backflip');
    const allBut = CLIP_TRICKS.filter((t) => t !== 'spin');
    for (let s = 0; s < 20; s++) expect(pickClipTrick({ trick, disabled: allBut, rng: seededRng(s) })).toBe('spin');
    // everything off: still a trick (it's a video, not the desktop)
    expect(CLIP_TRICKS).toContain(pickClipTrick({ trick, disabled: [...CLIP_TRICKS], rng: seededRng(3) }));
  });

  it('every clip trick and reaction exists, and holds still (no walking off the frame)', () => {
    for (const id of [...CLIP_TRICKS, ...Object.keys(CLIP_REACTIONS)]) {
      expect(getTrick(id), id).toBeDefined();
      expect(getTrick(id)!.motion, id).toBe('hold');
    }
  });

  it('a nameless pet is still met', () => {
    expect(meetPlan(input({ petName: '  ' })).beats[0].caption).toBe('Meet my pet');
  });

  it('beatAt finds the beat on screen, and holds the last one past the end', () => {
    const p = meetPlan(input());
    expect(beatAt(p, 0).beat.kind).toBe('name');
    expect(beatAt(p, NAME_MS - 1).beat.kind).toBe('name');
    expect(beatAt(p, NAME_MS)).toMatchObject({ beat: { kind: 'trick' }, local: 0 });
    expect(beatAt(p, p.totalMs + 500).beat.kind).toBe('end');
    expect(frameCount(p.totalMs)).toBe(Math.round((p.totalMs / 1000) * 30));
  });
});

describe('Meet my Perch: presets and options', () => {
  it('two one-tap presets: 9:16 at 1080x1920 and 1:1 at 1080x1080', () => {
    expect(CLIP_PRESETS).toEqual(['vertical', 'square']);
    expect(PRESET_INFO.vertical).toMatchObject({ width: 1080, height: 1920, ratio: '9:16', label: 'TikTok · Reels · Shorts' });
    expect(PRESET_INFO.square).toMatchObject({ width: 1080, height: 1080, ratio: '1:1', label: 'Square' });
  });

  it('the pet, its hops, the caption and the watermark fit inside each frame', () => {
    for (const preset of CLIP_PRESETS) {
      const L = clipLayout(preset);
      expect(L.width).toBe(PRESET_INFO[preset].width);
      expect(L.height).toBe(PRESET_INFO[preset].height);
      const top = L.feetY - L.petPx;
      expect(top, preset).toBeGreaterThan(L.captionY);
      expect(L.feetY, preset).toBeLessThan(L.watermarkY);
      expect(L.watermarkY, preset).toBeLessThan(L.height);
      expect(L.petPx).toBeLessThan(L.width);
      // the backflip's hop (70 px × scale) stays in the frame
      expect(top - 70 * L.trickScale, preset).toBeGreaterThan(0);
    }
  });

  it('a 15 s clip stays under 5 MB at the encoder bitrate', () => {
    for (const preset of CLIP_PRESETS) expect(((CLIP_BITRATE[preset] * 15) / 8) * 1.1, preset).toBeLessThan(5 * 1024 * 1024);
  });

  it('options from the Den are checked: exactly true for the photo, a known preset or 9:16', () => {
    expect(parseMeetOptions({ includePhoto: true, preset: 'square' })).toEqual({ includePhoto: true, preset: 'square' });
    expect(parseMeetOptions({ includePhoto: 'yes', preset: 'landscape' })).toEqual({ includePhoto: false, preset: 'vertical' });
    expect(parseMeetOptions(null)).toEqual({ includePhoto: false, preset: 'vertical' });
    expect(parseMeetOptions('square')).toEqual({ includePhoto: false, preset: 'vertical' });
  });

  it('file names say square and the container, and main accepts every one back', () => {
    const at = new Date(2026, 11, 5, 9, 8, 7).getTime();
    expect(verticalFileName('Biscuit', 'cat', at)).toBe('perch-meet-biscuit-2026-12-05-090807.mp4');
    expect(verticalFileName('Biscuit', 'cat', at, 'square')).toBe('perch-meet-biscuit-square-2026-12-05-090807.mp4');
    expect(verticalFileName('Biscuit', 'cat', at, 'vertical', 'webm')).toBe('perch-meet-biscuit-2026-12-05-090807.webm');
    for (const preset of CLIP_PRESETS)
      for (const ext of ['mp4', 'webm'] as const)
        for (const n of ['Biscuit', 'A very very very long name for a pet indeed', ''])
          expect(VERTICAL_FILE.test(verticalFileName(n, 'guineapig', at, preset, ext)), `${n} ${preset} ${ext}`).toBe(true);
    expect(VERTICAL_FILE.test('perch-meet-x-2026-12-05-090807.mkv')).toBe(false);
  });

  it('the watermark and end card wording', () => {
    expect(WATERMARK_TEXT).toBe('Perch · free desktop pet');
    expect(PERCH_URL_TEXT).toBe('agentskilldeck.github.io/perch');
  });

  it('the popover has a one-tap Meet action, and the Den the channels for it', () => {
    expect(MENU_ACTION_TYPES).toContain('meetClip');
    expect(parseMenuAction({ type: 'meetClip', path: '/etc' })).toEqual({ type: 'meetClip' });
    const preload = readFileSync('src/preload/settings.ts', 'utf8');
    for (const ch of [SCRAPBOOK_CH.meetSource, SCRAPBOOK_CH.takeMeet, SCRAPBOOK_CH.revealVideo, SCRAPBOOK_CH.meetNow, SCRAPBOOK_CH.saveVideo]) expect(preload).toContain(`'${ch}'`);
    const html = readFileSync('src/renderer/settings/index.html', 'utf8');
    expect(html).toContain('data-preset="vertical"');
    expect(html).toContain('data-preset="square"');
    expect(html).toContain('Saved. Share it!');
    expect(html).toContain('Reveal in Finder');
  });

  it('the clip is drawn offscreen from the 3D pet, never from the screen', () => {
    const src = readFileSync('src/renderer/settings/meet-clip.ts', 'utf8');
    expect(src).toContain('new Pet3D(');
    for (const bad of ['getDisplayMedia', 'desktopCapturer', 'getUserMedia', 'capturePage', 'fetch(', 'XMLHttpRequest', 'WebSocket']) expect(src, bad).not.toContain(bad);
  });
});

describe('WebM writer (the fallback when there is no H.264)', () => {
  const frames = Array.from({ length: 75 }, (_, i) => ({ data: new Uint8Array(20 + (i % 5)).fill(i), timestampUs: Math.round((i * 1_000_000) / 30), key: i % 60 === 0 }));
  const webm = muxWebm({ width: 1080, height: 1920, codecId: 'V_VP9', frames, durationUs: 2_500_000 });

  const children = (from: number, to: number) => {
    const out: { id: number; size: number; dataAt: number }[] = [];
    for (let o = from; o < to; ) {
      const e = readElement(webm, o)!;
      out.push(e);
      o = e.dataAt + e.size;
    }
    return out;
  };

  it('is an EBML header then one Segment, and the sizes add up to the file', () => {
    expect(isWebm(webm)).toBe(true);
    expect(videoKind(webm)).toBe('webm');
    const top = children(0, webm.length);
    expect(top.map((e) => e.id)).toEqual([WEBM_IDS.EBML, WEBM_IDS.Segment]);
    expect(top[1].dataAt + top[1].size).toBe(webm.length);
    const docType = children(top[0].dataAt, top[0].dataAt + top[0].size).find((e) => e.id === WEBM_IDS.DocType)!;
    expect(String.fromCharCode(...webm.slice(docType.dataAt, docType.dataAt + docType.size))).toBe('webm');
  });

  it('says 2.5 s, VP9 at 1080x1920, and has a cluster per key frame', () => {
    const seg = children(0, webm.length)[1];
    const parts = children(seg.dataAt, seg.dataAt + seg.size);
    expect(parts.map((e) => e.id)).toEqual([WEBM_IDS.Info, WEBM_IDS.Tracks, WEBM_IDS.Cluster, WEBM_IDS.Cluster]);
    const dur = children(parts[0].dataAt, parts[0].dataAt + parts[0].size).find((e) => e.id === WEBM_IDS.Duration)!;
    expect(new DataView(webm.buffer, webm.byteOffset + dur.dataAt, 8).getFloat64(0)).toBe(2500);
    const text = String.fromCharCode(...webm.slice(parts[1].dataAt, parts[1].dataAt + parts[1].size));
    expect(text).toContain('V_VP9');
    // the second cluster starts at frame 60 (2 s)
    const c2 = children(parts[3].dataAt, parts[3].dataAt + parts[3].size);
    expect(c2[0].id).toBe(WEBM_IDS.Timecode);
    expect(webm[c2[0].dataAt] * 256 + webm[c2[0].dataAt + 1]).toBe(2000);
    expect(c2.filter((e) => e.id === WEBM_IDS.SimpleBlock)).toHaveLength(15);
    // the first block is the key frame, track 1, time 0, with its bytes
    const b = c2[1];
    expect(Array.from(webm.slice(b.dataAt, b.dataAt + 4))).toEqual([0x81, 0, 0, 0x80]);
    expect(Array.from(webm.slice(b.dataAt + 4, b.dataAt + b.size))).toEqual(Array.from(frames[60].data));
  });

  it('sizes use the shortest EBML length', () => {
    expect(vint(5)).toEqual([0x85]);
    expect(vint(126)).toEqual([0xfe]);
    expect(vint(127)).toEqual([0x40, 0x7f]);
    expect(vint(300)).toEqual([0x41, 0x2c]);
  });
});
