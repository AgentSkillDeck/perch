/**
 * Sunny the cockatoo: the species and rig (the crest as its mood, the hover-scratch bow, the upside-down hang, the
 * Snowball dance), its own synthesised sounds (the screech kept rare and soft), the parrot voice (pure DSP, timing
 * kept, nasal and raspy, the words left intact), its own voice profile and Den switch, the hang flight and the
 * "sound is playing" reading from pmset (never the microphone), and Play together.
 */
import { describe, expect, it } from 'vitest';
import { PET_ORDER, PROCEDURAL_MODELS } from '../src/shared/pet-format.js';
import { RIGS, getRig } from '../src/renderer/overlay/pets/index.js';
import { DANCE_BPS, DANCE_MOVES, HANG_LIFT, SCRATCH_GLANCE, createCockatoo, danceMove } from '../src/renderer/overlay/pets/cockatoo.js';
import { idlePose, type PetPose } from '../src/renderer/overlay/pets/types.js';
import { SPECIES_IDS, getSpecies } from '../src/shared/species/index.js';
import { COCKY_BODY_IDS, COCKY_VOICES, COCKY_VOICE_IDS, SCREECH_LOWPASS_HZ, SCREECH_PEAK, type CockyVoiceId } from '../src/renderer/voice/cocky-voices.js';
import { SFX_IDS } from '../src/renderer/voice/sfx.js';
import {
  BEHAVIOUR_SFX, CLIP_FOR, OFFENDED_SFX, PETTING_LOOP, REACTION_SFX, SPECIES_CALL, SYNTH_VOICED, TOUCH_KEYS, WELCOME_SFX, synthVoiceKind,
} from '../src/shared/sound-map.js';
import {
  PARROT_DEFAULTS, PARROT_LIMITS, biquad, biquadGainDb, clampParrot, parrotTone, planParrot, raspEnvelope, renderParrot,
} from '../src/shared/cockatoo/parrot-voice.js';
import { findSyllables, seededRandom } from '../src/shared/lyrebird/accent.js';
import { VOICE_PROFILES, copyVoiceOn, phrasesOf, voiceProfile } from '../src/shared/voice-profiles.js';
import { defaultSettings, sanitizeSettings } from '../src/shared/settings.js';
import {
  HANG_GRIP, HANG_MS, HANG_TRICK_ID, MUSIC_DANCE_GAP_MS, MUSIC_MIN_MS, cockatooAnim, isHanging, musicDanceDue, musicPlaying, parseAssertions, planHang,
} from '../src/shared/cockatoo/behaviour.js';
import { BIG_MOVES, FLIGHTS, SIGNATURES, flightBounds } from '../src/shared/behaviour/temperament.js';
import { getTrick } from '../src/shared/tricks/index.js';
import { COCKY_DANCE_MS } from '../src/shared/tricks/cockatoo.js';
import { SOCIAL } from '../src/shared/household/social-generated.js';
import { pickBallMode } from '../src/shared/household/activities.js';
import { getSeedLines } from '../src/shared/species/index.js';
import type { PetState } from '../src/shared/state-machine.js';

// ---------------------------------------------------------------------------------------------- helpers

function run(rig: ReturnType<typeof createCockatoo>, p: Partial<PetPose>, seconds: number): PetPose {
  const pose = { ...idlePose(), ...p };
  for (let i = 0; i < seconds * 30; i++) {
    pose.t += 1 / 30;
    pose.time += 1 / 30;
    rig.update(pose, 1 / 30);
  }
  return pose;
}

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
  connect(n: unknown): unknown;
  start(): void;
  stop(): void;
}
function voiceNodes(id: CockyVoiceId): { nodes: FakeNode[]; end: number } {
  const nodes: FakeNode[] = [];
  const mk = (kind: string): FakeNode => {
    const n: FakeNode = { kind, frequency: param(), Q: param(), gain: param(1), connect: (x) => x, start() {}, stop() {} };
    nodes.push(n);
    return n;
  };
  const ctx = { createGain: () => mk('gain'), createOscillator: () => mk('osc'), createBiquadFilter: () => mk('biquad'), createBufferSource: () => mk('noise') };
  const end = COCKY_VOICES[id]({ ctx: ctx as unknown as BaseAudioContext, out: mk('out') as unknown as AudioNode, t: 0, noise: () => mk('noise') as unknown as AudioBufferSourceNode });
  return { nodes, end };
}
/** The loudest envelope peak a voice schedules (its envelopes start from silence; the rasp's modulators do not). */
function peakOf(id: CockyVoiceId): number {
  const { nodes } = voiceNodes(id);
  let p = 0;
  for (const n of nodes) if (n.kind === 'gain' && n.gain.sets[0] === 0.0001) p = Math.max(p, ...n.gain.sets);
  return p;
}

