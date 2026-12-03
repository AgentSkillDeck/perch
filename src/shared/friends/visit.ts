/**
 * A visit (design/desk-friends.md §3): a guest pet from a pet card walks in from the screen edge, greets your pet,
 * plays one joint behaviour with it, stays a while, waves and walks out. Pure: no Electron, no timers; main feeds
 * events and `now`, and applies the actions (src/main/household.ts).
 *
 * Every phase has a deadline, so a walk that never finishes or a joint that never starts cannot strand a guest.
 * A visitor is never a household pet: it is not in settings.pets, does not count toward the pet cap, and nothing
 * about it is saved.
 */
import type { Rng } from '../state-machine.js';

export type VisitPhase = 'arrive' | 'greet' | 'play' | 'stay' | 'wave' | 'leave' | 'gone';

export interface Visit {
  guestId: string;
  phase: VisitPhase;
  phaseAt: number;
  startedAt: number;
  /** how long the guest hangs around after playing */
  stayMs: number;
  /** the joint this phase started, waiting for it to end */
  jointPending: boolean;
}

export const VISIT = {
  /** walking in from the edge */
  arriveMaxMs: 25_000,
  /** the greet joint, or the fallback hello */
  greetMaxMs: 15_000,
  /** one joint behaviour (followLeader is at most 16 s, plus walking) */
  playMaxMs: 40_000,
  stayMs: [150_000, 270_000] as const,
  waveMs: 2_500,
  leaveMaxMs: 25_000,
  /** after a failed greet: a short pause before playing */
  helloMs: 2_000,
} as const;

export type VisitEvent =
  | { type: 'tick' }
  /** the guest reached its walk target (arrive, leave) */
  | { type: 'arrived' }
  /** the joint this phase started ended */
  | { type: 'jointEnded' }
  /** the joint could not start */
  | { type: 'jointFailed' }
  /** the user said goodbye early */
  | { type: 'sendHome' }
  /** shy, paused, fullscreen, quitting: the guest leaves now, no walk */
  | { type: 'interrupt' };

export type VisitAction =
  | { type: 'walkIn' }
  | { type: 'startJoint'; defId: string }
  | { type: 'hello' }
  | { type: 'wave' }
  | { type: 'walkOut' }
  | { type: 'remove' };

export interface VisitStep {
  visit: Visit;
  actions: VisitAction[];
}

export interface VisitCtx {
  reducedMotion: boolean;
  /** walking around is on and the pets may travel */
  travelAllowed: boolean;
}

/** The one joint behaviour a visit plays: a walk together when travel is allowed, else copycat. Both are gentle. */
export function pickVisitPlay(ctx: VisitCtx): string {
  return ctx.travelAllowed && !ctx.reducedMotion ? 'followLeader' : 'copycat';
}

export function startVisit(guestId: string, now: number, rng: Rng): VisitStep {
  const [lo, hi] = VISIT.stayMs;
  const visit: Visit = { guestId, phase: 'arrive', phaseAt: now, startedAt: now, stayMs: Math.round(lo + (hi - lo) * rng()), jointPending: false };
  return { visit, actions: [{ type: 'walkIn' }] };
}

function enter(v: Visit, phase: VisitPhase, now: number, ctx: VisitCtx): VisitStep {
  const visit: Visit = { ...v, phase, phaseAt: now, jointPending: false };
  switch (phase) {
    case 'greet':
      return { visit: { ...visit, jointPending: true }, actions: [{ type: 'startJoint', defId: 'greet' }] };
    case 'play':
      return { visit: { ...visit, jointPending: true }, actions: [{ type: 'startJoint', defId: pickVisitPlay(ctx) }] };
    case 'wave':
      return { visit, actions: [{ type: 'wave' }] };
    case 'leave':
      return { visit, actions: [{ type: 'walkOut' }] };
    case 'gone':
      return { visit, actions: [{ type: 'remove' }] };
    default:
      return { visit, actions: [] };
  }
}

