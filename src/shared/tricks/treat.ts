import { favouriteFor } from '../food.js';
import type { Trick } from './types.js';

/** Treat puck size and drop height relative to the pet. */
export const TREAT_RADIUS = 9;
export const TREAT_DROP_HEIGHT = 2.2;

/**
 * Hidden feeding trick. Drops a treat puck from above (`ctx.dropX`, else just ahead of the pet);
 * when it lands the pet runs to it using the fetch motion. On arrival the controller decides what
 * happens (eat / absorb / push / bury) and calls `ctx.consume(mode)` — see src/shared/food.ts routeFeed.
 */
export const treat: Trick = {
  id: 'treat',
  name: 'Treat',
  description: 'Drops a treat; the pet runs over to eat it (or not).',
  motion: 'fetch',
  holdMs: 5000,
  hidden: true,
  run(ctx) {
    const fav = favouriteFor(ctx.species);
    const food = ctx.food ?? { id: fav.id, emoji: fav.emoji };
    const r = TREAT_RADIUS * ctx.scale;
    const dir = ctx.pet.facing;
    const ahead = ctx.pet.cx + dir * ctx.pet.width * 1.2;
    const x = Math.max(r * 2, Math.min(ctx.view.width - r * 2, ctx.dropX ?? ahead));
    const y = Math.max(r, ctx.pet.feetY - ctx.pet.height * TREAT_DROP_HEIGHT);
    ctx.ball(
      {
        x,
        y,
        vx: 0,
        vy: 0,
        radius: r,
        color: '#c98a4b',
        floorY: ctx.pet.feetY,
        kind: 'treat',
        emoji: food.emoji,
      },
      (lx) => ctx.fetchTarget(lx),
    );
    ctx.sound('pop');
  },
};