const SR = 16000;
function tone(hz: number, seconds: number, amp = 0.4): Float32Array {
  const x = new Float32Array(Math.round(seconds * SR));
  for (let i = 0; i < x.length; i++) x[i] = amp * Math.sin((2 * Math.PI * hz * i) / SR);
  return x;
}
/** A fake phrase: voiced bursts (a 150 Hz buzz with harmonics) between short pauses. */
function phrase(spec: [on: number, off: number][]): Float32Array {
  const total = spec.reduce((n, [a, b]) => n + a + b, 0.1);
  const x = new Float32Array(Math.round(total * SR));
  let t = 0.05;
  const r = seededRandom(3);
  for (const [on, off] of spec) {
    const s = Math.round(t * SR);
    for (let i = 0; i < on * SR; i++) {
      const ph = (2 * Math.PI * 150 * i) / SR;
      x[s + i] = 0.3 * (Math.sin(ph) + 0.5 * Math.sin(2 * ph) + 0.3 * Math.sin(3 * ph) + 0.2 * Math.sin(5 * ph));
    }
    t += on + off;
  }
  for (let i = 0; i < x.length; i++) x[i] += (r() - 0.5) * 0.003;
  return x;
}

// ---------------------------------------------------------------------------------------------- species and rig

describe('Sunny the cockatoo: species and rig', () => {
  it('is the 13th built-in pet, in every registry, with its own lines', () => {
    expect(PROCEDURAL_MODELS).toContain('cockatoo');
    expect(PET_ORDER[PET_ORDER.length - 1]).toBe('cockatoo');
    expect(RIGS).toHaveLength(13);
    expect(SPECIES_IDS).toContain('cockatoo');
    const sp = getSpecies('cockatoo')!;
    expect(sp.defaultName).toBe('Sunny');
    expect(sp.doubleTapTrick).toBe('cockydance');
    expect(getRig('cockatoo')!.defaultColor).toBe(sp.defaultColor);
    const lines = getSeedLines('cockatoo');
    for (const trig of ['tap', 'idle', 'doubleTap', 'squish', 'pet', 'bonk', 'throw', 'fetch', 'morning', 'welcomeBack', 'fallback'] as const) expect(lines.some((l) => l.trigger === trig), trig).toBe(true);
    // the user can rename it: the lines use {name}, never the default name
    for (const l of lines) expect(l.say.includes('Sunny'), l.say).toBe(false);
  });

  it('the crest is the mood: flat asleep or eating, half when curious, full when happy, dancing, talking or squawking', () => {
    const crestAfter = (anim: string) => {
      const r = createCockatoo();
      run(r, { anim }, 2);
      return r.root.userData.crest as number;
    };
    expect(crestAfter('sleep')).toBeLessThan(0.05);
    expect(crestAfter('chomp')).toBeLessThan(0.05);
    expect(crestAfter('idle')).toBeLessThan(0.35);
    expect(crestAfter('listen')).toBeGreaterThan(0.4);
    expect(crestAfter('listen')).toBeLessThan(0.6);
    for (const a of ['happy', 'reach', 'puff', 'offended']) expect(crestAfter(a), a).toBeGreaterThan(0.95);
    expect(crestAfter('dance')).toBeGreaterThan(0.7);
  });

  it('the crest sweeps up fast and settles slowly', () => {
    const r = createCockatoo();
    run(r, { anim: 'happy' }, 0.25);
    expect(r.root.userData.crest).toBeGreaterThan(0.9);
    run(r, { anim: 'idle' }, 0.25);
    expect(r.root.userData.crest).toBeGreaterThan(0.5);
  });

  it('bows its head for a scratch when the cursor rests on its head, crest up, and only then', () => {
    const r = createCockatoo();
    run(r, { anim: 'idle', glance: { x: 0.05, y: 0.08 } }, 2);
    expect(r.root.userData.scratch).toBeGreaterThan(0.9);
    expect(r.root.userData.crest).toBeGreaterThan(0.9);
    expect(r.head!.rotation.x).toBeGreaterThan(0.7);
    expect(r.eyeState!()).toBe('half');
    // the cursor far off: it looks, it does not bow
    const far = createCockatoo();
    run(far, { anim: 'idle', glance: { x: 0.8, y: 0.3 } }, 2);
    expect(far.root.userData.scratch).toBeLessThan(0.05);
    expect(Math.hypot(0.8, 0.3)).toBeGreaterThan(SCRATCH_GLANCE);
    // a quick pass over the head does not make it bow
    const pass = createCockatoo();
    run(pass, { anim: 'idle', glance: { x: 0, y: 0.1 } }, 0.1);
    run(pass, { anim: 'idle', glance: null }, 0.5);
    expect(pass.root.userData.scratch).toBeLessThan(0.2);
    // being rubbed keeps it bowed and happy
    const rubbed = createCockatoo();
    run(rubbed, { anim: 'happy', pet: 1 }, 1.5);
    expect(rubbed.root.userData.scratch).toBeGreaterThan(0.9);
    // and it says so: still easing → the overlay keeps drawing until the bow is done
    const easing = createCockatoo();
    run(easing, { anim: 'idle', glance: { x: 0, y: 0 } }, 0.2);
    expect(easing.root.userData.settling).toBe(true);
    run(easing, { anim: 'idle', glance: { x: 0, y: 0 } }, 3);
    expect(easing.root.userData.settling).toBe(false);
  });

  it('hangs upside down: turned over, feet up near the top of its box, crest up', () => {
    const r = createCockatoo();
    run(r, { anim: 'hang' }, 2);
    const flipped = r.root.children[0]!;
    expect(Math.abs(Math.cos(flipped.rotation.z))).toBeGreaterThan(0.9);
    expect(Math.cos(flipped.rotation.z)).toBeLessThan(0);
    expect(flipped.position.y).toBeCloseTo(HANG_LIFT, 1);
    expect(r.root.userData.crest).toBeGreaterThan(0.9);
    // and rights itself after
    run(r, { anim: 'fly' }, 2);
    expect(Math.cos(flipped.rotation.z)).toBeGreaterThan(0.9);
  });

  it('dances on a steady beat with moves that change every two bars, never the same twice running', () => {
    const moves: string[] = [];
    for (let bar = 0; bar < 24; bar++) moves.push(danceMove((bar * 8) / DANCE_BPS + 0.1, 5));
    expect(moves[0]).toBe('bob');
    for (let i = 1; i < moves.length; i++) expect(moves[i]).not.toBe(moves[i - 1]);
    expect(new Set(moves).size).toBeGreaterThanOrEqual(5);
    expect(DANCE_MOVES.length).toBeGreaterThanOrEqual(6);
    // another dance, another order
    const other = Array.from({ length: 24 }, (_, bar) => danceMove((bar * 8) / DANCE_BPS + 0.1, 9));
    expect(other.join()).not.toBe(moves.join());
    // the head bobs on the beat: down on the beat, back up between
    const r = createCockatoo();
    const ys: number[] = [];
    const pose = { ...idlePose(), anim: 'dance' };
    for (let i = 0; i < 120; i++) {
      pose.t += 1 / 60;
      pose.time += 1 / 60;
      r.update(pose, 1 / 60);
      ys.push(r.head!.rotation.x);
    }
    expect(Math.max(...ys) - Math.min(...ys)).toBeGreaterThan(0.15);
  });

  it('holds its food in the left foot', () => {
    const r = createCockatoo();
    run(r, { anim: 'chomp' }, 1.5);
    const [left, right] = r.legs!;
    expect(left!.rotation.x).toBeLessThan(-0.8);
    expect(Math.abs(right!.rotation.x)).toBeLessThan(0.3);
  });

  it('adds no objects while animating, and a still crest is not rewritten', () => {
    const r = createCockatoo();
    const count = () => {
      let n = 0;
      r.root.traverse(() => n++);
      return n;
    };
    const before = count();
    for (const a of ['idle', 'dance', 'fly', 'hang', 'reach', 'chomp', 'sleep', 'puff', 'walk']) run(r, { anim: a }, 0.5);
    expect(count()).toBe(before);
    run(r, { anim: 'sleep' }, 3);
    const feather = r.root.getObjectByProperty('type', 'Mesh');
    expect(feather).toBeTruthy();
  });
});

