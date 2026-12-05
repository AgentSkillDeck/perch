/**
 * Echo the lyrebird (v0.1.9): the bird accent (pure DSP + plan + the Web Audio chain's parameters), the settings, the
 * learned-phrase store, the idle mimicry scheduler, the microphone permission paths, its own synth voice (pitches from
 * research/lyrebird-behaviour.md §5) and the rig's tail.
 */
import * as THREE from 'three';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ACCENT_DEFAULTS, ACCENT_LIMITS, MAX_RECORD_MS, clampAccent, findSyllables, pitchRatio, pitchShiftGranular, planAccent, seededRandom,
  vibratoDelayDepth, voicedMs,
} from '../src/shared/lyrebird/accent.js';
import { PHRASES_MAX, PHRASE_MAX_CHARS, forgetPhrase, pickPhrase, sanitizePhrase, sanitizePhraseList, teachPhrase, teachRefusal } from '../src/shared/lyrebird/phrases.js';
import {
  MIMIC_FIRST_MS, MIMIC_GAP_MS, PERCH_CHIMES, PHRASE_GAP_MS, WILD_BIRDS, mimicDue, mimicMessage, mimicPetClips, nextAt, parseMimicMessage, pickMimic,
} from '../src/shared/lyrebird/mimic.js';
import { COPY_VOICE_HELP, COPY_VOICE_LABEL, micProblemBubble, micProblemDisables, micProblemFor } from '../src/shared/lyrebird/mic.js';
import { enableLyreMic } from '../src/main/lyre-mic.js';
import { defaultSettings, migrate, pickIpcWritable, sanitizeSettings } from '../src/shared/settings.js';
import { parseMenuAction } from '../src/shared/popover.js';
import { MicError, MicRecorder, PHRASE_VOICE, hasMicrophone, lastWord, sayAsBird, wireAccentChain } from '../src/renderer/voice/mimic.js';
import { LYRE_VOICES, LYRE_VOICE_IDS, type LyreVoiceId } from '../src/renderer/voice/lyre-voices.js';
import { SFX_IDS } from '../src/renderer/voice/sfx.js';
import { CLIP_FOR, PETTING_LOOP, REACTION_SFX, SPECIES_CALL, SYNTH_VOICED, TOUCH_KEYS, synthVoiceKind } from '../src/shared/sound-map.js';
import { SPECIES_IDS, getSpecies, getSeedLines } from '../src/shared/species/index.js';
import { PetController } from '../src/main/pet-controller.js';
import { createLyrebird } from '../src/renderer/overlay/pets/lyrebird.js';
import { idlePose } from '../src/renderer/overlay/pets/types.js';
import { getTrick } from '../src/shared/tricks/index.js';
import { BEHAVIOUR_FX, SIGNATURES } from '../src/shared/behaviour/temperament.js';

const SR = 16000;

function sine(hz: number, seconds: number, amp = 0.5, sr = SR): Float32Array {
  const x = new Float32Array(Math.round(seconds * sr));
  for (let i = 0; i < x.length; i++) x[i] = amp * Math.sin((2 * Math.PI * hz * i) / sr);
  return x;
}

/** Frequency from upward zero crossings (good enough for a clean tone). */
function zeroCrossHz(x: Float32Array, sr = SR, from = 0.2, to = 0.8): number {
  const a = Math.floor(x.length * from);
  const b = Math.floor(x.length * to);
  let n = 0;
  for (let i = a + 1; i < b; i++) if (x[i - 1]! < 0 && x[i]! >= 0) n++;
  return n / ((b - a) / sr);
}

/** Bursts of a tone separated by silence: a fake "three words". */
function bursts(spec: [onS: number, offS: number][], hz = 200): Float32Array {
  const total = spec.reduce((n, [a, b]) => n + a + b, 0.1);
  const x = new Float32Array(Math.round(total * SR));
  let t = 0.05;
  for (const [on, off] of spec) {
    const s = Math.round(t * SR);
    const tone = sine(hz, on, 0.4);
    x.set(tone, s);
    t += on + off;
  }
  // a little noise floor
  const r = seededRandom(7);
  for (let i = 0; i < x.length; i++) x[i] += (r() - 0.5) * 0.004;
  return x;
}

describe('the bird accent: time-preserving pitch shift', () => {
  it('keeps the length (the timing) and raises the pitch by the ratio', () => {
    const x = sine(220, 1.0);
    const y = pitchShiftGranular(x, SR, 12, ACCENT_DEFAULTS.grainMs);
    expect(y.length).toBe(x.length);
    expect(zeroCrossHz(y)).toBeGreaterThan(220 * 2 * 0.93);
    expect(zeroCrossHz(y)).toBeLessThan(220 * 2 * 1.07);
    const z = pitchShiftGranular(x, SR, ACCENT_DEFAULTS.semitones, ACCENT_DEFAULTS.grainMs);
    const want = 220 * pitchRatio(ACCENT_DEFAULTS.semitones);
    expect(Math.abs(zeroCrossHz(z) - want) / want).toBeLessThan(0.07);
  });

  it('is not a speed-up: a burst stays where it was', () => {
    const x = bursts([[0.3, 0.4], [0.3, 0.2]]);
    const y = pitchShiftGranular(x, SR, 9, 46);
    const a = findSyllables(x, SR);
    const b = findSyllables(y, SR);
    expect(b.length).toBe(a.length);
    for (let i = 0; i < a.length; i++) expect(Math.abs(b[i]!.start - a[i]!.start) / SR).toBeLessThan(0.04);
  });

  it('parameters are clamped to ranges that still sound like a bird and keep the words', () => {
    expect(clampAccent()).toEqual(ACCENT_DEFAULTS);
    const wild = clampAccent({ semitones: 40, vibratoHz: 0.1, bandHz: 99999, dryMix: -1, chirpChance: 2, grainMs: Number.NaN });
    expect(wild.semitones).toBe(ACCENT_LIMITS.semitones[1]);
    expect(wild.vibratoHz).toBe(ACCENT_LIMITS.vibratoHz[0]);
    expect(wild.bandHz).toBe(ACCENT_LIMITS.bandHz[1]);
    expect(wild.dryMix).toBe(ACCENT_LIMITS.dryMix[0]);
    expect(wild.chirpChance).toBe(1);
    expect(wild.grainMs).toBe(ACCENT_DEFAULTS.grainMs);
    // the defaults: up (not down), a fast warble, a whistly band in the bird range, about 5 s of recording
    expect(ACCENT_DEFAULTS.semitones).toBeGreaterThanOrEqual(7);
    expect(ACCENT_DEFAULTS.vibratoHz).toBeGreaterThanOrEqual(8);
    expect(ACCENT_DEFAULTS.bandHz).toBeGreaterThanOrEqual(1500);
    expect(ACCENT_DEFAULTS.bandHz).toBeLessThanOrEqual(3000);
    expect(MAX_RECORD_MS).toBe(5000);
  });

  it('the warble depth gives the asked-for vibrato', () => {
    const d = vibratoDelayDepth(11, 55);
    // Δf/f = 2π·f·D
    expect(2 * Math.PI * 11 * d).toBeCloseTo(Math.pow(2, 55 / 1200) - 1, 6);
  });
});

