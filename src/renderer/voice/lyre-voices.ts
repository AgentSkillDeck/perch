/**
 * Echo the lyrebird's own voice: synthesised only (no recordings, so no licence to track), built from the lyrebird's
 * non-mimetic calls in research/lyrebird-behaviour.md §5 (HANZAB sonagram readings, roughly ±0.5 kHz):
 *
 *   lyre-whistle  territorial whistle song: slurred notes at 1.5–2.8 kHz, then a fast trill falling 1.3 → 1.0 kHz
 *   lyre-plik     the "plik-plik" double note, 1.5–2.5 kHz, a sharp slightly metallic attack
 *   lyre-cackle   the low-level alarm: hen-like clucks and a cackle (a tap, a startle)
 *   lyre-shriek   the intense alarm: a fast up-sweep 1 → 5.5 kHz into a 4.5–5.5 kHz band; kept quiet in the mix
 *   lyre-croak    a soft croak at 300–700 Hz (picked up, squeezed)
 *   lyre-click    a soft click train, the "content" sound (petting)
 *   lyre-whimper  the soft note after it stops and listens; also the faint
 *   lyre-twang    display C-song: a plucked taut wire with a downward bend and a fast tremolo
 *   lyre-gallop   display C-song: low thuds at 150–400 Hz in a galloping triplet
 *   lyre-arcade   display A-song: rapid pitch-swept "video game" blips
 *   lyre-mob      display D-song: a burst of small-bird alarm chips, like a mobbing flock
 *   lyre-land     landing: quick light footfalls and a feather shake
 *   lyre-song     the short display for a double tap: arcade blips, then a plik-plik
 *   mimic-whipbird  copied: an eastern whipbird's long whistle and whip-crack (nearly every male copies it)
 *   mimic-kookaburra copied: a laughing kookaburra's chuckle rising into a laugh
 *
 * Every voice is a function of (context, output node, start time, noise source) that schedules nodes and returns its
 * end time, so tests can run it on a recording fake context and check the pitches against the research ranges.
 */

export type LyreVoiceId =
  | 'lyre-whistle' | 'lyre-plik' | 'lyre-cackle' | 'lyre-shriek' | 'lyre-croak' | 'lyre-click' | 'lyre-whimper'
  | 'lyre-twang' | 'lyre-gallop' | 'lyre-arcade' | 'lyre-mob' | 'lyre-land' | 'lyre-song'
  | 'mimic-whipbird' | 'mimic-kookaburra';

export const LYRE_VOICE_IDS: readonly LyreVoiceId[] = [
  'lyre-whistle', 'lyre-plik', 'lyre-cackle', 'lyre-shriek', 'lyre-croak', 'lyre-click', 'lyre-whimper',
  'lyre-twang', 'lyre-gallop', 'lyre-arcade', 'lyre-mob', 'lyre-land', 'lyre-song',
  'mimic-whipbird', 'mimic-kookaburra',
];

/** What a voice needs: the context's node factories, the shot's output bus, its start time and a noise source. */
export interface LyreEnv {
  ctx: BaseAudioContext;
  out: AudioNode;
  t: number;
  noise: () => AudioBufferSourceNode;
}

const E = 0.0001;

/** A gain envelope: rise to `peak` in `a`, hold `h`, fall in `r` (exponential). */
function env(ctx: BaseAudioContext, t: number, a: number, h: number, r: number, peak: number): GainNode {
  const g = ctx.createGain();
  g.gain.setValueAtTime(E, t);
  g.gain.exponentialRampToValueAtTime(Math.max(E * 2, peak), t + a);
  g.gain.setValueAtTime(Math.max(E * 2, peak), t + a + h);
  g.gain.exponentialRampToValueAtTime(E, t + a + h + r);
  return g;
}

