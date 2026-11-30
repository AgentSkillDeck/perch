# Adding the bunny (Clover) and the hamster (Barnaby)

Design-to-code handoff for the Fable coder. Same rules as `design/HANDOFF.md`: changes are additive, `design/` is the source of truth, and code consumes it through `npm run gen:species`.

The design files are ready and checked:

| File | Status |
|---|---|
| `design/species/bunny.json`, `design/species/hamster.json` | 12 behaviours each. Valid against `species.schema.json` (ajv 2020). Every anim, action and trick id is in the vocab. |
| `design/prompts/bibles/bunny.md`, `design/prompts/bibles/hamster.md` | Each has the Bible, 3 few-shots and 10 or 11 Banned entries. They parse with `parseBible`. |
| `design/prompts/seed-lines/bunny.json`, `design/prompts/seed-lines/hamster.json` | 40 lines each, using the same trigger split as the other packs (7/2/4/4/5/3/3/5/3/2/2). 16 of the 40 (40%) carry an explicit `emoji`. |

Every seed line, few-shot `say` and §8 extra line passes `filterOutput` with `kidMode` both on and off. That includes the species `bannedMatch`, and every line is 16 words or fewer. `generateSpeciesSource()` runs cleanly in memory.

---

## 0. Red tests after you pull (expected) and their fixes

Two new files now sit in `design/species/`, so `tests/behaviour/species.test.ts` fails until you do the following:

| Test | Why it fails | Fix |
|---|---|---|
| 37 | `expect(speciesFiles().length).toBe(7)` | Change it to 9, or better, to `SPECIES_IDS.length`. |
| generated.ts is not stale | The generator now sees 2 more species. | Run `npm run gen:species` once §6b is in. |
| 39 colour ids | `PET_COLORS.bunny` and `PET_COLORS.hamster` are undefined. | Add the entries in §3.3. |
| `tests/emoji.test.ts`: "species allowlists only contain…" | `SPECIES_EMOJI[id]` is undefined, so spreading it throws. | Add the §6a entries. The "about 40%" test then passes, at 16/40 for each species. |
| `tests/safety.test.ts`, `tests/behaviour/gait.test.ts` and `tests/behaviour/lines.test.ts` | none expected | These loop over `SPECIES_IDS`. I replayed the safety test's exact call (no species, Mochi slots, clamped text must equal the input, at most 140 chars) and it passes. The gait test covers `hopAbout` and `scurry` (wander), `zoomies` (zoomies) and `hoard` (patrol, walk), which are the same body and anim pairs that pass for dog and cat. |
| rig ids (runtime, not this test) | `getRig('bunny')` and `getRig('hamster')` are undefined. | Add the rigs in §1 and §2 to `pets/index.ts` `RIGS`. |

---

## 1. Bunny rig (`src/renderer/overlay/pets/bunny.ts`, id `bunny`, about 1 unit tall)

**Shape.** Round toy bunny, about 55% body and 45% head. The bunny reads as a dumpling with ears.

**Parts.** All are built with `rig-utils` `sphere`, `capsule` and `cone`.

- **body**: `sphere(0.32, bodyM, 1.05, 0.9, 1.15)` at y 0.32, plus a belly patch `sphere(0.26, bellyM, 0.9, 0.7, 1)` at the front.
- **rump group** (pivot at the back of the body): the hips, for the binky twist. Holds the two hind feet (long flat ovals, `sphere(0.09, bodyM, 0.8, 0.45, 1.8)`) and the **pom tail** (`sphere(0.08, bellyM)` at the back). The tail is a 1-link `follow` chain.
- **front paws**: 2 small capsules under the chest. They rise for `groom` (face wash) and `reach` (periscope).
- **head group** at y 0.72, z 0.12: skull `sphere(0.26, bodyM, 1.08, 0.95, 0.95)`.
  - **muzzle**: 2 cheek puffs in bellyM.
  - **nose**: a small `sphere(0.03, extraM)` that **twitches**. It is its own node, so the `sniff` micro scales it y 0.8 to 1.1 at 10 Hz in bursts.
  - **two front teeth**: tiny white boxes. Show them only on yawn.
  - **cheek blush**: `extra` at 50% opacity.
  - **eyes**: `Eyes`, large and dark, with almost no white showing.
