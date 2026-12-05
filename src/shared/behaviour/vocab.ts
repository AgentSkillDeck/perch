/**
 * Shared vocabulary (BEHAVIOUR_SPEC §0). Single source of truth for needs,
 * traits, moods, actions, sounds, triggers and rig anims. JSON-schema enums,
 * prompt lists and validators derive from these consts; nothing retypes them.
 */

export const NEEDS = ['tiredness', 'boredom', 'affection', 'curiosity'] as const;
export type Need = (typeof NEEDS)[number];

/** bold 0 = skittish */
export const TRAITS = ['energetic', 'sociable', 'curious', 'lazy', 'silly', 'bold'] as const;
export type Trait = (typeof TRAITS)[number];

/** Body mood: derived each tick, drives tempo, posture and which cached lines fit. Never stored. */
export const BODY_MOODS = ['content', 'playful', 'sleepy', 'affectionate', 'curious', 'ruffled'] as const;
export type BodyMood = (typeof BODY_MOODS)[number];

/** Reply mood: what a line or LLM reply expresses. */
export const MOODS = ['happy', 'silly', 'sleepy', 'proud', 'dramatic', 'calm', 'gentle', 'concerned'] as const;
export type Mood = (typeof MOODS)[number];

/** Whitelisted reply/line actions. Existing trick ids + existing PetPose anims. */
export const ACTIONS = [
  'none',
  // tricks (src/shared/tricks): bubble and fetch are excluded
  'hearts', 'confetti', 'backflip', 'fireworks', 'zoomies', 'petrain', 'stickers', 'shake',
  // rig anims (PetPose.anim)
  'dance', 'wave', 'spin', 'sit', 'sleep', 'breathe', 'happy', 'think', 'listen',
] as const;
export type Action = (typeof ACTIONS)[number];

/** 'call' = species voice */
export const SOUNDS = ['call', 'chirp', 'purr', 'squeak', 'boop', 'yawn', 'sigh', 'pop'] as const;
export type Sound = (typeof SOUNDS)[number];

/** Line-cache triggers. Superset of BrainEvent minus the live-only 'message' and 'voice'. */
export const TRIGGERS = ['tap', 'doubleTap', 'squish', 'pet', 'bonk', 'throw', 'fetch', 'idle', 'morning', 'welcomeBack', 'agentWorking', 'agentQuiet', 'agentLong', 'agentsDone', 'treatFav', 'treatOk', 'treatDislike', 'foodComa', 'fallback'] as const;
export type Trigger = (typeof TRIGGERS)[number];

/** Rig anims a behaviour may request. Existing ones plus NEW shared procedural primitives. */
export const ANIMS = [
  'idle', 'walk', 'run', 'sit', 'sleep', 'drag', 'fall', 'happy', 'dizzy', 'faint', 'squish', 'breathe',
  'listen', 'think', 'dance', 'wave', 'spin', 'tailchase',
  'loaf', 'groom', 'stretch', 'yawn', 'stare', 'sniff', 'bow', 'flap', 'peck', 'puff', 'shiver',
  'hop', 'slide', 'tumble', 'offended', 'shrug', 'knead', 'tongue', 'gulp', 'split', 'melt', 'reach',
  // feeding (src/shared/food.ts): chomp = eat, coma = on its back and very full, absorb = slime eats,
  // refusePush = cat paws a disliked food away, bury = dog digs a disliked food under
  'chomp', 'coma', 'absorb', 'refusePush', 'bury',
  // temperament flights (behaviour/temperament.ts): wings out, legs tucked, body level; rigs without wings fall back
  // glide = wings held spread on the way down (the lyrebird's flight paths name it per stretch)
  'fly', 'glide',
  // Banjo's sparring (household/roo-spar.ts; the kangaroo rig draws them): tall on the tail with paws up, paw jabs,
  // a two-paw push, the neck-and-shoulder grapple, the lean-back tail kick, the winner pose, and the cursor shadow-box
  'sparGuard', 'sparJab', 'sparPush', 'sparClinch', 'sparKick', 'sparWin', 'sparShadow',
] as const;
export type Anim = (typeof ANIMS)[number];

/** BodyMood -> compatible reply moods, best first (used by the line cache). */
export const MOOD_PREFERENCE: Record<BodyMood, readonly Mood[]> = {
  content: ['calm', 'happy', 'proud'],
  playful: ['silly', 'happy', 'dramatic'],
  sleepy: ['sleepy', 'calm', 'gentle'],
  affectionate: ['gentle', 'happy', 'calm'],
  curious: ['silly', 'proud', 'happy'],
  ruffled: ['dramatic', 'proud', 'silly'],
};

export type Personality = Record<Trait, number>;
export type Needs = Record<Need, number>;

export function isMood(x: unknown): x is Mood {
  return typeof x === 'string' && (MOODS as readonly string[]).includes(x);
}
export function isAction(x: unknown): x is Action {
  return typeof x === 'string' && (ACTIONS as readonly string[]).includes(x);
}
export function isSound(x: unknown): x is Sound {
  return typeof x === 'string' && (SOUNDS as readonly string[]).includes(x);
}
export function isTrigger(x: unknown): x is Trigger {
  return typeof x === 'string' && (TRIGGERS as readonly string[]).includes(x);
}
export function isAnim(x: unknown): x is Anim {
  return typeof x === 'string' && (ANIMS as readonly string[]).includes(x);
}
