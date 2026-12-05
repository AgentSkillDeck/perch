/**
 * Banjo's sparring match (Play together's rooBoxing special, on the scuffle base). Pure, like the rest of joint.ts.
 *
 * Real kangaroo sparring is play, not a fight (Croft and Snaith 1991, "Boxing in red kangaroos: aggression or play?"):
 * two roos rise tall on their tails, paw and jab at each other, push, grapple round the neck and shoulders, break off,
 * then square up again; the signature move is leaning back on the tail and kicking with both hind feet together.
 * Banjo does all of that, scaled down to stay playful: soft red gloves on, jabs that stop short and puff at the air,
 * pushes that are palm touches, and the kick goes into the air after he has hopped away. "Hop back" is a bound
 * away, a turn, and facing the partner again (kangaroos are commonly said not to move backwards).
 *
 * The match: Banjo bounds in, squares up with a foot thump, a tiny bell; round 1 (jabs, a push, a grapple); a
 * ding-ding and a breather (he hops away); round 2 (stand tall, the tail kick at the air, bound back in, a last
 * flurry); the final bell, a winner pose (the loser bows, a good sport), then the usual make-up nuzzle and hearts.
 * The opponent answers each move in its own character (SPAR_REACT): the cat bats back, the duck flaps and quacks,
 * the corgi play-bows, Echo the lyrebird copies the thump, another kangaroo spars back. A gentle partner (hamster,
 * guinea pig, bunny, and Echo: chemistry.ts gentlePair) gets pat-a-cake: no grapple, no kick, and the little one wins. Nobody is ever hit, and the
 * match is never "decided" for the relationship (contestDecided stays false: the winner is only a pose).
 */
import type { Rng } from '../state-machine.js';
import type { VoiceCue } from './joint-voice.js';
import { clampToFloor, type World, type WorldPet } from './world.js';
import { gentlePair } from './chemistry.js';
import { arrived, finish, idle, other, out, pet, roleOf, say, to, type JointRun, type PetActionOut, type StepResult } from './joint.js';

/** Banjo's own sparring anims (the kangaroo rig draws them; anything else falls back, see SPAR_ANIM_FALLBACK). */
export const SPAR_ANIMS = ['sparGuard', 'sparJab', 'sparPush', 'sparClinch', 'sparKick', 'sparWin', 'sparShadow'] as const;
export type SparAnim = (typeof SPAR_ANIMS)[number];

export function isSparAnim(anim: string): anim is SparAnim {
  return (SPAR_ANIMS as readonly string[]).includes(anim);
}

/** What a rig without the sparring anims plays instead (a gallery pet on a kangaroo's turn, say). */
export const SPAR_ANIM_FALLBACK: Record<SparAnim, string> = {
  sparGuard: 'reach',
  sparJab: 'happy',
  sparPush: 'reach',
  sparClinch: 'happy',
  sparKick: 'hop',
  sparWin: 'dance',
  sparShadow: 'happy',
};

/** How an opponent plays along, in character. Every anim is one its rig draws (tests/household/roo-spar.test.ts). */
export interface SparReact {
  /** squaring up: how it gets ready */
  ready: string;
  /** a jab or the kick comes in: how it dodges */
  dodge: string;
  /** its answer to a push or a grapple */
  answer: string;
  /** its winner pose */
  win: string;
  dodgeCue?: VoiceCue;
  answerCue?: VoiceCue;
  /** copies Banjo's foot thump in its own voice (a sound mimic: the lyrebird) */
  copiesThump?: boolean;
}

