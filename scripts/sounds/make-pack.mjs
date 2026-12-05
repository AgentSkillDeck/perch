// Builds the "species sounds 2" pack: new behaviour sounds for every built-in pet.
//
//   node scripts/sounds/make-pack.mjs [--only cat/chatter1,dog/aroo] [--work /tmp/perch-sounds]
//
// Each sound is either
//   synth:   computed sample by sample in scripts/sounds/dsp.mjs (our own work, released CC0 1.0), or
//   derived: re-cut, re-pitched or re-sequenced from a clip already in resources/sounds whose source is CC0 or public
//            domain (never from the ElevenLabs takes), so it inherits that clip's source, author and licence.
// Then mastered like the rest of the pack (research/SOUNDS.md): 90 Hz high-pass, a static gain to the target loudness
// measured on the clip padded with silence, a -1 dBFS limiter, 10 ms fades, Opus 48 kHz mono 64 kbps .ogg and AAC
// 44.1 kHz mono 64 kbps .m4a. Unprompted behaviour sounds sit at -19 LUFS, 3 dB under the touch sounds (-16), so a pet
// minding its own business is never louder than one answering you.
//
// Output: resources/sounds/<group>/<id>.{ogg,m4a} and resources/sounds/species-sounds-2.json (the sidecar: every
// clip's licence, source, author, note, when it plays, measured loudness and peak, and its playback jitter).

import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as D from './dsp.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const SOUNDS = path.join(ROOT, 'resources', 'sounds');
const args = process.argv.slice(2);
const argVal = (k) => {
  const i = args.indexOf(k);
  return i >= 0 ? args[i + 1] : null;
};
const WORK = argVal('--work') ?? '/tmp/perch-sounds-2';
const ONLY = argVal('--only')?.split(',') ?? null;
mkdirSync(WORK, { recursive: true });

const manifest = JSON.parse(readFileSync(path.join(SOUNDS, 'manifest.json'), 'utf8'));
const SYNTH_SRC = {
  source: 'Synthesised for Perch (scripts/sounds/make-pack.mjs, scripts/sounds/dsp.mjs)',
  sourceUrl: 'https://github.com/AgentSkillDeck/perch/blob/main/scripts/sounds/make-pack.mjs',
  author: 'Perch contributors',
  licence: 'CC0 1.0',
};

// ---------------------------------------------------------------------------------------------------------------
// helpers

const ff = (a, opts = {}) => execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...a], { maxBuffer: 1 << 28, ...opts });

/** Decode an existing clip (group/id) to mono float at 48 kHz, optionally re-pitched (rate > 1 is higher and shorter). */
function load(clip, { rate = 1, start = 0, dur = null, filters = [] } = {}) {
  const meta = manifest[clip.split('/')[0]]?.[clip.split('/')[1]];
  if (!meta) throw new Error(`no clip ${clip}`);
  if (/ElevenLabs/i.test(meta.licence)) throw new Error(`${clip} is an ElevenLabs take; derive only from CC0 / PD clips`);
  const file = path.join(SOUNDS, meta.files.find((f) => f.endsWith('.ogg')));
  const af = [`asetrate=${Math.round(48000 * rate)}`, 'aresample=48000', ...filters].join(',');
  const a = ['-ss', String(start), ...(dur ? ['-t', String(dur / rate)] : []), '-i', file, '-af', af, '-ac', '1', '-ar', '48000', '-f', 'wav', '-acodec', 'pcm_f32le', 'pipe:1'];
  const out = D.readWav(ff(a));
  return out.data;
}
const base = (clip) => manifest[clip.split('/')[0]][clip.split('/')[1]];
function derivedFrom(...clips) {
  const metas = clips.map(base);
  const uniq = (k) => [...new Set(metas.map((m) => m[k]))].join(' + ');
  return { source: uniq('source'), sourceUrl: uniq('sourceUrl'), author: uniq('author'), licence: uniq('licence') };
}

/** A little sequence of hits with organic timing. */
function patter({ n, rate, f, q = 1.5, tau = 0.014, body = 0.6, bodyHz = 110, seed, swing = 0.18, accent = 0.25 }) {
  const r = D.rng(seed);
  let out = D.buf(0.05);
  let t = 0.01;
  for (let i = 0; i < n; i++) {
    const g = (1 - accent) + accent * (i % 2 ? 0.6 : 1) * (0.8 + 0.4 * r());
    const h = D.hit({ f: f * (0.85 + 0.3 * r()), q, tau: tau * (0.8 + 0.4 * r()), body, bodyHz: bodyHz * (0.9 + 0.2 * r()), seed: seed * 31 + i, amp: g });
    out = D.mix(out, h, t);
    t += (1 / rate) * (1 + swing * (r() - 0.5));
  }
  return out;
}

/** Chewing: clusters of bright little crunches. */
function crunchy({ dur, rate, f, seed, q = 1.2, tau = 0.006 }) {
  const r = D.rng(seed);
  let out = D.buf(dur);
  for (let t = 0.02; t < dur - 0.05; t += (1 / rate) * (0.7 + 0.6 * r())) {
    const grains = 2 + Math.floor(r() * 4);
    for (let g = 0; g < grains; g++) {
      out = D.mix(out, D.hit({ f: f * (0.7 + 0.6 * r()), q, tau: tau * (0.6 + 0.8 * r()), seed: Math.floor(r() * 1e9), amp: 0.4 + 0.6 * r() }), t + g * 0.006 * r());
    }
  }
  return out;
}

/** A voiced, filtered call: the core of every synthetic vocalisation. */
function call(dur, { f0, bank, amp, seed = 1, vibHz = 0, vibDepth = 0, rolloff = 1.2, breath = 0.04, jitter = 0.004, attack = 0.02, release = 0.08 }) {
  let v = D.voiced(dur, { f0, seed, vibHz, vibDepth, rolloff, breath, jitter, amp: amp ?? 1 });
  v = D.formants(v, bank);
  return D.mulEnv(v, D.env(dur, attack, release));
}

const wet = (x) => D.room(x, 0.1);

