/**
 * Species data types. The shapes mirror design/species.schema.json; the data
 * itself is embedded by scripts/gen-species.ts into ./generated.ts.
 */
import type { Action, Anim, Mood, Need, Needs, Personality, Sound, Trait, Trigger } from '../behaviour/vocab.js';

export type Curve = { kind: 'up' | 'down' | 'peak'; strength: number };
export type Gate = 'travel' | 'setPiece' | 'sound' | 'mischief' | 'cursorOnDisplay' | 'awakeLong' | 'notReducedMotion';
export type BehaviourKind = 'ambient' | 'locomotion' | 'social' | 'setPiece' | 'rare' | 'nap';
export type BehaviourBody = 'stay' | 'sit' | 'wander' | 'patrol' | 'approachCursor' | 'zoomies' | 'sleep' | 'hold' | 'flight';

export interface SoundCue {
  id: Sound;
  /** 0..1 of the duration */
  at: number;
}

export interface BehaviourDef {
  id: string;
  kind: BehaviourKind;
  base: number;
  needs: Partial<Record<Need, Curve>>;
  traits: Partial<Record<Trait, number>>;
  effects: Partial<Needs>;
  cooldownMs: number;
  durationMs: [number, number];
  body: BehaviourBody;
  anim: Anim;
  gates: Gate[];
  variants: string[];
  sound: SoundCue | null;
  line: Trigger | null;
  recipe: string;
}

export type MicroId = 'blink' | 'glance' | 'earFlick' | 'tailTwitch' | 'sniff' | 'shiver' | 'throatPulse' | 'jiggle' | 'smokePuff' | 'feather';

export interface MicroDef {
  id: MicroId;
  meanMs: number;
  sleepOk: boolean;
  recipe: string;
}

export interface ReactionDef {
  anim: Anim;
  holdMs: number;
  sound: SoundCue | null;
  recipe: string;
}

export type FetchStyle = 'retrieve' | 'bat' | 'ignore' | 'slide' | 'tongue' | 'absorb' | 'hoard';

export type ReactionKey =
  | 'tap' | 'doubleTap' | 'squish' | 'squishRelease' | 'petting' | 'petLong'
  | 'bonk1' | 'bonk2' | 'bonk3' | 'bonk4' | 'bonk5' | 'recover'
  | 'throwAir' | 'throwLand' | 'dizzy' | 'listen' | 'think' | 'wake' | 'greet' | 'gentle';

export type Reactions = Record<ReactionKey, ReactionDef> & { fetch: { style: FetchStyle; recipe: string } };

export interface VoiceDef {
  gibberish: {
    basePitchHz: number;
    pitchJitter: number;
    syllablesPerSec: number;
    contour: 'rise' | 'fall' | 'flat' | 'bounce' | 'question';
    wave: 'sine' | 'triangle' | 'square' | 'sawtooth';
    formantHz: number;
    syllables: string[];
    maxSyllables: number;
  };
  tts: { pitch: number; rate: number; voiceHints: string[] };
}

export interface SpeciesColor {
  id: string;
  name: string;
  body: string;
  accent: string;
  belly: string;
  extra?: string;
}

export interface SpeciesDef {
  format: 1;
  id: string;
  name: string;
  defaultName: string;
  rig: string;
  tagline: string;
  personality: Personality;
  needRateMul: Needs;
  locomotion: { gait: 'trot' | 'waddle' | 'hop' | 'bounce' | 'flutter'; walkSpeedMul: number; runSpeedMul: number; recipe: string };
  fallbackBehaviour: string;
  behaviours: BehaviourDef[];
  micro: MicroDef[];
  reactions: Reactions;
  actions: Action[];
  actionFallback: Action;
  doubleTapTrick: string;
  voice: VoiceDef;
  colors: SpeciesColor[];
  defaultColor: string;
}

/** One hand-written offline line (design/prompts/seed-lines/<id>.json). */
export interface SeedLine {
  id: string;
  trigger: Trigger;
  mood: Mood;
  action: Action;
  say: string;
  level: number | null;
  /** 0–1 allowlisted emoji, assigned by the generator (about 40% of lines) */
  emoji: string[];
}

/** The parts of design/prompts/bibles/<id>.md the prompt renderer needs. */
export interface Bible {
  /** Body of the "Bible" section, verbatim. */
  bible: string;
  /** The <example> blocks from "Few-shot", verbatim. */
  examples: string;
  /** "Banned" entries, one per element, full text (annotation included). */
  banned: string[];
  /** Same entries with a trailing "(...)" annotation stripped; used by the output filter. */
  bannedMatch: string[];
}