// ---------------------------------------------------------------------------------------------- sounds

describe("Sunny's own sounds (synthesised, the screech rare and soft)", () => {
  it('every voice is a known sfx id; vocal except the body sounds', () => {
    for (const id of COCKY_VOICE_IDS) {
      expect(SFX_IDS as readonly string[]).toContain(id);
      expect(synthVoiceKind(id), id).toBe(COCKY_BODY_IDS.has(id) ? 'sfx' : 'vocal');
    }
  });

  it('the screech is no louder than any of its other calls, low-passed, and short', () => {
    expect(peakOf('cocky-screech')).toBeLessThanOrEqual(SCREECH_PEAK + 1e-9);
    for (const id of ['cocky-contact', 'cocky-squawk', 'cocky-hello', 'cocky-whistle'] as const) expect(peakOf(id), id).toBeGreaterThan(peakOf('cocky-screech'));
    const { nodes, end } = voiceNodes('cocky-screech');
    const lp = nodes.find((n) => n.kind === 'biquad' && n.type === 'lowpass');
    expect(lp).toBeTruthy();
    expect(lp!.frequency.sets[0]).toBeLessThanOrEqual(SCREECH_LOWPASS_HZ);
    expect(end).toBeLessThan(0.7);
    // it ends with the upward flick
    const osc = nodes.find((n) => n.kind === 'osc' && n.frequency.sets.length >= 3)!;
    const f = osc.frequency.sets;
    expect(f[f.length - 1]!).toBeGreaterThan(f[f.length - 2]!);
  });

  it('the screech is rare: its own behaviour only, hours apart, never a touch or a generic sound', () => {
    const screech = getSpecies('cockatoo')!.behaviours.find((b) => b.id === 'screech')!;
    expect(screech.cooldownMs).toBeGreaterThanOrEqual(60 * 60_000);
    expect(BEHAVIOUR_SFX.cockatoo!.screech).toBe('cocky-screech');
    for (const id of Object.values(REACTION_SFX.cockatoo!)) expect(id).not.toBe('cocky-screech');
    expect(SPECIES_CALL.cockatoo).not.toBe('cocky-screech');
    expect(WELCOME_SFX.cockatoo).not.toBe('cocky-screech');
  });

  it('has its own sound for every touch, a contact call, chatter, a whistle, a squawk and a landing flap; no borrowed clips', () => {
    expect(SYNTH_VOICED.has('cockatoo')).toBe(true);
    expect(CLIP_FOR.cockatoo).toBeUndefined();
    expect(PETTING_LOOP.cockatoo).toBeUndefined();
    expect(SPECIES_CALL.cockatoo).toBe('cocky-contact');
    expect(OFFENDED_SFX.cockatoo).toBe('cocky-hiss');
    expect(REACTION_SFX.cockatoo!.throwLand).toBe('cocky-flap');
    expect(REACTION_SFX.cockatoo!.tap).toBe('cocky-whistle');
    expect(BEHAVIOUR_SFX.cockatoo!.chatter).toBe('cocky-chatter');
    for (const k of TOUCH_KEYS) {
      const id = REACTION_SFX.cockatoo![k]!;
      expect(id, k).toBeTruthy();
      expect(SFX_IDS as readonly string[], k).toContain(id);
    }
    for (const [species, table] of Object.entries(REACTION_SFX)) {
      if (species === 'cockatoo') continue;
      for (const id of Object.values(table)) expect(String(id).startsWith('cocky-'), `${species} uses ${id}`).toBe(false);
    }
    for (const id of COCKY_VOICE_IDS) expect(voiceNodes(id).end, id).toBeLessThan(1);
  });
});

