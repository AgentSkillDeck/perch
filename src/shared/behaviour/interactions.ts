/**
 * Interaction router (BEHAVIOUR_SPEC §6.1). Turns gestures into reactions,
 * need effects, ruffle and line requests. Pure; the caller owns the clock.
 *
 * Ruffle: `route` adds each delta to `state.ruffle` and reports it in
 * `out.ruffleDelta`. It does not decay ruffle; the controller runs
 * `decayRuffle` (mood.ts) on its own tick.
 */
import type { Rng } from '../state-machine.js';
import { INTERACTION_EFFECTS, scaleEffects } from './needs.js';
import { RUFFLE_PER_BONK, RUFFLE_PER_THROW } from './mood.js';
import type { Needs, Trigger } from './vocab.js';

export type Interaction =
  | { kind: 'press' }
  | { kind: 'tap' }
  | { kind: 'doubleTap' }
  | { kind: 'squishStart' }
  | { kind: 'squishEnd'; heldMs: number }
  | { kind: 'dragEnd'; vx: number; vy: number }
  | { kind: 'landed'; impact: number }
  | { kind: 'rub'; intensity: number; activeMs: number }
  | { kind: 'rubEnd' }
  | { kind: 'fetchDone' }
  | { kind: 'chat' }
  | { kind: 'voice' };

export type BonkLevel = 0 | 1 | 2 | 3 | 4 | 5;

export interface InteractionState {
  streak: number;
  lastTapAt: number;
  bonkLevel: BonkLevel;
  /** ms epochs of faints (rolling hour) */
  faintTimes: number[];
  /** ms epochs of throws (rolling minute) */
  throwTimes: number[];
  /** taps since the app started (feeds the `{tap_count}` slot and the every-3rd-tap rule) */
  tapCount: number;
  lastLineAt: number;
  ruffle: number;
  // --- extensions ---
  /** when the current faint started; null when not fainted */
  faintAt: number | null;
  /** a throw is in the air; resolved on `landed` */
  airborneThrow: boolean;
  /** third throw within 60 s: play dizzy before the shrug on landing */
  dizzyOnLand: boolean;
  /** last `rub` sample time; null when not being petted */
  lastRubAt: number | null;
  petLongDone: boolean;
  petNapDone: boolean;
  /** the `pet` line plays once per session */
  petLineDone: boolean;
  /** bonks since the last trick: fast clicking still gets a trick every TRICK_EVERY_BONKS clicks (optional: older saved states) */
  bonksSinceTrick?: number;
}

export interface ReactionOut {
  /** key in species.reactions, e.g. 'tap', 'bonk3', 'throwLand'; null = nothing to play */
  reaction: string | null;
  /** true only for a plain tap (not a bonk) */
  runTapDoes: boolean;
  needFx: Partial<Needs>;
  ruffleDelta: number;
  line: { trigger: Trigger; level?: number } | null;
  hitStopMs: number;
  /** after the reaction, walk ~150 px away (if travel is allowed) */
  walkAway: boolean;
  /** a second reaction to play after `reaction` (e.g. dizzy → throwLand) */
  then: string | null;
  /** petting reached 90 s: the pet should nap */
  nap: boolean;
  /** squish release held > 1.5 s: add hearts */
  hearts: boolean;
}

export const STREAK_WINDOW_MS = 1500;
export const BONK_FROM_STREAK = 3;
export const RECOVER_AFTER_MS = 4000;
export const FAINT_HOLD_MS = 2500;
export const MAX_FAINTS_PER_HOUR = 3;
export const THROW_SPEED = 900;
export const THROW_WINDOW_MS = 60_000;
export const DIZZY_ON_THROW_N = 3;
export const TAP_LINE_EVERY = 3;
/** Clicking fast makes the pet dizzy or grumpy, but every this-many bonks it does a trick anyway (owner: "at least it runs after 3 or 4"). */
export const TRICK_EVERY_BONKS = 3;
export const TAP_LINE_GAP_MS = 8000;
export const PET_LONG_MS = 45_000;
export const PET_NAP_MS = 90_000;
export const PET_LINE_AFTER_MS = 5000;
export const PET_LONG_TIREDNESS = 0.15;
export const WALK_AWAY_PX = 150;
export const HOUR_MS = 3_600_000;

