import { pick, type Trick } from './types.js';

export const FALLBACK_QUIPS = ['hi!', '...', 'snack?', 'hm.', 'zzz?', 'nice wallpaper', 'what are we doing'];

export const bubble: Trick = {
  id: 'bubble',
  name: 'Speech bubble',
  description: 'Says one of its quips.',
  motion: 'hold',
  holdMs: 2200,
  run(ctx) {
    const list = ctx.quips.length ? ctx.quips : FALLBACK_QUIPS;
    ctx.bubble(pick(ctx, list), 2800);
  },
};
