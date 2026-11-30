# Perch behaviour spec (v1, implementation-ready)

Status: final design, 2026-12-01. Source research: `research/BEHAVIOUR.md`, `research/PROMPTS.md`. Where research offered options, this file picks one. Numbers are starting values. Tune them by watching the pet, but keep the structure.

Everything in §2 to §9 is **pure TypeScript** in `src/shared/behaviour/`: no Electron, no DOM, no timers. Every function takes `now` (ms epoch) or `dtMs`, plus the existing `Rng` type from `src/shared/state-machine.ts`. Main (`pet-controller.ts`) owns the clock, the same way it does today.

---

## 0. Shared vocabulary (single source of truth)

Put these consts in `src/shared/behaviour/vocab.ts` and derive JSON-schema enums, prompt lists and validators from them. Do not retype them anywhere else.

```ts
export const NEEDS = ['tiredness', 'boredom', 'affection', 'curiosity'] as const;
export type Need = (typeof NEEDS)[number];

export const TRAITS = ['energetic', 'sociable', 'curious', 'lazy', 'silly', 'bold'] as const; // bold 0 = skittish
export type Trait = (typeof TRAITS)[number];

/** Body mood: derived each tick, drives tempo, posture and which cached lines fit. Never stored. */
export const BODY_MOODS = ['content', 'playful', 'sleepy', 'affectionate', 'curious', 'ruffled'] as const;
export type BodyMood = (typeof BODY_MOODS)[number];

/** Reply mood: what a line or LLM reply expresses. Extends brain-types.ts MOODS with gentle + concerned. */
export const MOODS = ['happy', 'silly', 'sleepy', 'proud', 'dramatic', 'calm', 'gentle', 'concerned'] as const;

/** Whitelisted reply/line actions. Existing trick ids + existing PetPose anims. Nothing new needs rig work. */
export const ACTIONS = [
  'none',
  // tricks (src/shared/tricks): bubble and fetch are excluded (bubble = the line itself, fetch needs the user)
  'hearts', 'confetti', 'backflip', 'fireworks', 'zoomies', 'petrain', 'stickers', 'shake',
  // rig anims (src/renderer/overlay/pets/types.ts PetPose.anim)
  'dance', 'wave', 'spin', 'sit', 'sleep', 'breathe', 'happy', 'think', 'listen',
] as const;

export const SOUNDS = ['call', 'chirp', 'purr', 'squeak', 'boop', 'yawn', 'sigh', 'pop'] as const; // 'call' = species voice

/** Line-cache triggers. Superset of BrainEvent minus the live-only 'message' and 'voice'. */
export const TRIGGERS = ['tap', 'doubleTap', 'squish', 'pet', 'bonk', 'throw', 'fetch', 'idle', 'morning', 'welcomeBack', 'fallback'] as const;

/** Rig anims a behaviour may request. Existing ones plus NEW ones (marked) that need rig work. */
export const ANIMS = [
  'idle', 'walk', 'run', 'sit', 'sleep', 'drag', 'fall', 'happy', 'dizzy', 'faint', 'squish', 'breathe',
  'listen', 'think', 'dance', 'wave', 'spin', 'tailchase',
  // NEW, shared procedural primitives (see §10)
  'loaf', 'groom', 'stretch', 'yawn', 'stare', 'sniff', 'bow', 'flap', 'peck', 'puff', 'shiver',
  'hop', 'slide', 'tumble', 'offended', 'shrug', 'knead', 'tongue', 'gulp', 'split', 'melt', 'reach',
] as const;
```

Species ids (`cat dog dragon duck penguin frog slime`) are rig ids and pack ids, and they must pass the `petId` regex in `settings.ts`. Cat and slime colour preset ids match `cat.ts` and `slime.ts` exactly, because `settings.petColors` stores them.

Mapping BodyMood to compatible reply moods (used by the line cache, §11):

| BodyMood | preferred line moods (first is best) |
|---|---|
| content | calm, happy, proud |
| playful | silly, happy, dramatic |
| sleepy | sleepy, calm, gentle |
| affectionate | gentle, happy, calm |
| curious | silly, proud, happy |
| ruffled | dramatic, proud, silly |

---

## 1. Architecture

```
            ┌──────────── main process (pet-controller.ts, owns clock) ─────────────┐
 gestures → │ InteractionRouter (§6)  ──► reactions ──► state-machine apply()        │
 powerMon → │ ActivityTracker  (§8)   ──► gates                                      │
            │ NeedsState (§3) ─► deriveMood (§4) ─► chooseBehaviour (§5) ─► step()   │
            │ Budget (§7)  ◄──────────── every unprompted thing asks first           │
            └──────────── snapshot{anim, behaviourId, mood, tempo, micro?} ───────────┘
 overlay renderer: rig.update(pose) + micro-idle layer (§9) + effects
```

Three layers:
1. **Body HFSM.** This is the existing `PetMode` machine, kept intact (§2).
2. **Utility chooser.** It runs only when an awake, grounded pet finishes its current behaviour. It picks a behaviour from species data and commits to it until the behaviour ends or a hard interrupt fires.
3. **Micro-idle layer.** It runs in the renderer, as additive Poisson-timed twitches (§9).

---

## 2. Body HFSM

The existing modes are kept and grouped. Interrupts are defined once, on the parent.

```
Awake ─┬─ Idle      { idle, sit }        ← behaviours with body 'stay' | 'sit'
       ├─ Locomote  { walk, run }        ← body 'wander' | 'approachCursor' | 'patrol'
       └─ Perform   { trick }            ← reactions + set pieces (TrickState.motion 'hold' | 'zoomies' | 'fetch')
Asleep    { sleep }                      ← body 'sleep' (nap) or hard sleep (user away / quiet hours)
Held      { drag }
Airborne  { fall }
```

