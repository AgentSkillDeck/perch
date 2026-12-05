import { TOUCH_REACTIONS } from '../behaviour/touch.js';
import { range, type Trick, type TrickContext } from './types.js';

/**
 * Touch reactions (src/shared/behaviour/touch.ts) and the menu pose. The body motion is a stage-level transform, so
 * every pet shows it: the built-in rigs, glTF gallery pets and sprite or Codex pets alike. Main plays the pet's own
 * sound for each (muted, DND and quiet hours respected there); these effects never make a sound of their own.
 */

function hearts(ctx: TrickContext, n: number, y: number, delay = 0): void {
  for (let i = 0; i < n; i++) {
    ctx.spawn({ kind: 'heart', x: ctx.pet.cx + range(ctx, -16, 16), y, vx: range(ctx, -8, 8), vy: -55, ttlMs: 1400, size: 10 * ctx.scale, color: '#ff7eb3', wobble: 5, delayMs: delay + i * 160 });
  }
}

/** ease in and out of a held pose over the trick: 0 → 1 → 0 */
function hold(t: number, inShare = 0.18, outShare = 0.2): number {
  if (t < inShare) return t / inShare;
  if (t > 1 - outShare) return Math.max(0, (1 - t) / outShare);
  return 1;
}

export const headpat: Trick = {
  id: 'headpat',
  name: 'Headpat',
  description: 'Leans into the hand, eyes closed.',
  motion: 'hold',
  holdMs: TOUCH_REACTIONS.headpat.holdMs,
  anim: TOUCH_REACTIONS.headpat.anim,
  hidden: true,
  run(ctx) {
    // a small dip and lean toward the hand: pushing the head up into it
    ctx.petTransform(TOUCH_REACTIONS.headpat.holdMs, (t) => {
      const k = hold(t);
      const nuzzle = Math.sin(t * Math.PI * 4) * 0.012 * k;
      return { rotate: -5 * k, scaleY: 1 - 0.035 * k + nuzzle, scaleX: 1 + 0.02 * k };
    });
    hearts(ctx, 2, ctx.pet.y + ctx.pet.height * 0.1, 350);
  },
};

export const bellyUp: Trick = {
  id: 'bellyUp',
  name: 'Belly up',
  description: 'Flops over for a belly rub.',
  motion: 'hold',
  holdMs: TOUCH_REACTIONS.bellyUp.holdMs,
  anim: TOUCH_REACTIONS.bellyUp.anim,
  hidden: true,
  run(ctx) {
    // a happy wriggle on its back (the rig does the flop; sprites rock instead)
    ctx.petTransform(TOUCH_REACTIONS.bellyUp.holdMs, (t) => {
      const k = hold(t, 0.25, 0.2);
      return { dx: Math.sin(t * Math.PI * 7) * 2.5 * k * ctx.scale, scaleX: 1 + 0.04 * k, scaleY: 1 - 0.04 * k };
    });
    hearts(ctx, 3, ctx.pet.y + ctx.pet.height * 0.35, 500);
  },
};

export const sleepyStretch: Trick = {
  id: 'sleepyStretch',
  name: 'Sleepy stretch',
  description: 'A long stretch without waking up.',
  motion: 'hold',
  holdMs: TOUCH_REACTIONS.sleepyStretch.holdMs,
  anim: TOUCH_REACTIONS.sleepyStretch.anim,
  hidden: true,
  run(ctx) {
    ctx.petTransform(TOUCH_REACTIONS.sleepyStretch.holdMs, (t) => {
      const k = Math.sin(Math.min(1, t * 1.15) * Math.PI); // one slow reach out and back
      return { scaleX: 1 + 0.1 * k, scaleY: 1 - 0.07 * k };
    });
  },
};

export const rollOver: Trick = {
  id: 'rollOver',
  name: 'Roll over',
  description: 'Rolls belly-up in its sleep, then curls back up.',
  motion: 'hold',
  holdMs: TOUCH_REACTIONS.rollOver.holdMs,
  anim: TOUCH_REACTIONS.rollOver.anim,
  hidden: true,
  run(ctx) {
    ctx.petTransform(TOUCH_REACTIONS.rollOver.holdMs, (t) => {
      const k = hold(t, 0.2, 0.25);
      return { scaleX: 1 + 0.05 * k, scaleY: 1 - 0.05 * k };
    });
    hearts(ctx, 1, ctx.pet.y + ctx.pet.height * 0.3, 900);
  },
};

/**
 * The pose from the menu: sits pretty and holds still for 8 s, long enough for a photo or a short clip. Kept out of
 * Random (a tap never makes the pet freeze for 8 s); "Tap does" can still pick it.
 */
export const sitPretty: Trick = {
  id: 'sitPretty',
  name: 'Sit pretty',
  description: 'Sits up and holds still for a photo.',
  motion: 'hold',
  holdMs: TOUCH_REACTIONS.sitPretty.holdMs,
  anim: TOUCH_REACTIONS.sitPretty.anim,
  menuOnly: true,
  run(ctx) {
    // sits up tall, chest out, then holds perfectly still
    ctx.petTransform(TOUCH_REACTIONS.sitPretty.holdMs, (t) => {
      const k = hold(t, 0.06, 0.06);
      return { scaleY: 1 + 0.05 * k, scaleX: 1 - 0.02 * k };
    });
    // a little sparkle as it settles into the pose, and another as it lets go
    for (const at of [250, TOUCH_REACTIONS.sitPretty.holdMs - 450]) {
      for (let i = 0; i < 3; i++) {
        const a = (i / 3) * Math.PI * 2 + 0.4;
        ctx.spawn({ kind: 'star', x: ctx.pet.cx + Math.cos(a) * ctx.pet.width * 0.45, y: ctx.pet.y + ctx.pet.height * 0.25 + Math.sin(a) * 8, vx: 0, vy: -12, ttlMs: 700, size: 6 * ctx.scale, color: '#ffd166', spin: 3, delayMs: at + i * 90 });
      }
    }
  },
};
