/**
 * Banjo's sparring effects (household/roo-spar.ts and his cursor shadow-box). Particles and sounds only, all hidden:
 * - sparbell / sparbell2 / sparbell3: the tiny ring bell over the pair, one, two or three dings;
 * - sparpunch: a puff of air off each soft jab (they stop short), with a gloved punch-thump on two of them;
 * - sparkick: the lean-back tail kick at the air: a whoosh of puffs in front at foot height, a thump on landing;
 * - sparwin: a little burst of gold stars over the winner;
 * - cursorspar: the solo shadow-box at a lingering cursor (the rig's sparShadow), puffs toward the cursor side.
 * Nothing in them is a hit: every puff is in the air between the pets, never on one.
 */
import { range, type Trick, type TrickContext } from './types.js';

/** The bell sits over the gap in front of the pet (where its partner is), a little above head height. */
function bell(ctx: TrickContext, dings: number): void {
  const x = ctx.pet.cx + ctx.pet.facing * ctx.pet.width * 0.75;
  const y = ctx.pet.y - 6 * ctx.scale;
  for (let i = 0; i < dings; i++) {
    ctx.after(i * 220, () => {
      ctx.sound('bell');
      ctx.spawn({ kind: 'emoji', text: '🔔', x, y, vx: 0, vy: -6, ttlMs: 420, size: 11 * ctx.scale, wobble: 3, fade: true, rotation: (i % 2 ? 1 : -1) * 0.25 });
      // two tiny ring lines either side
      for (const s of [-1, 1]) ctx.spawn({ kind: 'spark', x: x + s * 8 * ctx.scale, y: y - 2, vx: s * 40, vy: -20, ttlMs: 260, size: 2 * ctx.scale, color: '#ffd166' });
    });
  }
}

export const sparbell: Trick = { id: 'sparbell', name: 'Ring bell', description: 'Ding: round on.', motion: 'hold', holdMs: 500, anim: 'sparGuard', hidden: true, run: (ctx) => bell(ctx, 1) };
export const sparbell2: Trick = { id: 'sparbell2', name: 'Ring bell, twice', description: 'Ding-ding: a breather.', motion: 'hold', holdMs: 600, anim: 'sparGuard', hidden: true, run: (ctx) => bell(ctx, 2) };
export const sparbell3: Trick = { id: 'sparbell3', name: 'Ring bell, final', description: 'Ding-ding-ding: that is the match.', motion: 'hold', holdMs: 800, anim: 'sparGuard', hidden: true, run: (ctx) => bell(ctx, 3) };

/** Puffs of air off alternating jabs, `n` of them every `every` ms from `from`; a punch-thump on two. */
function jabPuffs(ctx: TrickContext, n: number, from: number, every: number, reach = 0.5): void {
  const dir = ctx.pet.facing;
  for (let i = 0; i < n; i++) {
    ctx.spawn({
      kind: 'puff',
      x: ctx.pet.cx + dir * ctx.pet.width * (reach + (i % 2) * 0.05),
      y: ctx.pet.y + ctx.pet.height * (0.36 + (i % 2) * 0.06),
      vx: dir * range(ctx, 40, 70),
      vy: range(ctx, -12, 6),
      ttlMs: 300,
      size: 6 * ctx.scale,
      color: 'rgba(255,255,255,0.85)',
      delayMs: from + i * every,
    });
  }
  ctx.after(from, () => ctx.sound('roo-punch'));
  ctx.after(from + every * 2, () => ctx.sound('roo-punch'));
}

export const sparpunch: Trick = {
  id: 'sparpunch',
  name: 'Jabs',
  description: 'Soft jabs at the air.',
  motion: 'hold',
  holdMs: 1200,
  anim: 'sparJab',
  hidden: true,
  run: (ctx) => jabPuffs(ctx, 4, 120, 270),
};

export const sparkick: Trick = {
  id: 'sparkick',
  name: 'Tail kick',
  description: 'Leans back on the tail, both feet at the air.',
  motion: 'hold',
  holdMs: 1200,
  anim: 'sparKick',
  hidden: true,
  run(ctx) {
    const dir = ctx.pet.facing;
    // the kick goes out at ~0.45 s (kangaroo.ts sparKick): a fan of whoosh puffs at foot height, in the air ahead
    for (let i = 0; i < 6; i++) {
      ctx.spawn({
        kind: 'puff',
        x: ctx.pet.cx + dir * ctx.pet.width * (0.45 + i * 0.07),
        y: ctx.pet.feetY - ctx.pet.height * (0.25 + 0.05 * Math.sin(i)),
        vx: dir * range(ctx, 60, 110),
        vy: range(ctx, -20, 10),
        ttlMs: 340,
        size: range(ctx, 6, 9) * ctx.scale,
        color: 'rgba(250,248,244,0.9)',
        delayMs: 430 + i * 25,
      });
    }
    // lands back on all fours of feet and tail: a little dust and the foot thump
    ctx.after(900, () => {
      ctx.sound('thump');
      for (let i = 0; i < 5; i++) ctx.spawn({ kind: 'puff', x: ctx.pet.cx + range(ctx, -ctx.pet.width * 0.4, ctx.pet.width * 0.4), y: ctx.pet.feetY - 2, vx: range(ctx, -30, 30), vy: range(ctx, -18, -4), ttlMs: 380, size: 5 * ctx.scale, color: 'rgba(214,206,194,0.85)' });
    });
  },
};

export const sparwin: Trick = {
  id: 'sparwin',
  name: 'Winner',
  description: 'The winner pose.',
  motion: 'hold',
  holdMs: 1600,
  anim: 'sparWin',
  hidden: true,
  run(ctx) {
    for (let i = 0; i < 7; i++) {
      const a = -Math.PI / 2 + ((i - 3) / 3) * 0.9;
      ctx.spawn({ kind: 'star', x: ctx.pet.cx, y: ctx.pet.y + 2, vx: Math.cos(a) * range(ctx, 60, 100), vy: Math.sin(a) * range(ctx, 60, 100), gravity: 160, ttlMs: 700, size: range(ctx, 5, 7) * ctx.scale, color: '#ffd166', spin: 6, delayMs: 150 + i * 40 });
    }
  },
};

/**
 * Solo: Banjo shadow-boxes the mouse cursor lingering beside him (main: shared/behaviour/cursor-spar.ts decides
 * when). He faces it, rises tall, jab-jab, a push, a little weave, a proud chuff. ~3 s; the jabs land on air.
 */
export const cursorspar: Trick = {
  id: 'cursorspar',
  name: 'Shadow-box the cursor',
  description: 'Jabs at the pointer. Misses, on purpose.',
  motion: 'hold',
  holdMs: 3000,
  anim: 'sparShadow',
  hidden: true,
  run(ctx) {
    // sparShadow: rise 0-0.4 s, jabs 0.45-1.6 s, push at 1.8 s, weave 2.1-2.6 s
    jabPuffs(ctx, 4, 500, 280, 0.55);
    const dir = ctx.pet.facing;
    for (const s of [-1, 1]) ctx.spawn({ kind: 'puff', x: ctx.pet.cx + dir * ctx.pet.width * 0.6, y: ctx.pet.y + ctx.pet.height * (0.42 + s * 0.04), vx: dir * 80, vy: s * 8, ttlMs: 320, size: 7 * ctx.scale, color: 'rgba(255,255,255,0.85)', delayMs: 1820 });
  },
};

export const SPAR_TRICKS: readonly Trick[] = [sparbell, sparbell2, sparbell3, sparpunch, sparkick, sparwin, cursorspar];
