/**
 * The birds' Fly tricks (Echo the lyrebird, Sunny the cockatoo, the duck) and "Fly to me". Main plans and flies the
 * path (src/shared/behaviour/fly-trick.ts, PetController.flyTrick) and plays the sounds; the overlay only adds a few
 * feathers as the bird takes off. Each is offered only for the species in `species` (tricksFor).
 */
import { range, type Trick, type TrickContext } from './types.js';

const FEATHER: Record<string, string> = { lyrebird: '#8a6a4a', cockatoo: '#fbfaf4', duck: '#f4f0e6' };

/** A few feathers puffing out from under the wings at take-off. */
function feathers(ctx: TrickContext, n: number): void {
  const color = FEATHER[ctx.species] ?? '#f4f0e6';
  for (let i = 0; i < n; i++) {
    ctx.spawn({
      kind: 'puff',
      x: ctx.pet.cx + range(ctx, -ctx.pet.width * 0.3, ctx.pet.width * 0.3),
      y: ctx.pet.feetY - ctx.pet.height * range(ctx, 0.1, 0.45),
      vx: range(ctx, -40, 40),
      vy: range(ctx, -20, 30),
      gravity: 60,
      drag: 0.6,
      ttlMs: 900,
      size: 3.5 * ctx.scale,
      color,
      wobble: 6,
      delayMs: Math.round(i * 40),
    });
  }
}

export const lyrefly: Trick = {
  id: 'lyrefly',
  name: 'Flutter and glide',
  description: 'Flutters up the side of the screen, then glides all the way down with the tail streaming behind.',
  motion: 'flight',
  holdMs: 0,
  anim: 'fly',
  species: ['lyrebird'],
  flight: 'show',
  run: (ctx) => feathers(ctx, 5),
};

export const cockyfly: Trick = {
  id: 'cockyfly',
  name: 'Fly a loop',
  description: 'Takes off with a call, loops the loop with a screech, swoops low and lands with the crest up.',
  motion: 'flight',
  holdMs: 0,
  anim: 'fly',
  species: ['cockatoo'],
  flight: 'show',
  run: (ctx) => feathers(ctx, 7),
};

export const duckfly: Trick = {
  id: 'duckfly',
  name: 'Flap and fly',
  description: 'A quack, a run of hard wingbeats and a short flight to somewhere new.',
  motion: 'flight',
  holdMs: 0,
  anim: 'fly',
  species: ['duck'],
  flight: 'show',
  run: (ctx) => feathers(ctx, 5),
};

export const flytome: Trick = {
  id: 'flytome',
  name: 'Fly to me',
  description: 'Flies over to your pointer and lands beside it.',
  motion: 'flight',
  holdMs: 0,
  anim: 'fly',
  species: ['lyrebird', 'cockatoo', 'duck'],
  flight: 'toMe',
  // asked for, never picked by Random (it would fly to the hand that just tapped it)
  menuOnly: true,
  run: (ctx) => feathers(ctx, 4),
};

export const FLY_TRICKS: readonly Trick[] = [lyrefly, cockyfly, duckfly, flytome];
