/**
 * Types for design/multi-pet/social.json (embedded as ./social-generated.ts). See SPEC §3.2.
 */
import type { Need, Trait } from '../behaviour/vocab.js';
import type { Curve } from '../species/types.js';

export type JointKind = 'jointAmbient' | 'jointSetPiece';
export type JointCategory = 'greet' | 'play' | 'contact' | 'contest' | 'mimic' | 'rest';
export type RelDim = 'familiarity' | 'fondness' | 'playfulness' | 'rivalry';
export type JointGate = 'social' | 'roughPlay' | 'travel' | 'setPiece' | 'notReducedMotion';

export interface JointRole {
  id: string;
  front: boolean;
  repeat?: boolean;
}

export interface JointDef {
  id: string;
  phase: number;
  kind: JointKind;
  category: JointCategory;
  pets: [number, number];
  roles: JointRole[];
  base: number;
  needs: Partial<Record<Need, Curve>>;
  traits: Partial<Record<Trait, number>>;
  rel: Partial<Record<RelDim, Curve>>;
  requires: { familiarity?: number; fondness?: number; bothAwake?: boolean; partnerMayBeAsleep?: boolean; sameDisplay: boolean; maxStartDistance: number };
  gates: JointGate[];
  cooldownMs: number;
  durationMs: [number, number];
  window: 'separate' | 'merge';
  tier: 'rest' | 'ambient' | 'motion';
  banter: string | null;
  effects: Partial<Record<Need, number>>;
  beats: string[];
  reducedMotion: string;
  variants: string[];
  moves?: string[];
}

export interface SpecialDef {
  id: string;
  phase: number;
  species: [string, string];
  base: string | null;
  chance: number;
  roles?: Record<string, string>;
  beats: string[];
  banter: string | null;
  kind?: JointKind;
  category?: JointCategory;
  cooldownMs?: number;
}

export interface GreetStyle {
  anim: string;
  then: string;
  recipe: string;
}

export interface SocialLimits {
  maxPetsDefault: number;
  maxPetsPhase1: number;
  maxPetsAdvanced: number;
  socialShareTarget: number;
  socialGainRange: [number, number];
  socialGainStep: { everyPicks: number; up: number; down: number };
  householdJointGapMs: number;
  samePairPlayCooldownMs: number;
  maxJointsPerPairPer30Min: number;
  maxContestsPerPairPerHour: number;
  afterPlayStreak: { count: number; nextMustBe: JointCategory[] };
  afterContest: string;
  runHardStopMul: number;
  availableAfterMs: number;
  proximityCheckEverySlowTicks: number;
  reunionGreetAfterMs: number;
  keepApartGap: number;
  mergeAtPx: number;
  maxCandidates: number;
  inclusionBoost: number;
  proximity: { fullBelow: number; fadeTo: number; fadeAt: number };
  throwHitCooldownMs: number;
}

export interface RelationshipConsts {
  familiarity: { init: number; perCoPresentHour: number; maxPerDayFromPresence: number; perJoint: number; cap: number };
  fondness: { perContactJoint: number; perOtherJoint: number; perGroupHug: number; cap: number };
  playfulness: { perPlayJoint: number; whileBothPlayfulPerMin: number; halfLifeToBaselineMs: number; floor: number; cap: number };
  rivalry: { init: number; perContestOutcome: number; halfLifeMs: number; cap: number };
  offlineDriftCapMs: number;
}

export interface SocialData {
  version: number;
  limits: SocialLimits;
  relationship: RelationshipConsts;
  newAnims: { id: string; fallback: string; recipe: string }[];
  greetStyles: Record<string, GreetStyle>;
  defaultNames: Record<string, string[]>;
  behaviours: JointDef[];
  specials: SpecialDef[];
  banterContexts: Record<string, string>;
  seedPairs: string[];
  userTriggered: Record<string, { phase: number; cooldownMs?: number; cooldownMsPerPet?: number; maxPerHour?: number; chance?: number }>;
}
