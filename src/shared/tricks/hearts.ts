import { range, type Trick } from './types.js';

const COLORS = ['#ff5c8a', '#ff7eb3', '#ff3b6b', '#ffa6c9'];

export const hearts: Trick = {
  id: 'hearts',
  name: 'Hearts',
  description: 'Hearts float up from the pet.',
  motion: 'hold',
  holdMs: 1500,
  run(ctx) {
    const n = 8 + Math.floor(ctx.rng() * 5);
    for (let i = 0; i < n; i++) {
      ctx.spawn({
        kind: 'heart',
        x: ctx.pet.cx + range(ctx, -ctx.pet.width * 0.4, ctx.pet.width * 0.4),
        y: ctx.pet.y + range(ctx, 0, ctx.pet.height * 0.3),
        vx: range(ctx, -12, 12),
        vy: -range(ctx, 55, 110) * Math.sqrt(ctx.scale),
        ttlMs: range(ctx, 1400, 2200),
        size: range(ctx, 10, 18) * ctx.scale,
        color: COLORS[i % COLORS.length],
        wobble: range(ctx, 4, 10),
        delayMs: i * 70,
      });
    }
  },
};