Parent interrupts (they already exist in `apply()`, keep them):
- **Any to Held:** `dragStart`.
- **Held to Airborne:** `dragEnd`.
- **Airborne to Awake.Idle:** a `landed` event.
- **Awake to Perform:** a reaction or trick.
- **Asleep to Awake:** `tap`, `wake`, user return (§8) or quiet hours ending.
- **Awake to Asleep:** `nap`, or the hard-sleep rule (§8.3).

Additive changes to `state-machine.ts` (keep the `apply` and `step` signatures, and keep the existing tests green):

```ts
// PetState gains:
behaviour: ActiveBehaviour | null;   // what the chooser committed to; null = legacy

export interface ActiveBehaviour {
  id: string;           // species behaviour id
  variant: number;      // index into behaviour.variants (0 if none)
  anim: string;         // rig anim to show while mode is idle/sit/trick-hold
  startedAt: number;    // ms epoch
  durationMs: number;
}

// TrickState gains:
anim?: string;          // when set, animationFor() returns it (used by reactions)

// PetEnv gains (all optional; absent = today's behaviour):
choose?: (s: PetState, nowMs: number) => BehaviourPick | null; // replaces private decide() when present
systemIdleMs?: number;      // from powerMonitor (§8)
travelAllowed?: boolean;    // false under DND, reduced motion, user active (§7.3)
nowMs?: number;

// PetAction gains:
| { type: 'behave'; pick: BehaviourPick }                      // start a chosen behaviour
| { type: 'react'; id: string; anim: string; holdMs: number }  // = startTrick motion 'hold' with anim
```

`BehaviourPick` to mode mapping, done inside `step` when `choose` returns a pick:

| `body` | PetMode | notes |
|---|---|---|
| `stay` | `idle` with `modeDurationMs = durationMs` | anim = behaviour anim |
| `sit` | `sit` | anim = behaviour anim (`loaf`, `groom`, …) |
| `wander` | `walk` to `x ± logUniform(80, 360)` | falls back to `stay` if `!travelAllowed` |
| `patrol` | `walk` to the far side of the current display, max 600 px | for sniff-walk and waddles |
| `approachCursor` | `run` with `chasing = true` (existing chase) | only if `env.cursor` is on this display |
| `zoomies` | `trick` motion `zoomies` | set piece |
| `sleep` | `sleep` with a duration (a nap) | wakes on its own after `durationMs` |
| `hold` | `trick` motion `hold`, with `anim` | stationary set piece (sneeze, split, belly slide in place) |

`animationFor(s)`: if `s.trick?.anim`, return it. Else, if `s.behaviour` and the mode is `idle | sit`, return `s.behaviour.anim`. Otherwise use today's logic.

---

## 3. Needs

Four needs, each a float in `[0, 1]` where 1 means urgent. They change in real time. Nothing can ever become a crisis: there is no death, no sickness and no sulking.

| Need | Awake drift per hour | Asleep drift per hour | Clamp | Satisfied by |
|---|---|---|---|---|
| `tiredness` | +0.12 | −0.60 | [0.05, 0.95] | naps, sleep, being petted for a long time (it rises, then sleep satisfies it) |
| `boredom` | +0.25 | −0.10 | [0.00, 0.90] | any played behaviour (its `effects`), taps, fetch, new things |
| `affection` | +0.15 | +0.00 | [0.00, **0.80**] | tap, petting, squish, chat |
| `curiosity` | +0.20 | +0.00 | [0.00, 0.85] | look/investigate behaviours; spikes on cursor jumps and display changes |

The per-species `needRateMul` (JSON) multiplies the awake drift.

**Effects of user interactions** (applied immediately and clamped):

| Interaction | tiredness | boredom | affection | curiosity |
|---|---|---|---|---|
| tap | 0 | −0.05 | −0.08 | 0 |
| double tap | +0.01 | −0.08 | −0.06 | 0 |
| squish (on release) | 0 | −0.05 | −0.12 | 0 |
| petting, per second | +0.003 | −0.004 | −0.02 | 0 |
| bonk (each) | 0 | −0.03 | 0 | 0 (adds `ruffle`, §4) |
| throw | +0.02 | −0.10 | 0 | 0 |
| fetch completed | +0.04 | −0.30 | −0.10 | 0 |
| chat or voice reply | 0 | −0.10 | −0.15 | −0.05 |
| cursor jump > 600 px in 200 ms, display change | 0 | 0 | 0 | +0.15 (max once per 30 s) |

**Offline:** on load, apply at most 30 minutes of awake drift no matter how long the app was closed. The pet greets the user warmly rather than acting neglected.

Persist `{needs, lastSavedAt, cooldowns, history, faintTimes}` in `userData/behaviour-state.json` (not in `settings.json`), at most every 60 s and on quit.

```ts
export type Needs = Record<Need, number>;
export const NEED_CLAMP: Record<Need, [number, number]>;
export const DEFAULT_NEEDS: Needs = { tiredness: 0.2, boredom: 0.3, affection: 0.3, curiosity: 0.3 };

/** Pure drift. `asleep` selects the asleep column. dtMs is clamped to 30 min. */
export function driftNeeds(n: Needs, dtMs: number, asleep: boolean, rateMul: Partial<Needs>): Needs;
/** Add deltas and clamp. */
export function applyNeedEffects(n: Needs, fx: Partial<Needs>): Needs;
/** Restore after the app was closed: drift by min(now - savedAt, 30 min), awake. */
export function restoreNeeds(saved: Needs, savedAt: number, now: number, rateMul: Partial<Needs>): Needs;
```

