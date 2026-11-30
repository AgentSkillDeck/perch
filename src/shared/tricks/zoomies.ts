import { range, type Trick } from './types.js';

export const zoomies: Trick = {
  id: 'zoomies',
  name: 'Zoomies',
  description: 'Runs fast across the screen and back.',
  motion: 'zoomies',
  holdMs: 0,
  run(ctx) {
    // Dust puffs at the start; the state machine does the running.
    for (let i = 0; i < 8; i++) {
      ctx.spawn({
        kind: 'puff',
        x: ctx.pet.cx - ctx.pet.facing * range(ctx, 0, ctx.pet.width * 0.6),
        y: ctx.pet.feetY - range(ctx, 0, 6),
        vx: -ctx.pet.facing * range(ctx, 20, 80),
        vy: -range(ctx, 5, 30),
        ttlMs: range(ctx, 400, 700),
        size: range(ctx, 4, 9) * ctx.scale,
        color: 'rgba(255,255,255,0.8)',
        delayMs: i * 40,
      });
    }
  },
};