// ---------------------------------------------------------------------------------------------------------------
// recipes. `plays` says when the sound plays; `jitter` is the playback variation (± cents of pitch, + up to ms delay).

const BEHAVIOUR_LUFS = -19;
const QUIET_LUFS = -22; // background textures (chewing, digging, rustling): heard, never noticed
const PACK = [];
const add = (key, def) => PACK.push({ key, lufs: BEHAVIOUR_LUFS, loop: false, ...def });

// --- cat (Mochi) -----------------------------------------------------------------------------------------------
for (const [take, seed] of [[1, 11], [2, 12]]) {
  add(`cat/chatter${take}`, {
    plays: 'chatterAtCursor: watching the pointer like a bird through a window, jaw chattering',
    note: 'Rapid "ek-ek-ek" teeth chatter at about 11 per second: short nasal blips over a jaw click',
    jitter: { cents: 80, ms: 60 },
    synth: () => {
      const r = D.rng(seed);
      let out = D.buf(0.1);
      const n = 7 + Math.floor(r() * 3);
      for (let i = 0; i < n; i++) {
        const f = 880 + 160 * r() - i * 12;
        const blip = call(0.055, { f0: [[0, f], [0.055, f * 0.82]], bank: [[1300, 5, 1], [2900, 6, 0.6], [4200, 7, 0.25]], seed: seed * 10 + i, attack: 0.005, release: 0.03 });
        const click = D.hit({ f: 3500, q: 1, tau: 0.003, seed: seed * 7 + i, amp: 0.6 });
        out = D.mix(out, D.mix(blip, click, 0, 1), 0.02 + i * (0.085 + 0.012 * (r() - 0.5)), 0.8 + 0.2 * r() - i * 0.03);
      }
      return wet(out);
    },
  });
}
for (const [take, seed, lo, hi] of [[1, 21, 430, 640], [2, 22, 470, 700]]) {
  add(`cat/trill${take}`, {
    plays: 'a greeting trill when you come back, and the end of a slow blink with a heart',
    note: 'Rolling "mrrrp" rising in pitch: a nasal voiced tone rolled at 27 Hz',
    jitter: { cents: 70, ms: 40 },
    synth: () => {
      const v = call(0.52, { f0: [[0, lo], [0.16, (lo + hi) / 2], [0.4, hi], [0.52, hi * 0.96]], bank: [[650, 4, 1], [1450, 5, 0.7], [3000, 6, 0.3]], seed, rolloff: 1.4, attack: 0.03, release: 0.12 });
      return wet(D.am(v, 27, 0.75, 'pulse'));
    },
  });
}
add('cat/purrlet', {
  plays: 'slowBlink: a few purr breaths while the eyes close',
  note: 'The first second of the Kerzoven purr, faded in and out',
  jitter: { cents: 40, ms: 0 },
  derived: ['cat/purr'],
  synth: () => D.mulEnv(load('cat/purr', { dur: 1.1 }), D.env(1.1, 0.15, 0.35)),
});
add('cat/patter', {
  plays: 'zoomies: paws drumming across the floor at the start of a burst',
  note: 'Ten soft paw thumps at about 9 per second, swung',
  jitter: { cents: 120, ms: 30 },
  synth: () => wet(patter({ n: 10, rate: 9, f: 420, tau: 0.012, body: 0.8, bodyHz: 95, seed: 31 })),
});
add('cat/knead', {
  plays: 'kneading: soft left-right paw pats on a blanket under the purr',
  note: 'Four muffled cloth pats, alternating paws, at 2.5 per second',
  lufs: QUIET_LUFS,
  jitter: { cents: 90, ms: 80 },
  synth: () => D.biquad(patter({ n: 4, rate: 2.5, f: 900, q: 0.8, tau: 0.03, body: 0.3, bodyHz: 140, seed: 41, swing: 0.1 }), { type: 'lp', f: 1800 }),
});

// --- dog (Biscuit, corgi) ----------------------------------------------------------------------------------------
for (const [take, seed] of [[1, 51], [2, 52]]) {
  add(`dog/playpant${take}`, {
    plays: 'playBow and the invitation that follows: the breathy "play pant" laugh (Simonet et al.)',
    note: 'Five forced, breathy "hhah" exhalations at about 4 per second',
    jitter: { cents: 60, ms: 50 },
    synth: () => {
      const r = D.rng(seed);
      let out = D.buf(0.1);
      for (let i = 0; i < 5; i++) {
        let n = D.noise(0.16, { seed: seed * 9 + i, color: 'pink' });
        n = D.formants(n, [[650, 3, 1], [1500, 4, 0.7], [2600, 5, 0.35]]);
        D.mulEnv(n, D.env(0.16, 0.02, 0.1));
        out = D.mix(out, n, 0.02 + i * (0.24 + 0.04 * (r() - 0.5)), 0.7 + 0.3 * r());
      }
      return wet(out);
    },
  });
}
add('dog/aroo', {
  plays: 'a rare little "aroo" howl when the pet has been left alone for a long while, or hears a siren-like alert sound',
  note: 'A short rising-and-falling howl with vibrato, vowel moving from "a" to "oo"',
  jitter: { cents: 90, ms: 0 },
  synth: () => {
    const v = call(1.15, {
      f0: [[0, 360], [0.22, 520], [0.75, 560], [1.15, 440]],
      bank: [[[[0, 700], [0.5, 520], [1.15, 380]], 4, 1], [[[0, 1150], [1.15, 850]], 5, 0.6], [2700, 6, 0.2]],
      seed: 61, vibHz: 5.5, vibDepth: 0.018, rolloff: 1.5, attack: 0.08, release: 0.3,
    });
    return wet(v);
  },
});
add('dog/playgrowl', {
  plays: 'tug and play fights: a play growl, higher and looser than an angry one',
  note: 'The bonebrah dog growl at 1.12x its original pitch, cut to 0.9 s with a wobble',
  jitter: { cents: 70, ms: 0 },
  derived: ['dragon/growl'],
  synth: () => {
    const x = load('dragon/growl', { rate: 0.9, dur: 0.95 });
    return D.mulEnv(D.am(x, 6, 0.35), D.env(D.len(x), 0.03, 0.25));
  },
});
add('dog/boof', {
  plays: 'a muffled "boof" under the breath at a sound outside: watchful, not a full bark',
  note: 'A bark pitched down 0.9x and low-passed at 1.2 kHz',
  jitter: { cents: 80, ms: 0 },
  derived: ['dog/bark2'],
  synth: () => {
    const x = D.biquad(load('dog/bark2', { rate: 0.9 }), { type: 'lp', f: 1200, q: 0.6 });
    return D.mulEnv(x, D.env(D.len(x), 0.005, 0.08));
  },
});
for (const [take, seed] of [[1, 71], [2, 72]]) {
  add(`dog/snort${take}`, {
    plays: 'a play sneeze: a quick snort mid-play that says "this is a game"',
    note: 'A nasal "pfft" snort with a small chest thump',
    jitter: { cents: 100, ms: 30 },
    synth: () => {
      let n = D.noise(0.18, { seed });
      n = D.formants(n, [[2400, 2, 1], [900, 3, 0.6]]);
      D.mulEnv(n, D.env(0.18, 0.004, 0.13, 2));
      return wet(D.mix(n, D.hit({ f: 180, q: 1, tau: 0.02, body: 1, bodyHz: 90, seed: seed + 5, amp: 0.4 }), 0));
    },
  });
}
add('dog/patter', {
  plays: 'zoomies: a corgi scramble, claws and paws on the floor',
  note: 'Twelve quick paw and claw taps at about 11 per second',
  jitter: { cents: 120, ms: 30 },
  synth: () => {
    const paws = patter({ n: 12, rate: 11, f: 380, tau: 0.01, body: 0.7, bodyHz: 105, seed: 81 });
    const claws = patter({ n: 12, rate: 11, f: 4200, q: 3, tau: 0.003, body: 0, seed: 82 });
    return wet(D.mix(paws, claws, 0.004, 0.35));
  },
});

