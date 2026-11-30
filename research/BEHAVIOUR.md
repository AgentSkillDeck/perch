# Perch: behaviour research (2026-12-01)

How to make a desktop pet feel alive, funny and calming without becoming a nuisance.

Evidence labels: **[verified]** = I confirmed it via search this session. **[recall]** = from my background knowledge, URL given for you to check, not re-fetched. **[inferred]** = my design judgement. Numbers for timings and rates are **[inferred]** starting values to be tuned by feel, not findings.

---

## 0. Summary

1. **Architecture:** use a small hierarchical FSM for *body state* (what the pet is physically doing: walk, sit, sleep, drag, fall) with a **utility-AI chooser** on top that picks the next *idle behaviour* from needs, personality and context. Needs decay slowly in real time; weighted random choice with cooldowns and recent-history penalties stops loops.
2. **The charm is in the small stuff:** anticipation, a pause before the payoff, and a reaction that is slightly out of proportion. Reuse the same few animation primitives (squash, look-at, tail, blink) across species and vary timing and personality.
3. **Calm beats clever.** The pet should be mostly low-energy (sit, loaf, blink, sleep) with rare bursts of silliness. Bursts feel funny because they are rare.
4. **Well-being features are light-touch and evidence-informed:** paced breathing (the physiological sigh / cyclic sighing has the best RCT support), tactile toys (squish, bubble wrap), petting. No streaks, no guilt, no nagging. Keep claims modest.
5. **Not annoying is a feature set:** do-not-disturb, quiet hours, reduced motion, activity that drops while the user is busy, and a hard budget on how often the pet asks for attention.

---

## 1. Behaviour architecture

### 1.1 The options

| Approach | What it is | Good for | Weak for |
|---|---|---|---|
| **Flat FSM** | States and transitions (`idle -> walk -> sit`). | Physical body modes, input handling (drag, fall). Trivial to test. | Explodes in transitions as you add behaviours; looks scripted because transitions are hard-coded. |
| **Hierarchical FSM (HFSM)** | States nested in super-states (`Awake{Idle{sit,groom},Walk}`, `Asleep`). Shared transitions live on the parent ("any Awake state -> Dragged"). | Keeps transition count manageable; clean interrupt handling. | Still needs something to decide *which* sub-state next. |
| **Behaviour tree (BT)** | Tree of selector/sequence/decorator nodes ticked each frame. | Authored multi-step sequences, reactive interrupts, designer-readable. Survey: Colledanchise & Ogren [recall] https://arxiv.org/abs/1709.00084 | Priority-ordered selectors are deterministic by default, so pets feel robotic unless randomness is added by hand; ticking cost is irrelevant here but authoring cost is real. |
| **Utility AI** | Every candidate action scores itself from needs, context and personality; pick the best or sample by score. | Emergent variety, "needs-based" feel (The Sims, Tamagotchi), easy to tune with curves, easy to add behaviours without rewiring. Dave Mark and Kevin Dill, GDC "Improving AI Decision Modeling Through Utility Theory" [recall] https://www.gdcvault.com/play/1012410/Improving-AI-Decision-Modeling-Through ; Dave Mark, *Behavioral Mathematics for Game AI* [recall]. | Hard to debug if scores are opaque; can oscillate (flip-flop) without commitment/hysteresis. |

The Sims is the canonical needs example: Sims have motives (hunger, energy, fun, social...) that decay and objects "advertise" how much they satisfy them; the Sim picks the best advertisement [recall]. Wikipedia overview: https://en.wikipedia.org/wiki/The_Sims . Tamagotchi is the minimal version: a few meters (hunger, happy) that decay in real time and gate behaviour [recall] https://en.wikipedia.org/wiki/Tamagotchi .

### 1.2 Recommendation: HFSM body + utility chooser + short authored sequences