describe('the bird accent: syllables and the plan', () => {
  it('finds the voiced runs and ignores the noise floor', () => {
    const x = bursts([[0.25, 0.3], [0.2, 0.3], [0.3, 0.2]]);
    const s = findSyllables(x, SR);
    expect(s.length).toBe(3);
    expect(voicedMs(s, SR)).toBeGreaterThan(650);
    expect(findSyllables(new Float32Array(SR), SR)).toEqual([]);
  });

  it('chops a long voiced run into syllables', () => {
    const x = bursts([[1.6, 0.1]]);
    // an amplitude dip in the middle, like the gap between two syllables of one word
    for (let i = Math.round(0.85 * SR); i < Math.round(0.88 * SR); i++) x[i]! *= 0.2;
    const s = findSyllables(x, SR, 380);
    expect(s.length).toBeGreaterThanOrEqual(4);
    for (const seg of s) expect((seg.end - seg.start) / SR).toBeLessThan(0.45);
  });

  it('lays syllables out in order with chirps between them, a pick-up and a flourish', () => {
    const segs = findSyllables(bursts([[0.25, 0.3], [0.2, 0.3], [0.3, 0.2]]), SR);
    const plan = planAccent(segs, SR, { ...ACCENT_DEFAULTS, chirpChance: 1, repeatChance: 0 }, seededRandom(1));
    const voices = plan.events.filter((e) => e.kind === 'voice');
    expect(voices.length).toBe(3);
    for (let i = 1; i < plan.events.length; i++) expect(plan.events[i]!.at).toBeGreaterThanOrEqual(plan.events[i - 1]!.at);
    expect(plan.events[0]!.kind).toBe('chirp');
    expect(plan.events[plan.events.length - 1]!.kind).toBe('chirp');
    expect(plan.events.filter((e) => e.kind === 'chirp').length).toBeGreaterThanOrEqual(4);
    // the chirps are bird-range whistles
    for (const e of plan.events) if (e.kind === 'chirp') for (const f of [e.f0, e.f1]) expect(f).toBeGreaterThan(1500);
    expect(plan.repeated).toBe(false);
  });

  it('sometimes repeats the last word after a trill, like a mimic', () => {
    const segs = findSyllables(bursts([[0.25, 0.3], [0.2, 0.3], [0.3, 0.2]]), SR);
    const plan = planAccent(segs, SR, { ...ACCENT_DEFAULTS, repeatChance: 1 }, seededRandom(3));
    expect(plan.repeated).toBe(true);
    const rep = plan.events.filter((e) => e.kind === 'voice' && e.repeat);
    expect(rep.length).toBe(1);
    const last = segs[segs.length - 1]!;
    expect(rep[0]).toMatchObject({ from: last.start, to: last.end });
    expect(plan.events.some((e) => e.kind === 'chirp' && e.trill)).toBe(true);
  });

  it('the same seed gives the same plan; a different one may not', () => {
    const segs = findSyllables(bursts([[0.25, 0.3], [0.2, 0.3], [0.3, 0.2]]), SR);
    const a = planAccent(segs, SR, ACCENT_DEFAULTS, seededRandom(42));
    const b = planAccent(segs, SR, ACCENT_DEFAULTS, seededRandom(42));
    expect(a).toEqual(b);
  });
});

// ---------------------------------------------------------------------------
// A fake Web Audio context that records nodes and parameter values
// ---------------------------------------------------------------------------

