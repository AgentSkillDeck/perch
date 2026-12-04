/**
 * The album's reveal (src/main/wardrobe.ts, PetController.revealFind): a ring of gold sparkles around the pet's head
 * while it twirls once to show its new find off. Hidden: never offered in menus or Random.
 * `revealCalm` is the reduced-motion version: three slow sparkles that drift a little, no twirl, no hop.
 */
import { range, type Trick } from './types.js';

const GOLD = ['#ffd166', '#ffe9a3', '#fff4d1', '#f5c542'];

/** smooth 0 → 1 → 0 */
const ease = (t: number) => (t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2);

export const reveal: Trick = {
  id: 'reveal',
  name: 'New find',
  description: 'Sparkles while the pet twirls to show off a new find.',
  motion: 'hold',
  holdMs: 2200,
  anim: 'happy',
  hidden: true,
  run(ctx) {
    const hx = ctx.pet.cx;
    const hy = ctx.pet.y + ctx.pet.height * 0.18;
    const s = Math.sqrt(ctx.scale);
    const n = 12;
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2 + range(ctx, -0.15, 0.15);
      const speed = range(ctx, 70, 130) * s;
      ctx.spawn({
        kind: i % 2 === 0 ? 'star' : 'spark',
        x: hx + Math.cos(a) * ctx.pet.width * 0.18,
        y: hy + Math.sin(a) * ctx.pet.height * 0.12,
        vx: Math.cos(a) * speed,
        vy: Math.sin(a) * speed - 30 * s,
        drag: 0.85,
        ttlMs: range(ctx, 900, 1400),
        size: (i % 2 === 0 ? range(ctx, 8, 12) : range(ctx, 3, 4.5)) * ctx.scale,
        color: GOLD[i % GOLD.length],
        spin: range(ctx, -6, 6),
        delayMs: 250 + (i % 4) * 90,
      });
    }
    // the twirl: once round on the spot with a small hop, so the find is seen from every side
    ctx.petTransform(1500, (t) => ({ spin: ease(t) * 360, dy: -Math.sin(Math.PI * t) * 6 * ctx.scale }));
  },
};

export const revealCalm: Trick = {
  id: 'revealCalm',
  name: 'New find (calm)',
  description: 'A few gentle sparkles by a new find.',
  motion: 'hold',
  holdMs: 1800,
  anim: 'happy',
  hidden: true,
  run(ctx) {
    const hy = ctx.pet.y + ctx.pet.height * 0.15;
    for (let i = 0; i < 3; i++) {
      ctx.spawn({
        kind: 'star',
        x: ctx.pet.cx + (i - 1) * ctx.pet.width * 0.28,
        y: hy - (i === 1 ? 8 : 0) * ctx.scale,
        vx: 0,
        vy: -6,
        ttlMs: 1600,
        size: 9 * ctx.scale,
        color: GOLD[i],
        delayMs: i * 200,
      });
    }
  },
};
