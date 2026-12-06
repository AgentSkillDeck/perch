import { isDog } from '../sound-map.js';
import type { Trick } from './types.js';

export const wave: Trick = {
  id: 'wave',
  name: 'Wave',
  description: 'Says hi with a paw, flipper or wing.',
  motion: 'hold',
  holdMs: 1600,
  anim: 'wave',
  run(ctx) {
    ctx.after(200, () => ctx.bubble(ctx.species === 'duck' ? 'quack!' : isDog(ctx.species) ? 'hi hi hi' : 'hi!', 1400));
    if (ctx.species === 'duck') ctx.sound('quack');
    else if (isDog(ctx.species)) ctx.sound('woof');
  },
};