A behaviour's `effects` are applied pro-rata: `fx × min(1, playedMs / durationMs)`, when it ends or is interrupted.

---

## 4. Mood derivation

Body mood is derived from the needs and a short-lived `ruffle` value. It is never stored long-term, and no grudge carries across sessions.

- **Ruffle** is in `[0, 1]`. It rises by **+0.25 per bonk** and **+0.10 per throw**, and decays exponentially with a **30 s half-life** (`ruffle × 0.5^(dt/30000)`). After a full bonk streak it takes about 100 s to fall below 0.1, so the pet is ruffled for roughly two minutes.
- **Rules**, checked in order (the first match wins):
  1. `ruffle ≥ 0.4` gives **ruffled**.
  2. `tiredness ≥ 0.7` gives **sleepy**.
  3. `boredom ≥ 0.6` and `tiredness < 0.5` give **playful**.
  4. `affection ≥ 0.6` gives **affectionate**.
  5. `curiosity ≥ 0.6` gives **curious**.
  6. Anything else gives **content**.
- **Tempo** is an animation-speed multiplier, sent in the snapshot: `clamp(0.8 + 0.4·energetic − 0.35·tiredness + 0.25·ruffle, 0.6, 1.4)`.

```ts
export function decayRuffle(ruffle: number, dtMs: number): number;
export function deriveMood(n: Needs, ruffle: number): BodyMood;
export function tempoFor(n: Needs, ruffle: number, p: Personality): number;
```

---

## 5. Utility chooser

### 5.1 Behaviour data (from `design/species/<id>.json`)

```ts
export type Curve = { kind: 'up' | 'down' | 'peak'; strength: number }; // strength 0..1
export type Gate = 'travel' | 'setPiece' | 'sound' | 'mischief' | 'cursorOnDisplay' | 'awakeLong' | 'notReducedMotion';

export interface BehaviourDef {
  id: string;
  kind: 'ambient' | 'locomotion' | 'social' | 'setPiece' | 'rare' | 'nap';
  base: number;                              // prior weight, ~0.3..2
  needs: Partial<Record<Need, Curve>>;
  traits: Partial<Record<Trait, number>>;    // exponent, -2..2
  effects: Partial<Needs>;                   // applied pro-rata on end
  cooldownMs: number;
  durationMs: [number, number];
  body: 'stay' | 'sit' | 'wander' | 'patrol' | 'approachCursor' | 'zoomies' | 'sleep' | 'hold';
  anim: string;                              // one of ANIMS
  gates: Gate[];
  variants: string[];                        // recipe variants; picked uniformly
  sound: { id: string; at: number } | null;  // at = 0..1 of duration; needs the 'sound' budget
  line: string | null;                       // TRIGGER to speak (needs the 'bubble' budget), usually null
  recipe: string;                            // rig hint (human-readable, for the rig author)
}
```

### 5.2 Score

```
score(b) = base
         × Π_need curve(need, b.needs[need])
         × Π_trait (0.5 + personality[trait]) ^ b.traits[trait]
         × gate(b, ctx)              // 0 or 1
         × cooldown(b)               // 0 or 1
         × recency(b)                // 0 | 0.1 | 0.5 | 1
         × variety(b)                // 1.25 or 1
         × fatigue(b)                // set pieces only: 0.7 ^ playsToday
         × dayFlavour(b)             // 0.8 | 1 | 1.2
         × moodBias(b)               // see below
         × jitter                    // uniform 0.85..1.15
```

- **`curve`** uses `t = smoothstep(0.15, 0.85, x)`.
  - `up`: `lerp(1 − 0.75·s, 1 + 1.5·s, t)` with `x = need`.
  - `down`: the same formula with `x = 1 − need`.
  - `peak`: `lerp(1 − 0.75·s, 1 + 1.5·s, 1 − |2·need − 1|)`.
  - With `s = 1`, the factor runs from 0.25 to 2.5.
- **`gate`** returns 0 if:
  - `travel` is set and `!ctx.travelAllowed`;
  - `setPiece` is set and `!budget.can('setPiece')` or `activity === 'active'`;
  - `mischief` is set and `!settings.mischief`;
  - `cursorOnDisplay` is set and there is no cursor on this display;
  - `awakeLong` is set and the pet has been awake for less than 10 min;
  - `notReducedMotion` is set and reduced motion is on.
- **The `sound` gate never vetoes.** If the sound budget is empty, or `settings.sounds` is off, the behaviour plays silently.
- **`cooldown`** is 0 if `now − lastPlayed[b.id] < b.cooldownMs`.
- **`recency`** looks at the last 6 picks:
  - the same as the last pick gives **0** (hard rule: never twice in a row);
  - within the last 3 gives 0.1;
  - within the last 6 gives 0.5;
  - anything else gives 1.
- **`variety`** is 1.25 if the behaviour was never played this session, or not played for more than `3 × cooldownMs`.
- **`fatigue`** applies to `kind ∈ {setPiece, rare}` only: `0.7 ^ playsToday[b.id]`. The count resets at local midnight.
- **`dayFlavour`** is seeded by `hash(YYYY-MM-DD + speciesId)`. It picks 2 behaviour ids at ×1.2 and 1 at ×0.8, so Tuesday differs from Wednesday.
- **`moodBias`**:

| mood | effect |
|---|---|
| sleepy | `kind=nap` ×2, `setPiece` ×0.3 |
| playful | `setPiece` and `locomotion` ×1.4 |
| affectionate | `social` ×1.6 |
| curious | behaviours with a `curiosity` curve ×1.4 |
| ruffled | `setPiece` ×0.2, `ambient` ×1.3 |
| content | ×1 |

### 5.3 Pick