interface FakeParam {
  value: number;
  sets: number[];
  setValueAtTime(v: number): FakeParam;
  exponentialRampToValueAtTime(v: number): FakeParam;
  linearRampToValueAtTime(v: number): FakeParam;
}
function param(v = 0): FakeParam {
  const p: FakeParam = {
    value: v,
    sets: [],
    setValueAtTime(x) {
      p.sets.push(x);
      return p;
    },
    exponentialRampToValueAtTime(x) {
      p.sets.push(x);
      return p;
    },
    linearRampToValueAtTime(x) {
      p.sets.push(x);
      return p;
    },
  };
  return p;
}
interface FakeNode {
  kind: string;
  type?: string;
  frequency: FakeParam;
  Q: FakeParam;
  gain: FakeParam;
  detune: FakeParam;
  delayTime: FakeParam;
  threshold: FakeParam;
  ratio: FakeParam;
  out: FakeNode[];
  connect(n: FakeNode | FakeParam): FakeNode;
  start(): void;
  stop(): void;
}
function fakeCtx(): { ctx: BaseAudioContext; nodes: FakeNode[] } {
  const nodes: FakeNode[] = [];
  const mk = (kind: string): FakeNode => {
    const n: FakeNode = {
      kind,
      frequency: param(),
      Q: param(),
      gain: param(1),
      detune: param(),
      delayTime: param(),
      threshold: param(),
      ratio: param(),
      out: [],
      connect(x) {
        if ((x as FakeNode).kind) n.out.push(x as FakeNode);
        return (x as FakeNode).kind ? (x as FakeNode) : n;
      },
      start() {},
      stop() {},
    };
    nodes.push(n);
    return n;
  };
  const ctx = {
    createGain: () => mk('gain'),
    createOscillator: () => mk('osc'),
    createBiquadFilter: () => mk('biquad'),
    createDelay: () => mk('delay'),
    createDynamicsCompressor: () => mk('comp'),
    createBufferSource: () => mk('buffer'),
  } as unknown as BaseAudioContext;
  return { ctx, nodes };
}

describe('the accent chain (Web Audio): its parameters reach the nodes', () => {
  it('a whistly band-pass, a high-pass, a peaking lift, a warble LFO on a delay line, a compressor', () => {
    const { ctx, nodes } = fakeCtx();
    const p = clampAccent({ bandHz: 2500, bandQ: 1.5, vibratoHz: 12, vibratoCents: 60 });
    const dest = { kind: 'dest' } as unknown as AudioNode;
    wireAccentChain(ctx, dest, p);
    const biq = nodes.filter((n) => n.kind === 'biquad');
    const band = biq.find((n) => n.type === 'bandpass')!;
    expect(band.frequency.value).toBe(2500);
    expect(band.Q.value).toBe(1.5);
    expect(biq.find((n) => n.type === 'highpass')).toBeTruthy();
    expect(biq.find((n) => n.type === 'peaking')!.gain.value).toBeGreaterThan(0);
    const lfo = nodes.find((n) => n.kind === 'osc')!;
    expect(lfo.frequency.value).toBe(12);
    const depth = lfo.out[0]!;
    expect(depth.gain.value).toBeCloseTo(vibratoDelayDepth(12, 60), 9);
    expect(nodes.some((n) => n.kind === 'delay')).toBe(true);
    expect(nodes.some((n) => n.kind === 'comp')).toBe(true);
  });
});

describe('the settings', () => {
  it('voice copy is off by default and knows no phrases', () => {
    const d = defaultSettings();
    expect(d.lyreCopyVoice).toBe(false);
    expect(d.lyrePhrases).toEqual([]);
    // an older settings file (no lyrebird fields) migrates to the same defaults
    const old = migrate({ version: 10, petId: 'cat' });
    expect(old.lyreCopyVoice).toBe(false);
    expect(old.lyrePhrases).toEqual([]);
  });

  it('sanitises what is stored and accepts both from the Den', () => {
    const s = sanitizeSettings({ lyreCopyVoice: 'yes', lyrePhrases: ['hello', 'HELLO', ' two\nlines ', 7, '', 'x'.repeat(200)] });
    expect(s.lyreCopyVoice).toBe(false);
    expect(s.lyrePhrases[0]).toBe('hello');
    expect(s.lyrePhrases).toContain('two lines');
    expect(s.lyrePhrases.every((p) => p.length <= PHRASE_MAX_CHARS && !/\n/.test(p))).toBe(true);
    expect(s.lyrePhrases.filter((p) => p.toLowerCase() === 'hello')).toHaveLength(1);
    expect(pickIpcWritable({ lyreCopyVoice: true, lyrePhrases: ['hi'] })).toEqual({ lyreCopyVoice: true, lyrePhrases: ['hi'] });
  });

  it('the Den row says what it does in one short line (Australian/British spelling)', () => {
    expect(COPY_VOICE_LABEL).toBe('Let the lyrebird copy your voice');
    expect(COPY_VOICE_HELP).toMatch(/never saved or sent/);
    expect(COPY_VOICE_HELP).not.toMatch(/\bcolor|favorite|recognize/);
    expect(COPY_VOICE_HELP.length).toBeLessThan(140);
  });
});

