import { isDog } from '../sound-map.js';
import { pick, range, type Trick } from './types.js';

const NOTE_COLORS = ['#ff6b6b', '#ffd166', '#06d6a0', '#118ab2', '#ef476f', '#ffffff'];

export const dance: Trick = {
  id: 'dance',
  name: 'Dance',
  description: 'A little dance with music notes.',
  motion: 'hold',
  holdMs: 3200,
  anim: 'dance',
  run(ctx) {
    ctx.sound('chime');
    const beats = 10;
    for (let i = 0; i < beats; i++) {
      ctx.after(i * 300, () => {
        ctx.spawn({
          kind: 'note',
          x: ctx.pet.cx + range(ctx, -ctx.pet.width * 0.6, ctx.pet.width * 0.6),
          y: ctx.pet.y + range(ctx, 0, 10),
          vx: range(ctx, -20, 20),
          vy: -range(ctx, 60, 110),
          ttlMs: 1600,
          size: 16 * ctx.scale,
          color: pick(ctx, NOTE_COLORS),
          wobble: 8,
        });
      });
    }
    // species flavour: slimes splash, dragons sparkle, dogs kick up dust, frogs ribbit hop
    if (ctx.species === 'dragon') {
      for (let i = 0; i < 12; i++) ctx.spawn({ kind: 'spark', x: ctx.pet.cx, y: ctx.pet.cy, vx: range(ctx, -80, 80), vy: range(ctx, -120, -20), gravity: 200, ttlMs: 900, size: 3 * ctx.scale, color: '#ffb347', delayMs: i * 150 });
    } else if (isDog(ctx.species) || ctx.species === 'cat') {
      for (let i = 0; i < 8; i++) ctx.spawn({ kind: 'puff', x: ctx.pet.cx + range(ctx, -20, 20), y: ctx.pet.feetY, vx: range(ctx, -40, 40), vy: -20, ttlMs: 500, size: 6 * ctx.scale, color: 'rgba(255,255,255,0.8)', delayMs: i * 300 });
    }
  },
};