// --- dragon (Pip, fantasy) -------------------------------------------------------------------------------------
add('dragon/crackle', {
  plays: 'emberNap and warmBelly: embers crackling in the belly while dozing or warming up',
  note: 'Sparse crackles over a low ember hiss',
  lufs: QUIET_LUFS,
  jitter: { cents: 150, ms: 120 },
  synth: () => {
    const r = D.rng(91);
    let hiss = D.biquad(D.noise(1.2, { seed: 92, color: 'brown' }), { type: 'lp', f: 900 });
    D.mulEnv(hiss, D.env(1.2, 0.2, 0.4));
    let out = D.gain(hiss, 0.35);
    for (let t = 0.05; t < 1.1; t += 0.02 + r() * 0.09) out = D.mix(out, D.hit({ f: 1800 + r() * 3000, q: 2, tau: 0.002 + r() * 0.004, seed: Math.floor(r() * 1e9), amp: 0.3 + r() * 0.7 }), t);
    return out;
  },
});
add('dragon/clink', {
  plays: 'hoardCount: nudging a coin on the hoard, two bright clinks',
  note: 'Two small metallic pings (inharmonic partials) a beat apart',
  jitter: { cents: 150, ms: 60 },
  synth: () => {
    const ping = (f, seed) => {
      let s = D.buf(0.5);
      for (const [m, g, tau] of [[1, 1, 0.12], [2.76, 0.5, 0.07], [5.4, 0.3, 0.04], [8.93, 0.15, 0.025]]) s = D.mix(s, D.sine(0.5, { f: f * m, amp: (t) => g * Math.exp(-t / tau) }));
      return D.mix(s, D.hit({ f: 6000, q: 1, tau: 0.002, seed, amp: 0.4 }));
    };
    return wet(D.mix(ping(2100, 1), ping(2550, 2), 0.19, 0.7));
  },
});
add('dragon/wingbeat', {
  plays: 'wingStretch: three slow, leathery wing beats while stretching on the spot',
  note: 'Three low "whump"s of air with a leathery flutter',
  jitter: { cents: 100, ms: 40 },
  synth: () => {
    let out = D.buf(0.1);
    for (let i = 0; i < 3; i++) {
      let n = D.noise(0.28, { seed: 100 + i, color: 'pink' });
      n = D.biquad(n, { type: 'lp', f: [[0, 400], [0.12, 1400], [0.28, 300]], q: 0.9 });
      D.am(n, 30, 0.3);
      D.mulEnv(n, D.env(0.28, 0.05, 0.18));
      out = D.mix(out, D.mix(n, D.hit({ f: 140, q: 0.7, tau: 0.04, body: 1, bodyHz: 60, seed: 110 + i, amp: 0.5 }), 0.06), 0.02 + i * 0.34, 1 - i * 0.12);
    }
    return out;
  },
});
add('dragon/krrr', {
  plays: 'a curious rolling "krrrp" when the pointer comes near the hoard, or on waking',
  note: 'A rolling throat trill rising at the end, rolled at 32 Hz',
  jitter: { cents: 90, ms: 40 },
  synth: () => wet(D.am(call(0.6, { f0: [[0, 210], [0.4, 240], [0.6, 330]], bank: [[500, 3, 1], [1250, 4, 0.6], [2600, 5, 0.25]], seed: 121, rolloff: 1.1, breath: 0.1 }), 32, 0.85, 'pulse')),
});
for (const [take, seed] of [[1, 131], [2, 132]]) {
  add(`dragon/hiccup${take}`, {
    plays: 'hiccups: a squeaky "hic" with a tiny smoke puff on each one',
    note: 'A short rising "hic" and a puff of air',
    jitter: { cents: 120, ms: 0 },
    synth: () => {
      const hic = call(0.09, { f0: [[0, 520 + seed % 2 * 60], [0.09, 980]], bank: [[900, 4, 1], [2400, 5, 0.5]], seed, attack: 0.004, release: 0.04 });
      let puff = D.biquad(D.noise(0.22, { seed: seed + 9 }), { type: 'bp', f: 1500, q: 0.8 });
      D.mulEnv(puff, D.env(0.22, 0.01, 0.17, 2));
      return wet(D.mix(hic, puff, 0.07, 0.35));
    },
  });
}
add('dragon/yawn', {
  plays: 'a big smoky yawn before a nap (the wake and tinyYawn moments)',
  note: 'A voiced yawn opening "aaah" to "oom" with a breathy smoke tail',
  jitter: { cents: 60, ms: 0 },
  synth: () => {
    const v = call(1.0, { f0: [[0, 280], [0.3, 420], [0.8, 260], [1.0, 220]], bank: [[[[0, 600], [0.5, 800], [1, 400]], 4, 1], [[[0, 1100], [1, 800]], 5, 0.5], [2500, 6, 0.15]], seed: 141, breath: 0.15, attack: 0.1, release: 0.3 });
    let smoke = D.biquad(D.noise(0.6, { seed: 142, color: 'pink' }), { type: 'bp', f: 1200, q: 0.7 });
    D.mulEnv(smoke, D.env(0.6, 0.05, 0.45));
    return wet(D.mix(v, smoke, 0.75, 0.4));
  },
});