describe('the phrase store', () => {
  it('one line, single spaces, a sensible length, cut on a word', () => {
    expect(sanitizePhrase('  good\n\tmorning   you ')).toBe('good morning you');
    expect(sanitizePhrase(42)).toBe('');
    const long = sanitizePhrase('word '.repeat(30));
    expect(long.length).toBeLessThanOrEqual(PHRASE_MAX_CHARS);
    expect(long.endsWith(' ')).toBe(false);
    expect(long.endsWith('word')).toBe(true);
  });

  it('teaches, refuses duplicates, empties and a full list, and forgets', () => {
    let list: string[] = [];
    const a = teachPhrase(list, 'Hello there', { kidMode: true });
    expect(a.ok).toBe(true);
    list = a.list;
    expect(teachPhrase(list, 'hello  THERE', { kidMode: true })).toMatchObject({ ok: false, reason: 'duplicate' });
    expect(teachPhrase(list, '   ', { kidMode: true })).toMatchObject({ ok: false, reason: 'empty' });
    for (let i = 0; i < PHRASES_MAX; i++) list = teachPhrase(list, `phrase ${i}`, { kidMode: true }).list;
    expect(list).toHaveLength(PHRASES_MAX);
    expect(teachPhrase(list, 'one more', { kidMode: true })).toMatchObject({ ok: false, reason: 'full' });
    const fewer = forgetPhrase(list, 0);
    expect(fewer).toHaveLength(PHRASES_MAX - 1);
    expect(fewer).not.toContain('Hello there');
    expect(forgetPhrase(list, 99)).toEqual(list);
    expect(forgetPhrase(list, -1)).toEqual(list);
    for (const r of ['empty', 'duplicate', 'full', 'unsafe'] as const) expect(teachRefusal(r).length).toBeGreaterThan(5);
  });

  it('never learns a link, and in kid mode never anything its own lines may not say', () => {
    expect(teachPhrase([], 'visit https://example.com now', { kidMode: false })).toMatchObject({ ok: false, reason: 'unsafe' });
    expect(teachPhrase([], 'you are stupid', { kidMode: true }).ok).toBe(false);
  });

  it('picks a phrase, not the one said last when it knows more', () => {
    expect(pickPhrase([], Math.random)).toBe(null);
    expect(pickPhrase(['a'], Math.random, 'a')).toBe('a');
    for (let i = 0; i < 20; i++) expect(pickPhrase(['a', 'b'], Math.random, 'a')).toBe('b');
  });

  it('the menu actions are validated', () => {
    expect(parseMenuAction({ type: 'lyreTeach', text: '  hi\n there ' })).toEqual({ type: 'lyreTeach', text: 'hi there' });
    expect(parseMenuAction({ type: 'lyreTeach', text: 'x'.repeat(300) })).toMatchObject({ type: 'lyreTeach' });
    expect((parseMenuAction({ type: 'lyreTeach', text: 'x'.repeat(300) }) as { text: string }).text.length).toBe(PHRASE_MAX_CHARS);
    expect(parseMenuAction({ type: 'lyreTeach', text: '   ' })).toBe(null);
    expect(parseMenuAction({ type: 'lyreForget', index: 2 })).toEqual({ type: 'lyreForget', index: 2 });
    expect(parseMenuAction({ type: 'lyreForget', index: PHRASES_MAX })).toBe(null);
    expect(parseMenuAction({ type: 'lyreSay', index: 1.5 })).toBe(null);
    expect(parseMenuAction({ type: 'lyreListen' })).toEqual({ type: 'lyreListen' });
  });
});