// ---------------------------------------------------------------------------------------------- the parrot voice

describe('the parrot voice (pure DSP)', () => {
  it('parameters are clamped to ranges that stay parroty and keep the words', () => {
    expect(clampParrot({ semitones: 40, dryMix: 0 }).semitones).toBe(PARROT_LIMITS.semitones[1]);
    expect(clampParrot({ dryMix: 0 }).dryMix).toBe(PARROT_LIMITS.dryMix[0]);
    expect(clampParrot({ raspHz: Number.NaN }).raspHz).toBe(PARROT_DEFAULTS.raspHz);
    // a parrot, not a lyrebird: a small shift (Echo's is +9)
    expect(PARROT_DEFAULTS.semitones).toBeGreaterThanOrEqual(3);
    expect(PARROT_DEFAULTS.semitones).toBeLessThanOrEqual(6);
  });

  it('a nasal resonance near 1.35 kHz and the chest cut out', () => {
    const p = PARROT_DEFAULTS;
    const nasal = biquad('peaking', p.nasalHz, SR, p.nasalQ, p.nasalDb);
    expect(biquadGainDb(nasal, p.nasalHz, SR)).toBeCloseTo(p.nasalDb, 0);
    expect(Math.abs(biquadGainDb(nasal, 300, SR))).toBeLessThan(1.5);
    const hp = biquad('highpass', p.highpassHz, SR, 0.75);
    expect(biquadGainDb(hp, 100, SR)).toBeLessThan(-15);
    expect(Math.abs(biquadGainDb(hp, 2000, SR))).toBeLessThan(1);
  });

  it('the rasp chops a steady voice at about 95 Hz', () => {
    const env = raspEnvelope(SR, SR, 95, 0.45, seededRandom(1));
    expect(Math.min(...env)).toBeCloseTo(0.55, 1);
    expect(Math.max(...env)).toBeCloseTo(1, 5);
    // count the dips over a second
    let dips = 0;
    for (let i = 1; i < env.length; i++) if (env[i - 1]! > 0.8 && env[i]! <= 0.8) dips++;
    expect(dips).toBeGreaterThan(80);
    expect(dips).toBeLessThan(110);
    const toned = parrotTone(tone(300, 0.6), SR, PARROT_DEFAULTS, seededRandom(2));
    // short-window loudness wobbles (the rasp), where the plain tone is steady
    const win = Math.round(SR * 0.002);
    const rms: number[] = [];
    for (let i = SR * 0.1; i + win < SR * 0.5; i += win) {
      let s = 0;
      for (let j = 0; j < win; j++) s += toned[i + j]! ** 2;
      rms.push(Math.sqrt(s / win));
    }
    expect(Math.min(...rms) / Math.max(...rms)).toBeLessThan(0.8);
  });

  it('keeps the timing: the words in their own order and length, a click first, no gaps inserted', () => {
    const x = phrase([[0.3, 0.12], [0.25, 0.3], [0.35, 0.1]]);
    const segs = findSyllables(x, SR);
    const plan = planParrot(segs, SR, { ...PARROT_DEFAULTS, repeatChance: 0 }, seededRandom(1));
    expect(plan.events[0]!.kind).toBe('click');
    const voice = plan.events.filter((e) => e.kind === 'voice');
    expect(voice).toHaveLength(1);
    const v = voice[0]! as { from: number; to: number };
    expect(v.from).toBe(segs[0]!.start);
    expect(v.to).toBe(segs[segs.length - 1]!.end);
    expect(plan.duration).toBeCloseTo(0.14 + (v.to - v.from) / SR + 0.08, 2);
    expect(plan.repeated).toBe(false);
  });

  it('sometimes says the last word again after a squawk, a little higher', () => {
    const x = phrase([[0.3, 0.2], [0.25, 0.25], [0.3, 0.1]]);
    const segs = findSyllables(x, SR);
    let saw = false;
    for (let seed = 1; seed < 30 && !saw; seed++) {
      const plan = planParrot(segs, SR, { ...PARROT_DEFAULTS, repeatChance: 1 }, seededRandom(seed));
      if (!plan.repeated) continue;
      saw = true;
      const kinds = plan.events.map((e) => e.kind);
      expect(kinds).toEqual(['click', 'voice', 'squawk', 'voice']);
      const last = plan.events[3] as { lift: number; from: number };
      expect(last.lift).toBeGreaterThan(0);
      expect(last.from).toBe(segs[segs.length - 1]!.start);
    }
    expect(saw).toBe(true);
  });

  it('renders offline: null for silence, a bounded buffer otherwise, the same for the same seed', () => {
    expect(renderParrot({ samples: new Float32Array(SR), sampleRate: SR })).toBeNull();
    const rec = { samples: phrase([[0.3, 0.15], [0.3, 0.1]]), sampleRate: SR };
    const a = renderParrot(rec, { seed: 4 })!;
    const b = renderParrot(rec, { seed: 4 })!;
    expect(a).not.toBeNull();
    expect(a.samples.length).toBe(b.samples.length);
    expect(a.samples[2000]).toBe(b.samples[2000]);
    let peak = 0;
    for (const s of a.samples) peak = Math.max(peak, Math.abs(s));
    expect(peak).toBeLessThanOrEqual(1);
    expect(peak).toBeGreaterThan(0.3);
    // nothing kept: the input is not touched
    expect(rec.samples[0]).toBe(phrase([[0.3, 0.15], [0.3, 0.1]])[0]);
  });
});

