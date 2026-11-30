import type { Trick } from './types.js';

export const spin: Trick = {
  id: 'spin',
  name: 'Spin',
  description: 'A turntable spin, like a display stand.',
  motion: 'hold',
  holdMs: 1400,
  anim: 'spin',
  run(ctx) {
    ctx.sound('chime');
    for (let i = 0; i < 10; i++) {
      ctx.spawn({
        kind: 'star',
        x: ctx.pet.cx,
        y: ctx.pet.cy,
        vx: Math.cos((i / 10) * Math.PI * 2) * 110,
        vy: Math.sin((i / 10) * Math.PI * 2) * 110,
        ttlMs: 900,
        size: 5 * ctx.scale,
        color: i % 2 ? '#ffd166' : '#ffffff',
        spin: 5,
        delayMs: i * 60,
      });
    }
  },
};