// --- duck (Gerald) ---------------------------------------------------------------------------------------------
add('duck/decrescendo', {
  plays: 'a rare "decrescendo call" across the desk: five quacks, each softer and lower',
  note: 'quack1, quack2, quack3, quack2, quack3 joined, each a little lower and quieter',
  jitter: { cents: 60, ms: 0 },
  derived: ['duck/quack1', 'duck/quack2', 'duck/quack3'],
  synth: () => {
    const seq = [['duck/quack1', 1.0], ['duck/quack2', 0.97], ['duck/quack3', 0.95], ['duck/quack2', 0.92], ['duck/quack3', 0.9]];
    let out = D.buf(0.05);
    let t = 0;
    seq.forEach(([c, rate], i) => {
      const q = load(c, { rate, dur: 0.24 });
      D.mulEnv(q, D.env(D.len(q), 0.004, 0.04));
      out = D.mix(out, q, t, 1 - i * 0.14);
      t += 0.2 + i * 0.015;
    });
    return out;
  },
});
add('duck/dabble', {
  plays: 'dabble: bill sieving the shallows, a bubbly "blblbl"',
  note: 'Fast wet bubble pops and water patter, about 1.2 s',
  lufs: QUIET_LUFS,
  jitter: { cents: 120, ms: 80 },
  synth: () => {
    const r = D.rng(151);
    let out = D.buf(1.2);
    for (let t = 0.03; t < 1.1; t += 0.018 + r() * 0.035) {
      const f = 500 + r() * 900;
      out = D.mix(out, D.sine(0.04, { f: [[0, f], [0.04, f * 1.9]], amp: D.env(0.04, 0.004, 0.03) }), t, 0.3 + 0.5 * r());
      if (r() < 0.4) out = D.mix(out, D.hit({ f: 2500 + r() * 2000, q: 2, tau: 0.004, seed: Math.floor(r() * 1e9), amp: 0.3 }), t);
    }
    return D.mulEnv(out, D.env(1.2, 0.08, 0.25));
  },
});
add('duck/slap', {
  plays: 'waddleRun: flat feet slapping as he hurries',
  note: 'Eight flat-footed slaps at about 7 per second, left-right',
  jitter: { cents: 120, ms: 30 },
  synth: () => wet(patter({ n: 8, rate: 7, f: 950, q: 1.6, tau: 0.016, body: 0.4, bodyHz: 160, seed: 161, accent: 0.35 })),
});
add('duck/rustle', {
  plays: 'wingFlapStretch and preen: a quick feather rouse, the shake that settles every feather',
  note: 'A short fluttering feather shake at 18 Hz',
  jitter: { cents: 100, ms: 30 },
  synth: () => {
    let n = D.biquad(D.noise(0.55, { seed: 171 }), { type: 'bp', f: 3200, q: 0.7 });
    D.am(n, [[0, 22], [0.55, 14]], 0.8);
    return D.mulEnv(n, D.env(0.55, 0.03, 0.25));
  },
});
for (const [take, clip] of [[1, 'duck/quack1'], [2, 'duck/quack3']]) {
  add(`duck/kwek${take}`, {
    plays: 'soft conversational "kwek" while dabbling or as a pointer passes: a quiet, not-alarmed quack',
    note: `${clip.split('/')[1]} cut to 0.22 s, pitched up 1.06x and low-passed`,
    jitter: { cents: 80, ms: 0 },
    derived: [clip],
    synth: () => {
      const q = D.biquad(load(clip, { rate: 1.06, dur: 0.22 }), { type: 'lp', f: 2600 });
      return D.mulEnv(q, D.env(D.len(q), 0.004, 0.06));
    },
  });
}

