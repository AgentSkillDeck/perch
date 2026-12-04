import { describe, expect, it } from 'vitest';
import { muxMp4, sampleDurations, topBoxes } from '../src/shared/mp4';
import { SCRAPBOOK_CH } from '../src/shared/scrapbook';
import {
  clipPlan, contentBox, END_CARD_MS, FEET_Y, FILL_H, FILL_W, framePet, introPhoto, isMp4, petForCapture, speciesOfCapture, VERTICAL_FILE, VERTICAL_H,
  VERTICAL_MAX_MS, VERTICAL_MIN_MS, VERTICAL_W, verticalFileName,
} from '../src/shared/vertical-clip';

describe('framing: the pet fills the 1080x1920 frame', () => {
  it('a wide pet fills the width, centred, feet just below the middle', () => {
    const p = framePet({ x: 100, y: 200, width: 200, height: 100 }, 480, 400);
    expect(p.k).toBeCloseTo((FILL_W * VERTICAL_W) / 200);
    const left = p.dx + 100 * p.k;
    const right = p.dx + 300 * p.k;
    expect((left + right) / 2).toBeCloseTo(VERTICAL_W / 2);
    expect(right - left).toBeCloseTo(FILL_W * VERTICAL_W);
    expect(p.dy + 300 * p.k).toBeCloseTo(FEET_Y * VERTICAL_H);
    expect(p.dw).toBeCloseTo(480 * p.k);
    expect(p.dh).toBeCloseTo(400 * p.k);
  });

  it('a tall pet is limited by the height, so it never runs off the top', () => {
    const p = framePet({ x: 0, y: 0, width: 50, height: 300 }, 50, 300);
    expect(300 * p.k).toBeCloseTo(FILL_H * VERTICAL_H);
    const top = p.dy;
    expect(top).toBeGreaterThan(0);
    expect(50 * p.k).toBeLessThan(VERTICAL_W);
  });

  it('a pet at the edge of its clip is still centred in the frame', () => {
    const p = framePet({ x: 380, y: 10, width: 100, height: 120 }, 480, 480);
    expect(p.dx + 430 * p.k).toBeCloseTo(VERTICAL_W / 2);
  });

  it('copes with an empty box', () => {
    const p = framePet({ x: 0, y: 0, width: 0, height: 0 }, 10, 10);
    expect(Number.isFinite(p.k) && Number.isFinite(p.dx) && Number.isFinite(p.dy)).toBe(true);
  });

  it('finds the pet against the backdrop, over every frame, ignoring dither', () => {
    const w = 10;
    const h = 8;
    const bg = { r: 244, g: 239, b: 230 };
    const blank = () => {
      const f = new Uint8Array(w * h * 4);
      for (let i = 0; i < w * h; i++) f.set([bg.r, bg.g, bg.b, 255], i * 4);
      return f;
    };
    const a = blank();
    const b = blank();
    a.set([10, 10, 10, 255], (2 * w + 3) * 4); // the pet at (3,2) in one frame
    b.set([10, 10, 10, 255], (6 * w + 7) * 4); // and (7,6) in another
    b.set([bg.r - 3, bg.g + 2, bg.b, 255], 0); // dither in the corner
    expect(contentBox([a, b], w, h, bg)).toEqual({ x: 3, y: 2, width: 5, height: 5 });
    expect(contentBox([blank()], w, h, bg)).toEqual({ x: 0, y: 0, width: w, height: h });
  });
});

describe('timeline: 10–15 s with a 1.5 s end card', () => {
  it('a 4 s clip loops to fill the time', () => {
    const p = clipPlan(4000, false);
    expect(p).toMatchObject({ introMs: 0, loops: 3, petMs: 12000, endMs: END_CARD_MS });
    expect(p.totalMs).toBe(13500);
  });
  it('the photo opens it, and the total stays in range', () => {
    for (const ms of [300, 1000, 2500, 4000, 6000, 9000, 20000, 0, NaN])
      for (const photo of [false, true]) {
        const p = clipPlan(ms, photo);
        expect(p.totalMs, `${ms} ${photo}`).toBeGreaterThanOrEqual(VERTICAL_MIN_MS);
        expect(p.totalMs, `${ms} ${photo}`).toBeLessThanOrEqual(VERTICAL_MAX_MS);
        expect(p.introMs).toBe(photo ? 2500 : 0);
        expect(p.endMs).toBe(1500);
      }
  });
});

