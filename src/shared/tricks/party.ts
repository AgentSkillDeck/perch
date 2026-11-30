import type { Trick } from './types.js';

export const party: Trick = {
  id: 'party',
  name: 'Party mode',
  description: 'Everything at once, briefly, with disco lights.',
  motion: 'hold',
  holdMs: 6500,
  anim: 'dance',
  relief: true,
  run(ctx) {
    ctx.disco(true);
    ctx.sound('chime');
    ctx.runTrick('confetti');
    ctx.after(400, () => ctx.runTrick('dance'));
    ctx.after(900, () => ctx.runTrick('fireworks'));
    ctx.after(1800, () => ctx.runTrick('hearts'));
    ctx.after(2600, () => ctx.runTrick('petrain'));
    ctx.after(3800, () => ctx.runTrick('confetti'));
    ctx.after(4600, () => ctx.runTrick('stickers'));
    ctx.after(6000, () => ctx.disco(false));
  },
};