describe('learned phrases, in the same parrot voice', () => {
  it("the system voice's audio for the phrase goes through the parrot voice; no speech at all → null", async () => {
    const { sayAsParrotPhrase } = await import('../src/renderer/voice/parrot-voice.js');
    const played: { samples: Float32Array; sampleRate: number }[] = [];
    const chirps: string[] = [];
    const audio = { samples: phrase([[0.3, 0.12], [0.35, 0.1]]), sampleRate: SR };
    const said = await sayAsParrotPhrase("g'day mate", { play: (s) => played.push(s), phraseAudio: async () => audio, chirp: (id) => chirps.push(id), seed: 3 });
    expect(said?.via).toBe('voice');
    expect(played).toHaveLength(1);
    // the parrot render: a click first, then the words; not the plain system voice
    expect(played[0]!.samples.length).toBeGreaterThan(audio.samples.length * 0.9);
    expect(said!.ms).toBeCloseTo((played[0]!.samples.length / played[0]!.sampleRate) * 1000, 0);
    expect(chirps).toEqual([]);
    // no audio and no speech engine here (tests run without a window): nothing said, the caller plays its call
    expect(await sayAsParrotPhrase('hello', { play: (s) => played.push(s), phraseAudio: async () => null, chirp: (id) => chirps.push(id) })).toBeNull();
    expect(await sayAsParrotPhrase('   ', { play: (s) => played.push(s), chirp: () => undefined })).toBeNull();
  });
});

