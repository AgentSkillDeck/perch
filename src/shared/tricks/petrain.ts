import { range, type Trick } from './types.js';

export const petrain: Trick = {
  id: 'petrain',
  name: 'Pet rain',
  description: 'A dozen mini copies of the pet fall from the top and bounce away.',
  motion: 'hold',
  holdMs: 2200,
  run(ctx) {
    const n = 12;
    for (let i = 0; i < n; i++) {
      const size = ctx.pet.width * range(ctx, 0.35, 0.55);
      ctx.spawn({
        kind: 'sprite',
        x: range(ctx, size, ctx.view.width - size),
        y: -size - range(ctx, 0, 200),
        vx: range(ctx, -60, 60),
        vy: range(ctx, 0, 120),
        gravity: 1300,
        ttlMs: range(ctx, 3200, 4200),
        size,
        floorY: ctx.pet.feetY,
        bounce: range(ctx, 0.35, 0.55),
        spin: range(ctx, -2, 2),
        delayMs: i * 120,
      });
    }
  },
};