Use a tempered softmax over the positive scores, with **T = 0.6**: `p_i ∝ score_i^(1/T)`. Before sampling, drop every score below `0.05 × max`. If nothing is left, play `species.fallbackBehaviour`. If that one is in cooldown, play `stay` with anim `idle` for 4 to 8 s.

**Duration:** `logUniform(min, max) × (1 + 0.4·lazy − 0.2·energetic)`, clamped to `[min, 1.5·max]`. **Commit:** never re-score mid-behaviour. Only a hard interrupt (§2) ends it early.

```ts
export interface ChooserCtx {
  now: number;
  needs: Needs;
  mood: BodyMood;
  personality: Personality;
  travelAllowed: boolean;
  reducedMotion: boolean;
  mischief: boolean;
  cursorOnDisplay: boolean;
  awakeMs: number;
  activity: Activity;            // §8
  budget: BudgetState;           // §7
  flavour?: Record<string, number>; // override for tests; default dayFlavour(species, today)
}
export interface ChooserMemory {
  history: string[];             // last 6 ids, newest last
  lastPlayed: Record<string, number>;
  playsToday: Record<string, number>;
  day: string;                   // YYYY-MM-DD the counters belong to
}
export interface BehaviourPick { def: BehaviourDef; variant: number; durationMs: number; score: number }

export function curveFactor(need: number, c: Curve): number;
export function scoreBehaviour(b: BehaviourDef, sp: SpeciesDef, ctx: ChooserCtx, mem: ChooserMemory, rng: Rng): number;
export function chooseBehaviour(sp: SpeciesDef, ctx: ChooserCtx, mem: ChooserMemory, rng: Rng): BehaviourPick;
export function recordPick(mem: ChooserMemory, id: string, now: number): ChooserMemory; // pure, returns copy
export function dayFlavour(speciesId: string, day: string, ids: string[]): Record<string, number>;
```

### 5.4 Rhythm targets (acceptance)

- The main behaviour changes every 20 to 90 s while awake and unobserved. Most dwells are sit or ambient.
- At most one set piece per 15 min (budget, §7), and none while `activity === 'active'`.
- Rare events (`kind: 'rare'`) happen 1 to 3 times a day. They need `awakeLong` and have cooldowns of 2 h or more.

---

## 6. Interactions and reactions

Gesture source: `src/renderer/overlay/gestures.ts`.

**Required gesture changes:**
1. **Ack on pointerdown.** Add `onPress(x, y)`, fired on pointerdown. The rig applies a 6% squash impulse immediately, within one frame. This hides the 260 ms double-tap wait that comes before every single tap.
2. **Squish release.** Add `onLongPressEnd(x, y, heldMs)`. Today a long-press release emits nothing.
3. **Petting is a hover-rub with the button up.** `GestureTracker` turns any pressed move over 4 px into a drag, so a pressed rub can never work. Add a `RubDetector` (pure, below) fed by the forwarded `mousemove` events the overlay already hit-tests. On Linux the pet rect is in `setShape`, so moves over it arrive too.

```ts
export interface RubState { lastX: number; lastDir: -1 | 0 | 1; segStartX: number; reversals: number[]; active: boolean; intensity: number }
/** Feed hover samples over the pet rect. Petting starts at >= 3 direction reversals within 1200 ms, each segment >= 6 px,
 *  speed 80..1500 px/s. It stays active while reversals keep arriving within 700 ms. intensity = clamp(reversalsPerSec / 4, 0, 1). */
export function rubStep(s: RubState, x: number, y: number, t: number): RubState;
```

### 6.1 Reaction table (all species; species JSON supplies anim, sound and recipe per row)