export const SPAR_REACT: Record<string, SparReact> = {
  // bats back with a paw, then wins anyway and grooms as if nothing happened
  cat: { ready: 'stare', dodge: 'hop', answer: 'refusePush', win: 'groom', answerCue: 'boop' },
  // the corgi play-bows at everything: the invitation, the dodge and the answer
  dog: { ready: 'bow', dodge: 'bow', answer: 'bow', win: 'dance', dodgeCue: 'excited', answerCue: 'excited' },
  // the retriever and the doodle are dogs on the corgi's rig: the same play-bows (a retriever is all soft mouth and bows)
  retriever: { ready: 'bow', dodge: 'bow', answer: 'bow', win: 'dance', dodgeCue: 'excited', answerCue: 'excited' },
  doodle: { ready: 'bow', dodge: 'bow', answer: 'bow', win: 'dance', dodgeCue: 'excited', answerCue: 'excited' },
  // flaps and quacks
  duck: { ready: 'stare', dodge: 'flap', answer: 'flap', win: 'flap', dodgeCue: 'excited', answerCue: 'excited' },
  // Echo copies the foot thump in its own voice, stamps a little dance, and wins with its tail display
  lyrebird: { ready: 'stare', dodge: 'flap', answer: 'dance', win: 'puff', copiesThump: true },
  // Sunny raises its crest, flaps out of the way, leans back hissing with a squawk, and wins with a dance
  cockatoo: { ready: 'puff', dodge: 'flap', answer: 'offended', win: 'dance', answerCue: 'boop' },
  // another roo spars back, move for move
  kangaroo: { ready: 'sparGuard', dodge: 'sparGuard', answer: 'sparPush', win: 'sparWin', answerCue: 'excited' },
  // rabbits really do box: up on the hind legs, a paw push, a thump
  bunny: { ready: 'stare', dodge: 'hop', answer: 'refusePush', win: 'hop', answerCue: 'boop' },
  hamster: { ready: 'stare', dodge: 'hop', answer: 'refusePush', win: 'happy', dodgeCue: 'whee' },
  // popcorns out of the way
  guineapig: { ready: 'stare', dodge: 'hop', answer: 'refusePush', win: 'hop', dodgeCue: 'whee' },
  // flipper slaps
  penguin: { ready: 'stare', dodge: 'flap', answer: 'flap', win: 'dance', answerCue: 'boop' },
  frog: { ready: 'stare', dodge: 'hop', answer: 'puff', win: 'puff', dodgeCue: 'boop' },
  dragon: { ready: 'stare', dodge: 'flap', answer: 'puff', win: 'flap', answerCue: 'excited' },
  slime: { ready: 'stare', dodge: 'hop', answer: 'puff', win: 'happy', dodgeCue: 'boop' },
};

/** Anyone else (a gallery pet, a species from a newer build): hops about, delighted. */
export const SPAR_REACT_DEFAULT: SparReact = { ready: 'stare', dodge: 'hop', answer: 'happy', win: 'dance', dodgeCue: 'whee' };

export function sparReact(species: string): SparReact {
  return SPAR_REACT[species] ?? SPAR_REACT_DEFAULT;
}

/** The anims a partner of this species may be asked for in a match (household animFor treats them as known). */
export function sparPartnerAnims(species: string): string[] {
  const r = SPAR_REACT[species];
  return r ? [r.ready, r.dodge, r.answer, r.win] : [];
}

/** Banjo's sounds in a match: his own synth voice (sfx.ts) plus the new soft punch-thump and the tiny bell. */
export const SPAR_SFX = { grunt: 'roo-chuff', huff: 'roo-huff', thump: 'thump', punch: 'roo-punch', bell: 'bell' } as const;

/** Beat lengths (ms). Worst case, with both walks timing out, the match fits inside the scuffle's hard stop. */
export const SPAR_MS = {
  inMax: 1800,
  guard: 700,
  jab: 1200,
  push: 900,
  clinch: 1300,
  breakMin: 700,
  breakMax: 1600,
  guard2: 600,
  kick: 1300,
  in2Max: 900,
  flurry: 1000,
  bell: 600,
  win: 1500,
  makeup: 1300,
} as const;

/**
 * Sparring distance, as a share of Banjo's box width: the boxes overlap a little because a body is about half its box
 * wide, which leaves the bodies a hand apart, so the jabs stop just short. Hop-away distance: about a body length.
 */
export const NEAR_GAP = -0.4;
export const FAR_GAP = 0.6;

function standX(a: WorldPet, b: WorldPet, gap: number, w: World, side: number): number {
  return clampToFloor(b.x + side * (b.width / 2 + a.width / 2 + gap * a.width), a, w.floors);
}

/** Who wins the pose: the cat always does (aloof), a gentle little partner does, a kangaroo pair is even, else 50/50. */
export function sparWinner(rooId: string, partnerId: string, partnerSpecies: string, gentle: boolean, rng: Rng): string | null {
  if (partnerSpecies === 'cat' || gentle) return partnerId;
  const r = rng();
  if (r < 0.15) return null; // both bow: a draw
  return r < 0.6 ? rooId : partnerId;
}

/** The partner's beat: its anim plus (sometimes) its voice. A kangaroo partner keeps its gloves up. */
function partnerBeat(id: string, anim: string, holdMs: number, cue?: VoiceCue): PetActionOut[] {
  return [out(id, { type: 'anim', anim, holdMs }), ...(cue ? [say(id, cue)] : [])];
}

/** Banjo's foot thump; a sound mimic partner copies it a beat later in its own voice. */
function thump(rooId: string, partnerId: string, r: SparReact, holdMs = 700): PetActionOut[] {
  const acts: PetActionOut[] = [out(rooId, { type: 'sfx', id: SPAR_SFX.thump })];
  if (r.copiesThump) acts.push(out(partnerId, { type: 'mimic', species: 'kangaroo', sfx: SPAR_SFX.thump }), out(partnerId, { type: 'anim', anim: r.answer, holdMs }));
  return acts;
}