export function defaultInteractionState(): InteractionState {
  return {
    streak: 0,
    lastTapAt: -Infinity,
    bonkLevel: 0,
    faintTimes: [],
    throwTimes: [],
    tapCount: 0,
    lastLineAt: -Infinity,
    ruffle: 0,
    faintAt: null,
    airborneThrow: false,
    dizzyOnLand: false,
    lastRubAt: null,
    petLongDone: false,
    petNapDone: false,
    petLineDone: false,
    bonksSinceTrick: 0,
  };
}

export function emptyReaction(): ReactionOut {
  return { reaction: null, runTapDoes: false, needFx: {}, ruffleDelta: 0, line: null, hitStopMs: 0, walkAway: false, then: null, nap: false, hearts: false };
}

/** Bonk level for the n-th bonk of a streak (n = streak − 2). */
export function bonkLevelFor(streak: number): BonkLevel {
  const n = streak - (BONK_FROM_STREAK - 1);
  if (n <= 0) return 0;
  if (n === 1) return 1;
  if (n === 2) return 2;
  if (n === 3) return 3;
  if (n <= 5) return 4;
  return 5;
}

function clampRuffle(r: number): number {
  return Math.min(1, Math.max(0, r));
}

function handleTaps(st: InteractionState, isDouble: boolean, now: number, gentle: boolean, rng: Rng): { state: InteractionState; out: ReactionOut } {
  const s = { ...st, faintTimes: [...st.faintTimes] };
  const out = emptyReaction();
  const add = isDouble ? 2 : 1;
  s.streak = now - s.lastTapAt <= STREAK_WINDOW_MS ? s.streak + add : add;
  s.lastTapAt = now;
  s.tapCount += 1;

  const rawLevel = bonkLevelFor(s.streak);
  const sinceTrick = (s.bonksSinceTrick ?? 0) + 1;
  // a fast-clicking streak still gets a trick every few clicks
  const trickAnyway = rawLevel > 0 && sinceTrick >= TRICK_EVERY_BONKS;
  if (rawLevel === 0 || trickAnyway) {
    s.bonkLevel = 0;
    s.bonksSinceTrick = 0;
    s.faintAt = null; // a trick wakes a fainted pet
    if (isDouble && !trickAnyway) {
      out.reaction = 'doubleTap';
      out.needFx = { ...INTERACTION_EFFECTS.doubleTap };
      if (rng() < 0.5) {
        out.line = { trigger: 'doubleTap' };
        s.lastLineAt = now;
      }
    } else {
      out.reaction = 'tap';
      out.runTapDoes = true;
      out.needFx = { ...INTERACTION_EFFECTS.tap };
      if (s.tapCount % TAP_LINE_EVERY === 0 && now - s.lastLineAt >= TAP_LINE_GAP_MS) {
        out.line = { trigger: 'tap' };
        s.lastLineAt = now;
      }
    }
    return { state: s, out };
  }

  // bonk
  s.bonksSinceTrick = sinceTrick;
  out.needFx = { ...INTERACTION_EFFECTS.bonk };
  out.ruffleDelta = RUFFLE_PER_BONK;
  s.ruffle = clampRuffle(s.ruffle + RUFFLE_PER_BONK);
  let level: BonkLevel = rawLevel;
  if (gentle && level > 2) {
    level = 2;
    out.walkAway = true;
  } else if (level === 5) {
    const recent = s.faintTimes.filter((t) => now - t < HOUR_MS);
    if (recent.length >= MAX_FAINTS_PER_HOUR) {
      level = 3;
      out.walkAway = true;
      s.faintTimes = recent;
    } else {
      s.faintTimes = [...recent, now];
      s.faintAt = now;
    }
  }
  s.bonkLevel = level;
  out.reaction = `bonk${level}`;
  if (level === 1) out.hitStopMs = 60;
  if (level === 2 || level === 3) {
    out.line = { trigger: 'bonk', level };
    s.lastLineAt = now;
  }
  return { state: s, out };
}

/** Recovery reaction after a faint (2.5 s) or 4 s without taps while in a bonk ladder. */
function recover(st: InteractionState): { state: InteractionState; out: ReactionOut } {
  const out = emptyReaction();
  out.reaction = 'recover';
  if (st.bonkLevel === 5) out.line = { trigger: 'bonk', level: 5 };
  return { state: { ...st, streak: 0, bonkLevel: 0, faintAt: null }, out };
}