| Input | Detection | Reaction | Needs / ruffle | Line (trigger) |
|---|---|---|---|---|
| **tap** | `onTap` (after the 260 ms wait) | Look at the cursor, ear or antenna perk, species `call` sound (if `settings.sounds` is on; a direct interaction does not spend the unprompted `sound` budget; muted in DND and quiet hours), 600 ms `react`. Then run the **Tap does** trick (existing setting, unchanged). | tap row (§3) | `tap`: on every 3rd tap, at most one per 8 s |
| **double tap** | `onDoubleTap` | The species `doubleTap` reaction (pounce or hop), then that species' `doubleTapTrick` (default `confetti`; replaces the global `DOUBLE_TAP_TRICK`). | double tap row | `doubleTap`: 1 in 2 |
| **long-press squish** | `onLongPress` to `onLongPressEnd` | While held, `pose.squish = clamp((held − 500) / 1500, 0, 1)` with 0.85 max depth (slime 1.0). On release, the scale spring gets an impulse with 3 visible overshoots (ζ = 0.35) and the sound lands on max squash. If `heldMs > 1500`, add hearts (purr). This replaces today's sit + hearts. | squish row on release | `squish` on release |
| **bonk streak** | Tap streak. A tap or double tap (a double tap counts as 2) within **1500 ms** of the previous one adds to `streak`; otherwise `streak` resets to 1. **From streak 3, taps are bonks:** they skip **Tap does** and escalate. | Levels by bonk count: **1** (streak 3) surprised (hit-stop 60 ms, eyes pop, `squeak`); **2** (4) annoyed (`offended` anim, short huff); **3** (5) offended (turns its back, tail flick, 1.5 s); **4** (6 to 7) dizzy (`dizzy`, stars, 2 s); **5** (8+) faint (`faint`, 2.5 s, descending slide-whistle). **Recovery** after faint, or 4 s with no taps: wobble up, shake off, a forgiving nuzzle toward the cursor with 1 heart. `streak` and `level` reset. | +0.25 ruffle per bonk | `bonk` with `level`: levels 2 and 3 when they play; the level-5 (forgiving) line plays on **recover**, not at the faint |
| **bonk caps** | | At most **3 faints per rolling hour**. After that, level 5 plays as level 3 and the pet walks 150 px away (if travel is allowed). **Gentle mode:** cap at level 2, then walk away; no dizzy or faint. | | |
| **throw** | `dragEnd` with `hypot(vx, vy) ≥ 900` px/s | In the air: tumble (`fall` anim with spin ∝ speed; no spin with reduced motion). On `landed`: landing squash, 500 ms pause, then `shrug` (dusting off). On the third throw within 60 s, `dizzy` for 1.5 s plays before the shrug. | throw row, +0.10 ruffle | `throw` on landing, 1 in 2 |
| **drop** | `dragEnd` slower than 900 | Plain land, small squash. No line. | none | none |
| **petting** | `RubDetector.active` | `pose.pet = intensity`. Eyes close, the pet leans toward the hand, `purr` loops at 30% volume, hearts at most 1 per 1.5 s. After **45 s** of continuous petting, the species `petLong` reaction plays (knead or slow blink) and tiredness rises +0.15. After **90 s**, the pet naps (`nap`, 2 to 5 min). | petting row | `pet` once per session, after 5 s |
| **fetch** | existing `fetch` trick | The species `fetchStyle` decides (§6.2). | fetch row on completion | `fetch` on return |
| **chat** | the chat box opens or text is submitted | `listen` while the box is open and the user types. On submit, run the local distress check (`safety.md`); on a hit, the pet goes `gentle` (§6.3). Otherwise `think` until the reply arrives, then show the reply's `action` and `say`. On timeout or offline, use a `fallback` line. | chat row | live, or `fallback` |
| **voice** | push-to-talk held | `listen` with ears perked. On release, `think` while ASR runs, then the same path as chat (distress check on the **transcript**). | chat row | live, or `fallback` |
| **wake** | tap while asleep | One eye opens, then a stretch and a yawn (900 ms). During quiet hours it only opens one eye, then goes back to sleep. | none | none |
| **greeting** | user returns after > 30 min away, or the first wake of the local day | `wave` plus a line. At most 1 `morning` per day, and at most 1 `welcomeBack` per 2 h. | affection −0.1 | `morning` / `welcomeBack` |

Reactions are `react` actions (`trick` mode, motion `hold`, with `anim`). They never take the cursor or focus. A reaction can interrupt any Awake behaviour. The interrupted behaviour applies its pro-rata `effects` and is not resumed.

### 6.2 Fetch styles (`species.reactions.fetch.style`)

| style | species | sequence |
|---|---|---|
| `retrieve` | dog | `bow` (1.5 s) → run to the ball → bring it back → drop it near the cursor's x → "again?" head tilt. On the **3rd** fetch in 5 min it brings back the wrong thing: a slipper sticker 🥿 lies where the ball was, the ball stays put, and the pet is proud. |
| `bat` | cat | Walks (does not run) to the ball → stares (0.8 s) → glances at the user (0.4 s) → bats it off-screen → sits. The ball is not returned. |
| `ignore` | duck | Watches the ball land → looks at the user → `peck` at the ground (looking for bread) → sits. Then, 1 in 3: waddles over and sits on the ball. |
| `slide` | penguin | `slide` (belly) to the ball → stands up, adjusts its bow tie → pushes the ball back with its flipper (the ball rolls home). |
| `tongue` | frog | If the ball is within 300 px: `tongue` snap, `gulp`, ball spat back out. Otherwise hop, hop, then the tongue. |
| `absorb` | slime | Bounces to the ball → absorbs it (ball shown inside the body, shrunk 0.6) → bounces home → `pop`s it back out. |
| `hoard` | dragon | Flies-hops to the ball → carries it home → curls around it (2 s) → growls softly if the cursor comes within 80 px. The ball fades after 6 s. |

Reduced motion: every style becomes "watch the ball, then hearts".

### 6.3 Distress path (overrides everything)

