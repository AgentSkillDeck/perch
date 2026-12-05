/**
 * Season tricks (src/shared/seasons/events.ts): one per event, hidden from the Tricks list and Random. The pet does
 * its event's trick on the first hello of an event day, and Random may pick it while the event is on. Each reuses the
 * rig's existing anims (`animFor`) plus particles and stickers; nothing new to load.
 */
import { pick, range, type Trick, type TrickContext } from './types.js';

/** Snow coming off the pet: soft white puffs thrown sideways and up, falling back to the floor. */
function snowBurst(ctx: TrickContext, n: number, delayMs = 0): void {
  const s = ctx.scale;
  for (let i = 0; i < n; i++) {
    const side = i % 2 === 0 ? 1 : -1;
    ctx.spawn({
      kind: 'puff',
      x: ctx.pet.cx + range(ctx, -0.35, 0.35) * ctx.pet.width,
      y: ctx.pet.y + range(ctx, 0.1, 0.5) * ctx.pet.height,
      vx: side * range(ctx, 60, 220) * Math.sqrt(s),
      vy: -range(ctx, 80, 260) * Math.sqrt(s),
      gravity: 700,
      drag: 0.6,
      ttlMs: range(ctx, 700, 1200),
      size: range(ctx, 2.5, 5) * s,
      color: pick(ctx, ['#ffffff', '#f2f7ff', '#e6f0ff']),
      floorY: ctx.pet.feetY,
      bounce: 0.1,
      delayMs: delayMs + range(ctx, 0, 180),
    });
  }
}

/** A quick side-to-side shake of the whole pet (works on every rig, sprite packs included). */
function wiggle(ctx: TrickContext, ms: number): void {
  ctx.petTransform(ms, (t) => ({ dx: Math.sin(t * Math.PI * 14) * 4 * ctx.scale * (1 - t), rotate: Math.sin(t * Math.PI * 14) * 6 * (1 - t) }));
}

/** Rig anims that read as "shaking snow off", per species; others fall back to `happy`. */
const SNOW_ANIMS: Readonly<Record<string, string>> = {
  penguin: 'slide',
  guineapig: 'shake',
  kangaroo: 'shake',
  lyrebird: 'flap',
  cockatoo: 'flap',
  bunny: 'shake',
  hamster: 'shake',
  duck: 'flap',
  dragon: 'flap',
  slime: 'puff',
  frog: 'puff',
  cat: 'groom',
  dog: 'happy',
  retriever: 'happy',
  doodle: 'happy',
};

export const snowshake: Trick = {
  id: 'snowshake',
  name: 'Snow shake',
  description: 'Winter: shakes the snow off.',
  motion: 'hold',
  holdMs: 1600,
  anim: 'happy',
  hidden: true,
  animFor: (species) => SNOW_ANIMS[species] ?? 'happy',
  run(ctx) {
    if (ctx.species === 'penguin') {
      // a snow angel on the belly: snow sprays out low on both sides
      snowBurst(ctx, 14, 350);
      ctx.sticker({ x: ctx.pet.cx, y: ctx.pet.y - 10 * ctx.scale, text: '❄️', size: 26 * ctx.scale, ttlMs: 2200 });
      return;
    }
    if (ctx.species === 'dragon') {
      // melts it instead: a small warm puff, then steam
      for (let i = 0; i < 6; i++) {
        ctx.spawn({ kind: 'flame', x: ctx.mouth.x, y: ctx.mouth.y, vx: ctx.pet.facing * range(ctx, 60, 140), vy: -range(ctx, 10, 60), drag: 0.8, ttlMs: 450, size: range(ctx, 5, 8) * ctx.scale, delayMs: i * 30 });
      }
      for (let i = 0; i < 8; i++) {
        ctx.spawn({ kind: 'puff', x: ctx.pet.cx + range(ctx, -0.3, 0.3) * ctx.pet.width, y: ctx.pet.y + 0.2 * ctx.pet.height, vx: range(ctx, -20, 20), vy: -range(ctx, 40, 90), drag: 0.5, ttlMs: 1100, size: range(ctx, 6, 10) * ctx.scale, color: '#eef3f8', delayMs: 250 + i * 40, wobble: 6 });
      }
      return;
    }
    wiggle(ctx, 700);
    snowBurst(ctx, 18);
    ctx.after(450, () => snowBurst(ctx, 8));
  },
};

const RIBBONS = ['#e63946', '#2a9d8f', '#f4a261', '#ffd166', '#ffffff'];

