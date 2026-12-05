/**
 * Echo's bird voice v2 (src/shared/lyrebird/birdsong.ts): the pitch tracker, the mapping into the bird's range, the
 * plan (whistles, trills, pliks, glides, the intro and the repeat), the birdiness balance, the render, the text model,
 * the WAV codec and the settings field.
 */
import { describe, expect, it, vi } from 'vitest';
import {
  BIRD_DEFAULTS, BIRD_LIMITS, LYRE_BIRDINESS_DEFAULT, analyseSpeech, biquad, birdMix, clampBird, mapPitch, planBirdsong, renderBirdsong,
  renderTextBirdsong, syllableCount, synthesise, textTrack, trackFormants, trackPitch, zeroCrossings, type SpeechTrack,
} from '../src/shared/lyrebird/birdsong.js';
import { seededRandom } from '../src/shared/lyrebird/accent.js';
import { decodeWav, encodeWav } from '../src/shared/lyrebird/wav.js';
import { defaultSettings, migrate, pickIpcWritable, sanitizeSettings } from '../src/shared/settings.js';

const SR = 24000;

/** A voiced tone: a glottal-ish harmonic series on a pitch contour `hz(t)`, `amp` loud. */
function voiced(seconds: number, hz: (t: number) => number, opts: { amp?: number; weakFundamental?: boolean; sr?: number } = {}): Float32Array {
  const sr = opts.sr ?? SR;
  const x = new Float32Array(Math.round(seconds * sr));
  let ph = 0;
  for (let i = 0; i < x.length; i++) {
    const t = i / sr;
    ph += (2 * Math.PI * hz(t)) / sr;
    let s = 0;
    for (let h = 1; h <= 12; h++) s += (h === 1 && opts.weakFundamental ? 0.05 : 1 / h) * Math.sin(h * ph);
    x[i] = (opts.amp ?? 0.3) * s * 0.5;
  }
  return x;
}

function noise(seconds: number, amp: number, seed = 5, sr = SR): Float32Array {
  const r = seededRandom(seed);
  return Float32Array.from({ length: Math.round(seconds * sr) }, () => (r() * 2 - 1) * amp);
}