/**
 * One step of the match. Within a beat, each pet's effects come before its anim: the household plays a pet's
 * actions in order, so an effect listed after an anim would wait for the anim to finish. `run.data`: gentle, round,
 * winner (+ target for the walks).
 */
export function stepRooSpar(run: JointRun, w: World, now: number, rng: Rng): StepResult {
  const [kId] = roleOf(run, 'instigator');
  const pId = other(run, kId);
  const k = pet(w, kId);
  const p = pet(w, pId);
  const r = sparReact(p.species);
  const since = now - run.phaseAt;
  const side = k.x <= p.x ? -1 : 1;
  const faceBoth = (): PetActionOut[] => [out(kId, { type: 'face', toward: pId }), out(pId, { type: 'face', toward: kId })];
  const next = (phase: string, actions: PetActionOut[], data: Partial<JointRun['data']> = {}, banter = false): StepResult => ({ run: to(run, phase, now, data), actions, banter, end: null });
  switch (run.phase) {
    case 'start': {
      // Banjo bounds over to sparring distance; the partner turns and gets ready
      const gentle = gentlePair(k.species, p.species);
      const x = standX(k, p, NEAR_GAP, w, side);
      return next('in', [out(kId, { type: 'goTo', x, speed: 'run' }), say(kId, 'excited'), out(pId, { type: 'face', toward: kId }), out(pId, { type: 'anim', anim: r.ready, holdMs: 1000 })], { gentle, round: 1, target: { [kId]: x } });
    }
    case 'in':
      if (!arrived(w, run) && since < SPAR_MS.inMax) return idle(run);
      // squares up: tall on the tail, a foot thump, the bell
      return next('guard', [...faceBoth(), out(kId, { type: 'fx', trick: 'sparbell' }), out(kId, { type: 'anim', anim: 'sparGuard', holdMs: SPAR_MS.guard }), ...thump(kId, pId, r)], { target: undefined });
    case 'guard':
      if (since < SPAR_MS.guard) return idle(run);
      return next('jab', [out(kId, { type: 'fx', trick: 'sparpunch' }), out(kId, { type: 'anim', anim: 'sparJab', holdMs: SPAR_MS.jab }), ...partnerBeat(pId, p.species === 'kangaroo' ? 'sparJab' : r.dodge, SPAR_MS.jab, r.dodgeCue)]);
    case 'jab':
      if (since < SPAR_MS.jab) return idle(run);
      return next('push', [out(kId, { type: 'anim', anim: 'sparPush', holdMs: SPAR_MS.push }), out(kId, { type: 'sfx', id: SPAR_SFX.grunt }), ...partnerBeat(pId, r.answer, SPAR_MS.push, r.answerCue)]);
    case 'push':
      if (since < SPAR_MS.push) return idle(run);
      // pat-a-cake for a gentle partner: no grapple
      if (run.data.gentle) return breakOff(run, w, now, kId, pId, k, p, side, r);
      return next('clinch', [out(kId, { type: 'anim', anim: 'sparClinch', holdMs: SPAR_MS.clinch }), out(kId, { type: 'sfx', id: SPAR_SFX.grunt }), out(pId, { type: 'anim', anim: p.species === 'kangaroo' ? 'sparClinch' : r.answer, holdMs: SPAR_MS.clinch })]);
    case 'clinch':
      if (since < SPAR_MS.clinch) return idle(run);
      return breakOff(run, w, now, kId, pId, k, p, side, r);
    case 'break':
      if ((!arrived(w, run) && since < SPAR_MS.breakMax) || since < SPAR_MS.breakMin) return idle(run);
      // round 2: squares up again with a foot thump, the bell
      return next('guard2', [...faceBoth(), out(kId, { type: 'fx', trick: 'sparbell' }), out(kId, { type: 'anim', anim: 'sparGuard', holdMs: SPAR_MS.guard2 }), ...thump(kId, pId, r, SPAR_MS.guard2), ...(r.copiesThump ? [] : [out(pId, { type: 'anim', anim: r.ready, holdMs: SPAR_MS.guard2 })])], { target: undefined, round: 2 });
    case 'guard2': {
      if (since < SPAR_MS.guard2) return idle(run);
      if (!run.data.gentle) {
        // the signature: leans back on the tail and kicks both feet at the air (the partner is a body length away)
        return next('kick', [out(kId, { type: 'fx', trick: 'sparkick' }), out(kId, { type: 'anim', anim: 'sparKick', holdMs: SPAR_MS.kick }), ...partnerBeat(pId, r.dodge, SPAR_MS.kick, r.dodgeCue ?? 'whee')]);
      }
      return flurryIn(run, w, now, kId, k, p, side);
    }
    case 'kick':
      if (since < SPAR_MS.kick) return idle(run);
      return flurryIn(run, w, now, kId, k, p, side);
    case 'in2':
      if (!arrived(w, run) && since < SPAR_MS.in2Max) return idle(run);
      return next('flurry', [...faceBoth(), out(kId, { type: 'fx', trick: 'sparpunch' }), out(kId, { type: 'anim', anim: 'sparJab', holdMs: SPAR_MS.flurry }), out(kId, { type: 'sfx', id: SPAR_SFX.grunt }), ...partnerBeat(pId, p.species === 'kangaroo' ? 'sparJab' : r.answer, SPAR_MS.flurry)], { target: undefined });
    case 'flurry':
      if (since < SPAR_MS.flurry) return idle(run);
      // the final bell: ding-ding-ding
      return next('bell', [out(kId, { type: 'fx', trick: 'sparbell3' }), out(kId, { type: 'anim', anim: 'sparGuard', holdMs: SPAR_MS.bell }), out(pId, { type: 'anim', anim: 'sit', holdMs: SPAR_MS.bell })], { winner: sparWinner(kId, pId, p.species, run.data.gentle === true, rng) });
    case 'bell': {
      if (since < SPAR_MS.bell) return idle(run);
      const win = run.data.winner ?? null;
      const acts: PetActionOut[] = [...faceBoth()];
      if (!win) {
        // a draw: both bow
        acts.push(out(kId, { type: 'anim', anim: 'bow', holdMs: SPAR_MS.win }), out(pId, { type: 'anim', anim: 'bow', holdMs: SPAR_MS.win }), say(kId, 'proud'));
      } else {
        const lose = win === kId ? pId : kId;
        const winAnim = win === kId ? 'sparWin' : r.win;
        acts.push(out(win, { type: 'fx', trick: 'sparwin' }), out(win, { type: 'anim', anim: winAnim, holdMs: SPAR_MS.win }), say(win, 'proud'), out(lose, { type: 'anim', anim: 'bow', holdMs: SPAR_MS.win }));
      }
      return next('win', acts);
    }
    case 'win':
      if (since < SPAR_MS.win) return idle(run);
      // make-up: a sniff and hearts, then the pair banter
      return next('makeup', [...faceBoth(), out(kId, { type: 'fx', trick: 'hearts' }), out(pId, { type: 'fx', trick: 'hearts' }), out(kId, { type: 'anim', anim: 'sniff', holdMs: 1000 }), out(pId, { type: 'anim', anim: 'sniff', holdMs: 1000 })], {}, true);
    case 'makeup':
      if (since < SPAR_MS.makeup) return idle(run);
      return finish(run, 'completed', [], { contestDecided: false });
  }
  return idle(run);
}

