import { isDog } from '../sound-map.js';
import { range, type Trick, type TrickContext } from './types.js';

/** Hidden reaction "tricks": bonk streaks, squish release, petting, hard landings. */

function stars(ctx: TrickContext, n: number, orbitMs: number) {
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    ctx.spawn({
      kind: 'star',
      x: ctx.pet.cx + Math.cos(a) * ctx.pet.width * 0.5,
      y: ctx.pet.y - 6,
      vx: -Math.sin(a) * 60,
      vy: Math.cos(a) * 20,
      ttlMs: orbitMs,
      size: 7 * ctx.scale,
      color: '#ffd166',
      spin: 6,
      wobble: ctx.pet.width * 0.5,
      fade: true,
    });
  }
}

export const offended: Trick = {
  id: 'offended',
  name: 'Offended',
  description: 'Hey. Rude.',
  motion: 'hold',
  holdMs: 1400,
  anim: 'think',
  hidden: true,
  run(ctx) {
    ctx.bubble(['hey.', 'rude.', 'excuse me?', 'I felt that.'][Math.floor(ctx.rng() * 4)], 1300);
    ctx.sound('bonk');
  },
};

export const dizzy: Trick = {
  id: 'dizzy',
  name: 'Dizzy',
  description: 'Stars spin around its head.',
  motion: 'hold',
  holdMs: 2600,
  anim: 'dizzy',
  hidden: true,
  run(ctx) {
    ctx.sound('dizzy');
    stars(ctx, 5, 2400);
  },
};

export const faint: Trick = {
  id: 'faint',
  name: 'Dramatic faint',
  description: 'Falls over dramatically, then gets back up.',
  motion: 'hold',
  holdMs: 3600,
  anim: 'faint',
  hidden: true,
  run(ctx) {
    ctx.sound('thud');
    ctx.after(500, () => {
      ctx.shake(300, 4 * ctx.scale);
      for (let i = 0; i < 6; i++) ctx.spawn({ kind: 'puff', x: ctx.pet.cx + range(ctx, -20, 20), y: ctx.pet.feetY, vx: range(ctx, -50, 50), vy: -20, ttlMs: 600, size: 7 * ctx.scale, color: 'rgba(255,255,255,0.8)' });
    });
    ctx.after(900, () => ctx.bubble('…tell my story.', 1800));
    ctx.after(3000, () => ctx.bubble("ok I'm fine.", 1200));
  },
};

export const purr: Trick = {
  id: 'purr',
  name: 'Purr',
  description: 'Being petted.',
  motion: 'hold',
  holdMs: 1800,
  anim: 'happy',
  hidden: true,
  run(ctx) {
    ctx.sound(ctx.species === 'cat' ? 'purr' : isDog(ctx.species) ? 'woof' : ctx.species === 'duck' ? 'quack' : 'squeak');
    for (let i = 0; i < 5; i++) {
      ctx.spawn({ kind: 'heart', x: ctx.pet.cx + range(ctx, -20, 20), y: ctx.pet.y, vx: range(ctx, -10, 10), vy: -70, ttlMs: 1500, size: 11 * ctx.scale, color: '#ff7eb3', wobble: 6, delayMs: i * 120 });
    }
  },
};

export const boing: Trick = {
  id: 'boing',
  name: 'Boing',
  description: 'Released after a squish.',
  motion: 'hold',
  holdMs: 900,
  anim: 'happy',
  hidden: true,
  run(ctx) {
    ctx.sound('boing');
    ctx.petTransform(700, (t) => {
      const k = Math.exp(-t * 4) * Math.sin(t * Math.PI * 6);
      return { scaleX: 1 - k * 0.25, scaleY: 1 + k * 0.35 };
    });
  },
};

export const tailchase: Trick = {
  id: 'tailchase',
  name: 'Chase tail',
  description: 'Chases its own tail.',
  motion: 'hold',
  holdMs: 2600,
  anim: 'tailchase',
  hidden: true,
  run(ctx) {
    for (let i = 0; i < 10; i++) ctx.spawn({ kind: 'puff', x: ctx.pet.cx + range(ctx, -30, 30), y: ctx.pet.feetY, vx: range(ctx, -40, 40), vy: -15, ttlMs: 500, size: 6 * ctx.scale, color: 'rgba(255,255,255,0.75)', delayMs: i * 220 });
    ctx.after(2300, () => ctx.bubble(isDog(ctx.species) ? 'almost had it' : 'what was I doing', 1400));
  },
};