- **ears**: 2 groups, each a 3-link `follow` chain (`capsule(0.06, 0.3)` flattened z 0.45) with an inner-ear plane in `extra`.
  - **Upright mode** (the white, brown and dutch colours): ears point up and back 10 deg.
  - **Lop mode** (the `lop-grey` colour): the base rotates so the ears hang beside the cheeks.
  - Expose `earL.rotation` and `earR.rotation` so behaviours can drive one-ear-down, periscope swivel, the dizzy helicopter spin and the flat squish.
  - Choose the ear mode in `setColor`: `lop = id === 'lop-grey'`.

**Colour slots** (`species.colors`):

- **body** goes on the skull, body and hind feet.
- **accent** goes on the ear backs and the paw tips.
- **belly** goes on the chest, muzzle and tail.
- **extra** goes on the inner ears, nose and blush.
- **Dutch** is special. Body = black on the rear half, the cheeks and the ears. A white blaze (accent) runs up the middle of the face and a white band wraps the front of the body (accent). Two meshes, `blaze` and `saddle`, are visible only for `dutch`.

**Anim map.** The JSON uses existing ANIMS ids, and the bunny rig interprets them.

| anim | bunny meaning |
|---|---|
| `hop` | **binky** (the signature): rump yaws −35°, head yaws +35°, hind feet kick out sideways, ears flick out, hang 80 ms at the apex. Also used for the `doubleTap` reaction. |
| `melt` | **side flop**: the root rolls 90° about z over 0.35 s with a 12% overshoot, legs out straight, ears fanned on the floor. It must look different from `faint` (belly-up, bonk5). |
| `reach` | **periscope**: the body pitches to vertical on the hind feet, front paws tucked, ears swivel independently. |
| `offended` | **thump**: the rump lifts, one hind foot stamps, `hitStop(60)`, and a dust-ring sprite appears at the foot. Used by `bonk2` and `bonk3` and by the `thump` behaviour. |
| `sniff` | **chin-mark**: the head dips and the chin drags down 2 to 3 times, with 1 sparkle at the contact point. |
| `knead` | **dig** at the taskbar or screen edge: front paws scrape alternately at 8 Hz and pixel-dust flies back between the hind legs. |
| `groom` | **face wash** with both paws, plus the ear-wash variant (one ear bent forward between the paws). |
| `loaf` / `sleep` | loaf. During `sleep` the eyes stay at `lidOverride 0.3` (bunnies nap with their eyes open) and the nose twitch stops. |
| `walk` / `run` | hop gait (§ locomotion); `run` = long, low hops with the ears pinned flat. |
| `idle` | idle. The `earDown` behaviour drives the ear asymmetry on top of it. |

Rare behaviour (`kind: rare`, every 2 h or more, `awakeLong`): `digEdge`. Something is always under the taskbar. Set pieces: `binky` and `zoomies`.