describe('the mimicry scheduler', () => {
  it('is rare: 20 to 40 minutes apart, never in the first minutes, phrases rarer still', () => {
    expect(MIMIC_GAP_MS).toEqual([20 * 60_000, 40 * 60_000]);
    expect(MIMIC_FIRST_MS).toBeGreaterThanOrEqual(5 * 60_000);
    expect(PHRASE_GAP_MS[0]).toBeGreaterThan(MIMIC_GAP_MS[1]);
    for (const r of [0, 0.5, 0.999]) {
      const at = nextAt(1000, () => r, MIMIC_GAP_MS);
      expect(at - 1000).toBeGreaterThanOrEqual(MIMIC_GAP_MS[0]);
      expect(at - 1000).toBeLessThanOrEqual(MIMIC_GAP_MS[1]);
    }
  });

  it('waits for its time and for a calm moment with sounds allowed', () => {
    const ok = { soundsAllowed: true, idle: true, hushed: false };
    expect(mimicDue(100, 200, ok)).toBe(false);
    expect(mimicDue(200, 200, ok)).toBe(true);
    expect(mimicDue(300, 200, { ...ok, soundsAllowed: false })).toBe(false);
    expect(mimicDue(300, 200, { ...ok, idle: false })).toBe(false);
    expect(mimicDue(300, 200, { ...ok, hushed: true })).toBe(false);
  });

  it('mostly birds, then other pets in its own pitch, now and then a Perch chime; never an alarm', () => {
    const clips = ['cat/meow2', 'cat/hiss', 'dog/bark1', 'duck/panic_series', 'dragon/squeak_roar1'];
    const r = seededRandom(11);
    const kinds = { bird: 0, pet: 0, perch: 0 };
    let last: string | null = null;
    for (let i = 0; i < 3000; i++) {
      const p = pickMimic(r, clips, last);
      kinds[p.kind]++;
      expect(p.sound).not.toBe(last === p.sound && p.kind !== 'pet' ? '__never__' : '__x__');
      if (p.kind === 'bird') {
        expect(WILD_BIRDS as readonly string[]).toContain(p.sound);
        expect(p.detune).toBe(0);
      } else {
        expect(p.detune).toBeGreaterThanOrEqual(2);
        expect(p.detune).toBeLessThanOrEqual(5);
      }
      if (p.kind === 'perch') expect(PERCH_CHIMES as readonly string[]).toContain(p.sound);
      if (p.kind === 'pet') expect(p.sound).toMatch(/^clip:(cat\/meow2|dog\/bark1)$/);
      last = p.sound;
    }
    expect(kinds.bird).toBeGreaterThan(kinds.pet);
    expect(kinds.pet).toBeGreaterThan(kinds.perch);
    expect(kinds.perch).toBeGreaterThan(0);
    // with no other pet to copy, birds and chimes only
    for (let i = 0; i < 200; i++) expect(pickMimic(r, []).kind).not.toBe('pet');
  });

  it('never the same sound twice in a row when there is a choice', () => {
    const r = seededRandom(5);
    let last: string | null = null;
    for (let i = 0; i < 500; i++) {
      const p = pickMimic(r, ['cat/meow2', 'dog/bark1'], last);
      expect(p.sound).not.toBe(last);
      last = p.sound;
    }
  });

  it('the overlay message round-trips and rejects junk', () => {
    const m = mimicMessage({ sound: 'clip:cat/meow2', detune: 4, kind: 'pet' });
    expect(m).toBe('mimic:4:clip:cat/meow2');
    expect(parseMimicMessage(m)).toEqual({ detune: 4, sound: 'clip:cat/meow2' });
    expect(parseMimicMessage('mimic:99:chime')).toBe(null);
    expect(parseMimicMessage('clip:cat/meow2')).toBe(null);
  });

  it('copies the other species’ calls, the household first, never its own', () => {
    const clips = mimicPetClips(['dog'], SPECIES_IDS, (s) => CLIP_FOR[s]?.[SPECIES_CALL[s] ?? ''] ?? []);
    expect(clips[0]).toMatch(/^dog\//);
    expect(clips.some((c) => c.startsWith('cat/'))).toBe(true);
    expect(clips.some((c) => c.startsWith('lyrebird/'))).toBe(false);
  });
});

describe('the microphone: refused, missing or busy', () => {
  it('maps getUserMedia errors to a problem; a refusal or no mic turns the setting off', () => {
    expect(micProblemFor('NotAllowedError')).toBe('denied');
    expect(micProblemFor('SecurityError')).toBe('denied');
    expect(micProblemFor('NotFoundError')).toBe('no-mic');
    expect(micProblemFor('no-mic')).toBe('no-mic');
    expect(micProblemFor('NotReadableError')).toBe('busy');
    expect(micProblemFor(undefined)).toBe('unavailable');
    expect(micProblemDisables('denied')).toBe(true);
    expect(micProblemDisables('no-mic')).toBe(true);
    expect(micProblemDisables('busy')).toBe(false);
    expect(micProblemBubble('denied', 'darwin')).toMatch(/System Settings › Privacy & Security › Microphone/);
    expect(micProblemBubble('denied', 'win32')).not.toMatch(/System Settings/);
    expect(micProblemBubble('no-mic', 'linux')).toMatch(/switched voice copying off/);
  });

  function flow(platform: string, status: string, answer: boolean | Error) {
    const calls: string[] = [];
    const run = enableLyreMic({
      platform,
      status: () => status,
      ask: () => {
        calls.push('ask');
        return answer instanceof Error ? Promise.reject(answer) : Promise.resolve(answer);
      },
      setOn: () => calls.push('on'),
      problem: (p) => calls.push(`problem:${p}`),
      checkMic: () => calls.push('check'),
    });
    return { run, calls };
  }

  it('macOS: asks only the first time; refused now or before leaves it off with a bubble', async () => {
    let f = flow('darwin', 'not-determined', true);
    expect(await f.run).toBe(true);
    expect(f.calls).toEqual(['ask', 'on', 'check']);
    f = flow('darwin', 'granted', true);
    expect(await f.run).toBe(true);
    expect(f.calls).toEqual(['on', 'check']);
    f = flow('darwin', 'not-determined', false);
    expect(await f.run).toBe(false);
    expect(f.calls).toEqual(['ask', 'problem:denied']);
    f = flow('darwin', 'denied', true);
    expect(await f.run).toBe(false);
    expect(f.calls).toEqual(['problem:denied']);
    f = flow('darwin', 'not-determined', new Error('boom'));
    expect(await f.run).toBe(false);
    expect(f.calls).toEqual(['ask', 'problem:denied']);
  });

  it('Windows and Linux: no app prompt; it turns on and checks there is a microphone', async () => {
    for (const p of ['win32', 'linux']) {
      const f = flow(p, 'denied', false);
      expect(await f.run).toBe(true);
      expect(f.calls).toEqual(['on', 'check']);
    }
  });

  it('the controller says the bubble and turns the setting back off', () => {
    const said: string[] = [];
    const settings = { ...defaultSettings(), lyreCopyVoice: true };
    const pc = Object.create(PetController.prototype) as Record<string, unknown>;
    Object.assign(pc, {
      store: { get: () => settings, update: (p: Record<string, unknown>) => Object.assign(settings, p) },
      say: (m: { text: string }) => said.push(m.text),
    });
    (pc.lyreMicProblem as (p: string) => void)('denied');
    expect(settings.lyreCopyVoice).toBe(false);
    expect(said[0]).toMatch(/microphone/i);
    settings.lyreCopyVoice = true;
    (pc.lyreMicProblem as (p: string) => void)('busy');
    expect(settings.lyreCopyVoice).toBe(true);
  });
});

describe('the controller: idle mimicry and phrases', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-06T12:00:00'));
  });
  afterEach(() => vi.useRealTimers());

  function bird(over: Partial<ReturnType<typeof defaultSettings>> = {}) {
    const sent: [string, unknown][] = [];
    const held: string[] = [];
    const settings = { ...defaultSettings(), ...over };
    const pc = Object.create(PetController.prototype) as Record<string, unknown>;
    Object.assign(pc, {
      store: { get: () => settings },
      pack: { manifest: { type: 'procedural', model: 'lyrebird', id: 'lyrebird' } },
      overlays: { sendToPetDisplay: (_d: number, ch: string, msg: unknown) => sent.push([ch, msg]) },
      hh: null, shy: null, guest: null, demo: false, chatBusy: false, pendingFeed: null, currentReaction: null,
      state: { displayId: 1, mode: 'idle', behaviour: null },
      lastSfxAt: 0, queuedVocal: null,
      lyreMimicAt: Date.now() + 1000, lyrePhraseAt: Date.now() + 1000, lyreLastMimic: null, lyreLastPhrase: null,
      hold: (anim: string) => held.push(anim),
      say: (m: { text: string }) => sent.push(['overlay:say', m]),
    });
    return { pc: pc as Record<string, (...a: unknown[]) => unknown>, sent, held, settings };
  }

  it('copies one sound when due, then waits 20+ minutes', () => {
    const b = bird();
    const tick = () => b.pc.lyreTick!(Date.now(), false);
    tick();
    expect(b.sent).toEqual([]);
    vi.advanceTimersByTime(1500);
    tick();
    expect(b.sent).toHaveLength(1);
    expect(b.sent[0]![0]).toBe('overlay:sfx');
    expect(String(b.sent[0]![1])).toMatch(/^mimic:\d+:/);
    expect(b.held).toContain('reach');
    for (let i = 0; i < 19 * 60; i++) {
      vi.advanceTimersByTime(1000);
      tick();
    }
    expect(b.sent).toHaveLength(1);
  });

  it('stays quiet with sounds off, in Quiet or while paused', () => {
    const off = bird({ sounds: false });
    vi.advanceTimersByTime(2000);
    off.pc.lyreTick!(Date.now(), false);
    const quiet = bird({ dndUntil: Date.now() + 3_600_000 });
    vi.advanceTimersByTime(2000);
    quiet.pc.lyreTick!(Date.now(), false);
    const paused = bird();
    vi.advanceTimersByTime(2000);
    paused.pc.lyreTick!(Date.now(), true);
    expect([...off.sent, ...quiet.sent, ...paused.sent]).toEqual([]);
  });

  it('says a learned phrase in a bubble and through the bird voice', () => {
    const b = bird({ lyrePhrases: ['good morning'] });
    b.pc.sayLearnedPhrase!();
    const lyre = b.sent.find(([ch]) => ch === 'overlay:lyre');
    expect(lyre?.[1]).toEqual({ type: 'say', text: 'good morning' });
    const bubble = b.sent.find(([ch]) => ch === 'overlay:say');
    expect((bubble?.[1] as { text: string }).text).toContain('good morning');
  });

  it('"Copy me" asks the overlay to listen only when voice copy is on', () => {
    const off = bird();
    off.pc.lyreListen!();
    expect(off.sent.some(([ch]) => ch === 'overlay:lyre')).toBe(false);
    expect(off.sent.some(([ch, m]) => ch === 'overlay:say' && /Den/.test((m as { text: string }).text))).toBe(true);
    const on = bird({ lyreCopyVoice: true });
    on.pc.lyreListen!();
    expect(on.sent).toContainEqual(['overlay:lyre', { type: 'listen' }]);
  });
});

