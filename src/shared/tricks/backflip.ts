import { range, type Trick } from './types.js';

export const backflip: Trick = {
  id: 'backflip',
  name: 'Backflip',
  description: 'A squash, a hop and a full spin.',
  motion: 'hold',
  holdMs: 1100,
  run(ctx) {
    const height = 70 * ctx.scale;
    const facing = ctx.pet.facing;
    ctx.petTransform(1000, (t) => {
      // 0-0.15 squash, 0.15-0.85 in the air spinning, 0.85-1 land + squash
      if (t < 0.15) {
        const k = t / 0.15;
        return { scaleX: 1 + 0.25 * k, scaleY: 1 - 0.3 * k };
      }
      if (t < 0.85) {
        const k = (t - 0.15) / 0.7;
        return {
          dy: -Math.sin(Math.PI * k) * height,
          rotate: -360 * k * facing,
          scaleX: 1,
          scaleY: 1,
        };
      }
      const k = (t - 0.85) / 0.15;
      return { scaleX: 1 + 0.25 * (1 - k), scaleY: 1 - 0.25 * (1 - k) };
    });
    ctx.after(880, () => {
      for (let i = 0; i < 6; i++) {
        ctx.spawn({
          kind: 'puff',
          x: ctx.pet.cx + range(ctx, -ctx.pet.width * 0.5, ctx.pet.width * 0.5),
          y: ctx.pet.feetY - 2,
          vx: range(ctx, -40, 40),
          vy: -range(ctx, 10, 40),
          ttlMs: 500,
          size: range(ctx, 5, 9) * ctx.scale,
          color: 'rgba(255,255,255,0.85)',
        });
      }
    });
  },
};