export const present: Trick = {
  id: 'present',
  name: 'Present',
  description: 'Festive season: unwraps a little present.',
  motion: 'hold',
  holdMs: 1500,
  anim: 'happy',
  hidden: true,
  run(ctx) {
    const s = ctx.scale;
    const x = ctx.pet.cx + ctx.pet.facing * 0.6 * ctx.pet.width;
    ctx.sticker({ x, y: ctx.pet.feetY - 16 * s, text: '🎁', size: 30 * s, ttlMs: 900 });
    ctx.after(700, () => {
      for (let i = 0; i < 26; i++) {
        const a = -Math.PI / 2 + range(ctx, -0.9, 0.9);
        const v = range(ctx, 180, 420) * Math.sqrt(s);
        ctx.spawn({ kind: 'confetti', x, y: ctx.pet.feetY - 16 * s, vx: Math.cos(a) * v, vy: Math.sin(a) * v, gravity: 800, drag: 0.8, ttlMs: range(ctx, 1000, 1600), size: range(ctx, 4, 8) * s, color: pick(ctx, RIBBONS), rotation: range(ctx, 0, 6), spin: range(ctx, -10, 10), floorY: ctx.pet.feetY, bounce: 0.2 });
      }
      ctx.sticker({ x, y: ctx.pet.feetY - 40 * s, text: pick(ctx, ['⭐', '🍪', '🎈']), size: 26 * s, ttlMs: 2600 });
    });
  },
};

export const spooky: Trick = {
  id: 'spooky',
  name: 'Spooky',
  description: 'Halloween: a pumpkin and a few friendly bats.',
  motion: 'hold',
  holdMs: 1400,
  anim: 'happy',
  hidden: true,
  run(ctx) {
    const s = ctx.scale;
    ctx.sticker({ x: ctx.pet.cx - ctx.pet.facing * 0.7 * ctx.pet.width, y: ctx.pet.feetY - 14 * s, text: '🎃', size: 30 * s, ttlMs: 3200 });
    // bats are stickers (particles draw no emoji glyphs); orange sparks for the pumpkin's glow
    for (let i = 0; i < 3; i++) {
      const x = ctx.pet.cx + range(ctx, -1.2, 1.2) * ctx.pet.width;
      const y = Math.max(20 * s, ctx.pet.y - range(ctx, 10, 90) * s);
      ctx.after(i * 160, () => ctx.sticker({ x, y, text: '🦇', size: range(ctx, 18, 24) * s, ttlMs: 1800, rotation: range(ctx, -0.4, 0.4) }));
    }
    for (let i = 0; i < 12; i++) {
      ctx.spawn({ kind: 'spark', x: ctx.pet.cx, y: ctx.pet.y + 0.4 * ctx.pet.height, vx: range(ctx, -160, 160), vy: -range(ctx, 80, 240), gravity: 300, drag: 0.5, ttlMs: 900, size: range(ctx, 3, 5) * s, color: pick(ctx, ['#ff8c1a', '#ffb347', '#8e44ad']) });
    }
  },
};

export const birthday: Trick = {
  id: 'birthday',
  name: 'Birthday',
  description: "The pet's birthday: a party hat, a cake and confetti.",
  motion: 'hold',
  holdMs: 1600,
  anim: 'happy',
  hidden: true,
  run(ctx) {
    const s = ctx.scale;
    ctx.sticker({ x: ctx.pet.cx + ctx.pet.facing * 0.7 * ctx.pet.width, y: ctx.pet.feetY - 16 * s, text: '🎂', size: 32 * s, ttlMs: 4000 });
    ctx.after(250, () => ctx.runTrick('confetti'));
  },
};

/** Came home day (gotcha or adoption day): a little house, a slice of cake and confetti. */
export const gotcha: Trick = {
  id: 'gotcha',
  name: 'Came home day',
  description: 'The day they came home: a little house, a slice of cake and confetti.',
  motion: 'hold',
  holdMs: 1600,
  anim: 'happy',
  hidden: true,
  run(ctx) {
    const s = ctx.scale;
    ctx.sticker({ x: ctx.pet.cx - ctx.pet.facing * 0.75 * ctx.pet.width, y: ctx.pet.feetY - 16 * s, text: '🏡', size: 30 * s, ttlMs: 4000 });
    ctx.after(200, () => ctx.sticker({ x: ctx.pet.cx + ctx.pet.facing * 0.7 * ctx.pet.width, y: ctx.pet.feetY - 14 * s, text: '🍰', size: 24 * s, ttlMs: 3800 }));
    ctx.after(350, () => ctx.runTrick('confetti'));
  },
};