/** Run a voice on a fake context and collect every oscillator frequency it schedules. */
function freqsOf(id: LyreVoiceId): { all: number[]; end: number } {
  const { ctx, nodes } = fakeCtx();
  const end = LYRE_VOICES[id]({ ctx, out: { kind: 'out' } as unknown as AudioNode, t: 0, noise: () => (ctx as unknown as { createBufferSource(): AudioBufferSourceNode }).createBufferSource() });
  // the LFOs (vibrato / tremolo, under 100 Hz) are not pitches
  const all = nodes.filter((n) => n.kind === 'osc').flatMap((n) => n.frequency.sets).filter((f) => f >= 100);
  return { all, end };
}

describe("Echo's own voice (synth only, research pitch ranges)", () => {
  it('every voice is a known sfx id, a vocal in the voice lane except the body sounds', () => {
    for (const id of LYRE_VOICE_IDS) {
      expect(SFX_IDS as readonly string[]).toContain(id);
      expect(synthVoiceKind(id)).toBe(id === 'lyre-land' || id === 'lyre-gallop' ? 'sfx' : 'vocal');
    }
  });

  it('plik 1.5-2.5 kHz, territorial whistle 0.8-3 kHz, alarm up into 4.5-5.5 kHz, croak 300-700 Hz', () => {
    const plik = freqsOf('lyre-plik');
    const fundamentals = plik.all.filter((f) => f < 3000);
    expect(Math.min(...fundamentals)).toBeGreaterThanOrEqual(1500);
    expect(Math.max(...fundamentals)).toBeLessThanOrEqual(2500);
    const whistle = freqsOf('lyre-whistle').all;
    expect(Math.min(...whistle)).toBeGreaterThanOrEqual(800);
    expect(Math.max(...whistle)).toBeLessThanOrEqual(3000);
    const shriek = freqsOf('lyre-shriek').all;
    expect(Math.max(...shriek)).toBeGreaterThanOrEqual(4500);
    expect(Math.max(...shriek)).toBeLessThanOrEqual(5500);
    const croak = freqsOf('lyre-croak').all;
    expect(Math.min(...croak)).toBeGreaterThanOrEqual(300);
    expect(Math.max(...croak)).toBeLessThanOrEqual(700);
    const gallop = freqsOf('lyre-gallop').all;
    expect(Math.min(...gallop)).toBeGreaterThanOrEqual(150);
    expect(Math.max(...gallop)).toBeLessThanOrEqual(400);
  });

  it('short sounds stay short; the display song and the copied birds are longer but under 2 s', () => {
    for (const id of ['lyre-plik', 'lyre-cackle', 'lyre-croak', 'lyre-click', 'lyre-shriek', 'lyre-whimper', 'lyre-twang'] as const) expect(freqsOf(id).end, id).toBeLessThanOrEqual(0.6);
    for (const id of LYRE_VOICE_IDS) expect(freqsOf(id).end, id).toBeLessThan(2);
  });

  it('has its own sound for every touch, no borrowed clips, and different from every other pet', () => {
    expect(SYNTH_VOICED.has('lyrebird')).toBe(true);
    expect(CLIP_FOR.lyrebird).toBeUndefined();
    expect(PETTING_LOOP.lyrebird).toBeUndefined();
    expect(SPECIES_CALL.lyrebird).toBe('lyre-whistle');
    for (const k of TOUCH_KEYS) {
      const id = REACTION_SFX.lyrebird![k]!;
      expect(id, k).toBeTruthy();
      expect(SFX_IDS as readonly string[], k).toContain(id);
    }
    for (const [species, table] of Object.entries(REACTION_SFX)) {
      if (species === 'lyrebird') continue;
      for (const id of Object.values(table)) expect(String(id).startsWith('lyre-'), `${species} uses ${id}`).toBe(false);
    }
  });

  it('the display is a hidden trick of its own, in the real dance order (A, C, then D)', () => {
    expect(getSpecies('lyrebird')!.doubleTapTrick).toBe('lyredisplay');
    expect(getTrick('lyredisplay')!.hidden).toBe(true);
    expect(BEHAVIOUR_FX.lyrebird!.tailDisplay!.trick).toBe('lyredance');
    expect(SIGNATURES.lyrebird).toContain('tailDisplay');
    const sounds: [number, string][] = [];
    const ctx = {
      pet: { cx: 0, y: 0, width: 100, height: 100, facing: 1 }, scale: 1, rng: () => 0.5, mouth: { x: 0, y: 0 }, view: { width: 800, height: 600 },
      sound: (id: string) => sounds.push([-1, id]),
      after: (ms: number, fn: () => void) => {
        const before = sounds.length;
        fn();
        for (let i = before; i < sounds.length; i++) sounds[i]![0] = ms;
      },
      spawn: () => undefined,
    };
    getTrick('lyredance')!.run(ctx as never);
    const order = sounds.sort((a, b) => a[0] - b[0]).map(([, id]) => id);
    expect(order[0]).toBe('lyre-arcade');
    expect(order.indexOf('lyre-twang')).toBeGreaterThan(order.indexOf('lyre-arcade'));
    expect(order[order.length - 1]).toBe('lyre-mob');
  });
});