function concat(...parts: Float32Array[]): Float32Array {
  const out = new Float32Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

const silence = (s: number) => new Float32Array(Math.round(s * SR));

const voicedFrames = (f0: Float32Array) => Array.from(f0).filter((v) => v > 0);
const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[xs.length >> 1]!;

/** Energy of `x` in [lo, hi] Hz over its total, from a DFT of 512-sample blocks (every other bin, enough here). */
function bandShare(x: Float32Array, sr: number, lo: number, hi: number): number {
  const N = 512;
  let inBand = 0;
  let total = 0;
  for (let start = 0; start + N <= x.length; start += N) {
    for (let k = 1; k < N / 2; k += 2) {
      let re = 0;
      let im = 0;
      for (let n = 0; n < N; n++) {
        const w = (2 * Math.PI * k * n) / N;
        re += x[start + n]! * Math.cos(w);
        im -= x[start + n]! * Math.sin(w);
      }
      const e = re * re + im * im;
      const f = (k * sr) / N;
      total += e;
      if (f >= lo && f <= hi) inBand += e;
    }
  }
  return total > 0 ? inBand / total : 0;
}

describe('the pitch tracker (YIN)', () => {
  it('finds a steady pitch within 2%', () => {
    for (const hz of [95, 140, 220, 330]) {
      const f0 = trackPitch(voiced(0.6, () => hz), SR);
      const v = voicedFrames(f0);
      expect(v.length).toBeGreaterThan(40);
      expect(Math.abs(median(v) - hz) / hz).toBeLessThan(0.02);
    }
  });

  it('follows a glide up, frame by frame', () => {
    const f0 = trackPitch(voiced(0.8, (t) => 120 + 150 * t), SR);
    const v = voicedFrames(f0);
    expect(v.length).toBeGreaterThan(50);
    let ups = 0;
    for (let i = 1; i < v.length; i++) if (v[i]! >= v[i - 1]! - 0.5) ups++;
    expect(ups / (v.length - 1)).toBeGreaterThan(0.95);
    expect(v[v.length - 1]! - v[0]!).toBeGreaterThan(80);
  });

  it('does not jump an octave on a voice with a weak fundamental', () => {
    const f0 = trackPitch(voiced(0.6, () => 110, { weakFundamental: true }), SR);
    const v = voicedFrames(f0);
    expect(v.length).toBeGreaterThan(40);
    for (const f of v) expect(Math.abs(f - 110) / 110).toBeLessThan(0.05);
  });

  it('calls noise and silence unvoiced', () => {
    expect(voicedFrames(trackPitch(silence(0.5), SR))).toHaveLength(0);
    const n = voicedFrames(trackPitch(noise(0.5, 0.3), SR));
    expect(n.length).toBeLessThan(5);
  });

  it('works at the usual mic rates (16 / 44.1 / 48 kHz)', () => {
    for (const sr of [16000, 44100, 48000]) {
      const v = voicedFrames(trackPitch(voiced(0.5, () => 180, { sr }), sr));
      expect(Math.abs(median(v) - 180) / 180).toBeLessThan(0.02);
    }
  });

  it('hiss has a high zero-crossing rate, a vowel a low one', () => {
    const z = zeroCrossings(concat(voiced(0.2, () => 150), noise(0.2, 0.2)), SR);
    expect(median(Array.from(z.slice(2, 18)))).toBeLessThan(1500);
    expect(median(Array.from(z.slice(22, 38)))).toBeGreaterThan(5000);
  });

  it('finds the formants of a vowel-like resonance', () => {
    // a buzz through two resonators near 700 Hz and 1800 Hz
    let x = voiced(0.5, () => 130, { amp: 0.4 });
    const a = biquad(Float32Array.from(x), SR, 'bandpass', 700, 6);
    const b = biquad(Float32Array.from(x), SR, 'bandpass', 1800, 6);
    x = Float32Array.from(a, (v, i) => v + 0.6 * b[i]!);
    const f0 = trackPitch(x, SR);
    const { f1, f2 } = trackFormants(x, SR, f0);
    const m1 = median(voicedFrames(f1));
    const m2 = median(voicedFrames(f2));
    expect(Math.abs(m1 - 700)).toBeLessThan(150);
    expect(Math.abs(m2 - 1800)).toBeLessThan(300);
  });
});

describe('your pitch, in the bird\'s range', () => {
  const p = BIRD_DEFAULTS;
  it('the median lands on the centre, deviations are exaggerated, and it stays in range', () => {
    expect(mapPitch(180, 180, p, 1.6)).toBeCloseTo(p.centreHz, 6);
    // 2 semitones up, exaggerated 1.6x = 3.2 semitones up
    expect(mapPitch(180 * Math.pow(2, 2 / 12), 180, p, 1.6)).toBeCloseTo(p.centreHz * Math.pow(2, 3.2 / 12), 3);
    expect(mapPitch(180 / Math.pow(2, 3 / 12), 180, p, 1.6)).toBeLessThan(p.centreHz);
    expect(mapPitch(2000, 100, p, 2)).toBe(p.highHz);
    expect(mapPitch(30, 200, p, 2)).toBe(p.lowHz);
    // a low man's voice and a high woman's voice sing in the same bird register
    expect(mapPitch(100, 100, p, 1.5)).toBe(mapPitch(230, 230, p, 1.5));
  });

  it('the bird range is the lyrebird\'s own (research §5: whistles about 0.8–3 kHz)', () => {
    expect(BIRD_DEFAULTS.lowHz).toBeGreaterThanOrEqual(800);
    expect(BIRD_DEFAULTS.highHz).toBeLessThanOrEqual(3500);
    expect(BIRD_DEFAULTS.centreHz).toBeGreaterThan(1500);
    expect(BIRD_DEFAULTS.centreHz).toBeLessThan(2500);
  });
});

describe('the synthesis parameters', () => {
  it('are clamped to their ranges', () => {
    expect(clampBird()).toEqual(BIRD_DEFAULTS);
    const wild = clampBird({ birdiness: 4, centreHz: 10, trillHz: Number.NaN, lowHz: 1400, highHz: 1500 });
    expect(wild.birdiness).toBe(1);
    expect(wild.centreHz).toBe(BIRD_LIMITS.centreHz[0]);
    expect(wild.trillHz).toBe(BIRD_DEFAULTS.trillHz);
    expect(wild.highHz).toBeGreaterThanOrEqual(wild.lowHz * 1.5);
  });

  it('birdiness: more bird means louder whistles, quieter words, a bigger tune; each step monotonic', () => {
    let prev = birdMix(0);
    for (let b = 0.1; b <= 1.0001; b += 0.1) {
      const m = birdMix(b);
      expect(m.melody).toBeGreaterThan(prev.melody);
      expect(m.voice).toBeLessThan(prev.voice);
      expect(m.formant).toBeLessThan(prev.formant);
      expect(m.expand).toBeGreaterThan(prev.expand);
      prev = m;
    }
    expect(birdMix(1).voice).toBeCloseTo(0, 6);
    expect(birdMix(0).voice).toBeGreaterThan(birdMix(0).melody);
    expect(birdMix(Number.NaN)).toEqual(birdMix(LYRE_BIRDINESS_DEFAULT));
    // the default keeps the words faintly there and the bird on top
    const d = birdMix(LYRE_BIRDINESS_DEFAULT);
    expect(d.voice).toBeGreaterThan(0.1);
    expect(d.melody).toBeGreaterThan(d.voice);
    expect(d.melody).toBeGreaterThan(d.formant * 3);
  });
});

/** "two words": a plosive onset, a long steady vowel, a hiss, then a short falling syllable. */
function phrase(): Float32Array {
  return concat(
    silence(0.12),
    voiced(0.32, () => 200, { amp: 0.35 }),
    silence(0.08),
    noise(0.07, 0.12, 9),
    voiced(0.2, (t) => 240 - 450 * t, { amp: 0.3 }),
    silence(0.15),
  );
}

describe('the plan', () => {
  const track = () => analyseSpeech(phrase(), SR);

  it('an intro whistle, then a whistle per syllable in order, in the bird range, keeping the rhythm', () => {
    const plan = planBirdsong(track(), SR, { ...BIRD_DEFAULTS, repeatChance: 0 }, seededRandom(1));
    const ws = plan.events.filter((e) => e.kind === 'whistle');
    expect(ws[0]).toMatchObject({ role: 'intro', at: 0 });
    const syl = ws.filter((e) => e.kind === 'whistle' && e.role === 'syllable');
    expect(syl.length).toBe(2);
    for (const e of ws) if (e.kind === 'whistle') for (const f of e.hz) expect(f).toBeGreaterThanOrEqual(BIRD_DEFAULTS.lowHz * 0.9);
    // the rhythm: the second syllable (from its hiss) starts about as far after the first as it did in the speech (0.40 s)
    const gap = syl[1]!.at - syl[0]!.at;
    expect(gap).toBeGreaterThan(0.36);
    expect(gap).toBeLessThan(0.55);
    expect(plan.speechAt).toBeGreaterThan(0.15);
    expect(plan.repeated).toBe(false);
  });

  it('a long steady vowel trills; the falling syllable falls', () => {
    const plan = planBirdsong(track(), SR, { ...BIRD_DEFAULTS, repeatChance: 0 }, seededRandom(1));
    const syl = plan.events.filter((e) => e.kind === 'whistle' && e.role === 'syllable');
    expect(syl[0]!.kind === 'whistle' && syl[0]!.trill).toBe(true);
    const fall = syl[1]!;
    if (fall.kind !== 'whistle') throw new Error('whistle');
    expect(fall.trill).toBe(false);
    expect(fall.hz[fall.hz.length - 2]!).toBeLessThan(fall.hz[3]! * 0.85);
  });

  it('a plik on the plosive onset, a tsip on the hiss', () => {
    const plan = planBirdsong(track(), SR, { ...BIRD_DEFAULTS, repeatChance: 0 }, seededRandom(1));
    const pliks = plan.events.filter((e) => e.kind === 'plik');
    const tsips = plan.events.filter((e) => e.kind === 'tsip');
    expect(pliks.length).toBeGreaterThanOrEqual(1);
    for (const p of pliks) if (p.kind === 'plik') expect(p.hz).toBeGreaterThan(1500), expect(p.hz).toBeLessThan(2500);
    expect(tsips.length).toBe(1);
    const syl = plan.events.filter((e) => e.kind === 'whistle' && e.role === 'syllable');
    // the tsip comes just before the second syllable
    expect(tsips[0]!.at).toBeLessThan(syl[1]!.at + 0.05);
    expect(tsips[0]!.at).toBeGreaterThan(syl[0]!.at);
  });

  it('close syllables are joined by a liquid glide', () => {
    const t = analyseSpeech(concat(silence(0.1), voiced(0.2, () => 180), silence(0.06), voiced(0.2, () => 230), silence(0.1)), SR);
    const plan = planBirdsong(t, SR, { ...BIRD_DEFAULTS, repeatChance: 0 }, seededRandom(2));
    const glide = plan.events.find((e) => e.kind === 'whistle' && e.role === 'glide');
    expect(glide).toBeTruthy();
    if (glide?.kind !== 'whistle') return;
    expect(glide.hz[glide.hz.length - 1]!).toBeGreaterThan(glide.hz[0]!);
  });

  it('the mimic\'s repeat: the last syllable again, higher and trilled, with a plik before it', () => {
    const t = track();
    const plan = planBirdsong(t, SR, { ...BIRD_DEFAULTS, repeatChance: 1 }, seededRandom(4));
    expect(plan.repeated).toBe(true);
    const rep = plan.events.find((e) => e.kind === 'whistle' && e.role === 'repeat');
    const last = plan.events.filter((e) => e.kind === 'whistle' && e.role === 'syllable').pop();
    if (rep?.kind !== 'whistle' || last?.kind !== 'whistle') throw new Error('whistles');
    expect(rep.trill).toBe(true);
    expect(rep.at).toBeGreaterThan(last.at);
    expect(rep.hz[Math.floor(rep.hz.length / 2)]!).toBeGreaterThanOrEqual(last.hz[Math.floor(last.hz.length / 2)]! * 0.999);
    expect(plan.events.some((e) => e.kind === 'voice' && e.repeat)).toBe(true);
    expect(plan.duration).toBeGreaterThan(rep.at);
  });

  it('the same seed gives the same plan', () => {
    const t = track();
    expect(planBirdsong(t, SR, BIRD_DEFAULTS, seededRandom(9))).toEqual(planBirdsong(t, SR, BIRD_DEFAULTS, seededRandom(9)));
  });

  it('nothing heard: an empty plan', () => {
    const t: SpeechTrack = analyseSpeech(silence(0.5), SR);
    expect(planBirdsong(t, SR, BIRD_DEFAULTS, seededRandom(1)).events).toEqual([]);
  });
});

describe('the render', () => {
  it('is a bird: most of the energy is in the whistle band, little in the chest', () => {
    const song = renderBirdsong(phrase(), SR, { seed: 1 })!;
    expect(song).toBeTruthy();
    expect(bandShare(song.samples, SR, 700, 4500)).toBeGreaterThan(0.85);
    expect(bandShare(song.samples, SR, 0, 450)).toBeLessThan(0.05);
    // the source speech was mostly low
    expect(bandShare(phrase(), SR, 0, 700)).toBeGreaterThan(0.5);
  }, 20_000);

  it('is deterministic for a seed, in range, and longer than the speech (the intro and the repeat)', () => {
    const a = renderBirdsong(phrase(), SR, { seed: 5, params: { repeatChance: 1 } })!;
    const b = renderBirdsong(phrase(), SR, { seed: 5, params: { repeatChance: 1 } })!;
    expect(a.samples).toEqual(b.samples);
    let peak = 0;
    for (const v of a.samples) peak = Math.max(peak, Math.abs(v));
    expect(peak).toBeLessThanOrEqual(1);
    expect(peak).toBeGreaterThan(0.5);
    expect(a.samples.length / SR).toBeGreaterThan(phrase().length / SR);
  });

  it('the birdier it is, the less of the real voice is in it', () => {
    const x = phrase();
    const t = analyseSpeech(x, SR);
    // how far the song is from the same song with no voice layer (1 = identical)
    const likeWhistles = (b: number) => {
      const p = clampBird({ birdiness: b, repeatChance: 0 });
      const plan = planBirdsong(t, SR, p, seededRandom(1));
      const withVoice = synthesise(plan, t, p, { samples: x, sampleRate: SR }).samples;
      const without = synthesise(plan, t, p, null, SR).samples;
      let xy = 0, xx = 0, yy = 0;
      for (let i = 0; i < Math.min(withVoice.length, without.length); i++) {
        xy += withVoice[i]! * without[i]!;
        xx += withVoice[i]! ** 2;
        yy += without[i]! ** 2;
      }
      return xy / Math.sqrt(xx * yy);
    };
    expect(likeWhistles(0.95)).toBeGreaterThan(0.97);
    expect(likeWhistles(0.95)).toBeGreaterThan(likeWhistles(0.7));
    expect(likeWhistles(0.7)).toBeGreaterThan(likeWhistles(0.3));
    expect(likeWhistles(0.3)).toBeLessThan(0.9);
  });

  it('heard too little: null', () => {
    expect(renderBirdsong(silence(1), SR)).toBeNull();
    expect(renderBirdsong(concat(silence(0.3), voiced(0.05, () => 200), silence(0.3)), SR)).toBeNull();
  });
});

describe('a phrase from its text (no speech audio)', () => {
  it('counts syllables', () => {
    expect(syllableCount('good')).toBe(1);
    expect(syllableCount('morning')).toBe(2);
    expect(syllableCount('cuppa')).toBe(2);
    expect(syllableCount('time')).toBe(1);
    expect(syllableCount('Echo')).toBe(2);
    expect(syllableCount('!!')).toBe(0);
  });

  it('models a falling statement and a rising question, with a hiss where the spelling has one', () => {
    const fall = textTrack('good morning Echo', seededRandom(1));
    const v = voicedFrames(fall.f0);
    expect(v[v.length - 1]!).toBeLessThan(v[0]!);
    expect(Array.from(fall.zcr).some((z) => z > 3000)).toBe(false);
    const q = voicedFrames(textTrack('cuppa?', seededRandom(1)).f0);
    expect(q[q.length - 1]!).toBeGreaterThan(q[0]!);
    expect(Array.from(textTrack('so', seededRandom(1)).zcr).some((z) => z > 3000)).toBe(true);
  });

  it('sings it as whistles with the same planner', () => {
    const song = renderTextBirdsong('hello Echo', 24000, { seed: 2 })!;
    expect(song.plan.events.filter((e) => e.kind === 'whistle' && e.role === 'syllable').length).toBeGreaterThanOrEqual(3);
    expect(song.plan.events.some((e) => e.kind === 'voice')).toBe(false);
    expect(bandShare(song.samples, 24000, 700, 4500)).toBeGreaterThan(0.85);
    expect(renderTextBirdsong('...', 24000)).toBeNull();
  });
});

describe('the WAV codec (the system voice\'s phrase audio)', () => {
  it('round-trips 16-bit PCM', () => {
    const x = Float32Array.from({ length: 500 }, (_, i) => Math.sin(i / 7) * 0.5);
    const d = decodeWav(encodeWav(x, 22050))!;
    expect(d.sampleRate).toBe(22050);
    expect(d.samples.length).toBe(500);
    for (let i = 0; i < 500; i++) expect(Math.abs(d.samples[i]! - x[i]!)).toBeLessThan(1e-4);
  });

  it('reads float 32 stereo (mixed to mono), skips unknown chunks, rejects junk', () => {
    const frames = 10;
    const buf = new Uint8Array(12 + 8 + 4 + 8 + 16 + 8 + frames * 8);
    const v = new DataView(buf.buffer);
    const put = (o: number, s: string) => [...s].forEach((c, i) => (buf[o + i] = c.charCodeAt(0)));
    put(0, 'RIFF');
    v.setUint32(4, buf.length - 8, true);
    put(8, 'WAVE');
    put(12, 'LIST');
    v.setUint32(16, 4, true);
    put(24, 'fmt ');
    v.setUint32(28, 16, true);
    v.setUint16(32, 3, true);
    v.setUint16(34, 2, true);
    v.setUint32(36, 48000, true);
    v.setUint16(46, 32, true);
    put(48, 'data');
    v.setUint32(52, frames * 8, true);
    for (let i = 0; i < frames; i++) {
      v.setFloat32(56 + i * 8, 0.5, true);
      v.setFloat32(60 + i * 8, -0.1, true);
    }
    const d = decodeWav(buf)!;
    expect(d.sampleRate).toBe(48000);
    expect(d.samples.length).toBe(frames);
    expect(d.samples[0]).toBeCloseTo(0.2, 6);
    expect(decodeWav(new Uint8Array(100))).toBeNull();
    expect(decodeWav(new TextEncoder().encode('RIFF....WAVEnot really a wav file at all, sorry'))).toBeNull();
  });
});

describe('the birdiness setting', () => {
  it('defaults to the chosen balance, survives migration, is clamped, and the Den may write it', () => {
    expect(defaultSettings().lyreBirdiness).toBe(LYRE_BIRDINESS_DEFAULT);
    expect(migrate({ version: 9, petId: 'lyrebird' }).lyreBirdiness).toBe(LYRE_BIRDINESS_DEFAULT);
    expect(sanitizeSettings({ lyreBirdiness: 3 }).lyreBirdiness).toBe(1);
    expect(sanitizeSettings({ lyreBirdiness: -1 }).lyreBirdiness).toBe(0);
    expect(sanitizeSettings({ lyreBirdiness: 0.456 }).lyreBirdiness).toBe(0.46);
    expect(sanitizeSettings({ lyreBirdiness: 'very' }).lyreBirdiness).toBe(LYRE_BIRDINESS_DEFAULT);
    expect(pickIpcWritable({ lyreBirdiness: 0.5 })).toEqual({ lyreBirdiness: 0.5 });
  });
});

describe('the phrase voice from main (macOS say)', () => {
  it('passes the words in a file, never on the command line, and cleans up; elsewhere it is null', async () => {
    const calls: { file: string; args: string[] }[] = [];
    vi.doMock('node:child_process', () => ({
      execFile: (file: string, args: string[], _o: unknown, cb: (e: Error | null) => void) => {
        calls.push({ file, args });
        const o = args[args.indexOf('-o') + 1]!;
        void import('node:fs').then((fs) => {
          fs.writeFileSync(o, encodeWav(Float32Array.from({ length: 2205 }, (_, i) => Math.sin(i / 5) * 0.3), 22050));
          cb(null);
        });
      },
    }));
    vi.resetModules();
    const { phraseAudio, clearPhraseAudio } = await import('../src/main/lyre-tts.js');
    clearPhraseAudio();
    const fs = await import('node:fs');
    expect(await phraseAudio('-o /tmp/evil good morning', 'linux')).toBeNull();
    expect(await phraseAudio('   ', 'darwin')).toBeNull();
    const a = await phraseAudio('-o /tmp/evil good morning', 'darwin');
    expect(a?.sampleRate).toBe(22050);
    expect(a?.samples.length).toBe(2205);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.file).toBe('/usr/bin/say');
    expect(calls[0]!.args.join(' ')).not.toContain('evil');
    const txt = calls[0]!.args[calls[0]!.args.indexOf('-f') + 1]!;
    expect(fs.existsSync(txt)).toBe(false);
    // the same phrase again: from the cache, no second `say`
    expect((await phraseAudio('-o /tmp/evil good morning', 'darwin'))?.samples.length).toBe(2205);
    expect(calls).toHaveLength(1);
    vi.doUnmock('node:child_process');
  });
});