const GLOW = ['#fff3d6', '#ffe8b8', '#fde2a6'];

/**
 * A memorial pet's day (src/shared/pet-dates.ts): a soft, warm glow and a few slow motes drifting up. No confetti, no
 * stickers, no sound, and the pet keeps still (its calm sit), so it never reads as a party.
 */
export const remembrance: Trick = {
  id: 'remembrance',
  name: 'Remembrance',
  description: 'A quiet day for a pet that has died: a soft glow.',
  motion: 'hold',
  holdMs: 2600,
  anim: 'sit',
  hidden: true,
  run(ctx) {
    const s = ctx.scale;
    const cy = ctx.pet.y + 0.5 * ctx.pet.height;
    // the glow itself is on the pet (the overlay warms its colours for a few seconds: Pet3D.softGlow)
    // motes: small, slow and few
    for (let i = 0; i < 7; i++) {
      ctx.spawn({ kind: 'spark', x: ctx.pet.cx + range(ctx, -0.45, 0.45) * ctx.pet.width, y: cy + range(ctx, -0.1, 0.3) * ctx.pet.height, vx: range(ctx, -6, 6) * s, vy: -range(ctx, 10, 22) * s, gravity: 0, drag: 0.2, ttlMs: range(ctx, 2600, 3600), size: range(ctx, 1.6, 2.6) * s, color: pick(ctx, GLOW), delayMs: 300 + i * 260 });
    }
  },
};

const BELLS = ['#ffd166', '#f4c430', '#ffe8a3'];

export const jingle: Trick = {
  id: 'jingle',
  name: 'Jingle',
  description: 'Christmas: a tree and jingling bells.',
  motion: 'hold',
  holdMs: 1600,
  anim: 'happy',
  hidden: true,
  run(ctx) {
    const s = ctx.scale;
    ctx.sticker({ x: ctx.pet.cx - ctx.pet.facing * 0.7 * ctx.pet.width, y: ctx.pet.feetY - 16 * s, text: '🎄', size: 32 * s, ttlMs: 3200 });
    wiggle(ctx, 600);
    // two bells ring above the pet, one after the other, each with a puff of golden sparkles
    for (let i = 0; i < 2; i++) {
      const x = ctx.pet.cx + (i === 0 ? -0.45 : 0.45) * ctx.pet.width;
      const y = Math.max(20 * s, ctx.pet.y - range(ctx, 14, 30) * s);
      ctx.after(i * 300, () => {
        ctx.sticker({ x, y, text: '🔔', size: 22 * s, ttlMs: 1400, rotation: i === 0 ? -0.3 : 0.3 });
        for (let k = 0; k < 8; k++) {
          const a = range(ctx, 0, Math.PI * 2);
          const v = range(ctx, 40, 120) * Math.sqrt(s);
          ctx.spawn({ kind: 'spark', x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v - 30, gravity: 120, drag: 1, ttlMs: range(ctx, 600, 900), size: range(ctx, 2, 3.5) * s, color: pick(ctx, BELLS) });
        }
      });
    }
    ctx.after(700, () => ctx.sticker({ x: ctx.pet.cx, y: ctx.pet.y - 18 * s, text: '⭐', size: 24 * s, ttlMs: 1800 }));
  },
};

export const countdown: Trick = {
  id: 'countdown',
  name: 'Countdown',
  description: 'New Year: a countdown and fireworks.',
  motion: 'hold',
  holdMs: 3000,
  anim: 'happy',
  hidden: true,
  run(ctx) {
    const s = ctx.scale;
    const y = Math.max(24 * s, ctx.pet.y - 22 * s);
    // keycap emoji: they draw in colour like the other stickers (a bare digit would take the page's text colour)
    ['3️⃣', '2️⃣', '1️⃣'].forEach((n, i) => ctx.after(i * 450, () => ctx.sticker({ x: ctx.pet.cx, y, text: n, size: 28 * s, ttlMs: 440 })));
    ctx.after(1350, () => {
      ctx.sticker({ x: ctx.pet.cx, y, text: '🎉', size: 30 * s, ttlMs: 1800 });
      ctx.runTrick('confetti');
      ctx.runTrick('fireworks');
    });
  },
};

export const SEASON_TRICKS: readonly Trick[] = [snowshake, present, spooky, birthday, gotcha, remembrance, jingle, countdown];