/** One pitched note: `path` is [time offset, Hz] points (exponential glides between them); optional vibrato. */
function note(
  e: LyreEnv,
  at: number,
  path: readonly (readonly [number, number])[],
  o: { peak: number; type?: OscillatorType; a?: number; r?: number; vibHz?: number; vibDepth?: number; to?: AudioNode },
): number {
  const { ctx } = e;
  const dur = path[path.length - 1]![0];
  const osc = ctx.createOscillator();
  osc.type = o.type ?? 'sine';
  osc.frequency.setValueAtTime(path[0]![1], at);
  for (let i = 1; i < path.length; i++) osc.frequency.exponentialRampToValueAtTime(path[i]![1], at + path[i]![0]);
  const a = o.a ?? 0.008;
  const r = o.r ?? 0.03;
  const g = env(ctx, at, a, Math.max(0, dur - a - r), r, o.peak);
  osc.connect(g).connect(o.to ?? e.out);
  let lfo: OscillatorNode | null = null;
  if (o.vibHz && o.vibDepth) {
    lfo = ctx.createOscillator();
    lfo.frequency.setValueAtTime(o.vibHz, at);
    const lg = ctx.createGain();
    lg.gain.setValueAtTime(path[0]![1] * o.vibDepth, at);
    lfo.connect(lg).connect(osc.frequency);
    lfo.start(at);
    lfo.stop(at + dur + 0.02);
  }
  osc.start(at);
  osc.stop(at + dur + 0.02);
  return at + dur;
}

/** A short filtered noise burst (clicks, footfalls, feather rustle). */
function burst(e: LyreEnv, at: number, o: { f: number; q: number; dur: number; peak: number; type?: BiquadFilterType; f1?: number }): number {
  const { ctx } = e;
  const n = e.noise();
  const bp = ctx.createBiquadFilter();
  bp.type = o.type ?? 'bandpass';
  bp.frequency.setValueAtTime(o.f, at);
  if (o.f1) bp.frequency.exponentialRampToValueAtTime(o.f1, at + o.dur);
  bp.Q.value = o.q;
  const g = env(ctx, at, 0.002, Math.max(0, o.dur * 0.3), o.dur * 0.7, o.peak);
  n.connect(bp).connect(g).connect(e.out);
  n.start(at);
  n.stop(at + o.dur + 0.02);
  return at + o.dur;
}