describe('Echo the lyrebird: species and rig', () => {
  it('is a species of its own, with lines for every trigger the others have', () => {
    expect(SPECIES_IDS).toContain('lyrebird');
    expect(SPECIES_IDS.length).toBeGreaterThanOrEqual(12);
    const sp = getSpecies('lyrebird')!;
    expect(sp.defaultName).toBe('Echo');
    expect(getSeedLines('lyrebird').length).toBeGreaterThan(150);
  });

  /** The whole tail (every ribbon), from the live vertices: world space, or the tail's own space (`local`). */
  function tailBox(rig: ReturnType<typeof createLyrebird>, local = false): THREE.Box3 {
    rig.root.updateMatrixWorld(true);
    let tail: THREE.Object3D | null = null;
    rig.root.traverse((o) => {
      if (!tail && o instanceof THREE.Mesh && o.material instanceof THREE.MeshStandardMaterial && o.material.vertexColors) tail = o.parent;
    });
    const box = new THREE.Box3();
    if (!local) return box.setFromObject(tail!, true);
    for (const m of (tail as unknown as THREE.Object3D).children) {
      const g = (m as THREE.Mesh).geometry;
      g.computeBoundingBox();
      box.union(g.boundingBox!);
    }
    return box;
  }

  function run(rig: ReturnType<typeof createLyrebird>, anim: string, seconds: number, from = 0): void {
    for (let t = 0; t < seconds; t += 1 / 30) rig.update({ ...idlePose(), anim, t: from + t, time: 100 + from + t }, 1 / 30);
  }

  it('at rest the lyre tail trails behind, low; in the display it is thrown up over the head', () => {
    const rig = createLyrebird();
    run(rig, 'idle', 2);
    const rest = tailBox(rig);
    const headY = new THREE.Vector3();
    rig.head!.getWorldPosition(headY);
    expect(rest.max.y).toBeLessThan(headY.y);
    run(rig, 'puff', 2.5);
    const shown = tailBox(rig);
    rig.head!.getWorldPosition(headY);
    expect(shown.max.y).toBeGreaterThan(headY.y);
    rig.dispose();
  });

  it('the C-song mohawk narrows the fan; the D-song folds it away', () => {
    const rig = createLyrebird();
    run(rig, 'puff', 3);
    const veil = tailBox(rig, true);
    run(rig, 'puff', 1.6, 3);
    const mohawk = tailBox(rig, true);
    expect(mohawk.max.x - mohawk.min.x).toBeLessThan((veil.max.x - veil.min.x) * 0.5);
    expect(mohawk.max.y).toBeGreaterThan(veil.max.y * 0.9);
    run(rig, 'puff', 2.5, 4.6);
    const folded = tailBox(rig, true);
    expect(folded.max.y).toBeLessThan(veil.max.y * 0.2);
    rig.dispose();
  });

  it('adds no objects while animating, and a still tail is not rewritten', () => {
    const rig = createLyrebird();
    let n = 0;
    rig.root.traverse(() => n++);
    for (const anim of ['walk', 'run', 'puff', 'dance', 'peck', 'reach', 'fly', 'flap', 'groom', 'stretch', 'sleep', 'faint', 'offended', 'melt', 'tumble', 'shrug']) run(rig, anim, 1);
    let m = 0;
    rig.root.traverse(() => m++);
    expect(m).toBe(n);
    run(rig, 'idle', 3);
    let geom: THREE.BufferGeometry | null = null;
    rig.root.traverse((o) => {
      if (!geom && o instanceof THREE.Mesh && o.material instanceof THREE.MeshStandardMaterial && o.material.vertexColors) geom = o.geometry;
    });
    const pos = (geom as unknown as THREE.BufferGeometry).getAttribute('position') as THREE.BufferAttribute;
    const v = pos.version;
    run(rig, 'idle', 0.5, 3);
    expect(pos.version).toBe(v);
    rig.dispose();
  });
});