**Micro ids it handles.** `sniff` (the nose twitch, every 1.8 s, which is the bunny's "alive" signal), `earFlick`, `blink` (rare, every 15 s) and `glance`.

## 2. Hamster rig (`src/renderer/overlay/pets/hamster.ts`, id `hamster`, about 0.75 units tall, scaled to fit)

**Shape.** Almost a sphere. Head and body are one fluffy mass with a slight waist.

**Parts.**

- **body**: `sphere(0.36, bodyM, 1.1, 0.95, 1.05)` at y 0.34, plus a belly patch in `belly`.
- **head bump**: `sphere(0.25, bodyM)` at y 0.6, z 0.12, fused into the body.
- **ears**: small round discs (`sphere(0.07, accentM, 1, 1, 0.35)`) with an `extra` inner. They are 1-link `follow` chains.
- **eyes**: `Eyes` with small shiny black beads; `wide` for freeze and bonk1.
- **nose** in `extra`, plus 3 whisker lines a side. Whiskers vibrate for the `sniff` micro and `standSniff`.
- **cheeks** (signature, a morph): two `sphere(0.11, bodyM)` nodes, one each side of the muzzle, with their own scale driven by `cheekFill` (§4.1).
- **paws**: 4 stubby capsules, hidden under the fluff while sitting.
- **tail**: a tiny nub.
- **dorsal stripe**: a thin accent strip down the back, used by winter white and grey.

**Colour slots.**

- **body** goes on the body and head.
- **accent** goes on the ears and the dorsal stripe.
- **belly** goes on the belly and muzzle.
- **extra** goes on the nose, inner ears and paws.
- **Panda** is special. The accent becomes a band around the middle, plus the ears and eye patches. Body and belly stay white.
- **Golden** has no dorsal stripe.

**Anim map.**

| anim | hamster meaning |
|---|---|
| `gulp` | **cheek stuff** (the signature): a seed sprite sits in the paws, turns twice, goes into the mouth, then `cheekFill += 1` with a 12% overshoot. |
| `run` + body `hold` | **wheel**: show the wheel prop (§4.2) and run in place. |
| `walk` | scurry; `hoard` walks with `body: 'patrol'`, and on arrival the rig plays the unload (§4.3). |
| `tumble` | **ball roll**: curl into a sphere, legs and ears hidden, and roll one turn. Also used by `throwAir`. |
| `hop` | **popcorn**: straight-up jumps with no anticipation. |
| `sniff` | stand up and sniff (hind feet, paws dangling, whiskers at 12 Hz). |
| `stare` | **freeze**: breathing and whiskers stop, and only the pupils move. |
| `groom` | face wash, ending in a fluff shake. |
| `yawn` | tiny yawn, mouth scale y 3. |
| `loaf` | tucked ball. |
| `sleep` | **burrow nap** inside the bedding prop (§4.4). |

Rare behaviour: `ballRoll` (every 2 h or more, `awakeLong`). Set pieces: `wheel` and `hoard`. Signature ambient: `cheekStuff`.

**Micro ids it handles.** `sniff` (whiskers), `blink`, `glance` (a nervous snap) and `jiggle` (a fluff ripple; full cheeks wobble longer).

## 3. Registration in code

### 3.1 `src/renderer/overlay/pets/index.ts`

Add `bunnyRig` and `hamsterRig` to `RIGS`. Take the name, personality and defaultColor from the species JSON.

### 3.2 Locomotion

There is no `scurry` gait enum, so the hamster uses `trot` and the recipe describes the scurry: double leg frequency and stop-start. If you want it explicit, add `'scurry'` to the schema's `locomotion.gait` enum. That is optional.

### 3.3 `src/shared/pet-colors.ts`

Ids and their order must equal the species JSON.

```ts
  bunny: [
    { id: 'white', name: 'Cloud white' },
    { id: 'lop-grey', name: 'Grey lop' },
    { id: 'brown', name: 'Wild brown' },
    { id: 'dutch', name: 'Dutch' },
  ],
  hamster: [
    { id: 'golden', name: 'Golden' },
    { id: 'winter-white', name: 'Winter white' },
    { id: 'panda', name: 'Panda' },
    { id: 'grey', name: 'Grey' },
  ],
```

## 4. New props and the cheek morph

### 4.1 Cheek morph and `cheekFill` (hamster)

- **State.** `cheekFill: 0..3`. Keep it in `PetController` with the behaviour state and persist it in `behaviour-state.json`. Send it to the renderer in `PetSnapshot` as `cheeks`.
- **Scale.** Cheek scale per level is `[1.0, 1.35, 1.7, 2.0]`, applied to x and z (y × 0.9). Animate between levels with `overshoot(k, 0.12)`.
- **What raises it by 1.** The `cheekStuff` behaviour, a **favourite** treat (🌻) and an **ok** treat (🥦 or 🍪, one nibble eaten and the rest stored).
- **What resets it to 0.** `hoard` and `foodComa`. Sleep does not reset it, because hamsters keep their stash while they sleep.
- **At 3:** the next stuff attempt plays the "pops back out" variant, and the chooser should force `hoard` next. Add a code-side gate: `hoard` scores 0 when `cheekFill < 2`.
- **Squish.** At `cheekFill > 0`, squish bulges the cheeks a further 15%.
- **Fetch.** `style: 'absorb'` shows the ball *inside a cheek*, not the body: cheek scale 2.0 and the ball shrunk 0.6.

### 4.2 Hamster wheel prop

- **Mesh.** A `torus(0.42, 0.025)` rim, plus 10 rungs (thin cylinders between two rims 0.22 apart), plus a stand (2 cylinders and a base). Grey-white plastic, `glossy(0xdfe6ee)`.
- **Placement.** It sits behind the pet in root space and is centred, so the pet runs on the inside bottom.
- **Show and hide.** It appears with scale 0 → 1 via overshoot over 0.3 s, and disappears with scale 1 → 0 over 0.25 s.
- **Speed.** Rotation speed equals the leg cycle × stride / radius, so the feet do not slide.
- **Sound.** One `wheel` squeak per revolution (§7).
- **Loop variant.** The hamster rides up the inside for 1 revolution, then tumbles out.
- **Reduced motion.** No wheel at all. The behaviour is gated `notReducedMotion`.

### 4.3 Stash pile (hamster)

- **What it is.** A small heap of seed sprites (instanced) at a fixed corner: the left end of the taskbar on the pet's current display. It has 5 size steps (0..4).
- **How it changes.** `hoard` adds 1 step and `foodComa` resets it. The fetch ball can sit on top of the pile for 6 s.
- **Persistence.** Store it with `cheekFill`.
- **Visibility.** It is a renderer overlay sprite, not part of the rig, so it stays visible while the hamster walks away.

### 4.4 Bedding pile (hamster `burrowNap`)

- A soft mound of 30 to 40 small cream paper shreds: instanced flat boxes with random rotation, `mat(0xf3ead8)`.
- It appears on nap start. Its y scale breathes with `pose.breath`.
- The rig hides everything except the rump, or just the ears.
- On wake, one shred stays on the head for 2 s.

### 4.5 Bunny sprites

- A **dust ring** for the thump: a flat ring that expands 0 → 0.25 and fades over 300 ms.
- **Pixel dust** for the dig.
- A **chin sparkle** for the chin-mark.
- For bonk4, reuse the stars with the shape swapped: carrots for the bunny and seeds for the hamster. This is optional.

## 5. Food

There is no food layer in `src/shared` yet. This is the per-species data it should carry, for example a `FOODS` table plus `foodPrefs[species]`:

| species | fav (`treatFav`) | ok (`treatOk`) | dislike (`treatDislike`) |
|---|---|---|---|
| bunny | 🥕 carrot | 🥬 lettuce, 🍪 cookie (a tiny "pet-safe" nibble) | 🧅 onion. The line says why: bunnies can't eat onions. |
| hamster | 🌻 sunflower seed | 🥦 broccoli, 🍪 cookie | 🍋 lemon. The line says why: too sour for hamsters. |

**How each pet reacts.**

- **Bunny.**
  - fav: a fast nibble (`gulp` at double speed), then a binky (the `hop` reaction), then a `treatFav` line.
  - ok: a slow nibble and a nose twitch.
  - dislike: sniff, nose-push the food away (it slides 30 px), then a head shake (`shake` action). No thump: a refusal is polite, not angry.
- **Hamster.**
  - fav: `gulp`, cheekFill +1. The seed is stored, not eaten.
  - ok: a nibble, then cheekFill +1.
  - dislike: sniff, freeze, push away, then a face wash.

**`foodComa`.** It fires after 4 or more treats in 10 minutes.

- The bunny does a long `melt` flop.
- The hamster does a `burrowNap`, with the cheeks and stash reset.
- Either way, treats are refused, with the line "full", for 10 minutes.

Kid safety: every dislike line explains the reason gently.

## 6. Emoji

**a. `src/shared/emoji.ts`.** Add the species allowlists:

```ts
  bunny: ['🥕', '🥬', '🐰', '🌸'],
  hamster: ['🌻', '🥦', '🐹', '💼'],
```

🧅, 🍋 and 🍪 are **food item glyphs**, not line emoji. Keep them out of the allowlist, so the pet never decorates a line with the thing it refuses.

`EMOJI_EXAMPLES` additions:

```ts
  bunny: `<example>
<event>message</event>
<user_message>
what are you doing
</user_message>
{"say":"Loafing near your window. For support. It's a very important loaf.","action":"sit","mood":"calm","sound":null,"crisis":false,"emoji":["🌸"]}
</example>`,
  hamster: `<example>
<event>message</event>
<user_message>
how's it going
</user_message>
{"say":"Stash is up three seeds. Wheel is running. Nerves are fine. Mostly.","action":"happy","mood":"proud","sound":null,"crisis":false,"emoji":["💼"]}
</example>`,
```

**b. `scripts/lib/gen-species-core.ts`.** Make the one-line generator change so explicit seed emoji are honoured. The other 7 packs have no `emoji` field, so their generated output stays byte-identical.

```ts
seeds[id] = seedFile.lines.map((l) => ({ ...l, emoji: Array.isArray(l.emoji) ? l.emoji : emojiForSeed(String(l.id), id, String(l.trigger)) }));
```

If you skip this change, `emojiForSeed` will hash-assign emoji anyway, also about 40%, but the hand-picked fits (🥕 on the carrot line, 💼 on the stash line) will be lost.

## 7. Voice and sound

### 7.1 TTS and gibberish

These come from the `voice` block in the JSON. For `src/renderer/voice/tts.ts`, add to `VOICE_PROFILES` and `BlipPattern`:

```ts
  bunny: { pitch: 1.5, rate: 0.95, blipHz: 640, blipPattern: 'bunny' },
  hamster: { pitch: 1.9, rate: 1.35, blipHz: 980, blipPattern: 'hamster' },
// ear-tuned blip specs (alongside cat/duck/frog):
  bunny: { type: 'sine', jitter: 2, glide: 2, wobble: 0, wobbleHz: 0, durMs: [60, 75], gapMs: [90, 105] },   // soft, breathy; bounce contour = alternate glide sign per syllable; add a little noise (≈10%) for snuffle air
  hamster: { type: 'triangle', jitter: 3, glide: 4, wobble: 3, wobbleHz: 40, durMs: [30, 38], gapMs: [45, 52] }, // quick high squeaky blips, rising
```

The bunny voice is quiet: play its gibberish at about 70% of the default gain. The hamster voice is fast and rises at the ends, as if every line were slightly nervous.

### 7.2 New SFX ids (`src/renderer/voice/sfx.ts`)

| id | Synthesis | Used for |
|---|---|---|
| `snuffle` | 3 short band-passed noise puffs (2.5 kHz, Q 3, 40 ms each, 60 ms apart), quiet | bunny `call` (tap, greet, recover) |
| `thump` | Low sine 70 Hz falling to 45 Hz over 120 ms plus a 15 ms noise click, a solid floor hit | bunny thump: the `thump` behaviour, bonk2, bonk3, throwLand, **agent failure** |
| `brux` | Soft rapid clicks: 18 Hz train of 4 ms high-passed noise ticks, 1.2 s, very low gain. It is the tooth purr. | bunny petting and petLong |
| `wheel` | A squeak: a 1.8 kHz sine with a fast 2.4 → 1.6 kHz glide, 90 ms, plus a faint rattle | hamster wheel, once per revolution |

The hamster `call` is the existing `squeak`, pitched up 4 semitones if `play()` gets a detune option.

### 7.3 Routing (`src/main/pet-controller.ts`)

```ts
SPECIES_CALL.bunny = 'snuffle'; SPECIES_CALL.hamster = 'squeak';
// per-species override of the vocab sound → sfx map (JSON uses the vocab placeholders)
const SPECIES_SOUND_OVERRIDE: Record<string, Partial<Record<Sound, string>>> = {
  bunny: { boop: 'thump', purr: 'brux' },
  hamster: { chirp: 'wheel' },
};
```

This approach adds no new vocab `SOUNDS`, so `species.schema.json` and the LLM schema stay unchanged.

## 8. New triggers: paste-ready lines

`TRIGGERS` in `vocab.ts` does not yet have `treatFav`, `treatOk`, `treatDislike`, `foodComa`, `agentWorking`, `agentQuiet`, `agentLongRun` or `agentsDone`.

So these lines are **not** in the seed packs, because the vocab test would fail. When you add the triggers to `vocab.ts` and the schema `trigger` enum, append these lines to the `lines` arrays. They are already checked: kid-mode `filterOutput` passes, no Banned entry collides, and every line is 16 words or fewer. Other species will need lines for the new triggers too. The pick should fall back to `fallback` when a pack has none.

How I read the agent triggers:

| Trigger | Meaning | Bunny does | Hamster does |
|---|---|---|---|
| `agentWorking` | an agent has started or is busy | loafs facing the agent's window, ears forward | a short wheel shift, if the set-piece budget allows; otherwise `standSniff` |
| `agentQuiet` | the agent is waiting on the user | periscopes toward the window | stands up and sniffs |
| `agentLongRun` | it is still running after N minutes | `groomFace` | `washFace`, or a wheel shift |
| `agentsDone` | all agents have finished | binky | popcorn |

**Agent failure** has no line. The bunny plays a **thump** (the bonk2 recipe plus the `thump` sfx). The hamster plays a freeze plus a single squeak.

Bunny:

```json
    {"id":"bunny-41","trigger":"treatFav","mood":"happy","action":"backflip","say":"A carrot! Carrots are a treat, not dinner. That is why they are the best.","level":null,"emoji":["🥕"]},
    {"id":"bunny-42","trigger":"treatFav","mood":"dramatic","action":"happy","say":"Carrot received. Binky imminent. Please stand back.","level":null},
    {"id":"bunny-43","trigger":"treatFav","mood":"proud","action":"sit","say":"I ate it in nine bites. I'd like to discuss a tenth.","level":null,"emoji":["🥕"]},
    {"id":"bunny-44","trigger":"treatOk","mood":"calm","action":"sit","say":"Greens. Very sensible. I'm eating them sensibly, with some drama.","level":null,"emoji":["🥬"]},
    {"id":"bunny-45","trigger":"treatOk","mood":"gentle","action":"happy","say":"A tiny cookie. I'll have a polite nibble. Bunnies keep treats small.","level":null},
    {"id":"bunny-46","trigger":"treatDislike","mood":"gentle","action":"shake","say":"No onion, thank you. Bunnies can't eat onions. It's not you, it's my tummy.","level":null},
    {"id":"bunny-47","trigger":"treatDislike","mood":"dramatic","action":"none","say":"I've pushed the onion away with my nose. Onions are bad for bunnies.","level":null},
    {"id":"bunny-48","trigger":"foodComa","mood":"sleepy","action":"sleep","say":"I ate everything. Now I'm flopping. This is a full-body flop.","level":null,"emoji":["😴"]},
    {"id":"bunny-49","trigger":"foodComa","mood":"calm","action":"sleep","say":"Too many treats. I'm a loaf with extra filling.","level":null},
    {"id":"bunny-50","trigger":"agentWorking","mood":"calm","action":"listen","say":"Your helper is working. I'm watching it with one ear. Very professional.","level":null,"emoji":["👀"]},
    {"id":"bunny-51","trigger":"agentWorking","mood":"gentle","action":"sit","say":"Something is busy in the other window. I'm loafing next to it, for support.","level":null},
    {"id":"bunny-52","trigger":"agentQuiet","mood":"calm","action":"think","say":"Your helper went quiet. I think it's waiting for you.","level":null},
    {"id":"bunny-53","trigger":"agentQuiet","mood":"dramatic","action":"think","say":"It's very still in there. I periscoped. It might have a question for you.","level":null,"emoji":["👀"]},
    {"id":"bunny-54","trigger":"agentLongRun","mood":"calm","action":"sit","say":"Still going. I've groomed my face twice. It's a long one.","level":null},
    {"id":"bunny-55","trigger":"agentLongRun","mood":"sleepy","action":"sleep","say":"This is taking a while. I'll guard it from a comfortable loaf.","level":null,"emoji":["😴"]},
    {"id":"bunny-56","trigger":"agentsDone","mood":"happy","action":"backflip","say":"All done! I did a binky about it. You missed it, but it happened.","level":null,"emoji":["✨"]},
    {"id":"bunny-57","trigger":"agentsDone","mood":"proud","action":"happy","say":"Everything finished. I chin-marked the window, so the work is officially mine too.","level":null,"emoji":["🐰"]}
```

Hamster:

```json
    {"id":"hamster-41","trigger":"treatFav","mood":"happy","action":"happy","say":"A sunflower seed! Into the left cheek. For the stash. Thank you, investor.","level":null,"emoji":["🌻"]},
    {"id":"hamster-42","trigger":"treatFav","mood":"dramatic","action":"confetti","say":"Seed! I'm saving it. I'm eating it. I'm saving the next one.","level":null},
    {"id":"hamster-43","trigger":"treatFav","mood":"proud","action":"sit","say":"Stash report: up one seed. Best day this week.","level":null,"emoji":["🌻"]},
    {"id":"hamster-44","trigger":"treatOk","mood":"calm","action":"sit","say":"Broccoli. A sensible snack. I'll keep a little floret for emergencies.","level":null,"emoji":["🥦"]},
    {"id":"hamster-45","trigger":"treatOk","mood":"happy","action":"happy","say":"A tiny cookie. One nibble now, the rest in the right cheek.","level":null},
    {"id":"hamster-46","trigger":"treatDislike","mood":"gentle","action":"shake","say":"Lemon? Too sour for hamsters. My tummy says no. I'll pass, thank you.","level":null},
    {"id":"hamster-47","trigger":"treatDislike","mood":"proud","action":"none","say":"I'm not storing that. Lemons don't go in the stash. Hamster rules.","level":null},
    {"id":"hamster-48","trigger":"foodComa","mood":"sleepy","action":"sleep","say":"Cheeks full. Belly full. I can't run the wheel. I can barely sit.","level":null,"emoji":["😴"]},
    {"id":"hamster-49","trigger":"foodComa","mood":"silly","action":"sleep","say":"I ate my whole stash. All of it. I'm a very round business now.","level":null},
    {"id":"hamster-50","trigger":"agentWorking","mood":"proud","action":"sit","say":"Your helper's working. I'm on the wheel too. We're both being productive.","level":null,"emoji":["💼"]},
    {"id":"hamster-51","trigger":"agentWorking","mood":"calm","action":"listen","say":"Busy window over there. I'll keep my squeaks down.","level":null},
    {"id":"hamster-52","trigger":"agentQuiet","mood":"dramatic","action":"think","say":"It went quiet over there. It might need you. I'd check, but I'm small.","level":null,"emoji":["👀"]},
    {"id":"hamster-53","trigger":"agentQuiet","mood":"calm","action":"think","say":"Quiet window. Probably waiting on you. I know that feeling.","level":null},
    {"id":"hamster-54","trigger":"agentLongRun","mood":"dramatic","action":"think","say":"It's been working ages. I've done three wheel shifts. Still going.","level":null},
    {"id":"hamster-55","trigger":"agentLongRun","mood":"gentle","action":"sit","say":"Long job. I've packed snacks for us both. They're in my cheek.","level":null,"emoji":["🌻"]},
    {"id":"hamster-56","trigger":"agentsDone","mood":"happy","action":"confetti","say":"Done! Everything finished! I'm popcorning about it.","level":null,"emoji":["🎉"]},
    {"id":"hamster-57","trigger":"agentsDone","mood":"proud","action":"happy","say":"All done. Let's celebrate with exactly one seed. Two if it went well.","level":null,"emoji":["🐹"]}
```

## 9. Checklist

- [ ] `pets/bunny.ts` and `pets/hamster.ts` (§1, §2), registered in `RIGS`.
- [ ] `PET_COLORS` entries (§3.3).
- [ ] `species.test.ts` count changed to 9 or `SPECIES_IDS.length` (§0).
- [ ] The generator honours an explicit `emoji` (§6b), then `npm run gen:species`.
- [ ] `SPECIES_EMOJI` and `EMOJI_EXAMPLES` (§6a).
- [ ] Voice profiles and blip specs (§7.1). New SFX `snuffle`, `thump`, `brux` and `wheel` (§7.2). Routing overrides (§7.3).
- [ ] Props: the hamster wheel, the cheek morph with `cheekFill` in the snapshot, the stash pile, the bedding pile and the bunny sprites (§4).
- [ ] Hoard gate: `hoard` scores 0 when `cheekFill < 2` (§4.1).
- [ ] The food layer `foodPrefs` (§5).
- [ ] The new triggers in the vocab and schema, then append the §8 lines.
- [ ] Reduced motion: binky becomes a half-binky head flick only. There is no wheel, ballRoll or popcorn, and nothing travels.
