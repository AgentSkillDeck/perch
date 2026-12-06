/**
 * Sunny the cockatoo's own hidden tricks (particles and sounds; the rig does the moves, src/renderer/overlay/pets/
 * cockatoo.ts). Kept in their own file so other pets' trick files are untouched.
 *
 * cockydance: head-bobs to a beat, after Snowball (Patel et al. 2009; Keehn et al. 2019): the rig's `dance` anim
 * bobs on DANCE_BPS and changes move every two bars; this adds a music note on every other beat, a happy whistle and
 * a chatter. The double tap, the rare danceBreak signature and dancing to music (src/shared/cockatoo/music.ts) all
 * play it.
 *
 * crestpop: the crest display: a little burst of yellow sparks from the crest as it snaps up.
 */
import { range, type Trick, type TrickContext } from './types.js';

/** The dance's tempo, beats per second (the rig's DANCE_BPS: 116 bpm). */
export const COCKY_BEAT_BPS = 116 / 60;
/** How long a dance lasts. */
export const COCKY_DANCE_MS = 5200;

function beatNotes(ctx: TrickContext, ms: number): void {
  const beatMs = 1000 / COCKY_BEAT_BPS;
  for (let at = 300, i = 0; at < ms - 300; at += beatMs * 2, i++) {
    ctx.spawn({
      kind: 'note',
      x: ctx.pet.cx + (i % 2 ? 1 : -1) * ctx.pet.width * range(ctx, 0.2, 0.4),
      y: ctx.pet.y + ctx.pet.height * 0.2,
      vx: (i % 2 ? 1 : -1) * range(ctx, 10, 25),
      vy: -range(ctx, 45, 75),
      ttlMs: 1200,
      size: 12 * ctx.scale,
      color: '#f2cf2a',
      wobble: 5,
      delayMs: Math.round(at),
    });
  }
}

export const cockydance: Trick = {
  id: 'cockydance',
  name: 'Cockatoo dance',
  description: 'Head-bobs to the beat, a foot lift, a body roll.',
  motion: 'hold',
  holdMs: COCKY_DANCE_MS,
  anim: 'dance',
  hidden: true,
  run(ctx) {
    beatNotes(ctx, COCKY_DANCE_MS);
    ctx.after(2600, () => ctx.sound('cocky-whistle'));
    ctx.after(4300, () => ctx.sound('cocky-chatter'));
  },
};

export const crestpop: Trick = {
  id: 'crestpop',
  name: 'Crest up',
  description: 'The yellow crest snaps up.',
  motion: 'none',
  holdMs: 0,
  anim: 'puff',
  hidden: true,
  run(ctx) {
    for (let i = 0; i < 9; i++) {
      ctx.spawn({
        kind: 'spark',
        x: ctx.pet.cx + range(ctx, -ctx.pet.width * 0.18, ctx.pet.width * 0.18),
        y: ctx.pet.y + ctx.pet.height * range(ctx, 0.02, 0.12),
        vx: range(ctx, -30, 30),
        vy: range(ctx, -70, -35),
        ttlMs: 600,
        size: 3 * ctx.scale,
        color: '#f6d94a',
        delayMs: Math.round(i * 35),
        fade: true,
      });
    }
  },
};
