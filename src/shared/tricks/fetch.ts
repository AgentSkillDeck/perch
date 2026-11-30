import { range, type Trick } from './types.js';

export const fetch: Trick = {
  id: 'fetch',
  name: 'Fetch',
  description: 'Throws a ball; the pet runs to it and brings it back. Click the ball to kick it.',
  motion: 'fetch',
  holdMs: 5000,
  run(ctx) {
    const dir = ctx.pet.facing;
    ctx.ball(
      {
        x: ctx.pet.cx + dir * ctx.pet.width * 0.4,
        y: ctx.pet.cy,
        vx: dir * range(ctx, 320, 520) * Math.sqrt(ctx.scale),
        vy: -range(ctx, 380, 560) * Math.sqrt(ctx.scale),
        radius: 7 * ctx.scale,
        color: '#ff6b35',
        floorY: ctx.pet.feetY,
      },
      (x) => ctx.fetchTarget(x),
    );
  },
};