export const firepuff: Trick = {
  id: 'firepuff',
  name: 'Fire puff',
  description: 'A tiny sneeze of fire (harmless).',
  motion: 'hold',
  holdMs: 1200,
  anim: 'happy',
  hidden: true,
  run(ctx) {
    ctx.sound('sneeze');
    ctx.after(250, () => {
      ctx.sound('fire');
      for (let i = 0; i < 26; i++) {
        ctx.spawn({
          kind: 'flame',
          x: ctx.mouth.x,
          y: ctx.mouth.y,
          vx: ctx.pet.facing * range(ctx, 120, 260) + range(ctx, -30, 30),
          vy: range(ctx, -60, 20),
          gravity: -120,
          drag: 2,
          ttlMs: range(ctx, 350, 700),
          size: range(ctx, 4, 9) * ctx.scale,
          color: ['#ff4d1c', '#ff9a1f', '#ffd93d', '#fff3b0'][i % 4],
          delayMs: i * 12,
        });
      }
    });
  },
};

/** Frog signature (tongueSnap): a fly buzzes in front of its mouth, then is gone with the snap. */
export const catchfly: Trick = {
  id: 'catchfly',
  name: 'Catch a fly',
  description: 'A fly buzzes by. Not for long.',
  motion: 'hold',
  holdMs: 1200,
  anim: 'tongue',
  hidden: true,
  run(ctx) {
    const x = ctx.mouth.x + ctx.pet.facing * ctx.pet.width * 0.55;
    const y = ctx.mouth.y - ctx.pet.height * 0.15;
    ctx.spawn({ kind: 'emoji', text: '🪰', x, y, vx: -ctx.pet.facing * 25, vy: 8, ttlMs: 650, size: 12 * ctx.scale, wobble: 10, fade: false });
    ctx.after(650, () => {
      for (let i = 0; i < 4; i++) ctx.spawn({ kind: 'spark', x: ctx.mouth.x, y: ctx.mouth.y, vx: range(ctx, -40, 40), vy: range(ctx, -50, -10), ttlMs: 350, size: 3 * ctx.scale, color: '#fff3b0' });
    });
  },
};

/**
 * Kangaroo signature (shadowBox, its double tap): little red gloves pop on (the rig's `knead`), a bouncy round of soft
 * jabs at the empty air with a puff of air off each one, then a bow and a sparkle. It is a dance, never a fight: the
 * jabs go at nothing, nobody is in front of it, and nothing is hit.
 */
export const shadowbox: Trick = {
  id: 'shadowbox',
  name: 'Shadow-box',
  description: 'Little gloves, a bouncy dance, a bow.',
  motion: 'hold',
  holdMs: 2400,
  anim: 'knead',
  hidden: true,
  run(ctx) {
    const dir = ctx.pet.facing;
    ctx.sound('boing');
    // a soft puff of air off each jab, alternating paws, about 3.5 a second for 1.9 s
    for (let i = 0; i < 6; i++) {
      ctx.spawn({
        kind: 'puff',
        x: ctx.pet.cx + dir * ctx.pet.width * (0.42 + (i % 2) * 0.06),
        y: ctx.pet.y + ctx.pet.height * (0.42 + (i % 2) * 0.06),
        vx: dir * range(ctx, 40, 70),
        vy: range(ctx, -12, 6),
        ttlMs: 320,
        size: 6 * ctx.scale,
        color: 'rgba(255,255,255,0.8)',
        delayMs: 150 + i * 290,
      });
    }
    // the bow: a little ta-da of sparkles over the head
    ctx.after(1950, () => {
      for (let i = 0; i < 5; i++) {
        ctx.spawn({ kind: 'spark', x: ctx.pet.cx + range(ctx, -18, 18), y: ctx.pet.y + 4, vx: range(ctx, -40, 40), vy: range(ctx, -70, -30), ttlMs: 500, size: 3 * ctx.scale, color: '#ffd166' });
      }
    });
  },
};