- **Body layer (HFSM, matches PLAN.md's state machine):** `Awake{Idle, Walk, Run, Sit, Play/Trick}`, `Asleep`, `Held{Drag}`, `Falling`, `Reacting{...}`. Interrupt transitions (drag, tap, throw, bonk) are defined once on the parent state. This layer is pure TS and unit-testable.
- **Decision layer (utility):** only runs when the pet is `Awake.Idle` (or finishing a behaviour). It scores each *behaviour* (a short authored sequence: "stretch, yawn, sit"), picks via weighted sampling, then **commits** until the behaviour ends or a hard interrupt fires.
- **Behaviours are small BT-like sequences** written as data: anticipation -> action -> overshoot -> settle. No need for a full BT library.

Why not a pure BT: you would hand-write all the randomness a utility score gives you for free. Why not pure FSM: transition spaghetti and obvious loops.

### 1.3 Needs, mood and personality

Needs are floats in [0,1] where 1 = urgent. They drift in real (wall-clock) time while the app runs, with a floor/ceiling so nothing ever becomes a crisis. **There is no death, no sickness, no permanent penalty** (see section 5).

| Need | Rises (per hour awake, default) | Satisfied by | Drives behaviours |
|---|---|---|---|
| **Energy (tiredness)** | +0.12/h awake; faster after zoomies | Sleep/nap (-0.5/h asleep) | yawn, droop, loaf, sleep. High -> prefers low-motion behaviours. |
| **Boredom** | +0.25/h with no stimulus; resets partly on any new behaviour | Playing, new toy, user interaction, exploring | wander, look at cursor, knock something, zoomies, tricks. |
| **Affection** | +0.15/h since last touch (cap 0.8) | Tap, petting, praise (-0.4 per pet session) | approach cursor, headbutt, purr, "look at you", sit near cursor. Never turns negative into sulking beyond a mild "wistful" look. |
| **Curiosity** | +0.2/h; spikes on novelty (new window, cursor jump, new app) | Investigating the thing | look-at, sniff, peek, tilt head. |
| **Comfort/Calm (mood)** | Slow integrator: rises with gentle interaction, falls with rapid bonking/throwing | Quiet time, petting, breathing session | Sets the animation *style* (relaxed vs jumpy), not the action. |

Mood is a derived value, not stored separately: `mood = f(energy, boredom, affection)` with a short decay, used to modulate tempo, posture, expression and chatter rate. After a bonk streak the pet is "ruffled" for ~2 minutes (quicker, more startled) then recovers; it never holds a grudge across sessions.

**Offline behaviour:** when the app has been closed, apply at most ~30 minutes of decay so the pet greets you warmly rather than being "neglected" (see Finch lessons, section 2).

**Personality parameters** (per pet and per species default, 0..1, fixed per install with small daily jitter):

- `energetic` (scales tempo, zoomie weight, walk speed)
- `sociable` (weight of approach-cursor, cursor-follow, chat bubbles)
- `curious` (look-at, investigate weights)
- `lazy` (sleep/loaf weights, longer dwell times)
- `silly` (weight of comedic set pieces, escalation chance)
- `bold` vs `skittish` (startle strength, recovery time)

### 1.4 Scoring and selection (sketch)

```ts
interface Behaviour {
  id: string;
  base: number;                    // species/personality prior, e.g. cat.groom = 1.0
  needCurves: Partial<Record<Need, Curve>>; // how strongly each need pushes
  traitMul: Partial<Record<Trait, number>>; // personality multipliers
  context: (ctx) => number;        // 0 to veto (e.g. no windows nearby, DND, fullscreen)
  cooldownMs: number;              // min gap between plays
  minDwellMs: number; maxDwellMs: number;
  interruptible: boolean;
}

score(b) = b.base
         * Π curve_n(need_n)               // e.g. smoothstep or inverted-U
         * Π trait^mul
         * b.context(ctx)
         * recencyPenalty(b)               // 0.1 if played in last cooldown, ramps back to 1
         * varietyBoost(b)                 // +x for behaviours not seen for a long time
         * jitter(0.85 to 1.15)
```

Selection: **softmax with temperature ~0.6** (not argmax) over scores, drop anything under a floor, pick one. Rules that stop the "looped" look:

1. **Recency memory:** keep the last 6 behaviour ids; a repeat within 3 picks is multiplied by 0.1. Never the same twice in a row (hard rule).
2. **Per-behaviour cooldown** (set pieces like zoomies: 20-60 min; micro-idles like blink: seconds).
3. **Variants:** each behaviour has 2-4 variants (direction, speed, a different ending) so the same id does not look identical.
4. **Variable dwell:** durations are drawn from a distribution (e.g. log-normal), not fixed.
5. **Poisson timing for micro-idles** (blink, ear flick, tail twitch, look around): independent timers with random intervals, layered over the main behaviour as additive animation. Layering is the cheapest way to look alive [inferred].
6. **Hysteresis/commitment:** once chosen, a behaviour runs to completion unless a hard interrupt occurs; re-score only at the end. This avoids flip-flop.
7. **Habit and day-flavour:** each day, pick a mild "mood of the day" that nudges 2-3 weights (+/-20%), so Tuesday differs from Wednesday without feeling random [inferred].

### 1.5 Concrete rhythm (inferred defaults)

- Main behaviour change every **20-90 s** while awake and unobserved; idle dwell biased long (sit/loaf 30-120 s).
- Micro-idle layer every **3-12 s** (blink, ear/tail twitch, glance).
- "Set piece" (zoomies, trick, big comedy bit) at most **once per 10-20 min**, and never when the user is busy (section 6).
- Sleep after **N min of no user input** (PLAN.md); energy and time of day bias the same.
- Speech bubbles: at most **~1 per 20-30 min** unprompted, zero in DND.

---

## 2. Game and app references: what makes each charming

**Nintendogs (2005).** Direct, tactile touch: stroke, call by voice, throw a toy, the dog responds with head tilts, licks, tail wags and recognises its name. Lesson: **the pet reacts to *how* you touch it, immediately, with legible emotion**; voice calling and learning a trick via repetition gives the user a sense of teaching. Perch maps to petting-by-rubbing, voice commands, fetch. [recall] https://en.wikipedia.org/wiki/Nintendogs

**Tamagotchi (1996).** Tiny, always on you, needs that decay in real time, calls for attention with beeps. Charm: attachment through care and a fragile-but-readable life cycle. **Anti-lesson:** the death/sickness and 3 a.m. beeping made it a source of anxiety. Keep the *attachment*, drop the *punishment*. [recall] https://en.wikipedia.org/wiki/Tamagotchi

**Animal Crossing villagers.** Personality archetypes (lazy, jock, snooty, peppy, cranky, normal, sisterly) shape dialogue and animations; villagers follow daily schedules, sit, read, sleep, react to the player's clothing and the weather. Lesson: **a handful of archetypes + a schedule gives a strong sense of an individual living their own life** without complex AI. Map to Perch personality presets and time-of-day behaviour. [recall] https://nookipedia.com/wiki/Personality

**Neko Atsume.** You do almost nothing: put out food and toys, cats arrive on their own, you collect photos. Charm: **the pet has its own life, visits are rare and surprising, rarity creates delight, and there is no fail state**. Lesson: unpredictable variety and "a rare visitor" moments (rare behaviours/accessories) are more compelling than constant activity; also, "look at me being quiet" is a valid mode. [recall] https://en.wikipedia.org/wiki/Neko_Atsume

**Desktop Goose (Samperson).** A goose that honks, drags memes, steals the cursor, leaves muddy footprints. Charm: **committed mischief with clear personality, comic reveals, and respect for an off switch (it is a toy you launch on purpose)**. Its flip side: the same antics are described as distracting for work. Lesson: mischief must be opt-in or heavily rate-limited; make the *annoying* behaviours a "Mischief" toggle, not default. [recall] https://samperson.itch.io/desktop-goose (also noted in research/RESEARCH.md)

**Shimeji / eSheep.** Characters walk on window edges, climb walls, hang from the top of the screen, sit on windows, and chain behaviours through an XML behaviour graph with weighted next-behaviours. Lesson: **edges and surfaces are the stage** (climb, dangle, perch) and weighted behaviour graphs are a proven way to make pets feel autonomous. Perch already treats the screen bottom as ground; ceiling dangle and window-top perching are v2 candidates (the latter needs window geometry permissions, which PLAN.md avoids). [recall] https://kilkakon.com/shimeji/ and https://github.com/gil/shimeji-ee

**VPet (VPet-Simulator).** Open source desktop pet with stats (hunger, thirst, mood), work/study mini actions that earn money, and many animations. Lesson: needs plus a gentle economy make users return, but in Perch the economy risk is guilt-driven grinding; use cosmetic rewards only. [recall] https://github.com/LorisYounger/VPet

**Bongo Cat.** A cat that bangs along as you type or click. Charm: **mirroring the user's activity gives instant "it sees me" feedback and a rhythm** with zero demand on the user. Lesson: a *passive reactive* mode (pet nods/types along to your activity, optional) is delightful and not annoying. Needs input monitoring on macOS, so keep it optional (PLAN.md says no permissions in v1). https://github.com/ayangweb/BongoCat (see RESEARCH.md)

**Pou.** Feed, bathe, play mini-games; Pou's face and eyes track your finger; sounds are squelchy and cute. Charm: **eye-tracking and over-the-top facial reactions to touch**; guilt is mild (Pou gets sad, sleepy) but the app does push ads and mini-game grinding. Lesson: *look-at* is the cheapest, strongest "alive" signal. [recall] https://en.wikipedia.org/wiki/Pou_(video_game)

**Duolingo's Duo.** Mascot with personality (cheerful/passive-aggressive) and comedic notifications; the owl "sad" meme and streak anxiety. Lesson: **humour in notifications gets attention but guilt-tripping drives churn and resentment**; the "streak" is the pressure device to avoid. Duolingo's growth write-ups credit gamified streaks, which is exactly what Perch should not copy for a stress-relief product. [recall] https://blog.duolingo.com/ (search "streak")

**Finch (self-care pet).** Your bird grows by you completing small self-care tasks and check-ins; it goes on adventures while you are away; it has sleepy/cozy states; it is explicitly framed as being supportive rather than punishing, with no death and gentle reminders. Lesson: **the pet is a companion that celebrates small things, "the pet does its thing even when you do not" removes guilt, and reflections are optional**. Finch's own materials: https://finchcare.com/ [recall; verify specifics against app]. This is the strongest model for Perch's well-being tone.

**Clippy (what not to do).** Interrupted with unsolicited "It looks like you're writing a letter" help, could not be reasoned with, popped up at the wrong moments, ignored user context. Lessons: (a) **never interrupt focused work**, (b) **never make assumptions out loud about what the user is doing**, (c) **always provide an easy dismiss and a global off**, (d) a character that *is* the interface (no obvious utility) must earn presence through delight, not through advice. [recall] https://en.wikipedia.org/wiki/Office_Assistant

### Design lessons distilled

1. Look-at/eye contact and instant reactions (Pou, Nintendogs) = alive.
2. Autonomous life with its own schedule (Animal Crossing, Neko Atsume) = alive even when ignored.
3. Rarity creates delight (Neko Atsume): keep set pieces rare, add a "rare event" table.
4. Personality archetypes carry a lot of weight cheaply (Animal Crossing).
5. Mischief is a toggle (Desktop Goose); calm is the default.
6. No fail states, no guilt, no streaks (Finch vs Tamagotchi/Duolingo).
7. Mirror the user gently (Bongo Cat), opt-in.
8. Never speak first about the user's work (Clippy).

---

## 3. Per-species behaviours

Format: **behaviour** - real-animal basis / cartoon trope - timing (frequency, duration) - animation notes. Frequencies are per awake hour unless stated, **[inferred]**. Reaction timings are for single events. All behaviours should honour reduced-motion (section 6): replace travel with stationary variants.

Shared primitives to build once: blink (every 3-8 s, 120 ms), look-at cursor (eyes then head then body lag), breathing (slow 3-4 s scale pulse of the torso, ~2%), ear/tail twitch, shake-off, yawn, stretch, happy-wiggle, startle (squash then pop).

### 3.1 Cat (default personality: aloof-playful; `lazy` 0.7, `curious` 0.8, `sociable` 0.4, `silly` 0.6, `skittish` 0.4)

Real cats sleep around 12-16 h a day and are crepuscular; they show bursts of "crazy" play and prefer low effort [recall] https://en.wikipedia.org/wiki/Cat_behavior . So: lots of sitting/loafing, rare big bursts.

1. **Slow blink** - cats slow-blink as a friendly signal, and cats approach people who slow-blink at them **[verified]** (Humphrey et al., Sci Rep 2020, https://doi.org/10.1038/s41598-020-73426-0). Perch: when the user's cursor lingers near (or after petting), do a slow blink (about 1.2 s close and open); invite the user to blink back via a heart pulse. Rate: 4-6/h, plus on affection.
2. **Loaf** - paws tucked, body a bread loaf, tail wrapped. Rate: 3-5/h, 40-120 s. Low-motion, breathing only; used when energy is high or the user is busy.
3. **Kneading ("making biscuits")** - alternating paw presses on a soft surface, eyes half closed, slow purr. 2/h, 8-20 s; occurs during/after petting or before sleep. Alternate paws with 0.6-0.8 s period; slight body bob.
4. **Zoomies** - sudden sprint with tight turns and a wall bounce. 1/h at most, 3-6 s; telegraph with a butt wiggle (anticipation 0.5 s, section 4). Skip when user is busy.
5. **Knocking things off** - cat stares at the object, a paw tentatively taps, looks at the user, then pushes it off. Comedy rule: the *look at the user* before the push. 1 per 30-60 min, only if Perch has an object (a cup, a ball; or the cursor-adjacent UI icon is *not* touched). The object falls and bounces; the cat looks innocent. Reaction to being watched: freeze.
6. **Grooming** - lick paw, wipe face, lick shoulder; sometimes freezes mid-lick when startled ("I meant to do that"). 4/h, 6-15 s. The "mid-groom leg-in-air stare" is a classic.
7. **Tail swish / chatter** - tail tip twitch when focused, "ekekek" chatter at a bird (a passing particle/butterfly). 2/h, 3-6 s.
8. **Headbutt/bunt on cursor** - walk to cursor, rub cheek on it. Triggered by affection need >0.6. 1-2/h, 4 s.
9. **Sit and stare / "judging"** - unblinking stare at the user (cursor), one ear rotation. A comedic pause beat before looking away. 2/h, 3-5 s.
10. **Loaf-flop / sploot / roll** - tipping over sideways asleep. Sleep sequence: yawn, circle (3 s), curl, breathing slow. After 5+ min idle.
11. **Sneeze / startle jump** - sudden vertical hop with arched back and fluffed tail, then pretend nothing happened. Triggered by bonk or loud sound. 
12. **Cucumber startle (trope):** avoid; real stress for cats and reads as mean. [inferred]

Reactions: tap = ear flick + chirp; double tap = pounce; long-press squish = loaf squish with "mrrp" and eyes squeezing; petting = purr loop, slow blink, melt-flop; bonk streak = offended (turns away, tail flick) -> dizzy -> faint-flop (belly up, tongue out) as per spec.

### 3.2 Dog (corgi) (default: `energetic` 0.8, `sociable` 0.95, `curious` 0.7, `silly` 0.8, `bold` 0.6)

Corgi shape: short legs, big ears, fluffy rear ("loaf butt"), waddle-trot. Real dog bits [recall] https://en.wikipedia.org/wiki/Dog_behavior and Bekoff on play bow [recall].

1. **Play bow** - front legs down, rear up, tail wagging; real signal of "what follows is play". Use as the **anticipation** before zoomies/fetch. 2-3/h, 1.5-2 s hold, then burst.
2. **Zoomies (FRAPs)** - frenetic random activity periods: sprint, tight circles, sudden stops. 1/h, 4-8 s; after bath-like events (shake-off) or high boredom + energy.
3. **Head tilt** - tilts head 15-25 deg toward a new sound/word, ears perked; the single most reliable "aww". On voice command and on chat bubble reception. 4-6/h, 1.5 s hold; add a small "?" mark.
4. **Tail chase** - spins after tail, gets dizzy, sits, looks confused. 1 per 45 min, 4-6 s; pays off with a surprised "caught it" frame (rule of three: miss, miss, catch). Escalate to dizzy-fall.
5. **Tail wag intensity** - wag amplitude/frequency encodes mood (fast/wide = joy; low/slow = unsure). Layer on all poses. Corgi butt-wiggle with the whole rear.
6. **Sploot / belly-up** - lies flat with hind legs back, or rolls over for a belly rub (petting). Triggered by affection.
7. **Sniff-walk** - nose to the ground, zig-zag, stop at a "smell". 3/h, 6-12 s.
8. **Fetch** - brings back the ball, drops it at the cursor, gives a "again?" look; occasionally refuses to drop it (tug). Escalation: the third throw he fetches *the wrong thing* (a stick/slipper).
9. **Scratch and shake** - back leg scratch behind ear; full-body shake with ear flap lag (secondary motion). 3/h, 2-3 s.
10. **Zonk-out sleep** - fall asleep mid-activity (head nodding then flop). Comedy via rapid drowsy head bob, 3 beats.
11. **Wait-by-the-cursor** - sits attentively, head follows cursor as if it were a treat. 2/h.
12. **Bark-puff** - small bark with text "wof" and a hop; at most 2/h, off in DND/quiet.

### 3.3 Duck (default: `energetic` 0.6, `curious` 0.6, `sociable` 0.6, `silly` 0.9, `skittish` 0.6)

Real: waddle, preen, dabble head-down tail-up, flapping, quack, ducklings imprint. Cartoon: Daffy-like panic, bread obsession [recall] https://en.wikipedia.org/wiki/Duck#Behaviour .

1. **Waddle** - side-to-side body roll synced to feet; slower and bouncier than the cat's walk. Default locomotion.
2. **Panic run** - wings up, rapid waddle, squeaks, running in a short circle before bolting; triggered by throw/startle/fast cursor. 3-5 s; ends with a "composure reset" shake and a look around.
3. **Bread obsession** - a bread slice/crumb appears (user tap spawns food, or rare random "found bread" event); duck beeline, eyes huge, shaking with excitement; then guards it. Comedy: tries to eat too fast, chokes comedically, hiccups. 1 per 30 min or user-triggered, 8-12 s.
4. **Dabble / bottom-up** - head down, tail up, wiggling. 3/h, 3-5 s. Particularly good on the taskbar edge as "water".
5. **Preen** - wing nibble, shake tail. 4/h, 5 s.
6. **Quack with beak lag** - quack timing: tiny anticipation of beak open, a quick burst of 1 to 3 quacks (rule of three: quack, quack, QUACK louder). Rare (2/h), muted by DND.
7. **Flap and hop** - tries to fly, flaps, hops, lands; "I meant to do that." 1/h, 2-3 s.
8. **Duckling follow (later):** the small duckling follows the cursor in a line of 3.
9. **Rubber duck debugging (nod to devs):** sits, tilts head, listens in silence while the user types; rare "quack?" after a long silence [inferred, a friendly meme: https://en.wikipedia.org/wiki/Rubber_duck_debugging ].
10. **Sleep with head tucked** - head turns 180 and tucks into the back; a single eye opens periodically (real: unihemispheric alertness). Great comedy beat: one eye pops open when cursor moves.
11. **Slip on ice/ squeaky-toy float:** floats when the bar is "water" if themed.

### 3.4 Penguin (default: `sociable` 0.8, `silly` 0.9, `energetic` 0.5, `bold` 0.5, `lazy` 0.4)

Real: upright waddle, belly-sliding (tobogganing) on ice, flipper flaps for balance/display, huddling for warmth, preening, braying [recall] https://en.wikipedia.org/wiki/Penguin and Antarctic huddle research.

1. **Belly slide** - dives forward, slides across the taskbar with flippers back, optional gentle rotation; a beautiful big-physics gag. 1-2/h, 2-3 s slide; anticipation: lean and 3 mini-steps before launch.
2. **Flipper flap** - excited rapid flaps without taking off, standing on tip-toes. 4/h, 1-2 s.
3. **Waddle** - very upright, fast short steps, small tilt; arms/flippers out for balance. Default locomotion, slow cadence.
4. **Huddle (with itself):** puffs up and shivers when cold; or hugs a small ice cube; or "huddles" with other pets (later). For stress relief: a warm "cozy" state. 2/h, 10-20 s.
5. **Fish offering:** brings the user a fish gift (pebble courtship is real for Adelie penguins: https://en.wikipedia.org/wiki/Ad%C3%A9lie_penguin ); drops it near the cursor, proudly. 1 per 45 min.
6. **Tumble:** trips over its own feet and rolls, pops back up with a cute bounce (secondary motion). Triggered rarely while walking: 1/h, comedic with the "pretend nothing happened" beat.
7. **Slow head turn / stare:** swivel head, beak tilt, blinks slowly; "judgy" look.
8. **Preen** with beak on chest; shake.
9. **Cold sneeze:** tiny fog puff.
10. **Tuck-and-sleep:** standing sleep, head under flipper, slowly lists sideways and corrects (3 beats, rule of three, finally falls).
11. **Belly-sled hold (long-press squish):** smooshes into a round ball shape.

### 3.5 Frog (default: `lazy` 0.8, `curious` 0.5, `sociable` 0.4, `silly` 0.6, `skittish` 0.5)

Real: sit-and-wait ambush predators, tongue strike (~tens of milliseconds), throat sac inflation when calling, swallow with eyeball retraction, hop, bask; many species are nocturnal [recall] https://en.wikipedia.org/wiki/Frog .

1. **Sit-and-wait** - motionless except throat pulse and slow blinks (default idle). 40-120 s. Deeply calming; the pet that is okay doing nothing.
2. **Tongue snap** - at a passing fly (small particle), cursor, or a bonk-target icon: head tilt, 0.4 s anticipation, 80-120 ms tongue out, retract, **eyes squeeze shut while swallowing** (real). 3/h, 1.5 s. If it misses, a 600 ms "...". If it catches the cursor: cursor is released with a drool wiggle (visual only, never move the real cursor).
3. **Croak puff** - throat sac inflates (squash/stretch on the throat), "ribbit". 2-3/h, 2 s; two quick croaks then a long one (rule of three).
4. **Hop** - crouch (anticipation 0.3 s), spring with stretch, land with squash; 1-2 hops per travel. Locomotion is "hop, pause, hop"; the pause is the character.
5. **Lily-pad nap** - sleeps with bubble from the nose (cartoon trope) that pops when startled.
6. **Rain/mood reaction:** gets excited by the "rain" effect (if the app draws weather) and sings.
7. **Wall-stick / window-top (later):** sticks to the screen edge.
8. **Fly-chase with eyes only:** eyes (independent) track a fly, comedic cross-eye. 2/h, 3-5 s.
9. **Puff-up defence:** inflates into a ball on bonk (the offended state), then slowly deflates with a squeak.
10. **Gulp** - loud swallow, tiny burp bubble.
11. **Jump-scare freeze:** freezes completely when the cursor moves fast, eyes only look; amusing "if I don't move you can't see me".

### 3.6 Baby dragon (default: `curious` 0.9, `silly` 0.8, `energetic` 0.6, `bold` 0.3 (tries to be fierce, is not), `sociable` 0.6)

Cartoon only, so lean on well-loved tropes [recall] (How to Train Your Dragon's Toothless, Spyro, Smaug's hoard): hoarding shiny things, fire sneezes, tiny wings.

1. **Hoard shiny things** - finds a coin/gem/glint (spawned by rare event or user clicking "treat"), pile grows slowly (cosmetic, resets on settings), dragon curls around it; if the user's cursor comes near, it growls "mine". 1 per 30 min; 6-10 s.
2. **Sneezing fire** - build-up (nose wrinkle, head back 2 beats, **pause**), then a small puff of flame and soot; singed cheeks with a blink. 1/h; comedic because the dragon is startled by its own sneeze. Safe: never burn UI, effect is a tiny sprite (and respects reduced-motion/no flash).
3. **Tiny flight attempts** - flaps, hovers 10 cm, strains, wobbles, falls with a bump, plays it off. 2/h, 3-5 s; success rate rises through the day (a quiet progression nobody has to manage).
4. **Smoke ring puff** - a perfect little ring, then pokes it. 2/h.
5. **Tail-curl nap** - curls into a coil with wings as a blanket; one smoke puff per snore.
6. **Roar (squeaky)** - tries a big roar, comes out a squeak; looks around sheepishly. Classic rule-of-expectation gag: wind-up, pause, squeak. 1/h.
7. **Wing flutter dry/stretch** after sleeping.
8. **Chasing own tail / smoke:** similar to dog, less often.
9. **Warm-hands behaviour:** breathes a warm glow when user is in a "breathe with me" session; belly glows in rhythm with the breathing guide (sync).
10. **Gem inspection:** holds a gem up with eyes sparkling, bites it to test (like a coin), tiny "clink".
11. **Hiccup flames:** hic -> small flame; stacked hiccups escalate (rule of three).

### 3.7 Slime (default: `lazy` 0.5, `silly` 0.9, `curious` 0.7, `sociable` 0.7, `energetic` 0.5, `skittish` 0.3)

No real animal; use soft-body gags (Dragon Quest slime, Rimuru, etc. [recall]). The slime is the squash-and-stretch showcase; it is also the best v1 species for *physics-feel* because it has no skeleton.

1. **Jiggle** - constant gentle wobble (spring-damper on scale), higher on touch; the idle itself is a behaviour.
2. **Split** - divides into two small slimes that wobble apart, look at each other, then merge back (or one is left; rare "baby slime" visitor). 1 per 45 min, 6-8 s. Keep it a rare, delightful event.
3. **Absorb** - glides over a small object (a gem, a crumb, the cursor ghost), it appears inside the body and slowly digests (colour tint changes, object floats and shrinks). Never eats real UI items.
4. **Melt-puddle sleep** - flattens into a puddle when sleeping, rising slightly with each "breath".
5. **Stretch-reach** - reaches a tendril toward the cursor; touches it; recoils (curiosity).
6. **Bounce hop** - squash, stretch, land squash; arcs.
7. **Squish (long-press)** - the primary tactile toy: deep squash with a damped spring return, audible "boing/squelch", more amplitude with longer hold; releasing yields overshoot (3 visible wobbles).
8. **Color mood shift** - subtle hue shift with mood (warm = affectionate, cool = sleepy).
9. **Bubble burp** - a bubble rises from inside and pops.
10. **Drip/pool trail** - leaves a fading trail while crossing the screen; fades in 2 s (cosmetic).
11. **Hide in a puddle:** flattens to evade the cursor (skittish gag).

### 3.8 Shared reactions to Perch interactions (all species)

| Interaction | Reaction pattern |
|---|---|
| Tap | Look-at, ear/antenna perk, species sound, 600 ms. |
| Double tap | Bigger version (hop/pounce); escalate with the current mood. |
| Long-press squish | Squash while held (proportional to hold time up to a cap), release with 2-3 overshoots. |
| Bonk streak | 1st: surprised. 2nd: "hey!" annoyed. 3rd: offended (back turned). 4th-5th: dizzy (stars/spiral eyes). 6th+: faint (flop, tongue out/wobble), then recovery with a wobble and a *forgiving* nuzzle; never sad or scared long term. Rule of three: reaction escalation is the joke. Cap total faint cycles per hour. |
| Throw | Tumble while airborne (rotation), landing squash, a 0.5 s pause, then a **dusted-off shrug** (comedic reset). |
| Petting by rubbing | Eyes close, lean into the hand, purr/hum, hearts rate-limited; affection need falls. After 30-60 s of petting, the pet gets sleepy (calming loop). |
| Breathe-with-me | Pet inflates/deflates in time with the guide; eyes closed; at the end, content sigh. |
| Bubble wrap | Pet watches, then joins popping (head pops a bubble) with a tiny squeal; keep it a toy not a task. |
| Party mode | Party hat, confetti; max 20-30 s then it politely winds down. |
| Fetch | See dog; other species get species-appropriate versions (cat bats it, duck ignores it for bread). |
| Chat/voice | Head tilt; the bubble text is short; non-verbal sound first. |

---

## 4. Comedy and juice

### 4.1 Animation principles

Disney's twelve principles (Thomas and Johnston, *The Illusion of Life*; overview https://en.wikipedia.org/wiki/Twelve_basic_principles_of_animation [recall]). The ones that matter most here:

- **Squash and stretch:** volume stays roughly constant (scale x * scale y * scale z ~ 1). Stretch on fast motion (jump), squash on impact/anticipation. Apply to all species via a shared `scaleSpring` rig on the body; the slime is the extreme. Keep amplitude 10-25% for cute, 30-50% for comedy.
- **Anticipation:** a small move opposite to the main action (crouch before jump, lean back before a slide). Typical 0.15-0.5 s. Without it, motion looks abrupt and unfunny; with a *longer* anticipation, you build suspense.
- **Follow-through and overlapping action:** tails, ears, antennae, floppy flippers lag behind the body and settle with a damped spring. Cheap to do procedurally with a spring chain.
- **Overshoot / settle:** go past the target and spring back (e.g. 8-12% overshoot), 2-3 oscillations. Underdamped springs (damping ratio ~0.3-0.5) feel bouncy and toy-like, matching the "procedural toy" art direction.
- **Slow in and slow out (easing):** never linear. Use ease-out for arrivals, ease-in-out for turns.
- **Arcs:** hops and heads move on curves.
- **Timing:** fast = light/energetic, slow = heavy/sleepy. Vary by personality.
- **Exaggeration:** the reaction is 1.3x what is realistic.
- **Appeal:** big heads, big eyes, simple silhouettes. Eyes carry emotion; add eyelid/brow tilt, pupil size changes, sparkle highlight.
- **Secondary action:** a blink, an ear flick during a main action.

Practical Three.js implementation notes **[inferred]**: drive transforms with a critically/under-damped spring helper (`value += velocity*dt` with stiffness/damping) rather than keyframed tweens, so interrupts blend naturally; keep the animation system "additive layers" (breathing + look-at + tail + main action).

### 4.2 Comedic timing

- **The pause before the payoff:** comedy lives in the beat. Examples: cat stares at the cup (pause 0.8 s) looks at user (0.4 s) pushes. Dragon wind-up, hold 0.6 s, tiny squeak. Duration of the hold should be longer than feels comfortable (typically 0.4-1.0 s), then the payoff is *quick*.
- **Rule of three:** setup, repeat (confirm the pattern), subvert on the third. Tail chase: miss, miss, catches it and is shocked. Quack: quack, quack, QUACK. Bonk escalation (3 levels). Reference: general comedy writing practice [recall] https://en.wikipedia.org/wiki/Rule_of_three_(writing)
- **Escalation:** each repeat gets bigger/faster until a break (zoomies escalating to a crash). Cap the ladder, then reset with a comedic "composure" beat.
- **Dignity and its loss:** pets are funniest when serious-then-failing: a proud flight attempt that ends in a bump, followed by a "pretend nothing happened" look. The pet should **recover with dignity** and never be actually hurt or sad.
- **Contrast of scale:** tiny dragon, enormous roar intent, tiny squeak.
- **Eye contact with the audience (the user):** a quick glance at the camera after a mishap is a reliable laugh (cat knocking things). Implementation: look-at the screen/cursor for 0.4 s.
- **Surprise budget:** the funniest behaviours are the least predictable, so use a rare-event table (1-3/day) for the best gags (slime split, dragon hoard, duck bread, penguin fish).
- **Do not repeat a joke within a session** more than twice; track `seenCount` per set piece and reduce weight with each play, restoring over days (fatigue model) [inferred].

### 4.3 Game feel / juice

Key talks: Jan Willem Nijman (Vlambeer) "The Art of Screenshake" https://www.youtube.com/watch?v=AJdEqssNZ-U ; Martin Jonasson and Petri Purho "Juice it or lose it" https://www.youtube.com/watch?v=Fy0aCDmgnxg ; Steve Swink, *Game Feel* [recall]. Principles: **every input gets immediate multi-channel feedback** (motion + particle + sound + a tiny camera/UI response).

For Perch, per interaction the juice stack **[inferred]**:

1. **Latency:** acknowledge tap within one frame (pet look/squash starts <= 50 ms), even if the full response is delayed.
2. **Hit-stop / freeze frame:** 50-80 ms hold on the "impact" frame for bonks (the pet's eyes pop) before the reaction plays.
3. **Squash impulse + spring:** apply an impulse to the scale spring on every touch, proportional to touch strength.
4. **Particles:** small, few (hearts, stars, sweat drops, dust puffs); 3-8 particles, short life (400-800 ms). No full-screen flashes.
5. **Sound** (below) and **optional haptics** on supported trackpads: not available in Electron without native modules, so skip in v1.
6. **Screen/overlay shake:** only subtle and only on the pet's own canvas (PLAN.md has overlay shake as a trick); never shake the user's actual windows.
7. **Easing and variety:** randomise pitch, scale, and particle count by +/-10% so repeated taps never look identical.
8. **Restraint:** juice is a seasoning. Because the pet lives on top of work, ambient behaviour uses low-amplitude juice; high-amplitude only in response to a direct user action.

### 4.4 Sound in sync

- **Species voices as sparse, short, soft sounds** (mrrp, chirp, quack, ribbit, squeak); a short sound is better than a long loop. Keep default **volume low (about 30-40%)** and per-category mute (voice, effects, ambient).
- **Sync to the animation event, not the state start:** the quack lands on beak-open; the squelch lands at max squash; the thud lands at contact frame. Use event markers in behaviour definitions (`at: 0.35, sound: 'pop'`).
- **Pitch/rate variation (+/-5-10%) and 3-5 variants** per sound to avoid repetition fatigue (a common game-audio rule; see GDC audio talks [recall]). Round-robin with no immediate repeat.
- **Rising pitch on escalation** (bonk 1, 2, 3 each a semitone up; the faint is a descending slide-whistle, the classic cartoon gag).
- **Silence is a tool:** the pause before the payoff is silent; sound lands with the payoff.
- **Respect system state:** muted when OS volume is muted, when DND/meeting is on, in quiet hours; sound off by default for unprompted behaviour, on for direct interactions (a good default: sound only after the user interacted) **[inferred]**. Do not play audio when a call/video is active (cannot always be detected; see section 6).
- **Breathing session audio** is optional; a soft low-frequency tone that rises/falls with the inhale/exhale.

---

## 5. Stress relief and well-being

### 5.1 What the evidence says (and does not)

Be modest in all in-app claims. Perch is a pleasant companion, not a treatment.

**Pets and stress**
- Allen, Blascovich and Mendes (2002): in 240 couples, people performing stressful tasks with their pet present had smaller cardiovascular reactivity than with a spouse or friend present; pet owners had lower resting HR/BP **[verified]** https://pubmed.ncbi.nlm.nih.gov/12271103/. Caveat: the first author later called blood-pressure claims over-stated **[verified]**. Real animals, not virtual.
- Pendry and Vandagriff (2019): a brief animal-visitation program lowered university students' cortisol [recall] https://doi.org/10.1177/2332858419852592 .
- Virtual/robotic companions: PARO robot seal studies in dementia care report reduced agitation and improved mood in some trials (Wada, Shibata; Moyle et al.) [recall] https://en.wikipedia.org/wiki/Paro_(robot) . Evidence for *on-screen* pets specifically is thin; treat as an informed bet, not a proven effect **[inferred]**.
- Lesson: social presence of a non-judging companion is the plausible mechanism ("social support without evaluation"), so Perch must never judge.

**Tactile toys and fidgeting**
- Fidget widgets are widely used for self-regulation; the research base is mixed. Karlesky and Isbister studied fidget widgets as unobtrusive tools for calm focus [recall] https://dl.acm.org/doi/10.1145/2839462.2839486 ; but studies of fidget spinners in children with ADHD found they can *impair* attention (Graziano et al., 2018 [recall; look up the exact paper before quoting]). So: fidget features should be **optional, background, and on-demand**, never a thing the user is nudged into while working.
- Bubble wrap popping has a popular claim of stress reduction from a small, weak 2000s study cited in press; treat it as folklore, enjoy it as play **[inferred]**.
- Squish/stress ball: tactile, rhythmic, immediately rewarding; reasonable but modest.

**Paced breathing**
- **Cyclic sighing / physiological sigh** (double inhale through the nose, long exhale): in a 2023 RCT of 111 people, 5 min/day for a month, cyclic sighing improved mood and lowered respiratory rate more than mindfulness meditation; all groups improved **[verified]** Balban et al., Cell Reports Medicine, https://pmc.ncbi.nlm.nih.gov/articles/PMC9873947 . Stanford summary: https://med.stanford.edu/news/insights/2023/02/cyclic-sighing-can-help-breathe-away-anxiety.html . Note: remote trial, modest effect, co-authored by a media figure; do not oversell.
- **Slow breathing (about 6 breaths/min)** systematic review: slow breathing associated with increased parasympathetic activity / HRV and with reductions in anxiety [recall] Zaccaro et al. 2018, Frontiers in Human Neuroscience, https://doi.org/10.3389/fnhum.2018.00353 .
- **Box breathing (4-4-4-4)** and **4-7-8** are popular; direct high-quality evidence for these specific ratios is limited **[inferred]**; they are a slow, exhale-leaning pattern consistent with the slow-breathing literature. Safe defaults: offer them as options. Avoid long breath-holds for people with respiratory/cardiac conditions or anxiety about breathlessness; always allow "breathe normally" and a stop button.

Suggested Perch breathing presets:

| Preset | Pattern (s) | Notes |
|---|---|---|
| Gentle (default) | In 4, out 6 | Easy, exhale longer; no holds. |
| Physiological sigh | Inhale 2 (nose) + short top-up inhale 1, exhale 6-8 (mouth), 5-10 cycles | Best RCT support (cyclic sighing). Pet inflates in two steps, then deflates slowly. |
| Box | 4-4-4-4 | Optional; hold phases skippable. |
| 4-7-8 | 4-7-8 | Optional, flagged "advanced"; shorten holds if uncomfortable. |

Session design: 1-3 minutes default, end with a gentle chime and the pet's content sigh; no scores, no streak, no "you missed a day".

### 5.2 How Finch and similar apps encourage without guilt

Finch https://finchcare.com/ **[recall]** (verify in the app): the bird gets energy from your self-care actions; if you skip, the bird is "resting" and not harmed; adventures run on a timer independent of you; copy is warm and optional. Similar patterns in Habitica (some punishment mechanics, avoid), Forest (tree withers, mild guilt, avoid) and Wysa/Woebot (chat, with escalation protocols, section 5.3).

Principles for Perch **[inferred, from these patterns]**:

1. **Invitations, not obligations:** "Want to breathe together?" appears rarely and vanishes by itself. Never a red badge.
2. **No loss states:** the pet never gets sick, hungry-to-death, or sad because you were away. Absence = it napped/explored; return = warm greeting.
3. **Celebrate presence, not performance:** reward showing up with a cosmetic or small delight, never penalise a gap.
4. **Variable, gentle positive feedback** (small surprises; Neko Atsume) rather than daily-streak mechanics.
5. **Autonomy:** every well-being prompt has "not now" and "stop suggesting this"; remember the choice.
6. **Honest, non-clinical language:** no "treat your anxiety", no diagnosis, no medical claims.
7. **Privacy:** local only; do not store sensitive chat text longer than necessary; no analytics on feelings (PLAN.md: no network).
8. **No comparison/leaderboards.**

### 5.3 Safe messaging if the user types signs of real distress (chat / voice)

Perch has chat. A pet is the wrong entity to handle crisis, but it must not make things worse and should point to help.

Guidelines to follow (reportingonsuicide.org media guidelines, AFSP/SAMHSA safe-messaging practice, WHO resource for media professionals) [recall]: https://reportingonsuicide.org/ ; https://www.who.int/publications/i/item/9789240076846 ; https://988lifeline.org/ . Applied here **[inferred]**:

- **Detect conservatively** with a keyword/phrase list (self-harm, suicidal ideation, "want to die", "end it", abuse emergency, in several languages as possible). Use the detector only to *change the response*, not to log or transmit anything. Accept false positives: a gentle check-in is low-cost.
- **Do not diagnose, label, or assess risk level.** Do not say "you are depressed".
- **Pet steps out of comedy mode:** stop jokes, effects and sounds; calm posture; sits close, soft eyes.
- **Response shape:** acknowledge and care ("That sounds really heavy. I am a small pet and not a person who can help properly, but you matter."), ask nothing intrusive, **do not give method information, do not argue or minimise, do not promise confidentiality or to "be there always"**.
- **Point to help:** show a panel with region-appropriate help lines: US 988 Suicide and Crisis Lifeline (call or text 988) https://988lifeline.org/ ; international directory https://findahelpline.com/ ; for imminent danger, local emergency number. Locale from the OS region, with an option to pick a country. Verify the numbers at build time and keep them in a data file that is easy to update.
- **Encourage reaching a trusted person** and offer the grounding/breathing exercise as an *optional* extra, never as a substitute or a fix.
- **No follow-up nagging:** do not ask about it again unprompted; do not remember it in a way that surfaces later.
- **Do not use the incident for engagement** (no streaks, rewards or upsell).
- If an LLM is ever used for chat, add a system-level rule so crisis inputs bypass the model and go to the fixed, reviewed response above [inferred; recommended best practice].
- Have a human (clinician or crisis-resource organisation) review the copy before shipping; a pet app should not be the final authority on crisis wording.

### 5.4 Avoid list

- Guilt copy ("Mochi misses you!", sad faces on absence, "you broke your streak").
- Nagging notifications, repeating prompts, badge counts.
- Streaks, daily-login rewards, FOMO events, timers that punish.
- Death, sickness, permanent loss, hunger crises.
- Telling the user what to feel or do about their work; productivity shaming.
- Medical claims and diagnosis.
- Dark patterns: hard-to-find off switch, confirm-shaming ("No thanks, I hate my pet").
- Cruelty gags that a user cannot opt out of (bonk should read as slapstick, with forgiving recovery; offer a "gentle mode" that removes bonk faint gags).

---

## 6. Not being annoying

### 6.1 Principle

The pet is a **peripheral** presence (calm technology): it informs by existing, not by interrupting. Reference: Weiser and Brown, "The Coming Age of Calm Technology" https://calmtech.com/papers/coming-age-calm-technology [recall]. Clippy is the anti-example (section 2).

### 6.2 Interruption budget **[inferred defaults]**

| Event type | Max rate | Notes |
|---|---|---|
| Ambient idle (sit, groom, blink) | continuous, low amplitude | stays in a small area |
| Locomotion | pet may roam only along the bottom edge; pauses long (30-120 s) | avoid crossing in front of the cursor's typical area |
| Set piece (zoomies, sneeze, bread) | 1 per 10-20 min | none in focus modes |
| Sound unprompted | <= 2/h, quiet | off in DND |
| Speech bubble unprompted | <= 1 per 30 min | dismiss on any key/click, auto-fade in 4-6 s |
| Well-being invitation | <= 1-2/day | after 3 declines, stop for a week; "never" option |
| Anything that steals focus or the cursor | never | overlay is `focusable: false` (PLAN.md) |

### 6.3 Focus / do-not-disturb mode

Layers, from cheap to optional **[inferred, with Electron references]**:

1. **Manual:** tray toggle "Quiet / Focus" plus a global hotkey; timer-based ("for 1 hour"). Always available.
2. **Quiet hours:** scheduled (e.g. 22:00-08:00, plus a user-defined work block). Pet sleeps/hides; no sounds.
3. **Full-screen detection:** hide or minimise when a full-screen app or video is active. On Windows, "quiet hours / presentation mode" state can be queried via `SHQueryUserNotificationState` (needs a native call; Electron has no API) [recall] https://learn.microsoft.com/windows/win32/api/shellapi/nf-shellapi-shqueryusernotificationstate . On macOS, full-screen windows live in a separate Space; the overlay's `visibleOnFullScreen: true` (PLAN.md) *shows* the pet over them, so provide a setting "Hide over full-screen apps" that sets it false. Document that the default may differ.
4. **System DND / Focus:** macOS Focus status is hard to read without private APIs; Windows Focus Assist state via the same Win32 query. Treat as best-effort later.
5. **Meeting detection:** without screen-sharing or microphone permissions, true detection is unreliable. Options: (a) rely on manual DND and a menu "I'm in a meeting (1 h)"; (b) later, detect camera/mic in use (macOS shows an indicator; reading it needs native code/permissions). Keep (a) for v1.
6. **Activity-aware throttle:** while the user types fast or the mouse is moving a lot, drop activity to ambient-only (sit/loaf). Typing speed needs a global keyboard hook (Input Monitoring on macOS), which PLAN.md avoids; use **cursor speed/activity and `powerMonitor.getSystemIdleTime()`** as a free proxy https://www.electronjs.org/docs/latest/api/power-monitor . Idle for > N s means the pet may play; active means calm. Optional BongoCat-style keyboard mirroring can be an opt-in permission feature later.
7. **Cursor proximity politeness:** if the cursor is within X px of the pet (user is working there), the pet does not start travel; it freezes or hops away slowly.
8. **Click-through correctness:** the pet must not capture clicks outside its rect (PLAN.md covers this); it also should not sit on top of common UI hot spots (a "stay-out zone" option, e.g. avoid the taskbar's right tray area and the macOS Dock edge buttons).

### 6.4 Reduced motion and accessibility

- Electron exposes `systemPreferences.getAnimationSettings()` (`prefersReducedMotion`, `shouldRenderRichAnimation`) https://www.electronjs.org/docs/latest/api/system-preferences ; also `nativeTheme` events. In renderer CSS, `prefers-reduced-motion` https://developer.mozilla.org/docs/Web/CSS/@media/prefers-reduced-motion [recall]. When on: no zoomies/slides/flying, no screen shake or flashing, smaller amplitudes, fade instead of travel, pet stays in place and only breathes/blinks, particles replaced by a static icon. Respect WCAG 2.3.1 (no content flashing > 3 times per second) https://www.w3.org/TR/WCAG22/#three-flashes-or-below-threshold [recall].
- Offer the same toggle manually (users may not set the OS flag).
- Sound: captions for pet "speech" as bubbles; never rely on sound alone.
- Provide scalable size, high-contrast outline option, and a "gentle mode" (no bonk/faint gags, no throws).
- Battery/CPU: render at low fps when idle or asleep (PLAN.md), pause on battery saver. A pet that heats the laptop is annoying.

### 6.5 Quiet hours / time-of-day

- Time-of-day profile: morning = stretch/yawn, midday = most active, evening = sleepier, night = asleep. Combine with user schedule so the pet is calmer at work-heavy times (user choice).
- First launch of the day: a single warm greeting (wave/blink), at most once.

---

## 7. Final recommendations

### 7.1 v1 (ship)

**Systems**
1. HFSM body layer with hard interrupts (PLAN.md state machine) + **utility chooser** with: needs (energy, boredom, affection, curiosity), personality vector, recency/cooldown, softmax, 2-4 variants per behaviour, Poisson micro-idle layer. Unit tests with seeded RNG (distribution and "no immediate repeat" tests).
2. **Animation rig:** spring-based squash/stretch, look-at, breathing, blink, tail/ear follow-through, hit-stop. This is what makes it feel alive; invest here first.
3. **Interruption controls:** manual DND + timer, quiet hours, reduced-motion (OS + manual), "gentle mode", per-category sound mute, speech-bubble frequency setting, activity-aware calm using idle time and cursor movement. Hide over full-screen option.
4. **Interaction reactions** (table in 3.8): tap, double tap, squish, petting, bonk escalation with forgiving recovery, throw with dust-off.
5. **Breathe-with-me** with Gentle (4-6) and Physiological sigh presets; optional Box. Short, no scores.
6. **Safe-messaging handler** for chat/voice, fixed reviewed text, help-line panel (even if chat is simple).
7. **No-guilt policy** encoded: no streaks, no loss states, capped offline decay.

**Behaviours (3 to 4 per species is enough to launch; 8-12 total over time)**
- Cat: slow blink, loaf, groom, zoomies, knock-off, sleep.
- Dog: play bow, head tilt, tail chase, zoomies, fetch, sniff, sleep.
- Duck: waddle, preen, panic run, bread obsession, head-tuck sleep.
- Penguin: waddle, belly slide, flipper flap, tumble, fish gift.
- Frog: sit-and-wait, tongue snap, croak puff, hop, bubble nap.
- Dragon: tiny flight attempt, sneeze fire, hoard shiny thing, squeak-roar, curl nap.
- Slime: jiggle, squish, split, absorb, puddle sleep.

### 7.2 Later (v1.x and v2)

- Day-flavour mood, fatigue model for jokes, rare-event table with collectible cosmetics (no FOMO).
- Window-edge climbing/perching (needs window geometry; permissions), ceiling dangle (Shimeji style).
- Multi-pet interactions (penguin huddle, duckling follow, slime merge with other pets).
- Optional BongoCat-style keyboard mirroring and typing-speed throttling (needs Input Monitoring; explain clearly, opt-in).
- Meeting/camera-in-use detection; OS Focus/DND integration; Windows `SHQueryUserNotificationState`.
- Personality creation/pack format fields for needs and behaviour weights (compatible with PLAN.md pet packs).
- Haptics/native sound options; ambient soundscape for breathing.
- Optional journalling/mood check-ins in Finch style (local, private, skippable).
- Localised help-line data and clinician-reviewed copy.

### 7.3 Tuning checklist before release

- Watch a 30-minute silent recording: does it ever look looped? Does anything repeat within 5 minutes?
- 4 hours of normal work: count unprompted events. Target <= 10 noticeable ones per hour; zero while typing.
- Can a user turn everything off in two clicks? Is the DND state obvious (pet visibly asleep)?
- Run reduced-motion on and check nothing flashes or flies.
- Is every joke the pet's dignity-recovering joke, never cruelty?
- Does the pet ever imply the user did something wrong? If yes, rewrite.

---

## Sources index

Verified this session: https://pmc.ncbi.nlm.nih.gov/articles/PMC9873947 (Balban 2023); https://med.stanford.edu/news/insights/2023/02/cyclic-sighing-can-help-breathe-away-anxiety.html ; https://pmc.ncbi.nlm.nih.gov/articles/PMC7536207/ and https://doi.org/10.1038/s41598-020-73426-0 (slow blink); https://pubmed.ncbi.nlm.nih.gov/12271103/ (Allen 2002).

Recalled, not re-fetched (check before quoting): GDC utility theory talk; Colledanchise and Ogren BT survey; Nintendogs/Tamagotchi/Neko Atsume/Pou Wikipedia pages; Nookipedia personalities; Desktop Goose itch page; kilkakon.com Shimeji; VPet and BongoCat GitHub; Duolingo blog; finchcare.com; Vlambeer and "Juice it or lose it" talks; Zaccaro 2018; Pendry 2019; Karlesky and Isbister; Weiser and Brown; Electron `systemPreferences`/`powerMonitor` docs; MS `SHQueryUserNotificationState`; 988lifeline.org, findahelpline.com, reportingonsuicide.org, WHO media resource. The Graziano fidget-spinner paper has no link; look it up before quoting.
