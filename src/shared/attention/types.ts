/**
 * Types for design/attention/attention.json (embedded as ./generated.ts). See design/attention/SPEC.md.
 */
import type { AttentionLevel } from '../settings.js';
import type { BudgetKind } from '../behaviour/budget.js';

export interface LevelDef {
  ignoreMs: number;
  maxStep: number;
  stepGapMs: number;
  respondCooldownMs: number;
  sulkCooldownMs: number;
  breakDefault: boolean;
}

export type LadderStepId = 'glance' | 'approach' | 'call' | 'invite' | 'toy' | 'stare';

export interface LadderStepDef {
  n: number;
  id: LadderStepId;
  budget: BudgetKind | null;
  /** an ANIMS id, a newAnims id, or 'species' (the species invite) */
  anim: string;
  holdMs: number;
  sound?: string;
  line: 'optional' | 'required';
  reducedMotion?: { anim: string; holdMs: number };
}

export interface InviteDef {
  desc: string;
  anim: string;
  then: string;
  sound: string | null;
}

export type FetchStyleId = 'retrieve' | 'bat' | 'tongue' | 'absorb' | 'slide' | 'hoard' | 'peck';
export type ToyKind = 'ball' | 'yarn' | 'pebble' | 'gem';
export type RefreshKindId = 'stretch' | 'breathe' | 'play' | 'water';

export interface AttentionData {
  version: number;
  levels: Record<AttentionLevel, LevelDef>;
  ladder: {
    needThreshold: number;
    finalWaitMs: number;
    sulkMs: number;
    forgiveMs: number;
    approachWidths: number;
    toyDropWidths: number;
    steps: LadderStepDef[];
    delighted: { anim: string; holdMs: number; effects: { affection: number; boredom: number }; hearts: number; heartsReducedMotion: number };
    sulkAnim: Record<string, string>;
  };
  newAnims: { id: string; fallback: string; recipe: string }[];
  invites: Record<string, InviteDef>;
  toys: { kinds: Record<ToyKind, { radiusPx: number; color: string; recipe: string }>; bySpecies: Record<string, ToyKind> };
  games: {
    maxMs: number;
    effects: { affection: number; boredom: number };
    interruptedEffectsMul: number;
    fetch: {
      maxThrows: number;
      idleEndMs: number;
      settleSpeed: number;
      restitution: number;
      friction: number;
      gravity: number;
      throwWindowMs: number;
      maxThrowSpeed: number;
      pickupMs: number;
      dropMs: number;
      tongueReachPx: number;
      styles: Record<string, FetchStyleId>;
    };
    laser: { species: string[]; modifier: string; toggleMaxMs: number; maxMs: number; maxPounces: number; stillMinMs: number; stillMaxMs: number; stillPx: number; pounceRangeWidths: number };
    tug: { species: string[]; grabRangeWidths: number; maxMs: number; dogLetsGoMs: number; amplitudePx: number; hz: number; strongEvery: number };
    hideSeek: { visibleFraction: number; findWithinMs: number; peekMoreMs: number; playfulChance: number };
  };
  refresh: {
    defaultIntervalMin: number;
    breakIdleSec: number;
    pauseGraceMs: number;
    offerTtlMs: number;
    ignoredRetryMs: number;
    declineMul: number;
    maxIntervalMs: number;
    waterRepeatMs: number;
    playBurstMs: number;
    stretchMs: number;
    acceptEffects: { affection: number };
    kinds: { id: RefreshKindId; button: string; anim?: string; trick?: string; game?: string; reducedMotion?: string }[];
    declineButton: string;
  };
}