describe('the recorder (renderer): the mic is open only while it listens', () => {
  let stopped = 0;
  let process: ((e: { inputBuffer: { getChannelData(): Float32Array } }) => void) | null = null;
  let gum: () => Promise<unknown>;
  class FakeCtx {
    sampleRate = 16000;
    destination = {};
    createMediaStreamSource() {
      return { connect: () => undefined };
    }
    createScriptProcessor() {
      const node = {
        connect: (n: unknown) => n,
        disconnect: () => undefined,
        set onaudioprocess(f: typeof process) {
          process = f;
        },
      };
      return node;
    }
    createGain() {
      return { gain: { value: 1 }, connect: (n: unknown) => n };
    }
    close() {
      return Promise.resolve();
    }
  }
  beforeEach(() => {
    stopped = 0;
    process = null;
    gum = () => Promise.resolve({ getTracks: () => [{ stop: () => stopped++ }] });
    vi.stubGlobal('AudioContext', FakeCtx);
    vi.stubGlobal('navigator', {
      mediaDevices: {
        getUserMedia: () => gum(),
        enumerateDevices: () => Promise.resolve([{ kind: 'audioinput' }]),
      },
    });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('keeps what it heard in memory and stops every track on release', async () => {
    const levels: number[] = [];
    const rec = new MicRecorder({ maxMs: 5000, onLevel: (l) => levels.push(l) });
    await rec.start();
    expect(rec.recording).toBe(true);
    process!({ inputBuffer: { getChannelData: () => sine(300, 0.128, 0.3) } });
    const heard = await rec.stop();
    expect(stopped).toBe(1);
    expect(rec.recording).toBe(false);
    expect(heard!.samples.length).toBe(2048);
    expect(heard!.sampleRate).toBe(16000);
    expect(levels[0]).toBeGreaterThan(0.5);
  });

  it('stops by itself at the cap, and says so (the badge goes away, it sings back)', async () => {
    vi.useFakeTimers();
    let auto = 0;
    const rec = new MicRecorder({ maxMs: 1000, onAutoStop: () => auto++ });
    await rec.start();
    // the audio thread stalls: the fallback timer still closes the mic and reports it
    vi.advanceTimersByTime(1500);
    expect(auto).toBe(1);
    expect(stopped).toBe(1);
    expect(rec.recording).toBe(false);
  });

  it('a refused or missing microphone comes back as a problem the bird can explain', async () => {
    gum = () => Promise.reject(Object.assign(new Error('no'), { name: 'NotAllowedError' }));
    const err = await new MicRecorder().start().catch((e: unknown) => e);
    expect(err).toBeInstanceOf(MicError);
    expect(micProblemFor((err as MicError).errorName)).toBe('denied');
    gum = () => Promise.reject(Object.assign(new Error('no'), { name: 'NotFoundError' }));
    const err2 = await new MicRecorder().start().catch((e: unknown) => e);
    expect(micProblemFor((err2 as MicError).errorName)).toBe('no-mic');
    expect(stopped).toBe(0);
  });

  it('knows when there is no microphone at all', async () => {
    expect(await hasMicrophone()).toBe(true);
    vi.stubGlobal('navigator', { mediaDevices: { enumerateDevices: () => Promise.resolve([{ kind: 'audiooutput' }]) } });
    expect(await hasMicrophone()).toBe(false);
    vi.stubGlobal('navigator', {});
    expect(await hasMicrophone()).toBe(false);
  });
});

describe('a learned phrase in the bird voice (Web Speech, no mic)', () => {
  class FakeSynth extends EventTarget {
    voices: { name: string; lang: string; localService: boolean }[] = [];
    spoken: { text: string; pitch: number; rate: number; volume: number }[] = [];
    getVoices() {
      return this.voices;
    }
    cancel() {}
    speak(u: { text: string; pitch: number; rate: number; volume: number; onend?: () => void }) {
      this.spoken.push({ text: u.text, pitch: u.pitch, rate: u.rate, volume: u.volume });
      setTimeout(() => u.onend?.(), 5);
    }
  }
  class FakeUtterance {
    voice: unknown = null;
    lang = '';
    pitch = 1;
    rate = 1;
    volume = 1;
    onboundary: unknown = null;
    onend: (() => void) | null = null;
    onerror: unknown = null;
    constructor(readonly text: string) {}
  }
  let synth: FakeSynth;
  beforeEach(() => {
    synth = new FakeSynth();
    vi.stubGlobal('window', { speechSynthesis: synth });
    vi.stubGlobal('SpeechSynthesisUtterance', FakeUtterance);
  });
  afterEach(() => vi.unstubAllGlobals());

  it('says it high and quick, at the pet volume, with chirps around it, and may repeat the last word', async () => {
    synth.voices = [{ name: 'Karen', lang: 'en-AU', localService: true }];
    const chirps: string[] = [];
    const ok = await sayAsBird('good morning', (id) => chirps.push(id), { random: () => 0.1, volume: 0.4 });
    expect(ok).toBe(true);
    expect(synth.spoken.map((u) => u.text)).toEqual(['good morning', 'morning']);
    for (const u of synth.spoken) expect(u).toMatchObject({ pitch: PHRASE_VOICE.pitch, rate: PHRASE_VOICE.rate, volume: 0.4 });
    expect(chirps[0]).toBe('lyre-plik');
    expect(chirps[chirps.length - 1]).toBe('lyre-plik');
    expect(lastWord("it's tea time!")).toBe('time');
  });

  it('waits for the voices to load (Chromium lists none at first)', async () => {
    const said = sayAsBird('hello', () => undefined, { random: () => 0.9 });
    setTimeout(() => {
      synth.voices = [{ name: 'Karen', lang: 'en-AU', localService: true }];
      synth.dispatchEvent(new Event('voiceschanged'));
    }, 20);
    expect(await said).toBe(true);
    expect(synth.spoken.map((u) => u.text)).toEqual(['hello']);
  });

  it('no speech voices at all: false, so the overlay whistles instead', async () => {
    vi.useFakeTimers();
    const said = sayAsBird('hello', () => undefined);
    await vi.advanceTimersByTimeAsync(1600);
    expect(await said).toBe(false);
    expect(synth.spoken).toEqual([]);
    vi.useRealTimers();
  });
});
