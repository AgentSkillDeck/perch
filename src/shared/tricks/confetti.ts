import { pick, range, type Trick } from './types.js';

const COLORS = ['#ff595e', '#ffca3a', '#8ac926', '#1982c4', '#6a4c93', '#ff924c', '#52d1dc'];

export const confetti: Trick = {
  id: 'confetti',
  name: 'Confetti',
  description: 'A confetti burst with gravity.',
  motion: 'hold',
  holdMs: 1200,
  run(ctx) {
    const n = 70;
    for (let i = 0; i < n; i++) {
      const angle = -Math.PI / 2 + range(ctx, -1.1, 1.1);
      const speed = range(ctx, 260, 720) * Math.sqrt(ctx.scale);
      ctx.spawn({
        kind: 'confetti',
        x: ctx.pet.cx,
        y: ctx.pet.cy,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed,
        gravity: 900,
        drag: 0.9,
        ttlMs: range(ctx, 1800, 2800),
        size: range(ctx, 5, 10) * ctx.scale,
        color: pick(ctx, COLORS),
        rotation: range(ctx, 0, Math.PI * 2),
        spin: range(ctx, -12, 12),
        floorY: ctx.view.height,
        bounce: 0.2,
      });
    }
  },
};