// --- penguin (Pascal) ------------------------------------------------------------------------------------------
add('penguin/ecstatic', {
  plays: 'ecstaticDisplay: head up, flippers out, a braying "ecstatic display" call (African penguin style)',
  note: 'squawk1, squawk2, squawk1 joined as a rising bray series, then a long last bray',
  jitter: { cents: 50, ms: 0 },
  derived: ['penguin/squawk1', 'penguin/squawk2'],
  synth: () => {
    let out = D.buf(0.05);
    let t = 0;
    for (const [c, rate, dur, g] of [['penguin/squawk1', 0.96, 0.3, 0.7], ['penguin/squawk2', 1.0, 0.3, 0.8], ['penguin/squawk1', 1.04, 0.3, 0.9], ['penguin/squawk2', 1.02, 0.6, 1]]) {
      const s = load(c, { rate, dur });
      D.mulEnv(s, D.env(D.len(s), 0.01, 0.08));
      out = D.mix(out, s, t, g);
      t += dur * 0.85;
    }
    return out;
  },
});
add('penguin/slide', {
  plays: 'bellySlide (tobogganing): a long swish across the ice with tiny flipper pushes',
  note: 'A falling, filtered swish with three soft pushes',
  lufs: QUIET_LUFS,
  jitter: { cents: 100, ms: 0 },
  synth: () => {
    let n = D.biquad(D.noise(1.3, { seed: 181, color: 'pink' }), { type: 'bp', f: [[0, 2600], [1.3, 1100]], q: 1.1 });
    D.mulEnv(n, D.env(1.3, 0.15, 0.5));
    for (const t of [0.1, 0.5, 0.9]) n = D.mix(n, D.hit({ f: 700, q: 1, tau: 0.02, seed: 182 + t * 10, amp: 0.5 }), t);
    return n;
  },
});
add('penguin/shake', {
  plays: 'featherShake: the full-body shake that settles the feathers after a preen',
  note: 'A dense feather rattle at 24 Hz with a flipper slap at the end',
  jitter: { cents: 100, ms: 20 },
  synth: () => {
    let n = D.biquad(D.noise(0.45, { seed: 191 }), { type: 'bp', f: 3800, q: 0.9 });
    D.am(n, 24, 0.85);
    D.mulEnv(n, D.env(0.45, 0.02, 0.2));
    return wet(D.mix(n, D.hit({ f: 1200, q: 1.3, tau: 0.015, body: 0.3, seed: 192, amp: 0.8 }), 0.42));
  },
});
add('penguin/haw', {
  plays: 'a short "haw" contact call when the pet looks for you after you have been away',
  note: 'squawk2 cut to 0.34 s and pitched up 1.1x',
  jitter: { cents: 70, ms: 0 },
  derived: ['penguin/squawk2'],
  synth: () => {
    const s = load('penguin/squawk2', { rate: 1.1, dur: 0.34 });
    return D.mulEnv(s, D.env(D.len(s), 0.01, 0.1));
  },
});
add('penguin/pitpat', {
  plays: 'a hurried waddle: small flat feet pattering',
  note: 'Six soft flat-foot pats at 5 per second',
  jitter: { cents: 120, ms: 30 },
  synth: () => wet(patter({ n: 6, rate: 5, f: 800, q: 1.4, tau: 0.018, body: 0.5, bodyHz: 150, seed: 201 })),
});

// --- frog (Pond) -----------------------------------------------------------------------------------------------
for (const [take, seed, f] of [[1, 211, 118], [2, 212, 104]]) {
  add(`frog/pouch${take}`, {
    plays: 'pouchCroak: the throat pouch balloons and a pulsed croak resonates out of it',
    note: 'A buzzy pulsed croak (22 pulses a second) through a low throat resonance, swelling with the pouch',
    jitter: { cents: 80, ms: 0 },
    synth: () => {
      const v = call(0.62, { f0: [[0, f], [0.62, f * 0.9]], bank: [[380, 3, 1], [1050, 4, 0.5], [2200, 5, 0.15]], seed, rolloff: 0.8, breath: 0.03, attack: 0.08, release: 0.12 });
      D.am(v, 22, 0.9, 'pulse');
      return wet(D.mulEnv(v, (t) => 0.5 + 0.5 * Math.sin(Math.PI * Math.min(1, t / 0.62))));
    },
  });
}
add('frog/tongue', {
  plays: 'tongueSnap: a "thwip" out and a wet pop as the tongue comes back',
  note: 'A fast falling whistle and a wet pop',
  jitter: { cents: 140, ms: 0 },
  synth: () => {
    const thwip = D.sine(0.06, { f: [[0, 2600], [0.06, 500]], amp: D.env(0.06, 0.003, 0.03) });
    const pop = D.sine(0.05, { f: [[0, 300], [0.05, 900]], amp: D.env(0.05, 0.002, 0.03) });
    return wet(D.mix(D.mix(thwip, pop, 0.09, 0.9), D.hit({ f: 1500, q: 1, tau: 0.004, seed: 221, amp: 0.4 }), 0.09));
  },
});
add('frog/gulp', {
  plays: 'after a tongueSnap catch: a low gulp (frogs blink their eyes down to help swallow)',
  note: 'A low falling "glk"',
  jitter: { cents: 100, ms: 0 },
  synth: () => {
    const g = D.sine(0.18, { f: [[0, 210], [0.18, 95]], amp: D.env(0.18, 0.01, 0.1) });
    const n = D.mulEnv(D.biquad(D.noise(0.18, { seed: 231 }), { type: 'bp', f: 600, q: 2 }), D.env(0.18, 0.01, 0.12));
    return wet(D.mix(g, n, 0, 0.3));
  },
});
add('frog/chirrup', {
  plays: 'a little tree-frog "chirrup" when it rains in the weather or on a happy hop',
  note: 'The Laubfrosch call pitched up 1.3x and cut to 0.4 s',
  jitter: { cents: 80, ms: 0 },
  derived: ['frog/ribbit'],
  synth: () => {
    const s = load('frog/ribbit', { rate: 1.3, dur: 0.4 });
    return D.mulEnv(s, D.env(D.len(s), 0.01, 0.1));
  },
});