/** When the ladder is active, is a recovery due at `now`? */
export function recoverDue(st: InteractionState, now: number): boolean {
  if (st.bonkLevel === 0) return false;
  if (st.faintAt !== null) return now - st.faintAt >= FAINT_HOLD_MS;
  return now - st.lastTapAt >= RECOVER_AFTER_MS;
}

/**
 * Time-driven part of the router. Call it on the controller tick; returns a
 * `recover` reaction when it is due, otherwise null and the same state.
 */
export function tickInteractions(st: InteractionState, now: number): { state: InteractionState; out: ReactionOut | null } {
  if (!recoverDue(st, now)) return { state: st, out: null };
  return recover(st);
}

export function route(
  st: InteractionState,
  ev: Interaction,
  now: number,
  opts: { gentle: boolean; reducedMotion: boolean },
  rng: Rng,
): { state: InteractionState; out: ReactionOut } {
  const out = emptyReaction();
  switch (ev.kind) {
    case 'press':
      return { state: st, out };

    case 'tap':
      return handleTaps(st, false, now, opts.gentle, rng);
    case 'doubleTap':
      return handleTaps(st, true, now, opts.gentle, rng);

    case 'squishStart':
      out.reaction = 'squish';
      return { state: st, out };
    case 'squishEnd': {
      out.reaction = 'squishRelease';
      out.needFx = { ...INTERACTION_EFFECTS.squish };
      out.hearts = ev.heldMs > 1500;
      out.line = { trigger: 'squish' };
      return { state: { ...st, lastLineAt: now }, out };
    }

    case 'dragEnd': {
      const speed = Math.hypot(ev.vx, ev.vy);
      if (speed < THROW_SPEED) return { state: { ...st, airborneThrow: false, dizzyOnLand: false }, out };
      const throwTimes = [...st.throwTimes.filter((t) => now - t < THROW_WINDOW_MS), now];
      out.reaction = 'throwAir';
      out.needFx = { ...INTERACTION_EFFECTS.throw };
      out.ruffleDelta = RUFFLE_PER_THROW;
      return {
        state: {
          ...st,
          throwTimes,
          ruffle: clampRuffle(st.ruffle + RUFFLE_PER_THROW),
          airborneThrow: true,
          dizzyOnLand: throwTimes.length >= DIZZY_ON_THROW_N,
        },
        out,
      };
    }
    case 'landed': {
      if (!st.airborneThrow) return { state: st, out };
      if (st.dizzyOnLand) {
        out.reaction = 'dizzy';
        out.then = 'throwLand';
      } else {
        out.reaction = 'throwLand';
      }
      let lastLineAt = st.lastLineAt;
      if (rng() < 0.5) {
        out.line = { trigger: 'throw' };
        lastLineAt = now;
      }
      return { state: { ...st, airborneThrow: false, dizzyOnLand: false, lastLineAt }, out };
    }

    case 'rub': {
      const s = { ...st };
      const dtSec = st.lastRubAt === null ? 0 : Math.min(1000, Math.max(0, now - st.lastRubAt)) / 1000;
      s.lastRubAt = now;
      out.reaction = 'petting';
      let fx: Partial<Needs> = scaleEffects(INTERACTION_EFFECTS.pettingPerSecond, dtSec);
      if (ev.activeMs >= PET_LONG_MS && !s.petLongDone) {
        s.petLongDone = true;
        out.reaction = 'petLong';
        fx = { ...fx, tiredness: (fx.tiredness ?? 0) + PET_LONG_TIREDNESS };
      }
      if (ev.activeMs >= PET_NAP_MS && !s.petNapDone) {
        s.petNapDone = true;
        out.nap = true;
      }
      if (ev.activeMs >= PET_LINE_AFTER_MS && !s.petLineDone) {
        s.petLineDone = true;
        s.lastLineAt = now;
        out.line = { trigger: 'pet' };
      }
      out.needFx = fx;
      return { state: s, out };
    }
    case 'rubEnd':
      return { state: { ...st, lastRubAt: null, petLongDone: false, petNapDone: false }, out };

    case 'fetchDone':
      out.needFx = { ...INTERACTION_EFFECTS.fetchDone };
      out.line = { trigger: 'fetch' };
      return { state: { ...st, lastLineAt: now }, out };

    case 'chat':
    case 'voice':
      out.needFx = { ...INTERACTION_EFFECTS.chat };
      return { state: st, out };
  }
}
