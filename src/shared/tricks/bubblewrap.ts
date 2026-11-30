import type { Trick } from './types.js';

export const bubblewrap: Trick = {
  id: 'bubblewrap',
  name: 'Bubble wrap',
  description: 'Drops a sheet of bubble wrap next to the pet. Pop them with clicks.',
  motion: 'hold',
  holdMs: 1500,
  relief: true,
  run(ctx) {
    const size = 26 * Math.sqrt(ctx.scale);
    const cols = 8;
    const rows = 5;
    const w = cols * size;
    const side = ctx.pet.cx + ctx.pet.width > ctx.view.width - w - 40 ? -1 : ctx.pet.facing;
    const x = side === 1 ? ctx.pet.x + ctx.pet.width + 24 : ctx.pet.x - 24 - w;
    ctx.bubbleWrap({ x: Math.max(8, Math.min(ctx.view.width - w - 8, x)), y: ctx.pet.feetY - rows * size, cols, rows, bubbleSize: size });
    ctx.bubble('pop them. all of them.', 2200);
  },
};