// --- slime (Blub, fantasy) -------------------------------------------------------------------------------------
for (const [take, seed] of [[1, 241], [2, 242]]) {
  add(`slime/blip${take}`, {
    plays: 'each bounce of a slow inchworm creep: a soft wet pluck',
    note: 'A quick upward "bwip" with a wet edge',
    lufs: QUIET_LUFS,
    jitter: { cents: 150, ms: 30 },
    synth: () => {
      const f = 280 + (seed % 2) * 70;
      const s = D.sine(0.14, { f: [[0, f], [0.06, f * 2.3], [0.14, f * 2]], amp: D.env(0.14, 0.004, 0.08) });
      return wet(D.mix(s, D.mulEnv(D.biquad(D.noise(0.06, { seed }), { type: 'lp', f: 1600 }), D.env(0.06, 0.003, 0.04)), 0, 0.3));
    },
  });
}
add('slime/bubbles', {
  plays: 'bubbleRise: bubbles drifting up through the jelly and popping at the top',
  note: 'Five rising bubbles at random times, each a little sine glide',
  jitter: { cents: 120, ms: 60 },
  synth: () => {
    const r = D.rng(251);
    let out = D.buf(0.9);
    for (let i = 0; i < 5; i++) {
      const f = 380 + r() * 400;
      const d = 0.05 + r() * 0.04;
      out = D.mix(out, D.sine(d, { f: [[0, f], [d, f * 1.7]], amp: D.env(d, 0.004, d * 0.6) }), 0.03 + i * 0.15 + r() * 0.06, 0.5 + 0.5 * r());
    }
    return wet(out);
  },
});
add('slime/slurp', {
  plays: 'absorb: slurping a crumb or a sticker into the jelly',
  note: 'A rising filtered slurp with a gloopy tone under it',
  jitter: { cents: 100, ms: 0 },
  synth: () => {
    let n = D.biquad(D.noise(0.55, { seed: 261 }), { type: 'bp', f: [[0, 350], [0.45, 1700]], q: 3 });
    D.mulEnv(n, D.env(0.55, 0.05, 0.12));
    const g = D.sine(0.55, { f: [[0, 160], [0.55, 320]], amp: D.env(0.55, 0.05, 0.15) });
    return wet(D.mix(n, g, 0, 0.35));
  },
});
add('slime/plip', {
  plays: 'split: the two halves plip apart (and plip back together)',
  note: 'Two quick plips, the second a fifth higher',
  jitter: { cents: 100, ms: 0 },
  synth: () => {
    const p = (f) => D.sine(0.09, { f: [[0, f], [0.09, f * 1.6]], amp: D.env(0.09, 0.003, 0.06) });
    return wet(D.mix(p(420), p(630), 0.11, 0.85));
  },
});
add('slime/hum', {
  plays: 'happyHum: a wobbly three-note hum when it is content (a slime has no mouth, so it hums)',
  note: 'A closed "mmm" hum, three notes, with a 7 Hz jelly wobble',
  jitter: { cents: 100, ms: 0 },
  synth: () => {
    const v = call(1.0, { f0: [[0, 262], [0.3, 262], [0.34, 330], [0.62, 330], [0.66, 294], [1.0, 294]], bank: [[300, 2, 1], [900, 4, 0.2]], seed: 271, rolloff: 2.4, breath: 0.01, attack: 0.08, release: 0.25 });
    return wet(D.am(v, 7, 0.3));
  },
});
add('slime/shimmer', {
  plays: 'colourShift: a soft sparkle as its colour slides through the spectrum',
  note: 'Five soft ascending chimes with a little wobble',
  jitter: { cents: 100, ms: 0 },
  synth: () => {
    let out = D.buf(1.0);
    [523, 587, 659, 784, 880].forEach((f, i) => {
      out = D.mix(out, D.sine(0.5, { f: (t) => f * (1 + 0.006 * Math.sin(2 * Math.PI * 6 * t)), amp: (t) => Math.exp(-t / 0.18) * Math.min(1, t / 0.005) }), i * 0.1, 0.6);
    });
    return wet(out);
  },
});

// --- bunny (Clover) --------------------------------------------------------------------------------------------
add('bunny/dig', {
  plays: 'digEdge: front paws scrabbling at the screen edge',
  note: 'Ten fast scratches at 8 per second, alternating paws',
  lufs: QUIET_LUFS,
  jitter: { cents: 120, ms: 60 },
  synth: () => {
    const r = D.rng(281);
    let out = D.buf(0.1);
    for (let i = 0; i < 10; i++) {
      let n = D.biquad(D.noise(0.09, { seed: 282 + i }), { type: 'bp', f: 2000 + (i % 2) * 700 + r() * 400, q: 0.9 });
      D.mulEnv(n, D.env(0.09, 0.005, 0.07));
      out = D.mix(out, n, 0.02 + i * 0.125 * (1 + 0.15 * (r() - 0.5)), 0.6 + 0.4 * r());
    }
    return out;
  },
});
for (const [take, seed] of [[1, 291], [2, 292]]) {
  add(`bunny/sneeze${take}`, {
    plays: 'a tiny nose sneeze after a dust bath or digging',
    note: 'A tiny "pf-t" nose sneeze',
    jitter: { cents: 120, ms: 0 },
    synth: () => {
      let n = D.formants(D.noise(0.12, { seed }), [[3200, 2, 1], [6000, 3, 0.4]]);
      D.mulEnv(n, D.env(0.12, 0.003, 0.09, 2));
      return wet(D.mix(D.gain(n, 1), D.hit({ f: 4500, q: 2, tau: 0.004, seed: seed + 1, amp: 0.4 }), 0.09));
    },
  });
}
add('bunny/pad', {
  plays: 'binky landing: two soft pads as it lands from the twist',
  note: 'Two muffled paw pads, 60 ms apart',
  jitter: { cents: 120, ms: 0 },
  synth: () => wet(D.biquad(patter({ n: 2, rate: 16, f: 260, q: 0.8, tau: 0.025, body: 1, bodyHz: 105, seed: 301 }), { type: 'lp', f: 1500 })),
});
add('bunny/munch', {
  plays: 'munching a bit of hay during a loaf or after a treat',
  note: 'About a second of the Rabbit Eating recording',
  lufs: QUIET_LUFS,
  jitter: { cents: 60, ms: 0 },
  derived: ['bunny/tooth_purr'],
  synth: () => D.mulEnv(load('bunny/tooth_purr', { dur: 1.0 }), D.env(1.0, 0.06, 0.25)),
});

