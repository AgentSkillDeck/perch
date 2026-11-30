import { PATTERNS, patternLength } from '../breathing.js';
import type { Trick } from './types.js';

export const BREATHE_CYCLES = 3;
export const BREATHE_PATTERN = '478';

/** 3 cycles of 4-7-8 ≈ 57 s. The rig reads pose.breath from the same pattern. */
export const breathe: Trick = {
  id: 'breathe',
  name: 'Breathe with me',
  description: 'A minute of slow 4-7-8 breathing together.',
  motion: 'hold',
  holdMs: patternLength(PATTERNS[BREATHE_PATTERN]) * BREATHE_CYCLES * 1000 + 1500,
  anim: 'breathe',
  relief: true,
  run(ctx) {
    const pattern = PATTERNS[BREATHE_PATTERN];
    let at = 0;
    for (let c = 0; c < BREATHE_CYCLES; c++) {
      for (const ph of pattern) {
        const when = at;
        ctx.after(when, () => ctx.bubble(ph.label, ph.seconds * 1000 - 100));
        at += ph.seconds * 1000;
      }
    }
    ctx.after(at, () => ctx.bubble('nice. you did that.', 2500));
    ctx.after(at + 200, () => {
      for (let i = 0; i < 8; i++) ctx.spawn({ kind: 'heart', x: ctx.pet.cx, y: ctx.pet.y, vx: (i - 4) * 12, vy: -70, ttlMs: 1800, size: 12 * ctx.scale, color: '#ff7eb3', wobble: 6, delayMs: i * 80 });
    });
  },
};