/** Cat signature (knockOff): a little cup by its paw gets pushed off and falls to the floor. */
export const knock: Trick = {
  id: 'knock',
  name: 'Knock it off',
  description: 'Someone pushed the cup.',
  motion: 'hold',
  holdMs: 1500,
  anim: 'refusePush',
  hidden: true,
  run(ctx) {
    const dir = ctx.pet.facing;
    const x = ctx.pet.cx + dir * ctx.pet.width * 0.45;
    const y = ctx.pet.feetY - ctx.pet.height * 0.18;
    // the cup sits there a moment, then the push sends it over the edge
    ctx.spawn({ kind: 'emoji', text: '☕', x, y, vx: 0, vy: 0, ttlMs: 500, size: 14 * ctx.scale, fade: false });
    ctx.after(500, () => {
      ctx.spawn({ kind: 'emoji', text: '☕', x, y, vx: dir * 140, vy: -120, gravity: 1400, ttlMs: 1600, size: 14 * ctx.scale, spin: dir * 8, floorY: ctx.view.height - 2, bounce: 0.3 });
      ctx.sound('pop');
    });
  },
};

/**
 * Pair play (household scuffle): the cartoon fight cloud. A churning ball of dust between the two pets with stars and
 * little sparkles popping out of it for ~2.2 s. Played on the instigator, centred just ahead of it (where the partner is).
 * Nothing in it is a weapon or a hit: it is the classic comic-strip tumble.
 */
export const scuffle: Trick = {
  id: 'scuffle',
  name: 'Scuffle',
  description: 'A cartoon dust-cloud tumble.',
  motion: 'hold',
  holdMs: 2200,
  anim: 'spin',
  hidden: true,
  run(ctx) {
    const cx = ctx.pet.cx + ctx.pet.facing * ctx.pet.width * 0.45;
    const cy = ctx.pet.feetY - ctx.pet.height * 0.45;
    const rx = ctx.pet.width * 0.9;
    const ry = ctx.pet.height * 0.5;
    ctx.sound('boing');
    // the cloud: big soft puffs born all over an ellipse, drifting slowly, for ~2 s
    for (let i = 0; i < 34; i++) {
      const a = ctx.rng() * Math.PI * 2;
      const k = Math.sqrt(ctx.rng());
      ctx.spawn({
        kind: 'puff',
        x: cx + Math.cos(a) * rx * k,
        y: cy + Math.sin(a) * ry * k,
        vx: range(ctx, -25, 25),
        vy: range(ctx, -20, 10),
        ttlMs: range(ctx, 500, 800),
        size: range(ctx, 14, 24) * ctx.scale,
        color: ['rgba(236,230,220,0.92)', 'rgba(214,206,194,0.9)', 'rgba(250,248,244,0.95)'][i % 3],
        delayMs: Math.round((i / 34) * 1600),
      });
    }
    // stars and sparkles flung out of it
    for (let i = 0; i < 9; i++) {
      const a = range(ctx, -Math.PI * 0.95, -Math.PI * 0.05);
      ctx.spawn({
        kind: 'star',
        x: cx + Math.cos(a) * rx * 0.6,
        y: cy + Math.sin(a) * ry * 0.6,
        vx: Math.cos(a) * range(ctx, 90, 160),
        vy: Math.sin(a) * range(ctx, 90, 160),
        gravity: 260,
        ttlMs: range(ctx, 600, 900),
        size: range(ctx, 6, 9) * ctx.scale,
        color: '#ffd166',
        spin: 8,
        delayMs: 150 + i * 200,
      });
    }
    ctx.after(1000, () => ctx.sound('boing'));
  },
};

/** Silver shimmer over the raised tail: small sparks drifting up through the veil above the head. */
function veilShimmer(ctx: TrickContext, fromMs: number, toMs: number): void {
  for (let at = fromMs; at < toMs; at += 140) {
    ctx.spawn({
      kind: 'spark',
      x: ctx.pet.cx + range(ctx, -ctx.pet.width * 0.42, ctx.pet.width * 0.42),
      y: ctx.pet.y + ctx.pet.height * range(ctx, 0.02, 0.3),
      vx: range(ctx, -12, 12),
      vy: range(ctx, -40, -15),
      ttlMs: 520,
      size: 3 * ctx.scale,
      color: '#e9ecef',
      delayMs: at,
      fade: true,
    });
  }
}