export const LYRE_VOICES: Record<LyreVoiceId, (e: LyreEnv) => number> = {
  'lyre-whistle'(e) {
    // slurred whistled notes swooping between 1.5 and 2.8 kHz, then a fast trill falling from 1.3 to 1.0 kHz
    const t = e.t;
    note(e, t, [[0, 1600], [0.09, 2600], [0.16, 2200]], { peak: 0.42 });
    note(e, t + 0.19, [[0, 2750], [0.1, 1700]], { peak: 0.4 });
    note(e, t + 0.33, [[0, 1550], [0.08, 2400], [0.15, 2650]], { peak: 0.38 });
    let at = t + 0.52;
    for (let i = 0; i < 9; i++) {
      const f = 1300 - i * 33;
      note(e, at, [[0, f * 1.06], [0.035, f]], { peak: 0.3 - i * 0.012, a: 0.004, r: 0.015 });
      at += 0.048;
    }
    return at + 0.02;
  },
  'lyre-plik'(e) {
    // plik-plik: two short sharp notes near 2 kHz with a metallic overtone, a quarter-second apart
    for (const [dt, f] of [[0, 2050], [0.26, 1950]] as const) {
      note(e, e.t + dt, [[0, f * 1.12], [0.012, f], [0.09, f * 0.94]], { peak: 0.48, a: 0.002, r: 0.06 });
      note(e, e.t + dt, [[0, f * 2.4], [0.05, f * 2.2]], { peak: 0.08, a: 0.002, r: 0.035 });
      burst(e, e.t + dt, { f: 2400, q: 4, dur: 0.012, peak: 0.25 });
    }
    return e.t + 0.36;
  },
  'lyre-cackle'(e) {
    // a hen-like cluck-cluck-cackle: low nasal clucks (square through a lowpass) speeding up, the last one higher
    const { ctx } = e;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 1600;
    lp.Q.value = 2;
    lp.connect(e.out);
    const at = [0, 0.11, 0.2, 0.27, 0.33];
    at.forEach((dt, i) => {
      const f = i === at.length - 1 ? 760 : 520 + i * 25;
      note(e, e.t + dt, [[0, f], [0.03, f * 1.25], [0.06, f * 0.9]], { peak: 0.32, type: 'square', a: 0.003, r: 0.03, to: lp });
    });
    return e.t + 0.42;
  },
  'lyre-shriek'(e) {
    // the intense alarm "whisk!": up-sweep from 1 kHz into a 4.5–5.5 kHz band over a weaker 1–2 kHz part. Quiet.
    note(e, e.t, [[0, 1000], [0.06, 5000], [0.22, 5300], [0.3, 4700]], { peak: 0.14, a: 0.01, r: 0.08, vibHz: 38, vibDepth: 0.03 });
    note(e, e.t, [[0, 1100], [0.06, 1700], [0.3, 1500]], { peak: 0.05, a: 0.01, r: 0.08 });
    return e.t + 0.32;
  },
  'lyre-croak'(e) {
    // a soft croak: a buzzy 300–700 Hz grunt with a little rasp
    const { ctx } = e;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 900;
    lp.connect(e.out);
    note(e, e.t, [[0, 620], [0.08, 420], [0.2, 330]], { peak: 0.4, type: 'sawtooth', a: 0.01, r: 0.06, vibHz: 55, vibDepth: 0.05, to: lp });
    burst(e, e.t, { f: 500, q: 1.5, dur: 0.18, peak: 0.18 });
    return e.t + 0.22;
  },
  'lyre-click'(e) {
    // soft clicks, irregular, like a contented bird working its bill
    for (const [dt, pk] of [[0, 0.5], [0.13, 0.4], [0.22, 0.45], [0.38, 0.35]] as const) {
      burst(e, e.t + dt, { f: 3200 - dt * 2000, q: 3, dur: 0.008, peak: pk });
      note(e, e.t + dt, [[0, 1500], [0.02, 1100]], { peak: pk * 0.18, a: 0.001, r: 0.015 });
    }
    return e.t + 0.42;
  },
  'lyre-whimper'(e) {
    // a soft falling note with a quaver in it
    note(e, e.t, [[0, 1450], [0.12, 1550], [0.45, 900]], { peak: 0.22, a: 0.03, r: 0.15, vibHz: 9, vibDepth: 0.035 });
    return e.t + 0.47;
  },
  'lyre-twang'(e) {
    // a taut wire struck with a hammer: a bright pluck with a downward bend and a fast tremolo
    note(e, e.t, [[0, 1250], [0.05, 900], [0.45, 640]], { peak: 0.36, type: 'triangle', a: 0.002, r: 0.35, vibHz: 28, vibDepth: 0.06 });
    note(e, e.t, [[0, 3700], [0.25, 1900]], { peak: 0.07, a: 0.002, r: 0.2 });
    burst(e, e.t, { f: 4000, q: 2, dur: 0.01, peak: 0.3 });
    return e.t + 0.48;
  },
  'lyre-gallop'(e) {
    // galloping hooves: low thuds at 150–400 Hz in triplets (da-da-dum, da-da-dum)
    const beats = [0, 0.09, 0.2, 0.42, 0.51, 0.62];
    beats.forEach((dt, i) => {
      const accent = i % 3 === 2;
      note(e, e.t + dt, [[0, accent ? 360 : 300], [0.06, 160]], { peak: accent ? 0.55 : 0.4, a: 0.003, r: 0.05 });
      burst(e, e.t + dt, { f: 260, q: 1, dur: 0.04, peak: accent ? 0.3 : 0.2, type: 'lowpass' });
    });
    return e.t + 0.7;
  },
  'lyre-arcade'(e) {
    // A-song: quick "laser" blips sweeping down then up, like an old video game
    let at = e.t;
    const shapes: [number, number][] = [[2900, 1300], [1300, 2700], [2600, 1400], [1500, 3000], [2800, 1200], [1400, 2600]];
    for (const [f0, f1] of shapes) {
      note(e, at, [[0, f0], [0.075, f1]], { peak: 0.3, type: 'square', a: 0.003, r: 0.02 });
      at += 0.095;
    }
    return at;
  },
  'lyre-mob'(e) {
    // D-song: a mobbing flock: many short alarm chips from "several birds" (different pitches), with wing flutters
    let seed = 97;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    for (let i = 0; i < 16; i++) {
      const at = e.t + i * 0.075 + rnd() * 0.03;
      const f = 2600 + rnd() * 2400;
      note(e, at, [[0, f], [0.025, f * (0.8 + rnd() * 0.15)]], { peak: 0.14 + rnd() * 0.1, a: 0.002, r: 0.012 });
    }
    for (let i = 0; i < 4; i++) burst(e, e.t + 0.1 + i * 0.3, { f: 900, q: 0.8, dur: 0.12, peak: 0.12 });
    return e.t + 1.3;
  },
  'lyre-land'(e) {
    // lands running: four quick light footfalls, then a feather shake (a fluttery noise)
    for (const [dt, pk] of [[0, 0.45], [0.08, 0.35], [0.15, 0.3], [0.21, 0.22]] as const) {
      burst(e, e.t + dt, { f: 420, q: 1.2, dur: 0.035, peak: pk });
    }
    const n = e.noise();
    const bp = e.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 1800;
    bp.Q.value = 0.9;
    const g = e.ctx.createGain();
    const at = e.t + 0.32;
    g.gain.setValueAtTime(E, at);
    for (let i = 0; i < 6; i++) {
      g.gain.linearRampToValueAtTime(0.16, at + i * 0.04 + 0.01);
      g.gain.linearRampToValueAtTime(0.03, at + i * 0.04 + 0.035);
    }
    g.gain.linearRampToValueAtTime(E, at + 0.26);
    n.connect(bp).connect(g).connect(e.out);
    n.start(at);
    n.stop(at + 0.28);
    return at + 0.28;
  },
  'lyre-song'(e) {
    // the short display for a double tap: A-song blips, then the plik-plik
    const end = LYRE_VOICES['lyre-arcade']({ ...e });
    return LYRE_VOICES['lyre-plik']({ ...e, t: end + 0.12 });
  },
  'mimic-whipbird'(e) {
    // an eastern whipbird: a long pure whistle (about 1 s), then the whip-crack: a very fast up-sweep, and a reply chip
    note(e, e.t, [[0, 2100], [0.85, 2350]], { peak: 0.3, a: 0.05, r: 0.08 });
    note(e, e.t + 0.9, [[0, 1500], [0.04, 7000]], { peak: 0.4, a: 0.002, r: 0.012 });
    burst(e, e.t + 0.93, { f: 5000, q: 3, dur: 0.02, peak: 0.25 });
    note(e, e.t + 1.08, [[0, 3600], [0.05, 3100]], { peak: 0.2, a: 0.003, r: 0.03 });
    note(e, e.t + 1.17, [[0, 3700], [0.05, 3200]], { peak: 0.18, a: 0.003, r: 0.03 });
    return e.t + 1.24;
  },
  'mimic-kookaburra'(e) {
    // a laughing kookaburra: a low chuckle that rises into a ringing "ha-ha-ha" and falls away
    let at = e.t;
    for (let i = 0; i < 18; i++) {
      const k = i / 17;
      const f = 520 + Math.sin(k * Math.PI) * 900;
      note(e, at, [[0, f * 0.85], [0.03, f], [0.06, f * 0.8]], { peak: 0.16 + 0.18 * Math.sin(k * Math.PI), type: 'sawtooth', a: 0.004, r: 0.03, vibHz: 60, vibDepth: 0.02 });
      at += 0.085 - 0.02 * Math.sin(k * Math.PI);
    }
    return at + 0.04;
  },
};