describe('file names', () => {
  const at = new Date(2026, 11, 4, 23, 45, 12).getTime();
  it('uses the name, made safe, and the local time', () => {
    expect(verticalFileName('Biscuit', 'cat', at)).toBe('perch-meet-biscuit-2026-12-04-234512.mp4');
    expect(verticalFileName('Sir Wiggles III!', 'dog', at)).toBe('perch-meet-sir-wiggles-iii-2026-12-04-234512.mp4');
    expect(verticalFileName('Zoë', 'cat', at)).toBe('perch-meet-zoe-2026-12-04-234512.mp4');
  });
  it('falls back to the species, then "pet"; never a path', () => {
    expect(verticalFileName('🐱🐱', 'guineapig', at)).toBe('perch-meet-guineapig-2026-12-04-234512.mp4');
    expect(verticalFileName('', '', at)).toBe('perch-meet-pet-2026-12-04-234512.mp4');
    const evil = verticalFileName('../../etc/passwd', 'cat', at);
    expect(evil).not.toMatch(/[/\\]/);
    expect(evil.startsWith('perch-meet-')).toBe(true);
  });
  it('every name it makes is one main accepts back, and nothing else is', () => {
    for (const n of ['Biscuit', 'A very very very long name for a pet indeed', '', 'Zoë', '../x']) expect(VERTICAL_FILE.test(verticalFileName(n, 'cat', at)), n).toBe(true);
    for (const bad of ['../perch-meet-x-2026-12-04-234512.mp4', 'perch-meet-x-2026-12-04-234512.mov', 'perch-cat-2026-12-04-234512.gif', 'perch-meet-x-2026-12-04-234512.mp4/..'])
      expect(VERTICAL_FILE.test(bad), bad).toBe(false);
  });
});

describe('the real pet photo is opt-in', () => {
  const photo = new Uint8Array([0xff, 0xd8, 0xff]);
  it('unticked: no photo, even when there is one', () => {
    expect(introPhoto(false, photo)).toBeNull();
    expect(introPhoto(undefined, photo)).toBeNull();
    expect(introPhoto('true', photo)).toBeNull();
    expect(introPhoto(1, photo)).toBeNull();
  });
  it('ticked but no photo kept: no photo', () => {
    expect(introPhoto(true, null)).toBeNull();
    expect(introPhoto(true, undefined)).toBeNull();
  });
  it('ticked with a photo: the photo', () => {
    expect(introPhoto(true, photo)).toBe(photo);
  });
  it('the preload sends exactly true or false, never the raw value', async () => {
    const { readFileSync } = await import('node:fs');
    const src = readFileSync('src/preload/settings.ts', 'utf8');
    expect(src).toContain("{ includePhoto: opts?.includePhoto === true }");
    for (const ch of [SCRAPBOOK_CH.verticalSource, SCRAPBOOK_CH.saveVideo, SCRAPBOOK_CH.copyVideo]) expect(src).toContain(`'${ch}'`);
  });
  it('the include-photo box starts unticked in the Den', async () => {
    const { readFileSync } = await import('node:fs');
    const html = readFileSync('src/renderer/settings/index.html', 'utf8');
    const tag = /<input[^>]*id="sbIncludePhoto"[^>]*>/.exec(html)?.[0] ?? '';
    expect(tag).not.toBe('');
    expect(tag).not.toContain('checked');
    expect(/<label[^>]*id="sbPhotoOptRow"[^>]*hidden/.test(html)).toBe(true);
  });
});

