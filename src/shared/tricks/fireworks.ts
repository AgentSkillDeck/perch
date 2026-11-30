import { pick, range, type Trick, type TrickContext } from './types.js';

const PALETTES = [
  ['#ff6b6b', '#ffd93d', '#fff'],
  ['#4ecdc4', '#45b7d1', '#dff9fb'],
  ['#c56cf0', '#ff9ff3', '#fff'],
  ['#ffa94d', '#ffd43b', '#fff'],
];

function burst(ctx: TrickContext, x: number, y: number, palette: string[]) {
  const n = 42;
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2 + range(ctx, -0.1, 0.1);
    const speed = range(ctx, 120, 260) * Math.sqrt(ctx.scale);
    ctx.spawn({
      kind: 'spark',
      x,
      y,
      vx: Math.cos(a) * speed,
      vy: Math.sin(a) * speed,
      gravity: 260,
      drag: 1.4,
      ttlMs: range(ctx, 900, 1500),
      size: range(ctx, 2, 4) * ctx.scale,
      color: pick(ctx, palette),
    });
  }
}

export const fireworks: Trick = {
  id: 'fireworks',
  name: 'Fireworks',
  description: 'Two or three bursts above the pet.',
  motion: 'hold',
  holdMs: 2600,
  run(ctx) {
    const count = 2 + Math.floor(ctx.rng() * 2);
    for (let i = 0; i < count; i++) {
      const delay = i * 550;
      const tx = ctx.pet.cx + range(ctx, -220, 220) * Math.sqrt(ctx.scale);
      const ty = Math.max(60, ctx.pet.y - range(ctx, 160, 320) * Math.sqrt(ctx.scale));
      const palette = pick(ctx, PALETTES);
      const riseMs = 520;
      // rocket trail
      for (let k = 0; k < 14; k++) {
        const t = k / 14;
        ctx.spawn({
          kind: 'spark',
          x: ctx.pet.cx + (tx - ctx.pet.cx) * t,
          y: ctx.pet.y + (ty - ctx.pet.y) * t,
          vx: range(ctx, -10, 10),
          vy: range(ctx, 10, 30),
          ttlMs: 320,
          size: 2 * ctx.scale,
          color: '#ffe8a3',
          delayMs: delay + t * riseMs,
        });
      }
      ctx.after(delay + riseMs, () => burst(ctx, tx, ty, palette));
    }
  },
};