// --- hamster (Barnaby) -----------------------------------------------------------------------------------------
for (const [take, seed] of [[1, 311], [2, 312]]) {
  add(`hamster/nibble${take}`, {
    plays: 'cheekStuff: tiny fast nibbles as seeds go into the pouches',
    note: 'Bright, tiny crunches at about 12 per second',
    lufs: QUIET_LUFS,
    jitter: { cents: 120, ms: 60 },
    synth: () => D.mulEnv(crunchy({ dur: 0.9, rate: 12, f: 5200, seed }), D.env(0.9, 0.04, 0.2)),
  });
}
add('hamster/crack', {
  plays: 'cracking a sunflower seed shell before the pouch',
  note: 'A sharp double click and a tiny crunch',
  jitter: { cents: 120, ms: 0 },
  synth: () => wet(D.mix(D.mix(D.hit({ f: 3800, q: 2, tau: 0.003, seed: 321 }), D.hit({ f: 4600, q: 2, tau: 0.003, seed: 322, amp: 0.7 }), 0.035), crunchy({ dur: 0.18, rate: 40, f: 5000, seed: 323 }), 0.07, 0.5)),
});
add('hamster/rustle', {
  plays: 'burrowDig: pushing bedding about to make a nest',
  note: 'A dry, irregular bedding rustle',
  lufs: QUIET_LUFS,
  jitter: { cents: 80, ms: 60 },
  synth: () => {
    const r = D.rng(331);
    let n = D.biquad(D.noise(1.1, { seed: 332, color: 'pink' }), { type: 'bp', f: 3200, q: 0.7 });
    D.mulEnv(n, (t) => (0.3 + 0.7 * Math.abs(Math.sin(t * 9 + Math.sin(t * 23)))) * D.env(1.1, 0.06, 0.3)(t));
    let out = n;
    for (let t = 0.05; t < 1.0; t += 0.05 + r() * 0.12) out = D.mix(out, D.hit({ f: 2500 + r() * 2000, q: 1.5, tau: 0.004, seed: Math.floor(r() * 1e9), amp: 0.4 }), t);
    return out;
  },
});
add('hamster/click', {
  plays: 'soft contented teeth clicks while being watched, or after emptying the pouches',
  note: 'Four or five tiny irregular clicks',
  jitter: { cents: 100, ms: 40 },
  synth: () => {
    const r = D.rng(341);
    let out = D.buf(0.5);
    for (let t = 0.02; t < 0.45; t += 0.06 + r() * 0.06) out = D.mix(out, D.hit({ f: 3000 + r() * 1500, q: 3, tau: 0.0025, seed: Math.floor(r() * 1e9), amp: 0.6 + 0.4 * r() }), t);
    return wet(out);
  },
});

// --- guinea pig (Nugget) ---------------------------------------------------------------------------------------
add('guineapig/wheekbout', {
  plays: 'wheekWelcome: a run of wheeks when you come back to the computer (they wheek at the fridge door, too)',
  note: 'wheek1, wheek3 and wheek2 joined into one excited bout, trimmed to 1.6 s',
  jitter: { cents: 50, ms: 0 },
  derived: ['guineapig/wheek1', 'guineapig/wheek3', 'guineapig/wheek2'],
  synth: () => {
    let out = D.buf(0.05);
    let t = 0;
    for (const [c, dur, g] of [['guineapig/wheek1', 0.42, 0.85], ['guineapig/wheek3', 0.55, 1], ['guineapig/wheek2', 0.65, 0.9]]) {
      const s = load(c, { dur });
      D.mulEnv(s, D.env(D.len(s), 0.01, 0.08));
      out = D.mix(out, s, t, g);
      t += D.len(s) * 0.92;
    }
    return D.mulEnv(out.subarray(0, Math.min(out.length, Math.round(1.6 * D.SR))), D.env(Math.min(1.6, D.len(out)), 0.005, 0.12));
  },
});
add('guineapig/hoppat', {
  plays: 'popcorn: a little "pk" in the air and a pat as it lands',
  note: 'A tiny airborne squeak-click and a soft landing pat',
  jitter: { cents: 150, ms: 0 },
  synth: () => {
    const pk = D.sine(0.05, { f: [[0, 1900], [0.05, 2600]], amp: D.env(0.05, 0.003, 0.03) });
    return wet(D.mix(D.gain(pk, 0.5), D.hit({ f: 300, q: 0.9, tau: 0.02, body: 0.9, bodyHz: 120, seed: 351 }), 0.16));
  },
});
add('guineapig/munch', {
  plays: 'hayChew: steady hay munching',
  note: 'Mid-bright crunches at about 7 per second',
  lufs: QUIET_LUFS,
  jitter: { cents: 100, ms: 60 },
  synth: () => D.mulEnv(crunchy({ dur: 1.0, rate: 7, f: 2800, seed: 361, tau: 0.009 }), D.env(1.0, 0.04, 0.2)),
});
add('guineapig/chirrup', {
  plays: 'a very rare, bird-like "chirping" song while sitting still (guinea pigs do this, nobody knows why)',
  note: 'A soft high warble, three up-and-down glides',
  jitter: { cents: 80, ms: 0 },
  synth: () => {
    const v = call(0.85, { f0: [[0, 1700], [0.12, 2100], [0.26, 1750], [0.4, 2150], [0.55, 1800], [0.7, 2200], [0.85, 1900]], bank: [[2000, 2, 1], [4000, 4, 0.2]], seed: 371, rolloff: 3, breath: 0.01, attack: 0.04, release: 0.15 });
    return wet(v);
  },
});