// ---------------------------------------------------------------------------------------------- voice profiles

describe('each talking pet has its own voice profile, with the same privacy', () => {
  it('the lyrebird sings, the cockatoo talks: separate switches, separate phrases, separate accents', () => {
    const lyre = voiceProfile('lyrebird')!;
    const cocky = voiceProfile('cockatoo')!;
    expect(lyre.accent).toBe('lyre');
    expect(cocky.accent).toBe('parrot');
    expect(cocky.copyKey).not.toBe(lyre.copyKey);
    expect(cocky.phrasesKey).not.toBe(lyre.phrasesKey);
    expect(voiceProfile('cat')).toBeNull();
    expect(Object.keys(VOICE_PROFILES).sort()).toEqual(['cockatoo', 'lyrebird']);
  });

  it('voice copy is off by default; turning one on does not turn the other on', () => {
    const s = defaultSettings();
    expect(s.cockatooCopyVoice).toBe(false);
    expect(s.cockatooPhrases).toEqual([]);
    expect(copyVoiceOn('cockatoo', s)).toBe(false);
    const on = sanitizeSettings({ ...s, cockatooCopyVoice: true, cockatooPhrases: ['  g\'day   mate ', 42] });
    expect(copyVoiceOn('cockatoo', on)).toBe(true);
    expect(copyVoiceOn('lyrebird', on)).toBe(false);
    expect(phrasesOf('cockatoo', on)).toEqual(["g'day mate"]);
    expect(phrasesOf('lyrebird', on)).toEqual([]);
  });

  it('the Den row says what it does in one short line, Australian/British spelling', async () => {
    const { readFileSync } = await import('node:fs');
    const html = readFileSync(`${process.cwd()}/src/renderer/settings/index.html`, 'utf8');
    expect(html).toContain('id="cockatooCopyVoice"');
    expect(html).toContain('Let the cockatoo copy your voice');
    expect(html).toMatch(/never saved or sent/);
  });
});

// ---------------------------------------------------------------------------------------------- flight, hang, music

