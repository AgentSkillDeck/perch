/**
 * Sunny the cockatoo's own voice: synthesised only (no recordings, so nothing to license; CREDITS.md says so), built
 * from the research notes (cockatoo-behaviour.md §6; BirdLife Australia; Fletcher 2000, JASA 108: cockatoo calls are
 * chaotic rather than harmonic, a raucous screech):
 *
 *   cocky-screech  THE screech, but rare (hours apart) and soft: a chaotic, noise-modulated band ~1.2–3.5 kHz with
 *                  the upward flick at the end; low-passed at 3.6 kHz and quieter than its other calls, never piercing
 *   cocky-contact  the flock contact call: a short rising raspy "rraark?"
 *   cocky-chatter  soft chatter: mutters, half-words and tongue clicks
 *   cocky-whistle  the happy two-note whistle, "wheet-whoo"
 *   cocky-squawk   annoyed: a short harsh "kraak", rasped
 *   cocky-flap     landing: two or three soft wing whumps and a feather shake (a body sound)
 *   cocky-grind    contented beak grinding (petted, sleepy): a fine, quiet rasp of clicks
 *   cocky-hello    a parrot "hello!": a raspy two-vowel formant phrase, eh → oh, rising at the end
 *   cocky-hiss     a short warning hiss, crest up
 *   cocky-click    two tongue clicks
 *
 * Every voice is a function of (context, output node, start time, noise source) that schedules nodes and returns its
 * end time, so tests run it on a recording fake context and check the ranges and the loudness (the screech must not
 * be the loudest thing it does).
 */

export type CockyVoiceId =
  | 'cocky-screech' | 'cocky-contact' | 'cocky-chatter' | 'cocky-whistle' | 'cocky-squawk' | 'cocky-flap'
  | 'cocky-grind' | 'cocky-hello' | 'cocky-hiss' | 'cocky-click';

export const COCKY_VOICE_IDS: readonly CockyVoiceId[] = [
  'cocky-screech', 'cocky-contact', 'cocky-chatter', 'cocky-whistle', 'cocky-squawk', 'cocky-flap',
  'cocky-grind', 'cocky-hello', 'cocky-hiss', 'cocky-click',
];

/** The body sounds among them (they may overlap another pet's voice); the rest are vocalisations. */
export const COCKY_BODY_IDS: ReadonlySet<string> = new Set(['cocky-flap', 'cocky-grind', 'cocky-click']);

/** The screech's level: below every other call's peak (tests/cockatoo.test.ts), and low-passed. */
export const SCREECH_PEAK = 0.2;
export const SCREECH_LOWPASS_HZ = 3600;

export interface CockyEnv {
  ctx: BaseAudioContext;
  out: AudioNode;
  t: number;
  noise: () => AudioBufferSourceNode;
}

const E = 0.0001;

function env(ctx: BaseAudioContext, t: number, a: number, h: number, r: number, peak: number): GainNode {
  const g = ctx.createGain();
  g.gain.setValueAtTime(E, t);
  g.gain.exponentialRampToValueAtTime(Math.max(E * 2, peak), t + a);
  g.gain.setValueAtTime(Math.max(E * 2, peak), t + a + h);
  g.gain.exponentialRampToValueAtTime(E, t + a + h + r);
  return g;
}

/**
 * A raspy voiced note: an oscillator gliding along `path`, its pitch roughened by noise (the chaotic part), its
 * amplitude chopped by a fast LFO (the rasp, 70–110 Hz), shaped by a band-pass "formant" and an envelope.
 */