// --- kangaroo (Banjo) ------------------------------------------------------------------------------------------
// New ids only (lick, alarm, hop, snuffle): his existing roo-* synth voice in sfx.ts stays as it is.
add('kangaroo/lick', {
  plays: 'forearmLick: licking his forearms to cool down (kangaroos do this in the heat)',
  note: 'Three wet licks at about 3 per second',
  lufs: QUIET_LUFS,
  jitter: { cents: 100, ms: 60 },
  synth: () => {
    let out = D.buf(0.1);
    for (let i = 0; i < 3; i++) {
      let n = D.biquad(D.noise(0.16, { seed: 381 + i }), { type: 'bp', f: [[0, 1400], [0.16, 3000]], q: 2.2 });
      D.mulEnv(n, D.env(0.16, 0.02, 0.1));
      out = D.mix(out, D.mix(n, D.hit({ f: 1800, q: 2, tau: 0.004, seed: 390 + i, amp: 0.4 }), 0.14), 0.02 + i * 0.33);
    }
    return wet(out);
  },
});
add('kangaroo/alarm', {
  plays: 'alarmThump: two heavy hind-foot thumps when something startles him (the macropod alarm signal)',
  note: 'Two deep foot thumps 0.22 s apart',
  jitter: { cents: 60, ms: 0 },
  synth: () => {
    const thump = (seed) => D.hit({ f: 200, q: 0.8, tau: 0.035, body: 1.4, bodyHz: 52, seed, dur: 0.35 });
    return wet(D.biquad(D.mix(thump(401), thump(402), 0.22, 0.85), { type: 'lp', f: 900, q: 0.6 }));
  },
});
add('kangaroo/hop', {
  plays: 'each landing of bigBoing and hopAbout: a springy thud',
  note: 'A springy two-foot thud with a tail tap',
  lufs: QUIET_LUFS,
  jitter: { cents: 120, ms: 0 },
  synth: () => wet(D.biquad(D.mix(D.hit({ f: 260, q: 0.8, tau: 0.025, body: 1.1, bodyHz: 75, seed: 411, dur: 0.25 }), D.hit({ f: 700, q: 1, tau: 0.01, seed: 412, amp: 0.4 }), 0.07), { type: 'lp', f: 1400, q: 0.6 })),
});
add('kangaroo/snuffle', {
  plays: 'sideLounge: lying on his side, a few contented nose snuffles',
  note: 'Three short breathy sniffs',
  lufs: QUIET_LUFS,
  jitter: { cents: 80, ms: 60 },
  synth: () => {
    let out = D.buf(0.1);
    for (let i = 0; i < 3; i++) {
      let n = D.formants(D.noise(0.11, { seed: 421 + i, color: 'pink' }), [[1800, 3, 1], [3500, 4, 0.4]]);
      D.mulEnv(n, D.env(0.11, 0.015, 0.07));
      out = D.mix(out, n, 0.02 + i * 0.17, 1 - i * 0.15);
    }
    return wet(out);
  },
});

// ---------------------------------------------------------------------------------------------------------------
// mastering

function loudness(file) {
  const res = execFileSync('sh', ['-c', `ffmpeg -hide_banner -nostats -i "${file}" -af apad=pad_dur=1,loudnorm=print_format=json -f null - 2>&1`], { encoding: 'utf8' });
  const j = JSON.parse(res.match(/\{[^{}]*"input_i"[^{}]*\}/)[0]);
  return { lufs: Number(j.input_i), tp: Number(j.input_tp) };
}
function durationMs(file) {
  return Math.round(Number(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file], { encoding: 'utf8' }).trim()) * 1000);
}

const sidecarPath = path.join(SOUNDS, 'species-sounds-2.json');
let sidecar = {};
try {
  sidecar = JSON.parse(readFileSync(sidecarPath, 'utf8'));
} catch {
  sidecar = {};
}

for (const item of PACK) {
  if (ONLY && !ONLY.includes(item.key)) continue;
  const [group, id] = item.key.split('/');
  const raw = path.join(WORK, `${group}_${id}.raw.wav`);
  const hp = path.join(WORK, `${group}_${id}.hp.wav`);
  const fin = path.join(WORK, `${group}_${id}.wav`);
  let x = item.synth();
  x = D.normalisePeak(x, 0.5);
  D.writeWav(raw, x);
  // 90 Hz high-pass (as the rest of the pack), trim leading silence
  ff(['-i', raw, '-af', 'highpass=f=90,silenceremove=start_periods=1:start_threshold=-55dB', '-c:a', 'pcm_f32le', hp]);
  const m = loudness(hp);
  const g = item.lufs - m.lufs;
  const fadeOut = Math.max(0, D.len(D.readWav(readFileSync(hp)).data) - 0.01);
  ff(['-i', hp, '-af', `volume=${g.toFixed(2)}dB,alimiter=limit=0.85:level=false:attack=1:release=30,afade=t=in:d=0.01,afade=t=out:st=${fadeOut.toFixed(3)}:d=0.01`, '-c:a', 'pcm_f32le', fin]);
  mkdirSync(path.join(SOUNDS, group), { recursive: true });
  const ogg = path.join(SOUNDS, group, `${id}.ogg`);
  const m4a = path.join(SOUNDS, group, `${id}.m4a`);
  ff(['-i', fin, '-ac', '1', '-ar', '48000', '-c:a', 'libopus', '-b:a', '64k', '-map_metadata', '-1', ogg]);
  ff(['-i', fin, '-ac', '1', '-ar', '44100', '-c:a', 'aac', '-b:a', '64k', '-map_metadata', '-1', m4a]);
  const after = loudness(ogg);
  const src = item.derived ? derivedFrom(...item.derived) : SYNTH_SRC;
  sidecar[group] ??= {};
  sidecar[group][id] = {
    files: [`${group}/${id}.ogg`, `${group}/${id}.m4a`],
    durationMs: durationMs(ogg),
    loop: item.loop,
    ...src,
    note: item.derived ? `${item.note} (derived from ${item.derived.join(', ')})` : `${item.note} (synthesised)`,
    plays: item.plays,
    kind: item.derived ? 'derived' : 'synth',
    targetLufs: item.lufs,
    lufs: Math.round(after.lufs * 10) / 10,
    truePeakDb: Math.round(after.tp * 10) / 10,
    jitter: item.jitter,
  };
  console.log(`${item.key.padEnd(24)} ${String(sidecar[group][id].durationMs).padStart(5)} ms  ${after.lufs.toFixed(1)} LUFS  tp ${after.tp.toFixed(1)}  ${sidecar[group][id].kind}`);
}

const sorted = Object.fromEntries(Object.keys(sidecar).sort().map((g) => [g, Object.fromEntries(Object.keys(sidecar[g]).sort().map((k) => [k, sidecar[g][k]]))]));
writeFileSync(sidecarPath, JSON.stringify(sorted, null, 2) + '\n');
console.log(`wrote ${path.relative(ROOT, sidecarPath)} (${PACK.length} recipes)`);