On a distress hit (local check, or the LLM's `crisis: true`):
1. Stop all effects and set the budget to "silent" for 10 min.
2. The pet sits close to the bubble with soft eyes (`breathe` anim, slow).
3. Show the fixed copy and the Resources panel (`prompts/safety.md`).
4. Write nothing to disk. Do not mention it again.

```ts
export type Interaction =
  | { kind: 'press' } | { kind: 'tap' } | { kind: 'doubleTap' }
  | { kind: 'squishStart' } | { kind: 'squishEnd'; heldMs: number }
  | { kind: 'dragEnd'; vx: number; vy: number } | { kind: 'landed'; impact: number }
  | { kind: 'rub'; intensity: number; activeMs: number } | { kind: 'rubEnd' }
  | { kind: 'fetchDone' } | { kind: 'chat' } | { kind: 'voice' };

export interface InteractionState {
  streak: number; lastTapAt: number; bonkLevel: 0 | 1 | 2 | 3 | 4 | 5;
  faintTimes: number[]; throwTimes: number[]; tapCount: number; lastLineAt: number;
  ruffle: number;
}
export interface ReactionOut {
  reaction: string | null;          // key in species.reactions, e.g. 'tap', 'bonk3', 'throwLand'
  runTapDoes: boolean;              // true only for a plain tap (not a bonk)
  needFx: Partial<Needs>;
  ruffleDelta: number;
  line: { trigger: Trigger; level?: number } | null;
  hitStopMs: number;
}
export function route(st: InteractionState, ev: Interaction, now: number, opts: { gentle: boolean; reducedMotion: boolean }, rng: Rng):
  { state: InteractionState; out: ReactionOut };
```

---

## 7. Interruption budget

The pet may always *react* to the user. Anything **unprompted** must spend from a token bucket first. The buckets are pure, with an injectable clock (extend the pattern in `rate-limit.ts`).

| Bucket | Capacity | Refill | Also blocked when |
|---|---|---|---|
| `setPiece` (zoomies, slides, sneezes, rare events) | 1 | 1 per 15 min | activity `active`; DND; quiet hours; reduced motion (vetoed per behaviour) |
| `sound` (unprompted only) | 2 | 2 per hour | `settings.sounds` off; DND; quiet hours |
| `bubble` (unprompted lines) | 1 | 1 per 30 min | `speechBubbles` off; DND; quiet hours; activity `active` |
| `invite` (breathe-with-me) | 2 | 2 per day | 3 declines in a row stop it for 7 days; the "never" option stops it for good |
| `approach` (walks to the cursor) | 2 | 2 per hour | activity `active`; DND |

```ts
export type BudgetKind = 'setPiece' | 'sound' | 'bubble' | 'invite' | 'approach';
export interface BudgetState { tokens: Record<BudgetKind, number>; updatedAt: number; silentUntil: number; declines: number; invitePausedUntil: number }
export function refill(b: BudgetState, now: number): BudgetState;
export interface Gates { dnd: boolean; quietHours: boolean; activity: Activity; sounds: boolean; speechBubbles: boolean; invitesEnabled: boolean }
export function can(b: BudgetState, kind: BudgetKind, gates: Gates, now: number): boolean;
export function spend(b: BudgetState, kind: BudgetKind, now: number): BudgetState; // throws on underflow: tests catch misuse
```

**Tuning target:** over 4 hours of normal work, at most 10 noticeable unprompted events per hour, and zero while the user is typing (`activity === 'active'`).

### 7.1 Focus / DND

- **Manual DND** (tray: "Quiet for 30 min / 1 h / until tomorrow / off", plus a global shortcut `Control+Alt+Q`). Stored as `settings.dndUntil` (ms epoch or null).
- Under DND the pet stays awake but is ambient-only:
  - no set pieces, unprompted sounds, unprompted bubbles or approaches;
  - wander distance at most 100 px;
  - interactions still react, with no sound;
  - a small "zz" or moon badge on the pet shows the state.
- **Hide over full-screen:** the existing `showOverFullscreen` setting.

### 7.2 Quiet hours

- `settings.quietHours = { enabled: true, start: '22:00', end: '08:00' }` (enabled by default). The window may cross midnight.
- During quiet hours, the pet hard-sleeps (curled, `sleep`). There are no sounds or bubbles. A tap gives the `wake` reaction (one eye opens), then the pet sleeps again after 3 s. Dragging still works.
- When quiet hours end, the pet does not wake by itself. It wakes on the user's first activity (§8), with the `morning` greeting.

```ts
export function inQuietHours(qh: QuietHours, localMinutes: number): boolean; // handles wrap past midnight
```

### 7.3 Reduced motion

- `settings.reducedMotion: 'system' | 'on' | 'off'`, default `'system'`. In main, `system` reads `systemPreferences.getAnimationSettings().prefersReducedMotion` (macOS and Windows). On Linux the renderer reports `matchMedia('(prefers-reduced-motion: reduce)')`, and main uses that value.
- When it is on:
  - `travelAllowed` is false except for `wander` at 0.6× speed and at most 200 px;
  - the `notReducedMotion` gate vetoes zoomies, slides, flights and tail chases;
  - the tricks `zoomies`, `fireworks`, `petrain`, `shake`, `confetti` and `backflip` map to `hearts`, and an LLM `action` is mapped the same way;
  - particles are capped at 3, the squash amplitude is ×0.5, and throws have no tumble spin;
  - nothing flashes more than 3 times per second (WCAG 2.3.1).

### 7.4 Gentle mode and mischief

- `settings.gentleMode` (default false): caps the bonk ladder at level 2 and removes the dizzy and faint reactions.
- `settings.mischief` (default false): unlocks behaviours gated `mischief` (cat knock-off, dragon "mine" growl at the cursor).

---

## 8. Idle detection and activity (powerMonitor)

Main polls `powerMonitor.getSystemIdleTime()` (seconds) **every 5 s**, plus these events:
- `lock-screen` and `suspend`: suspended (this already exists in `setSuspended`);
- `unlock-screen` and `resume`: run the return check;
- `user-did-become-active` (macOS only): run the return check immediately.

### 8.1 Activity classes

```ts
export type Activity = 'active' | 'present' | 'away';
export interface ActivityState { activity: Activity; lastInputAt: number; awaySince: number | null }
/** idleSec from powerMonitor. Hysteresis: 'active' holds 10 s after the last input. */
export function classifyActivity(prev: ActivityState, idleSec: number, now: number): ActivityState;
```

| idle seconds | class | meaning for the pet |
|---|---|---|
| < 3, or the last input was under 10 s ago | `active` | The user is working. Ambient only: no set pieces, no unprompted bubbles, no travel when the cursor is within 250 px of the pet. |
| 3 to 120 | `present` | The user is reading or thinking. Normal behaviour. |
| > 120 | `away` | Nobody is watching. Pick only ambient and nap behaviours, so nothing good is wasted. Spend no budget. |

### 8.2 Cursor politeness

- When the cursor is within 120 px of the pet and moving, the pet does not start any travel.
- When the cursor stays still within 120 px for more than 3 s, curiosity rises (+0.05) and the pet may `stare` or slow-blink (cat).

### 8.3 Hard sleep (replaces the plain `sinceInteractionMs` rule when `systemIdleMs` is known)

```
if sleepWhenIdle and sinceInteractionMs ≥ idleToSleepMs and systemIdleMs ≥ idleToSleepMs → sleep
```

If `systemIdleMs` is undefined, today's rule applies unchanged, which keeps the existing tests green. Tiredness naps (`kind: 'nap'`) happen through the chooser even while the user works. A pet napping beside your work is calm, not rude.

### 8.4 Return

- When `away` (or asleep) changes to `active`:
  - if `awaySince` was more than 30 min ago, play the greeting;
  - otherwise, if the pet was asleep, play the `wake` reaction silently.
- Use the `morning` trigger if this is the first return of the local day after 04:00; otherwise use `welcomeBack`.

---

## 9. Micro-idle layer (renderer)

Independent Poisson timers, layered additively over whatever the body is doing. They live in the renderer next to `rig.update()`, because they are pure presentation and never touch main.

```ts
export interface MicroDef { id: 'blink' | 'glance' | 'earFlick' | 'tailTwitch' | 'sniff' | 'shiver' | 'throatPulse' | 'jiggle' | 'smokePuff' | 'feather'; meanMs: number; recipe: string; sleepOk: boolean }
export interface MicroState { next: Record<string, number> }  // due time per id
/** Exponential interval clamped to [0.4·mean, 3·mean]. */
export function nextInterval(meanMs: number, rng: Rng): number;
/** Returns ids due at `now` and the advanced state. Suppressed: everything except sleepOk ones when asleep;
 *  only blink + breathe under reduced motion; none during drag/fall. At most 1 fires per 400 ms (stagger). */
export function dueMicros(s: MicroState, defs: MicroDef[], now: number, ctx: { asleep: boolean; reducedMotion: boolean; busyBody: boolean }, rng: Rng): { state: MicroState; fire: string[] };
```

| Kind | Default mean interval | Notes |
|---|---|---|
| Blink | 4.5 s, lasting 120 ms | already in `Eyes`; keep it and route it through this scheduler |
| Glance | 9 s | a 0.4 s look at the cursor, eyes before head |
| Species twitch | 7 s | ear, tail, throat or jiggle |

Breathing is continuous: a 2% torso scale, 3.5 s period awake and 5 s asleep.

---

## 10. Rig primitives (procedural, for all 7 rigs)

The `recipe` fields in species JSON are written in terms of these. A NEW anim name in `ANIMS` is a pose function inside the rig's `update()`, switched on `pose.anim`, the same as `dance` and `tailchase` today.

| Primitive | Contract |
|---|---|
| `squashSpring` | Body scale spring with volume preserved (`sx·sy·sz ≈ 1`). ζ = 0.35, ω = 14 rad/s. `impulse(a)` with `a` in −1..1. Amplitude: cute 10 to 25%, comedy 30 to 50%. |
| `lookAt(target, lag)` | Eyes first (0 ms), head second (80 ms lag), body third (250 ms, only beyond 60° of yaw). |
| `follow(chain)` | Tail, ear, flipper or antenna spring chain. Each link lags its parent by 60 to 90 ms. |
| `anticipate(ms, dir)` | A small move opposite to the action, lasting 150 to 500 ms. **The pause before the payoff is silent.** |
| `overshoot(target, pct)` | 8 to 12% overshoot, then 2 to 3 settles. |
| `hitStop(ms)` | Freeze the rig update for 50 to 80 ms on the impact frame. |
| `glanceAtUser(ms)` | Face the camera (the user) for 400 ms after a mishap. This is the reliable laugh. |

Sound events are fired by the rig at the normalised time in `behaviour.sound.at`, never at state start.

---

## 11. Line serving (pure, `src/shared/lines.ts`)

```ts
export interface Line { id: string; trigger: Trigger; mood: Mood; action: Action; say: string; level?: number; source: 'seed' | 'gen'; usedCount: number; lastUsedAt: number }
/** Pick the least-recently-used line for trigger (and bonk level), preferring moods compatible with bodyMood (table in §0),
 *  never one of the last 8 served, filling {name} {tap_count} {time_of_day}. Returns null if the bucket is empty. */
export function pickLine(pool: Line[], q: { trigger: Trigger; level?: number; bodyMood: BodyMood; kidMode: boolean }, recent: string[], slots: Slots, rng: Rng): Line | null;
export function fillSlots(say: string, slots: Slots): string;   // plain substitution, unknown slot → removed
```

Pool = seed lines (`design/prompts/seed-lines/<id>.json`, shipped as `resources/lines/<id>.json`) plus generated lines (`userData/lines/<id>.json`). Generated lines are preferred 2:1 once a bucket has 10 or more. Seed lines are always the fallback.

---

## 12. Personality defaults per species

Values for the traits are 0 to 1. `bold` 0 means skittish. These are copied into the species JSON. A per-install jitter of ±0.05 is seeded once at first run.

| species | energetic | sociable | curious | lazy | silly | bold | needRateMul (tired/bored/affect/curious) |
|---|---|---|---|---|---|---|---|
| cat | 0.45 | 0.40 | 0.80 | 0.70 | 0.60 | 0.60 | 1.2 / 0.9 / 0.8 / 1.1 |
| dog | 0.80 | 0.95 | 0.70 | 0.30 | 0.80 | 0.60 | 0.9 / 1.3 / 1.3 / 1.0 |
| dragon | 0.60 | 0.60 | 0.90 | 0.40 | 0.80 | 0.30 | 1.0 / 1.1 / 1.0 / 1.3 |
| duck | 0.60 | 0.60 | 0.60 | 0.40 | 0.90 | 0.40 | 1.0 / 1.2 / 1.0 / 1.0 |
| penguin | 0.50 | 0.80 | 0.50 | 0.40 | 0.90 | 0.50 | 1.0 / 1.0 / 1.2 / 0.9 |
| frog | 0.30 | 0.40 | 0.50 | 0.80 | 0.60 | 0.50 | 1.1 / 0.7 / 0.8 / 0.9 |
| slime | 0.50 | 0.70 | 0.70 | 0.50 | 0.90 | 0.70 | 1.0 / 1.0 / 1.1 / 1.2 |

---

## 13. Tests (vitest, seeded RNG: `mulberry32(seed)`)

Put them in `tests/behaviour/*.test.ts`. All are pure, with no Electron.

**needs.test.ts**
1. `driftNeeds(DEFAULT, 3_600_000, false, {})` changes tiredness from 0.20 to 0.32 (±1e-9) and boredom from 0.30 to 0.55.
2. Affection never exceeds 0.80, even after 100 h of drift.
3. `restoreNeeds(saved, t0, t0 + 3 days)` equals `driftNeeds(saved, 30 min)` (the offline cap).
4. Asleep for 1 h changes tiredness from 0.9 to 0.3.
5. `applyNeedEffects` clamps at both ends, and tiredness never goes below 0.05.

**mood.test.ts**
6. ruffle 0.5 with tiredness 0.9 gives `ruffled` (rule order).
7. tiredness 0.75 gives `sleepy`. Boredom 0.7 with tiredness 0.4 gives `playful`, but boredom 0.7 with tiredness 0.6 does not.
8. `decayRuffle(1, 30_000)` is 0.5. `decayRuffle(1, 100_000)` is below 0.1.
9. `tempoFor` stays within [0.6, 1.4] across a 0..1 grid.

**chooser.test.ts**

Tests 13 and 14 make **independent** draws: fixed `ChooserMemory` (empty history, no cooldowns) and `flavour: {}`. Test 10 records every pick with `recordPick` and advances `now` by 30 s per pick.

10. Over 10,000 picks with fixed needs and the cat data, the same id **never** appears twice in a row.
11. A behaviour in cooldown is never picked. A 20-min zoomies cooldown is respected across a simulated 2 h at 30 s per pick.
12. A `travel` behaviour is never picked when `travelAllowed` is false, and a `notReducedMotion` one never when reduced motion is on.
13. **Need response:** with tiredness 0.9, nap behaviours make up at least 40% of the picks. With tiredness 0.1, they make up at most 10%.
14. **Distribution sanity:** with cat defaults and neutral needs over 5,000 picks, `ambient + nap` make up at least 55% (calm by default).
15. With every behaviour vetoed, `chooseBehaviour` returns `fallbackBehaviour`. With that in cooldown too, it returns the `stay`/`idle` pick, and it never throws.
16. `curveFactor(1, {kind:'up', strength:1})` is 2.5, `curveFactor(0, up 1)` is 0.25, and `peak` at 0.5 is 2.5.
17. `dayFlavour` is deterministic for the same date and species, and differs for at least one of 7 consecutive days.
18. The set-piece rate over a simulated 4 h `present` session with the real budget is at most 16, and over 4 h `active` it is 0.

**interactions.test.ts**
19. Taps at t = 0, 1000, 2000 ms give reactions `tap`, `tap`, `bonk1`. At 3000 ms, `bonk2` with `runTapDoes: false`.
20. A tap 1600 ms after the previous one resets the streak: `tap` with `runTapDoes: true`.
21. A double tap counts as 2: tap, then a double tap within 1500 ms, gives streak 3 and `bonk1`.
22. Eight rapid taps reach `bonk5` (faint). Four faints within 1 h: the 4th one plays as `bonk3` with a walk-away.
23. Gentle mode never returns `bonk4` or `bonk5`.
24. `dragEnd` with speed 899 gives a drop with no ruffle. Speed 900 gives a throw with +0.10 ruffle. The third throw within 60 s gives `dizzy` before `shrug`.
25. `rubStep`: 3 reversals of 10 px within 1 s gives `active`. 3 reversals of 4 px does not. A gap over 700 ms ends it.
26. A line is requested at most every 3rd tap and never within 8 s of the last line.

**budget.test.ts**
27. `setPiece`: one spend, then `can` is false until 15 min later.
28. DND or quiet hours make every unprompted kind return false. `inQuietHours` with 22:00 to 08:00 is true at 23:30 and 07:59, and false at 08:00 and 21:59.
29. Three invite declines in a row: `can('invite')` is false for 7 days.
30. `spend` on an empty bucket throws.

**activity.test.ts**
31. idleSec 1 gives `active`. Then idleSec 5 at +5 s is still `active` (10 s hysteresis). At +12 s it is `present`. idleSec 200 gives `away`.
32. Hard sleep: with `systemIdleMs` undefined, the old behaviour holds (the existing state-machine tests pass unchanged). With `systemIdleMs` 0, the pet never hard-sleeps.

**micro.test.ts**
33. `nextInterval` always falls within [0.4·mean, 3·mean], and its sample mean over 10k draws is within ±10% of the clamped expected value.
34. Asleep: only `sleepOk` micros fire. Reduced motion: only `blink`. At most one fires per 400 ms.

**lines.test.ts**
35. `pickLine` never returns any of the last 8 served. It prefers a compatible mood when one exists, falls back to any mood, and returns null for an empty bucket.
36. `fillSlots('{name} has {tap_count}', …)` substitutes, and unknown slots are removed with no braces left.

**species.test.ts**
37. Every `design/species/*.json` file validates against `species.schema.json` (ajv is already in node_modules).
38. Every behaviour `anim` is in `ANIMS`, every `actions` entry is in `ACTIONS`, and `fallbackBehaviour` exists.
39. Cat and slime colour ids equal the rig `colors` ids.