function rasp(
  e: CockyEnv,
  at: number,
  path: readonly (readonly [number, number])[],
  o: { peak: number; band: number; q?: number; amHz?: number; amDepth?: number; chaos?: number; type?: OscillatorType; a?: number; r?: number; band2?: number; to?: AudioNode },
): number {
  const { ctx } = e;
  const dur = path[path.length - 1]![0];
  const osc = ctx.createOscillator();
  osc.type = o.type ?? 'sawtooth';
  osc.frequency.setValueAtTime(path[0]![1], at);
  for (let i = 1; i < path.length; i++) osc.frequency.exponentialRampToValueAtTime(path[i]![1], at + path[i]![0]);
  if (o.chaos) {
    // noise into the frequency: a broadband, unpitched quality (the cockatoo's chaotic syrinx)
    const n = e.noise();
    const ng = ctx.createGain();
    ng.gain.setValueAtTime(path[0]![1] * o.chaos, at);
    n.connect(ng).connect(osc.frequency);
    n.start(at);
    n.stop(at + dur + 0.02);
  }
  const bp = ctx.createBiquadFilter();
  bp.type = 'bandpass';
  bp.frequency.setValueAtTime(o.band, at);
  bp.Q.value = o.q ?? 2;
  const am = ctx.createGain();
  am.gain.setValueAtTime(1 - (o.amDepth ?? 0.4), at);
  const lfo = ctx.createOscillator();
  lfo.type = 'square';
  lfo.frequency.setValueAtTime(o.amHz ?? 90, at);
  const lg = ctx.createGain();
  lg.gain.setValueAtTime(o.amDepth ?? 0.4, at);
  lfo.connect(lg).connect(am.gain);
  lfo.start(at);
  lfo.stop(at + dur + 0.02);
  const a = o.a ?? 0.012;
  const r = o.r ?? 0.05;
  const g = env(ctx, at, a, Math.max(0, dur - a - r), r, o.peak);
  osc.connect(bp).connect(am).connect(g).connect(o.to ?? e.out);
  if (o.band2) {
    // a second formant in parallel (vowels)
    const bp2 = ctx.createBiquadFilter();
    bp2.type = 'bandpass';
    bp2.frequency.setValueAtTime(o.band2, at);
    bp2.Q.value = o.q ?? 2;
    osc.connect(bp2).connect(am);
  }
  osc.start(at);
  osc.stop(at + dur + 0.02);
  return at + dur;
}

function note(e: CockyEnv, at: number, path: readonly (readonly [number, number])[], peak: number, a = 0.01, r = 0.04): number {
  const { ctx } = e;
  const dur = path[path.length - 1]![0];
  const osc = ctx.createOscillator();
  osc.type = 'sine';
  osc.frequency.setValueAtTime(path[0]![1], at);
  for (let i = 1; i < path.length; i++) osc.frequency.exponentialRampToValueAtTime(path[i]![1], at + path[i]![0]);
  const g = env(ctx, at, a, Math.max(0, dur - a - r), r, peak);
  osc.connect(g).connect(e.out);
  osc.start(at);
  osc.stop(at + dur + 0.02);
  return at + dur;
}

function burst(e: CockyEnv, at: number, o: { f: number; q: number; dur: number; peak: number; type?: BiquadFilterType; f1?: number }): number {
  const { ctx } = e;
  const n = e.noise();
  const bp = ctx.createBiquadFilter();
  bp.type = o.type ?? 'bandpass';
  bp.frequency.setValueAtTime(o.f, at);
  if (o.f1) bp.frequency.exponentialRampToValueAtTime(o.f1, at + o.dur);
  bp.Q.value = o.q;
  const g = env(ctx, at, 0.003, Math.max(0, o.dur * 0.3), o.dur * 0.7, o.peak);
  n.connect(bp).connect(g).connect(e.out);
  n.start(at);
  n.stop(at + o.dur + 0.02);
  return at + o.dur;
}

/** A low-pass in front of the output (the screech's soft top). */
function lowpass(e: CockyEnv, at: number, hz: number): AudioNode {
  const lp = e.ctx.createBiquadFilter();
  lp.type = 'lowpass';
  lp.frequency.setValueAtTime(hz, at);
  lp.Q.value = 0.7;
  lp.connect(e.out);
  return lp;
}