/** A few music notes rising as it sings. */
function songNotes(ctx: TrickContext, fromMs: number, n: number, gapMs: number): void {
  for (let i = 0; i < n; i++) {
    ctx.spawn({
      kind: 'note',
      x: ctx.pet.cx + ctx.pet.facing * ctx.pet.width * range(ctx, 0.15, 0.35),
      y: ctx.pet.y + ctx.pet.height * 0.25,
      vx: ctx.pet.facing * range(ctx, 10, 30),
      vy: -range(ctx, 50, 80),
      ttlMs: 1300,
      size: 12 * ctx.scale,
      color: '#d9dde3',
      wobble: 6,
      delayMs: fromMs + i * gapMs,
    });
  }
}

/**
 * The lyrebird's double tap: a short display (the A-song part only). The tail flips forward over its head in a
 * silver veil and shimmers while it side-steps to arcade-like blips, then a plik-plik and a bow. No motion of its
 * own: the rig's `puff` anim does the dance (lyrebird.ts).
 */
export const lyredisplay: Trick = {
  id: 'lyredisplay',
  name: 'Tail display',
  description: 'The silver veil over its head, a side-step and a song.',
  motion: 'hold',
  holdMs: 3200,
  anim: 'puff',
  hidden: true,
  run(ctx) {
    ctx.after(250, () => ctx.sound('lyre-song'));
    veilShimmer(ctx, 450, 2900);
    songNotes(ctx, 500, 4, 420);
  },
};

/**
 * The lyrebird's full display (the tailDisplay signature, temperament BEHAVIOUR_FX): a shortened version of the real
 * dance's fixed order (research/lyrebird-behaviour.md §3): A-song (veil over the head, side-steps, video-game blips),
 * C-song (tail narrowed into a mohawk, wing flaps and two-legged bobs to a twang and a galloping thud), then D-song (a
 * burst of mobbing chatter) as the tail folds down. Sound and particles only; the rig's `puff` anim times the moves
 * to the same clock (0-3.4 s A, 3.4-5.6 s C, then D).
 */
export const lyredance: Trick = {
  id: 'lyredance',
  name: 'Lyrebird dance',
  description: 'Veil, mohawk, a burst of chatter.',
  motion: 'hold',
  holdMs: 7000,
  anim: 'puff',
  hidden: true,
  run(ctx) {
    ctx.after(300, () => ctx.sound('lyre-arcade'));
    ctx.after(1500, () => ctx.sound('lyre-arcade'));
    ctx.after(2700, () => ctx.sound('lyre-plik'));
    veilShimmer(ctx, 450, 3300);
    songNotes(ctx, 500, 4, 600);
    ctx.after(3500, () => ctx.sound('lyre-twang'));
    ctx.after(4100, () => ctx.sound('lyre-gallop'));
    ctx.after(4900, () => ctx.sound('lyre-twang'));
    ctx.after(5700, () => ctx.sound('lyre-mob'));
  },
};

/**
 * Play together (dragonSmokeRing): the dragon puffs one tiny smoke ring that drifts up and out over its audience,
 * widening a little as it goes. Particles only, and harmless: no flame, no sound of its own (the dragon's own voice
 * plays with it).
 */
export const smokering: Trick = {
  id: 'smokering',
  name: 'Smoke ring',
  description: 'One tiny smoke ring.',
  motion: 'hold',
  holdMs: 1600,
  anim: 'puff',
  hidden: true,
  run(ctx) {
    const dir = ctx.pet.facing;
    const cx = ctx.mouth.x + dir * 6 * ctx.scale;
    const cy = ctx.mouth.y - 2 * ctx.scale;
    const r = 10 * ctx.scale;
    const n = 14;
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2;
      ctx.spawn({
        kind: 'puff',
        x: cx + Math.cos(a) * r * 0.45,
        y: cy + Math.sin(a) * r,
        vx: dir * 34 + Math.cos(a) * 6,
        vy: -38 + Math.sin(a) * 9,
        ttlMs: 1500,
        size: 6 * ctx.scale,
        color: 'rgba(120,120,132,0.8)',
        delayMs: 380,
      });
    }
  },
};
