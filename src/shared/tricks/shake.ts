import type { Trick } from './types.js';

export const shake: Trick = {
  id: 'shake',
  name: 'Screen shake',
  description: 'Shakes the pet and effects (never other windows).',
  motion: 'hold',
  holdMs: 800,
  run(ctx) {
    ctx.shake(650, 12 * ctx.scale);
    for (let i = 0; i < 10; i++) {
      ctx.spawn({
        kind: 'star',
        x: ctx.pet.cx,
        y: ctx.pet.y,
        vx: Math.cos((i / 10) * Math.PI * 2) * 140,
        vy: Math.sin((i / 10) * Math.PI * 2) * 140 - 60,
        gravity: 500,
        ttlMs: 700,
        size: 6 * ctx.scale,
        color: '#ffd166',
        spin: 6,
      });
    }
  },
};