describe('whose clip is it', () => {
  const pet = (species: string, name: string) => ({ species: () => species, name });
  const lead = pet('cat', 'Biscuit');
  const pets = [lead, pet('dog', 'Rex'), pet('dog', 'Fido')];
  it('reads the species from the file name', () => {
    expect(speciesOfCapture('perch-cat-2026-12-03-153012.gif')).toBe('cat');
    expect(speciesOfCapture('perch-my-pack-2026-12-03-153012-2.gif')).toBe('my-pack');
    expect(speciesOfCapture('holiday.gif')).toBeNull();
  });
  it('the lead if it matches, else the first pet of that kind, else the lead', () => {
    expect(petForCapture('perch-cat-2026-12-03-153012.gif', lead, pets).name).toBe('Biscuit');
    expect(petForCapture('perch-dog-2026-12-03-153012.gif', lead, pets).name).toBe('Rex');
    expect(petForCapture('perch-frog-2026-12-03-153012.gif', lead, pets).name).toBe('Biscuit');
  });
});

describe('MP4 writer', () => {
  const avcC = new Uint8Array([1, 0x64, 0, 0x28, 0xff, 0xe1, 0, 4, 0x67, 0x64, 0, 0x28, 1, 0, 4, 0x68, 0xee, 0x3c, 0x80]);
  const samples = Array.from({ length: 45 }, (_, i) => ({ data: new Uint8Array(10 + (i % 7)).fill(i), durationUs: 1_000_000 / 30, key: i % 30 === 0 }));
  const mp4 = muxMp4({ width: 1080, height: 1920, avcC, samples });
  const find = (type: string, from = 0) => {
    const t = [...type].map((c) => c.charCodeAt(0));
    for (let i = from; i < mp4.length - 4; i++) if (t.every((v, j) => mp4[i + j] === v)) return i - 4;
    return -1;
  };
  const u32 = (o: number) => ((mp4[o] << 24) | (mp4[o + 1] << 16) | (mp4[o + 2] << 8) | mp4[o + 3]) >>> 0;
  it('is ftyp, moov, mdat, and the boxes add up to the file', () => {
    const top = topBoxes(mp4);
    expect(top.map((b) => b.type)).toEqual(['ftyp', 'moov', 'mdat']);
    expect(top.reduce((a, b) => a + b.size, 0)).toBe(mp4.length);
    expect(isMp4(mp4)).toBe(true);
    expect(isMp4(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 0, 0, 0, 0, 0, 0]))).toBe(false);
  });
  it('says 1.5 s at 1080x1920', () => {
    const mvhd = find('mvhd');
    expect(u32(mvhd + 24) / u32(mvhd + 20)).toBe(1.5); // duration / timescale
    const tkhd = find('tkhd');
    expect([u32(tkhd + 84) >>> 16, u32(tkhd + 88) >>> 16]).toEqual([1080, 1920]);
    const avc1 = find('avc1', find('stsd')); // the sample entry, not the ftyp brand
    expect([(mp4[avc1 + 32] << 8) | mp4[avc1 + 33], (mp4[avc1 + 34] << 8) | mp4[avc1 + 35]]).toEqual([1080, 1920]);
  });
  it('points the chunk at the samples', () => {
    const stco = find('stco');
    const off = u32(stco + 16);
    expect(Array.from(mp4.slice(off, off + 10))).toEqual(Array.from(samples[0].data));
    const last = samples[samples.length - 1].data;
    expect(Array.from(mp4.slice(mp4.length - last.length))).toEqual(Array.from(last));
    const stss = find('stss');
    expect(u32(stss + 12)).toBe(2); // key frames 1 and 31
    expect([u32(stss + 16), u32(stss + 20)]).toEqual([1, 31]);
  });
  it('keeps the full length when the encoder drops a frame (first, middle or last)', () => {
    const f = 1_000_000 / 30;
    for (const drop of [0, 5, 29]) {
      const stamps = Array.from({ length: 30 }, (_, i) => Math.round(i * f)).filter((_, i) => i !== drop);
      const s = stamps.map(() => ({ data: new Uint8Array(1), durationUs: f, key: false }));
      sampleDurations(s, stamps, 1_000_000);
      expect(s.reduce((a, x) => a + x.durationUs, 0), `drop ${drop}`).toBe(1_000_000);
    }
  });
});
