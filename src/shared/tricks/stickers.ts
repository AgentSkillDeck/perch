import { pick, range, type Trick } from './types.js';

const STICKERS = ['⭐', '🐾', '🌸', '✨', '🍀', '💫', '🍩', '🧡', '🎈'];

export const stickers: Trick = {
  id: 'stickers',
  name: 'Stickers',
  description: 'Leaves a few stickers on screen that fade after a while. Click one to remove it early.',
  motion: 'hold',
  holdMs: 1200,
  run(ctx) {
    const n = 3 + Math.floor(ctx.rng() * 3);
    const size = 30 * ctx.scale;
    for (let i = 0; i < n; i++) {
      const x = Math.min(ctx.view.width - size, Math.max(size, ctx.pet.cx + range(ctx, -260, 260) * Math.sqrt(ctx.scale)));
      const y = Math.min(ctx.pet.feetY - size / 2, Math.max(size, ctx.pet.cy - range(ctx, 20, 220) * Math.sqrt(ctx.scale)));
      ctx.sticker({ x, y, text: pick(ctx, STICKERS), size, ttlMs: 9000, rotation: range(ctx, -0.5, 0.5) });
    }
  },
};