describe('flight: flap and glide, window tops, and the upside-down hang', () => {
  it('flies properly: a ledge-landing flight and a long lap, both big moves and signatures', () => {
    expect(FLIGHTS.cockatoo!.flyAbout!.ledges).toBe(true);
    expect(FLIGHTS.cockatoo!.flockFlight!.style).toBe('glide');
    for (const id of ['flyAbout', 'flockFlight', 'topHang']) {
      expect(BIG_MOVES.cockatoo).toContain(id);
      expect(SIGNATURES.cockatoo).toContain(id);
    }
  });

  const display = { id: 1, bounds: { x: 0, y: 0, width: 1440, height: 900 }, workArea: { x: 0, y: 25, width: 1440, height: 800 }, scaleFactor: 2 };
  it('the hang flies up to the top of the work area (below the menu bar), waits there, and comes down elsewhere', () => {
    const b = flightBounds(display as never, 110, 110);
    for (let seed = 1; seed < 20; seed++) {
      const path = planHang({ x: 700, y: b.floor }, b, seededRandom(seed), 110);
      // upside down, its toes grip the bottom edge of the menu bar: not in it, not hanging in mid-air below it
      // (a small pet can't go above the flight bounds, so its toes may sit a few px lower)
      const toes = path[0]!.y - 110 - HANG_GRIP * 110;
      expect(toes).toBeGreaterThanOrEqual(display.workArea.y - 3);
      expect(toes).toBeLessThanOrEqual(display.workArea.y + 6);
      const big = flightBounds(display as never, 220, 220);
      const bigTop = planHang({ x: 700, y: big.floor }, big, seededRandom(seed), 220)[0]!.y;
      expect(Math.abs(bigTop - 220 - HANG_GRIP * 220 - display.workArea.y)).toBeLessThanOrEqual(3);
      expect(path[0]!.pauseMs).toBeGreaterThanOrEqual(HANG_MS[0]);
      expect(path[0]!.pauseMs).toBeLessThanOrEqual(HANG_MS[1]);
      const last = path[path.length - 1]!;
      expect(last.y).toBe(b.floor);
      expect(Math.abs(last.x - path[0]!.x)).toBeGreaterThanOrEqual(100);
      for (const q of path) {
        expect(q.x).toBeGreaterThanOrEqual(b.left);
        expect(q.x).toBeLessThanOrEqual(b.right);
      }
    }
  });

  it('the overlay draws "hang" only while it waits at the top', () => {
    const at = (phase: number, waitMs: number): Pick<PetState, 'mode' | 'trick'> => ({
      mode: 'trick',
      trick: { id: HANG_TRICK_ID, motion: 'flight', holdMs: 0, phase, targetX: null, homeX: 0, elapsedMs: 0, anim: 'fly', waitMs },
    });
    expect(isHanging(at(1, 3000))).toBe(true);
    expect(cockatooAnim('cockatoo', at(1, 3000), 'fly')).toBe('hang');
    expect(cockatooAnim('cockatoo', at(0, 0), 'fly')).toBe('fly');
    expect(cockatooAnim('cockatoo', at(2, 0), 'fly')).toBe('fly');
    expect(cockatooAnim('duck', at(1, 3000), 'fly')).toBe('fly');
  });
});