/** The break between rounds: ding-ding, Banjo bounds a body length away (he cannot step back) and catches his breath. */
function breakOff(run: JointRun, w: World, now: number, kId: string, pId: string, k: WorldPet, p: WorldPet, side: number, r: SparReact): StepResult {
  const x = standX(k, p, FAR_GAP, w, side);
  const target: Record<string, number> = { [kId]: x };
  const actions: PetActionOut[] = [out(kId, { type: 'fx', trick: 'sparbell2' }), out(kId, { type: 'goTo', x, speed: 'run' }), out(kId, { type: 'sfx', id: SPAR_SFX.huff })];
  // backed against a wall: the partner hops a little the other way too, so the kick still lands on air
  if (Math.abs(x - p.x) - (k.width + p.width) / 2 < 0.45 * k.width) {
    const px = clampToFloor(p.x - side * FAR_GAP * p.width, p, w.floors);
    target[pId] = px;
    actions.push(out(pId, { type: 'goTo', x: px, speed: 'walk' }), out(pId, { type: 'face', toward: kId }));
  }
  actions.push(out(pId, { type: 'anim', anim: r.ready === 'bow' ? 'happy' : 'sit', holdMs: SPAR_MS.breakMin }));
  return { run: to(run, 'break', now, { target }), actions, banter: false, end: null };
}

/** Round 2's last exchange: Banjo bounds back in to sparring distance. */
function flurryIn(run: JointRun, w: World, now: number, kId: string, k: WorldPet, p: WorldPet, side: number): StepResult {
  const x = standX(k, p, NEAR_GAP, w, side);
  return { run: to(run, 'in2', now, { target: { [kId]: x } }), actions: [out(kId, { type: 'goTo', x, speed: 'run' })], banter: false, end: null };
}