export const COCKY_VOICES: Record<CockyVoiceId, (e: CockyEnv) => number> = {
  'cocky-screech'(e) {
    // a chaotic raucous band with the upward flick at the end, low-passed and kept quieter than its other calls
    const t = e.t;
    const lp = lowpass(e, t, SCREECH_LOWPASS_HZ);
    const end = rasp(e, t, [[0, 1500], [0.32, 1350], [0.5, 2100]], { peak: SCREECH_PEAK, band: 2200, q: 1.1, amHz: 75, amDepth: 0.5, chaos: 0.35, a: 0.02, r: 0.08, to: lp });
    burst({ ...e, out: lp }, t, { f: 2400, q: 1.5, dur: 0.48, peak: SCREECH_PEAK * 0.4 });
    return end;
  },
  'cocky-contact'(e) {
    // "rraark?": rising, raspy, short
    return rasp(e, e.t, [[0, 850], [0.22, 1450], [0.3, 1600]], { peak: 0.3, band: 1500, q: 1.6, amHz: 95, amDepth: 0.45, chaos: 0.08 });
  },
  'cocky-chatter'(e) {
    // soft mutters: a run of short vowel-ish syllables at speaking pitch, with tongue clicks between
    let at = e.t;
    const pitches = [560, 640, 520, 700, 600, 480];
    for (let i = 0; i < pitches.length; i++) {
      const f = pitches[i]!;
      rasp(e, at, [[0, f], [0.06, f * (i % 2 ? 0.9 : 1.12)]], { peak: 0.2, band: 1100 + (i % 3) * 350, band2: 2300, q: 3, amHz: 85, amDepth: 0.3, a: 0.008, r: 0.025 });
      at += 0.075;
      if (i % 2 === 1) at = burst(e, at, { f: 3200, q: 4, dur: 0.012, peak: 0.12 }) + 0.03;
    }
    return at;
  },
  'cocky-whistle'(e) {
    // the happy "wheet-whoo"
    const t = e.t;
    note(e, t, [[0, 1600], [0.13, 2300]], 0.33);
    return note(e, t + 0.18, [[0, 2050], [0.18, 1350]], 0.3);
  },
  'cocky-squawk'(e) {
    // annoyed "kraak": harsh, short, falling a touch
    const t = e.t;
    const end = rasp(e, t, [[0, 1150], [0.2, 900]], { peak: 0.3, band: 1600, q: 1.3, amHz: 110, amDepth: 0.55, chaos: 0.18, a: 0.006, r: 0.06 });
    burst(e, t, { f: 2000, q: 1.2, dur: 0.15, peak: 0.08 });
    return end;
  },
  'cocky-flap'(e) {
    // two soft whumps and a quick feather shake
    const t = e.t;
    burst(e, t, { f: 420, q: 0.8, dur: 0.09, peak: 0.34, type: 'lowpass' });
    burst(e, t + 0.11, { f: 380, q: 0.8, dur: 0.1, peak: 0.3, type: 'lowpass' });
    return burst(e, t + 0.26, { f: 3500, q: 0.7, dur: 0.16, peak: 0.08, f1: 2500 });
  },
  'cocky-grind'(e) {
    // contented beak grinding: fine irregular clicks in a soft rasp
    let at = e.t;
    for (let i = 0; i < 11; i++) {
      burst(e, at, { f: 2800 + ((i * 397) % 900), q: 5, dur: 0.018, peak: 0.1 });
      at += 0.035 + ((i * 13) % 5) * 0.006;
    }
    return at + 0.02;
  },
  'cocky-hello'(e) {
    // "hel-lo!": two raspy formant vowels (eh, then oh), the second rising like a question
    const t = e.t;
    rasp(e, t, [[0, 600], [0.13, 640]], { peak: 0.27, band: 560, band2: 1850, q: 4, amHz: 85, amDepth: 0.35, chaos: 0.04, a: 0.01, r: 0.03 });
    burst(e, t + 0.13, { f: 2600, q: 3, dur: 0.02, peak: 0.06 });
    return rasp(e, t + 0.16, [[0, 620], [0.16, 760], [0.24, 820]], { peak: 0.28, band: 520, band2: 950, q: 4, amHz: 85, amDepth: 0.35, chaos: 0.04, a: 0.015, r: 0.06 });
  },
  'cocky-hiss'(e) {
    return burst(e, e.t, { f: 4200, q: 0.8, dur: 0.35, peak: 0.12, type: 'bandpass', f1: 3600 });
  },
  'cocky-click'(e) {
    burst(e, e.t, { f: 2600, q: 6, dur: 0.02, peak: 0.16 });
    return burst(e, e.t + 0.12, { f: 2300, q: 6, dur: 0.02, peak: 0.14 });
  },
};