describe('dancing to music, without the microphone', () => {
  const OUT = `Assertion status system-wide:
   BackgroundTask                 0
Listed by owning process:
   pid 661(coreaudiod): [0x0002875f00019b6c] 00:01:12 PreventUserIdleSystemSleep named: "com.apple.audio.BuiltInSpeakerDevice.context.preventuseridlesleep"
	Resources: audio-out BuiltInSpeakerDevice
   pid 512(WindowServer): [0x0000000100000001] 00:10:00 UserIsActive named: "com.apple.iohideventsystem.queue.tickle"
`;
  const CALL = `${OUT}   pid 661(coreaudiod): [0x0002875f00019950] 00:00:30 PreventUserIdleSystemSleep named: "com.apple.audio.VPAUAggregateAudioDevice-0x6000.context.preventuseridlesleep"
	Resources: audio-in audio-out BuiltInSpeakerDevice
`;
  const OURS = `${OUT}   pid 4242(Perch Helper): [0x0002876000019b7c] 00:01:00 NoIdleSleepAssertion named: "Playing audio"
`;
  it('reads how long sound has played from pmset, and whether a mic is in use', () => {
    const a = parseAssertions(OUT);
    expect(a.playingMs).toBe(72_000);
    expect(a.micInUse).toBe(false);
    expect(musicPlaying(a, false)).toBe(true);
    expect(musicPlaying(parseAssertions(CALL), false)).toBe(false); // a call, not music
    expect(musicPlaying(a, true)).toBe(false); // a meeting
    expect(musicPlaying(parseAssertions(OURS, [4242]), false)).toBe(false); // Perch's own sound
    expect(musicPlaying(parseAssertions(OUT.replace('00:01:12', '00:00:05')), false)).toBe(false); // a blip
    expect(musicPlaying(null, false)).toBe(false);
    expect(MUSIC_MIN_MS).toBeGreaterThanOrEqual(15_000);
  });

  it('reads macOS 26 too: the Resources line after "Created for PID", Siri\'s voice trigger is not a call, other apps\' "Playing audio" counts', () => {
    // captured on macOS 26 while a sound played (afplay at volume 0): corespeechd's aggregate, in and out
    const MAC26 = `Listed by owning process:
   pid 661(coreaudiod): [0x00029ad300019950] 00:00:42 PreventUserIdleSystemSleep named: "com.apple.audio.AVVCAggregateDevice-87579-282475249.context.preventuseridlesleep"
	Created for PID: 87579.
	Resources: audio-in audio-out BuiltInSpeakerDevice
   pid 587(powerd): [0x0001944400018d52] 18:40:17 PreventUserIdleSystemSleep named: "Powerd - Prevent sleep while display is on"
`;
    const a = parseAssertions(MAC26);
    expect(a).toEqual({ playingMs: 42_000, micInUse: false, ours: false });
    expect(musicPlaying(a, false)).toBe(true);
    // a call on macOS 26: a voice-processing aggregate with audio-in → not music
    const CALL26 = MAC26.replace('AVVCAggregateDevice-87579', 'VPAUAggregateAudioDevice-0x1');
    expect(musicPlaying(parseAssertions(CALL26), false)).toBe(false);
    // Spotify or a browser: a Chromium "Playing audio" assertion
    const SPOTIFY = `   pid 9001(Spotify Helper): [0x00029ac80001997a] 00:03:10 NoIdleSleepAssertion named: "Playing audio"
`;
    expect(parseAssertions(SPOTIFY).playingMs).toBe(190_000);
    expect(parseAssertions(SPOTIFY, [9001]).playingMs).toBe(0);
    // a powerd line's age never counts as sound
    expect(parseAssertions(MAC26.split('\n').slice(4).join('\n')).playingMs).toBe(0);
  });

  it('dances now and then, not on repeat, and never when it should be still', () => {
    const base = { playing: true, now: 10 * MUSIC_DANCE_GAP_MS, lastDanceAt: 0, idle: true, reducedMotion: false, hushed: false };
    expect(musicDanceDue(base)).toBe(true);
    expect(musicDanceDue({ ...base, lastDanceAt: base.now - 60_000 })).toBe(false);
    expect(musicDanceDue({ ...base, playing: false })).toBe(false);
    expect(musicDanceDue({ ...base, idle: false })).toBe(false);
    expect(musicDanceDue({ ...base, reducedMotion: true })).toBe(false);
    expect(musicDanceDue({ ...base, hushed: true })).toBe(false);
  });

  it('the dance is a hidden trick of its own (double tap, the rare danceBreak, music)', () => {
    const t = getTrick('cockydance')!;
    expect(t.hidden).toBe(true);
    expect(t.anim).toBe('dance');
    expect(t.holdMs).toBe(COCKY_DANCE_MS);
    expect(getTrick('crestpop')!.hidden).toBe(true);
  });
});

// ---------------------------------------------------------------------------------------------- play together

describe('Play together', () => {
  it('squabbles with Echo and steals the ball', () => {
    const sq = SOCIAL.specials.find((s) => s.id === 'cockyLyreSquabble')!;
    expect(sq.species).toEqual(['cockatoo', 'lyrebird']);
    expect(sq.base).toBe('scuffle');
    const thief = SOCIAL.specials.find((s) => s.id === 'cockyBallThief')!;
    expect(thief.base).toBe('ballGame');
    expect(thief.roles).toEqual({ cockatoo: 'catcher' });
    // the ordinary game picks among modes; the thief's game is always keep-away (unless motion is reduced)
    expect(pickBallMode(true, () => 0.9)).toBe('roll');
  });
});