/** How long the current phase may last before it moves on by itself. */
export function phaseDeadline(v: Visit): number {
  switch (v.phase) {
    case 'arrive':
      return v.phaseAt + VISIT.arriveMaxMs;
    case 'greet':
      return v.phaseAt + (v.jointPending ? VISIT.greetMaxMs : VISIT.helloMs);
    case 'play':
      return v.phaseAt + VISIT.playMaxMs;
    case 'stay':
      return v.phaseAt + v.stayMs;
    case 'wave':
      return v.phaseAt + VISIT.waveMs;
    case 'leave':
      return v.phaseAt + VISIT.leaveMaxMs;
    case 'gone':
      return Infinity;
  }
}

const NEXT: Record<VisitPhase, VisitPhase> = { arrive: 'greet', greet: 'play', play: 'stay', stay: 'wave', wave: 'leave', leave: 'gone', gone: 'gone' };

export function stepVisit(v: Visit, ev: VisitEvent, now: number, ctx: VisitCtx): VisitStep {
  if (v.phase === 'gone') return { visit: v, actions: [] };
  if (ev.type === 'interrupt') return enter(v, 'gone', now, ctx);
  if (ev.type === 'sendHome') {
    // already on the way out: nothing to do; still walking in: turn round without the wave
    if (v.phase === 'wave' || v.phase === 'leave') return { visit: v, actions: [] };
    return enter(v, v.phase === 'arrive' ? 'leave' : 'wave', now, ctx);
  }
  switch (ev.type) {
    case 'arrived':
      if (v.phase === 'arrive' || v.phase === 'leave') return enter(v, NEXT[v.phase], now, ctx);
      break;
    case 'jointEnded':
      if ((v.phase === 'greet' || v.phase === 'play') && v.jointPending) return enter(v, NEXT[v.phase], now, ctx);
      break;
    case 'jointFailed':
      if (v.phase === 'greet' && v.jointPending) {
        // no greet joint (the host is busy or cannot): the guest says hello on its own, then they play
        return { visit: { ...v, phaseAt: now, jointPending: false }, actions: [{ type: 'hello' }] };
      }
      if (v.phase === 'play' && v.jointPending) return enter(v, 'stay', now, ctx);
      break;
    case 'tick':
      if (now >= phaseDeadline(v)) return enter(v, NEXT[v.phase], now, ctx);
      break;
  }
  return { visit: v, actions: [] };
}

// ---------------------------------------------------------------- may a guest come in?

export type HostRefusal = 'visiting' | 'paused' | 'shy' | 'fullscreen' | 'noRoom';

export interface HostState {
  /** a visit is on already */
  visiting: boolean;
  paused: boolean;
  /** hidden for the camera or a screen share */
  shy: boolean;
  fullscreen: boolean;
  /** pets on screen now (residents) */
  pets: number;
  /** the most pets the overlay draws at once, visitors included */
  maxOnScreen: number;
}

export type HostResult = { ok: true } | { ok: false; reason: HostRefusal; message: string };

/** One visitor at a time, only when the pets are out. Visitors do not count toward the household's pet cap. */
export function canHost(h: HostState, guestName: string): HostResult {
  const who = guestName || 'Your visitor';
  const no = (reason: HostRefusal, message: string): HostResult => ({ ok: false, reason, message });
  if (h.visiting) return no('visiting', `Someone is visiting already. ${who} can come once they've gone home.`);
  if (h.paused) return no('paused', `Perch is paused. Resume it and ${who} can come over.`);
  if (h.shy) return no('shy', `Your pet is hiding for the camera. Try again in a bit.`);
  if (h.fullscreen) return no('fullscreen', `Something is fullscreen. Try again when it's closed.`);
  if (h.pets + 1 > h.maxOnScreen) return no('noRoom', `There's no room on the desk right now. Try again with fewer pets out.`);
  return { ok: true };
}

/** What the guest says. Short, warm, species-neutral. */
export const VISIT_HELLO = ['Hi! Just visiting.', 'Hello! Nice desk.', 'Hi there! Came to say hello.', 'Hello, friend!'] as const;
export const VISIT_BYE = ['Bye! Thanks for having me.', 'Time to head home. Bye!', 'See you soon!', 'Bye bye! That was fun.'] as const;

export function pickLine(pool: readonly string[], rng: Rng): string {
  return pool[Math.min(pool.length - 1, Math.floor(rng() * pool.length))];
}
