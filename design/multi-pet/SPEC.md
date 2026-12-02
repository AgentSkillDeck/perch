# Perch multi-pet spec (v1, design only)

Status: design, 2026-12-01. Builds on `design/BEHAVIOUR_SPEC.md` (needs, chooser, budget, interactions), `perf/REPORT.md` (fix 1: a pet-sized window that follows the pet, now in progress as `src/main/overlay-frame.ts`), `docs/HANDOFF-OPUS.md` (popover and Den), and `design/prompts/` (bibles, safety, batch).

Companion files:
- `design/multi-pet/social.json`: relationship constants, the director's tuning, every joint behaviour, species-pair specials, user-triggered social reactions, feeding and agent-role rules, greet styles and default second names.
- `design/multi-pet/lines/<a>-<b>.json`: pair banter seed lines, 27 pairs × 6 exchanges. `a` and `b` are the two species ids in alphabetical order.

Like BEHAVIOUR_SPEC, everything in §3 and §4 is **pure TypeScript** (no Electron, no DOM, no timers) and takes `now` and an `Rng`. Main owns the clock.

---

## A. Amendments for beta.4 (2026-12-02). These supersede the sections they name.

This spec was written before two changes landed on main, and before the window cost was measured. Where a later
section disagrees with this one, **this one wins**.

### A.1 Windows: one display-sized overlay per display, shared by every pet on it

**Measured facts** (perf/REPORT.md integrator pass, `src/main/overlay-frame.ts` header):
1. Every presented frame costs about 0.6–1 % of a core, mostly in the GPU process; an isolated frame costs the most
   (~2 %). Frame count is the only lever: WebGL vs 2D, forwarding, vsync and compositor flags do not change it.
2. Renderer and GPU cost per frame were **the same** at 450 × 342 and at full display size on the M3.
3. Moving a pet-sized window every tick added ~7 points of main-process CPU while walking (25–27 % compact vs
   15–17 % full). That is why the overlay is display-sized by default and the compact window is behind
   `PERCH_OVERLAY_COMPACT=1`.

**Consequence.** A second pet in its own window presents its own frame stream: at rest that is roughly another
1-pet idle renderer + GPU share (~3 %), which cannot meet the "+1 % at rest for the second pet" budget. Area does not
matter (fact 2), so §2.3.1's area model and the compact-window premise no longer hold.

**Decision.** One display-sized overlay window per display (today's window), hosting **every pet on that display** in
one renderer, one WebGL context and one render loop. The second pet costs only its own draw calls inside frames that
are presented anyway, provided the frame schedules are **coalesced**: one scheduler per window takes the max tier of
its pets, and micro twitches and ambient frames of both pets snap to the same frame slots (a pet's micro due time is
rounded to the window's next scheduled frame when it is within 150 ms). With every pet at rest the window still
presents 0 fps.

This decision comes from existing measurements and is **confirmed in Phase 2** with `scripts/perf` idle at 1 and 2 pets
(gate: 2-pet idle ≤ 1-pet idle + 1 %, asleep within + 0.3 %). If it fails, the fallback is not separate windows but
fewer frames (lower micro rate for the non-focus pet).

**Confirmed (Phase 2, M3, `scripts/perf` 3 × 60 s per state, cat + dog 600 px apart, social off).** Mean total
CPU, % of one core (per-run values in brackets):

| build | state | 1 pet | 2 pets | delta | gate |
|---|---|---|---|---|---|
| 0f22bd8 | idle | 2.24 (1.94, 1.87, 2.90) | 2.57 (1.78, 3.95, 1.99) | +0.34 | ≤ +1 ✓ |
| 0f22bd8 | asleep | 0.67 (1.37, 0.32, 0.32) | 0.82 (1.17, 0.82, 0.48) | +0.16 | ≤ +0.3 ✓ |
| 0e352cb (main merged, guinea pig) | idle | 2.23 (2.02, 2.03, 2.65) | 2.03 (1.97, 2.45, 1.67) | −0.20 | ≤ +1 ✓ |
| 0e352cb | asleep | 0.39 (0.38, 0.42, 0.37) | 0.44 (0.43, 0.45, 0.43) | +0.05 | ≤ +0.3 ✓ |

The run-to-run spread is larger than the delta (0f22bd8 idle2 run 2 at 3.95 caught the cat's stretch and stare).
Instrumented 30 s passes (presented fps of each pet canvas; both canvases are in the one overlay window):

| build | idle 1 pet | idle 2 pets (lead / companion) | asleep 1 pet | asleep 2 pets |
|---|---|---|---|---|
| 0f22bd8 | 1.56 | 0.28 / 0 | 0.51 (one burst, then a 26 s gap) | 0 / 0 |
| 0e352cb | 1.14 | 0.78 / 1.45 | 0 | 0 / 0 |

Asleep is 0 frames with one and two pets. Idle is not 0 with either: blinks, ear flicks and tail twitches draw
2-frame bursts (p50 interval ~210 ms, p95 3-5 s), the ~0.5 fps the perf branch reported, more or less depending on
the anim the pet happens to hold. The companion's twitches add canvas draws, piggybacked onto the lead's frames within
30 ms (`COALESCE_MS`) when they fall close, and the CPU delta stays inside the noise. As built, each companion has its
own canvas and WebGL context (not one context per window). One context per window stays an option if memory matters
(total RSS: 348-409 MB with one pet, 408-417 MB with two).

**What this changes in the sections below:**
- §0 rows "Windows" and "Hit-testing": superseded. No per-pet windows, no merged stage, no `window.open` mitigation
  (one renderer per display already), so the §1.1 memory concern goes away. The renderer refactor to `PetView`
  (§6.2) moves into Phase 1.
- §2.3: `OverlayManager` stays keyed by `displayId`. A pet crossing displays (drag or throw only, A.2) is drawn by
  both windows during the crossing, as today. Snapshots carry `pets: PetSnapshot[]` per window (each with `petId`);
  main sends a window only the pets whose box touches its display.
- §2.4 hit-testing becomes **in-window routing**: the window hit-tests the topmost pet whose rect (plus 6 px slop)
  contains the pointer (`routeHover` in `src/shared/household/hover-router.ts`, pure, the same function the spec
  described). The press, drag and rub belong to that pet until pointer-up + 150 ms. No cross-window
  `overlay:covers`/`overlay:pointer` messages exist. Z-order is draw order inside the one scene (`zorder.ts` ranks
  stay as specified: dragged, interacted, JointRun front role, recent, stable).
- §2.5 bubbles: all bubbles on a display are in one DOM, so `placeBubble` runs with every bubble visible to it.
- §2.6 effects: the display's overlay is the fx host by construction.
- §2.7 audio host: the overlay on the lead pet's display.
- §3.4/§6.2 merge behaviours (`napPile`, `groomEachOther`, `wrestleBoop`, `groupHug`) need no window switch any more;
  they stay Phase 2+ for rig work (contact poses), not for windows. `window: "merge"` in `social.json` is kept as a
  hint that the two rigs overlap.

### A.2 The pet stays on its own display

The pet changes display only when the user drags or throws it, uses Bring here, or its display goes away
(`tests/multi-display.test.ts`). For several pets:
- The director only considers partners **on the same display** (`proximity = 0` across displays, already in §3.3) and
  every `goTo` target is clamped to the pet's own display (`clampToHome`).
- **Play together** with the pets on different displays does not move anyone: each pet plays a solo `happy` and the
  focus pet says one `playApart` line ("other side of the screen"); the user can drag one over.
- Shy exit (§3.8): each pet leaves by the nearest edge **of its own display**; the "follow the leader" exit applies
  only to pets sharing the leader's display.
- Hide and seek (§3.4, and the solo game in `design/attention/SPEC.md`) never crosses displays.

### A.3 Scope, cap and settings for beta.4

- Cap: **2 pets** (`maxPets` is stored but clamped to 2 in beta.4).
- Settings migration is **keyed on presence, not version**: `ensurePets` runs after every numbered step on every
  load, whatever the version. `SETTINGS_VERSION` stays 9; no bump is needed because a file without `pets` (or with
  an invalid one) is migrated by shape, and older builds ignore the new keys. `petId`, `petPosition`, `petColors` and
  `petNames` stay mirrored from `pets[0]` for downgrades (§1.2).
- Banter (§4.2) was rewritten in the seed-line voice of `design/prompts/seed-lines/` (short, species-true, varied
  formats, no "…, though." / "Anyway." cadence, no asterisks, emoji only in a turn's `emoji` array). Turns with
  `{other}` stay at ≤ 13 words so a long name cannot break the kid cap of 16.
- Attention, play and refresh moments (`design/attention/SPEC.md`) share the household's budget and gates: only one
  pet seeks attention at a time, and the director starts no joint behaviour while a ladder step ≥ 2 or a game runs.

---

## 0. Decisions at a glance

| Question | Decision |
|---|---|
| Max pets | 2 in beta.4 (A.3), 3 by default from Phase 2. Advanced setting up to 5 with a "may use more battery" note. |
| Controller shape | One `Household` (singletons: tick, cursor, activity, budget, voice lane, director, shy, brain, agents) driving **one `PetController` per pet** (per-pet body and memory). Not one controller with N states. |
| Windows | **Superseded by A.1:** one display-sized overlay per display renders every pet on it, with one coalesced frame schedule. |
| Hit-testing | **Superseded by A.1:** in-window routing to the topmost pet rect under the pointer (`routeHover`). |
| Interruption budget | One `BudgetState` for the household. A joint behaviour spends once for the group. More pets never means more interruptions. |
| Sound | One voice lane: never two vocalisations at once. One audio host window, so one AudioContext. |
| Effects | At most one full-screen effects window per display (the "fx host"). Pet-local effects stay inside the pet's compact window. |
| Relationship | Per pair: familiarity and fondness only ever go up; playfulness drifts to a baseline; rivalry is comedic, capped at 0.5, decays fast, and always ends in a make-up beat. |
| Lines | Keyed by species pair (`cat-dog`), served per pet pair. A new `{other}` slot holds the other pet's name. |

---

## 1. User model

### 1.1 How many pets, and why 3

The default cap is **3**. Three costs grow with each pet, and the first two are measured:

1. **CPU.** Each pet is its own transparent window presenting frames, with its own WebGL context in its own renderer.
   - REPORT.md measured one full-screen overlay at renderer 3.3 % + GPU 4.3 % at idle, and 0.07 % when it presents nothing.
   - The compact window (fix 1) is about 13 % of the full-screen area (§2.3.1). No compact-window run exists yet, so §5 sets a per-window allowance of ≤ 0.95 % and gates each phase on a measurement.
   - The targets are 1.5 / 2.5 / 3.5 % for 1 / 2 / 3 pets. That is about +1 % per pet, which only holds if the main tick, pollers and brain stay shared (§2.1).
   - A 4th pet would breach 3.5 % even on the optimistic model.
2. **Memory.** Every BrowserWindow is a renderer process at 113–227 MB RSS (REPORT §1), and the total is already 432–603 MB against a 300 MB target.
   - Three separate renderers would add roughly 230–450 MB.
   - Mitigation, in Phase 2: open pets 2 and 3 as `window.open` children of pet 1's window, so they share its renderer process, JS heap and three.js module. Each still gets its own canvas and context. *Verify in Electron 45* that same-origin `window.open` children with `setWindowOpenHandler({ action: 'allow', overrideBrowserWindowOptions })` stay in the opener's process and can be transparent, frameless and click-through. If they can't, the cap stays at 3 and the RSS budget is raised by 120 MB per extra pet, documented in REPORT.
3. **Floor space and attention.**
   - A 1470 px laptop floor holds three ~110 px pets, plus room to chase, with space to spare.
   - Beyond that, joint behaviours collide, pets bunch up and the desktop feels busy. That works against the calm-by-default rule (BEHAVIOUR_SPEC §5.4).

Each pet has its own **species, colour, name** and optional **size**.

### 1.2 Data model

```ts
export interface PetInstance {
  id: string;            // 'p_' + 6 base36 chars, stable for the life of the pet; never reused
  species: string;       // pack id, same regex as settings.petId
  color: string | null;  // colour preset id for this rig, null = species default
  name: string;          // sanitised [\p{L}\p{N} '-]{1,24}; '' = species default name, or a second name (social.json defaultNames)
  size: PetSize | null;  // null = the global size
  position: { x: number; y: number; displayId: number } | null;
  addedAt: number;       // ms epoch, used for "friends for N days"
}

// Settings gains
pets: PetInstance[];      // 1..maxPets, order = popover order; pets[0] is the "lead" (§2.1)
petsAway: PetInstance[];  // removed pets, newest first, at most 6: "Bring back" restores one with its friendships
maxPets: 2 | 3 | 4 | 5;   // default 3 (2 in beta.2); 4 and 5 show a battery note
social: { enabled: boolean; banter: boolean; roughPlay: boolean; jealousy: boolean };
// defaults: { enabled: true, banter: true, roughPlay: true, jealousy: true }
// roughPlay gates tag, wrestle, heist and hide-and-seek
```

`petId`, `petColors`, `petNames` and `petPosition` stay in the file so an older build still opens with the lead pet, and for `scripts/perf/driver.mjs`, which seeds `petId`. This is partial downgrade safety only: `sanitizeSettings` keeps known keys, so an older build drops `pets[]` on its next write. Pets 2..N, their instance ids and their relationship rows are lost on a downgrade. Release notes for beta.2 must say so.
- Main keeps `petId = pets[0].species` and `petPosition = pets[0].position` written on every change, so an older build opens with the lead pet.
- `petColors` and `petNames` become "last used per species" defaults for **new** pets only.

### 1.3 Per-pet versus global

| Per pet (`PetInstance` and the per-pet behaviour state) | Global (Settings) |
|---|---|
| species, colour, name, size, position | speed, quality, tapDoes, sounds and volume, quiet hours, DND, kid mode, reduced motion, gentle mode, mischief |
| needs, ruffle, chooser memory, interaction streaks, faint times | the interruption budget (household) |
| cheeks and stash (hamster), feed state, food coma | smart replies and brain, watch, coding agents, menu sections |
| daily stats (taps, treats, tricks) | social settings, maxPets |
| relationship rows (per pair, household store) | |

Speed stays global on purpose: different speeds break follow-the-leader and chase timing. Size is per pet because "a tiny hamster next to a big dog" is a real request, and every social distance in `social.json` is expressed in multiples of the pet's own width.

### 1.4 Add, remove and swap

**Popover, Pet section** (builds on the menu-den worktree's `petSection`):
- The avatar row lists the household's pets in order. The ringed avatar is the **focus pet**: colour chips, Feed (one pet), Trick and Talk apply to it.
  - Click an avatar to focus it.
  - Right-click or long-press it for a small menu: **Change species ▸** (the species grid), **Rename…**, **Send home** (remove).
- A round **"+"** button sits after the avatars. It opens the species grid; picking a species adds a pet with the species' default colour and the next free default name.
  - At the cap it is disabled, with the tooltip "3 pets is the most for now. It keeps Perch light on your battery."
- With 2 or more pets, the Play section gains **Play together** (two overlapping paw icons), and **Feed** becomes "Feed all". Long-press Feed opens the picker: the pet avatars, then that pet's foods.
- The StatusHeader shows the focus pet. Its caption can name the group ("Mochi and Biscuit are napping").

**Den, new "Pets" pane** (first after Home):
- One card per pet: live portrait, name field, species picker, colour chips, size (Global / S / M / L), and "Send home".
- An "Add a pet" card at the end, disabled at the cap.
- **Away** row: the `petsAway` portraits, each with "Bring back".
- The Home pane gains **Friendships**: one row per pair with both portraits, a stage word ("new friends", "pals", "good pals", "best pals"), days together, and their favourite game (the most-played joint behaviour). There are no meters and no numbers for rivalry.

**Tray native menu:** `Pet ▸` lists the pets (a radio item selects the focus pet), then "Add a pet…" (opens the Den Pets pane), then "Play together".

**Removing is never sad:**
- The pet waves and walks off the nearest edge. With reduced motion it fades instead.
- The window closes and the instance moves to `petsAway` with its relationship rows kept.
- A 10 s toast in the popover or Den: "Biscuit went home for a nap. [Undo]".
- No pet says anything about it, then or later. The last pet can't be removed; "Send home" is disabled with the tooltip "Perch needs at least one pet."

**Swap species** sends the old instance to `petsAway` and adds a new instance at the same slot and position. The new pet gets a fresh relationship and plays the introduction greet. Species is identity, so a swapped pet is a new friend. Colour and name changes keep the instance.

**IPC:** `pets` and `petsAway` go in `IPC_READONLY_KEYS`. Renderers change them only through allow-listed actions, which main validates:
- `pets:add {species}`
- `pets:remove {id}`
- `pets:restore {id}`
- `pets:update {id, name?, color?, size?}`
- `pets:swap {id, species}`
- `pets:focus {id}`
- `pets:reorder {ids}`

### 1.5 Settings migration

The version number is contested: main is at 6, menu-den adds 7 and auto-update adds 7 or 8. So the pets step is **idempotent on shape, not on number**. It runs inside `migrate()` after all numbered steps, whenever `pets` is missing or invalid, and bumps `SETTINGS_VERSION` by one past whatever is current when it lands.

```ts
export function ensurePets(s: Settings, raw: Record<string, unknown>): Settings {
  const valid = sanitizePets(raw.pets, s.maxPets);           // drops bad entries, dedupes ids, clamps to maxPets
  if (valid.length) return { ...s, pets: valid, petId: valid[0].species, petPosition: valid[0].position };
  const species = s.petId;                                   // already sanitised
  return {
    ...s,
    pets: [{ id: newPetId(), species, color: s.petColors[species] ?? null, name: s.petNames[species] ?? '',
             size: null, position: s.petPosition, addedAt: Date.now() }],
  };
}
```

`behaviour-state.json` migrates the same way. A file without `pets` is wrapped as `{ household: { budget, relationships: {} }, pets: { [pets[0].id]: <old per-pet fields> } }`. The budget moves up to the household.

Tests are in §6.3.

---

## 2. Architecture

### 2.1 Household plus one PetController per pet

```
                 ┌──────────────────────── Household (main, one) ─────────────────────────┐
 timer ────────► │ tick(): one 250 ms loop (FAST 33 ms while any pet is active)            │
 cursor, idle ─► │ cursor sample, activity, quiet/DND, shy, budget, voice lane, brain       │
 agents/watch ─► │ World { floor per display, pet rects, z-order }   SocialDirector (§3)   │
                 │   for each pet: pet.tick(dt, env) ─► per-pet snapshot ─► its window      │
                 │   director.tick(world) ─► JointRun steps ─► pet.apply(actions)          │
                 └──────────────┬──────────────────────────┬──────────────────────────────┘
                     PetController(p_a)            PetController(p_b)     ...
                     state machine, needs,         (same, own memory)
                     chooser memory, reactions,
                     feeding, cheeks
```

**Why one controller per pet instead of one controller with N states.** `PetController` today holds about 40 per-pet fields: needs, ruffle, chooser memory, interaction streaks, cheeks and stash, feed state, the current reaction, loop timers and recent lines.
- Turning each into a `Map<petId, …>` touches every method in a 1,610-line file.
- Keeping the class per pet and **lifting the singletons out** is the smaller, safer diff.

The singletons that must exist once are:
- the tick timer;
- cursor sampling and `pollActivity`;
- `BudgetState`;
- shy;
- DND and quiet hours;
- brain, chat, history and batch refill;
- agent sessions and the agent-line cooldown;
- the voice lane and the loop owner;
- `persist`.

`PetController` keeps its name and its public facade, so `scripts/perf/hook.cjs`, which wraps `PetController.prototype.start` and calls `startTrick`, `say` and `hideShy`, keeps working:
- `start()` now registers the controller with the household. The household starts its loop on the first registration.
- `hideShy()` delegates to `household.hideShy()`.
- Tell the perf agent: in a multi-pet profile the hook sees the lead pet's controller first. Those files are theirs, so this spec does not edit them.

**Per-pet tick.** `Household.tick()` samples the cursor once, classifies activity once, refills the budget once, then for each pet:
1. Call `pet.tick(dt, env)`. It contains today's `tickInner` body minus the singletons, with the same state machine, needs drift and reactions.
2. Collect `pet.snapshot()` and send it to that pet's window only if its JSON changed (today's dedupe, per pet).

After the pets:
3. Run `director.tick(world, now)` (§3.3). It is cheap: at most 3 pairs, and it does nothing unless a pet is at a decision point or a JointRun is live.
4. Persist at most every 60 s: one write for the household plus every pet.

Then reschedule. The loop goes FAST if *any* pet `isActive()`, otherwise SLOW. Paused gives 2× SLOW, and all-asleep gives 1 Hz (REPORT fix 6, applied to the household).

**World** (pure data, rebuilt every tick from the pets):

```ts
export interface WorldPet { id: string; species: string; x: number; y: number; width: number; height: number; displayId: number;
  mode: PetMode; behaviourId: string | null; asleep: boolean; available: boolean; shy: boolean; facing: -1 | 1 }
export interface World { now: number; pets: WorldPet[]; floors: Record<number, { y: number; left: number; right: number }>; zOrder: string[] }
```

`available` is true when the pet is:
- awake and grounded;
- in `idle` or `sit`, or in a behaviour of kind ambient, social or locomotion that has played for at least 3 s;
- not reacting, held, petted, chatting or eating;
- not committed to a JointRun.

**Separation (the floor is shared).** When neither pet is in a JointRun, the chooser's `wander` and `patrol` targets are post-filtered by `keepApart(target, others, minGap = 0.6 × max(width))`:
- if the target would leave the pet overlapping another for more than 1 s, the target is moved to the nearest free spot;
- pets may pass each other while walking, and z-order (§2.4) handles that;
- the debug walk is exempt.

**Positions** persist per pet in `PetInstance.position`, written by main only.

### 2.2 Snapshot additions (`PetSnapshot`, all optional)

| Field | Meaning |
|---|---|
| `petId` | which pet the snapshot is for (the renderer checks it matches its own) |
| `lookAt: {x, y} \| null` | global point the eyes and head should track instead of the cursor (the partner's head during joint behaviours; the leader's tail when following) |
| `sync: {t0, periodMs, kind} \| null` | phase lock for duet dance, synchronised breathing in a nap and synchronised binkies. The renderer uses `phase = ((Date.now() − t0) / periodMs) mod 1`. Every window uses the same machine clock. |
| `suppress: ('blink' \| 'glance')[]` | the staring contest turns blinks off until the loser's scripted blink |
| `bubbleSide: 'left' \| 'right' \| 'up'` | chosen by main's bubble layout (§2.5) |
| `joint: {id, role} \| null` | for rig flavour and debugging |
| `stage: {host: string, guests: string[]} \| null` | Phase 2 merged stage (§2.3.3) |

### 2.3 Windows

#### 2.3.1 Cost model from REPORT.md

Areas use `overlay-frame.ts` at size 1, with a pet box of about 110 × 110 CSS px (220 × 220 backing at dpr 2):

```
compact width  = max(256, 0.75h) + w + 0.75h = 256 + 110 + 82.5 = 448.5
compact height = max(232, 1.1h) + h + 0.5h  = 232 + 110 + 55   = 397
```

| Layout | Composited area (CSS px) | Share of the 1470 × 956 display | Windows presenting |
|---|---|---|---|
| Today: full-screen | 1,405,320 | 100 % | 1 |
| 1 pet, compact | 178,055 | 12.7 % | 1 |
| 2 pets apart, separate | 356,110 | 25.3 % | 2 |
| 2 pets touching (centres 100 px apart), separate | 356,110, of which 138,354 is composited twice | 25.3 % | 2 |
| 2 pets touching, merged stage | 217,755 | 15.5 % (−39 % against separate) | 1 |
| 3 pets apart, separate | 534,165 | 38.0 % | 3 |
| 3 pets in a pile, merged | ~257,000 | 18.3 % | 1 |

Measured anchors (REPORT §1, on battery, Low Power Mode on):
- Full-screen idle at about 20 fps: renderer 3.32 + GPU 4.30 = **7.62 %**.
- Asleep at about 5 fps: 3.26 + 4.61 = **7.87 %**.
- Hidden at 16 fps: 2.45 + 3.68.
- Paused, no frames: **0.07 %**.
- WindowServer added 3–13 points on top whenever anything was drawn.
- Main: 1.03 % idle and 0.42 % asleep.

What the anchors say:
1. Cost barely tracks fps (5 fps asleep ≈ 20 fps idle). It is dominated by **presenting a large transparent surface at all**. That is why fix 1 is expected to save 4–8 points.
2. So per window, cost ≈ `F` (fixed per presenting window: compositor, swap and context) + `k · A · f` (area × frame rate), with `F` and `k` unknown until the compact window is measured. REPORT has no compact-window runs. Every compact number below is an **estimate to be replaced by measurement**.
3. A second window doubles `F`. A merged window pays `F` once, and its area is 39 % smaller than the two separate windows.

**Trade-off summary:**

| | Separate windows + z-order | Merged stage |
|---|---|---|
| Steady cost while touching | 2F + k·356k·f | F + k·218k·f (cheaper) |
| Steady cost while apart | 2F + k·356k·f | not possible (the union of distant pets ≈ full-screen strip) |
| Switch cost | none | build the guest rig in the host renderer (estimate 20–60 ms of renderer main thread, measure); one frame of handoff |
| Memory | renderer per window (unless §1.1 mitigation) | +5–15 MB in the host for the second rig (estimate) |
| Visual | whole-pet layering only: one pet entirely in front of the other | true depth interleave: a tail over a back, a hamster on a dog, a curl-around |
| Code | renderer unchanged (it stays a single-pet module) | renderer must host N rigs: `main.ts` module globals (`pet`, `pet3d`, `micro`, `gait`) become a `PetView` class; hit-test needs a per-pet ID pass |

**Decision:**
- **Phase 1:** separate windows only. Every Phase 1 joint behaviour is side by side (nose gaps of 8–12 px, no interleaving), so z-order is enough. The renderer is not refactored.
- **Phase 2:** the merged stage, used **only** for sustained contact (joint behaviours with `"window": "merge"` in `social.json`: nap pile, groom, wrestle-boop, group hug).
  - Those behaviours need interleaving to look right at all.
  - They are long (≥ 10 s), so the switch cost is amortised.
  - They are exactly the case where the merged window is cheaper.
  - Everything that moves (chase, follow, hide-and-seek) stays separate, because a merged window spanning two moving pets is a wide strip that costs more than two compact windows.

**Gate.** Phase 2 turns merge on for a behaviour only if the measured `touching2-separate` CPU minus the `touching2-merged` CPU is ≥ 0, or the behaviour can't be drawn without interleaving (nap pile, group hug). Merge is expected to win on cost too. The gate guards against a surprise from the rig-swap path.

#### 2.3.2 Windows per pet (Phase 1)

- `OverlayManager` keys windows by `(petId, displayId)`. A pet crossing displays briefly has two, as today.
- `displayIdFor(webContentsId)` becomes `ownerOf(webContentsId) → {petId, displayId}`. Every gesture and IPC message from a renderer is attributed to its pet by the sender, never by a field in the payload.
- `broadcastPet(snap)` becomes `sendPet(petId, snap)`: a snapshot goes to its own pet's windows only.
- Config broadcasts (`broadcastConfig`) still go to every window, each with its own pet's pack info.
- `overlayFrame()` is unchanged. Its input is the pet's own box and extents.
- Shy and paused hide each window through `visible` (REPORT fix 5). There is never a teleport off-screen (REPORT offender 6).

#### 2.3.3 Merged stage (Phase 2)

1. **Pre-warm.** When the director commits a `merge` behaviour, the host is the pet with the lower z-order index among the participants. Main sends the host `overlay:stage-add {petId, species, color, size, snapshot}`, and the host renderer builds the guest's `PetView`, hidden.
2. **Approach.** The approach beat runs in separate windows. When the participants' boxes are within `mergeAtPx` (`social.json`), main switches:
   - the host window's frame becomes the union rect (`overlayFrame` with `pets: PetBox[]`);
   - the host renders both;
   - the guest window is hidden (`visible=false`, no frames, about 0 cost).
   The guest's renderer-only state is handed over in the add message: gait phase, spring state and micro due times.
3. **Release.** When the behaviour ends, or any participant is interrupted, the guest window is shown at the guest's box first, and the host drops the guest rig on the next frame. The order is show, then drop, so there is never a frame with no guest.
4. **Camera.** The host keeps the per-pet perspective camera (`stage.ts`, fov 28°) at the same distance and widens the frustum to the union. Pixel scale is identical. Off-axis parallax at ±1 pet width is under 2 px. Acceptance: the silhouette IoU between the solo render and the merged render of the same pose is ≥ 0.97.

### 2.4 Hit-testing, drag and z-order

**The problem.** Each compact window has a fixed 256 px transparent reserve on the left and 232 px above. When pet A stands within about 256 px to the left of pet B, B's window covers A. With `setIgnoreMouseEvents(true, {forward: true})` only the top window gets forwarded moves, so A never hears the cursor and taps fall through to the desktop.

**Hover router (main, pure core in `src/shared/household/hover-router.ts`):**
1. Main pushes each pet window `overlay:covers [{petId, rect}]`: the pet rects (not window rects) of the *other* pets that its window covers. It recomputes this only when the z-order check (below) finds intersecting windows, so most of the time the list is empty. A window forwards a hover move as `overlay:hover {gx, gy}` (global coordinates, at most 60 Hz) **only when the point is inside one of those rects**. Ordinary mouse use over transparent reserve sends nothing to main. The window still runs its own hit-test as today.
2. Main runs `routeHover(zOrder, petRects, gx, gy) → petId | null`. It returns the **topmost pet whose pet rect** (not window rect, plus 6 px slop) contains the point.
3. If the candidate is not the window that reported the move, main sends `overlay:pointer {lx, ly}` to the candidate's window. That renderer runs the same `updateHover` path a native move would, including its cached `readPixels` hit, and asks for interactive.
4. **Only one window is interactive at a time.** `setInteractive(petId)` clears every other window first.
   - Clicks then reach the interactive window even when another transparent window sits above it, because the upper window is click-through.
   - The interactive window owns the press, drag and rub until pointer-up, plus 150 ms.
5. On Linux, `setShape` already limits each window's input region to its pet rect, so the router is idle there.

**Drag:**
- The dragged pet's window goes to the top of the pet windows (`moveTop()` within the pet set). It stays there until it lands.
- Dropping a pet onto another pet within 0.3 × width makes them a "pile" in Phase 2 (a nap-pile seed). In Phase 1 the dropped pet lands beside the other one, nudged by `keepApart`.
- A throw that hits another pet's rect mid-air gives that pet a `bonk1`-style surprised reaction with no ruffle, plus a sniff afterwards. The thrown pet bounces off with restitution 0.3. It is funny once, so the cooldown is 2 min per pair.

**Z-order (`src/shared/household/zorder.ts`, pure):** the order is recomputed only when two windows' rects intersect, applied with `moveAbove` at most 2 Hz, and only when it changed. Rank, highest first:
1. the dragged pet;
2. the pet with the interactive window;
3. the JointRun's `front` role (chaser over runner, leader over follower);
4. the most recently interacted-with pet;
5. stable order (`pets[]` index).

### 2.5 Bubbles never overlap

- **Turn-taking.** At most **one unprompted bubble** is visible household-wide: chooser lines, agent lines, banter turns and btw notes.
  - Banter shows turn 1. Turn 2 appears as turn 1 fades, after `max(1800, 55 ms × chars)`, so there is a 200 ms crossfade and never two full bubbles.
- **Direct replies** (chat, tap lines) may coexist with **one** fading unprompted bubble. A direct reply starting cuts the unprompted bubble's remaining time to 600 ms.
- **Placement.** `placeBubble(speaker, pets, visibleBubbles, display) → {side, dy}`, pure, in `src/shared/household/bubble-layout.ts`. The preference order is:
  1. the side away from the nearest other pet;
  2. the other side;
  3. `up`, stacked above any bubble it would hit.
  A bubble never covers another pet's face rect (the top 45 % of its box). The renderer gets `bubbleSide`.
  This fits `overlay-frame.ts`: a right bubble grows the window right and down; a left bubble uses the fixed left reserve.
- **Chat box** is anchored to the focus pet. While it is open, no other pet speaks unprompted, and no banter starts.

### 2.6 Effects

- **Full-screen effects** (confetti, fireworks, petrain, stickers rain) get **at most one fx host window per display**.
  - The first pet window on that display to need one goes `full`.
  - Later effect requests on that display are routed to the fx host with the source pet's coordinates (`TrickMessage` gains `origin: {x, y}`).
  - A joint celebration fires **one** effect from the midpoint, never one per pet.
  - This keeps REPORT offender 1 and fix 4 (release after 10 s) intact.
- **Pet-local effects** stay inside the pet's own compact window and never trigger `full`: hearts above one head, dizzy stars, zzz, sweat drop, smoke puff, the dragon's warm shimmer.
- Reduced motion caps particles at 3 household-wide, not per pet.

### 2.7 Sound: the voice lane

`src/shared/household/voice-lane.ts`, pure, owned by the household:

```ts
export type VoiceKind = 'vocal' | 'sfx' | 'loop';
export type VoicePriority = 0 /* direct interaction */ | 1 /* joint behaviour */ | 2 /* unprompted solo */;
export interface LaneState { vocalUntil: number; vocalOwner: string | null; loopOwner: string | null; sfx: { id: string; until: number }[] }
export function requestVoice(s: LaneState, req: { petId: string; kind: VoiceKind; priority: VoicePriority; clip: string; durMs: number }, now: number):
  { state: LaneState; play: boolean; delayMs: number };
```

**Vocal** clips (meow, bark, quack, croak, squawk, roar-squeak, bloop, squeak, snuffle) are exclusive. A second vocal plays only after `vocalUntil + 350 ms`.
- Priority 0 may wait up to 700 ms. If it would wait longer, it **preempts** a priority 2 clip (the clip fades out over 120 ms), but never a priority 0 or 1 clip.
- Priority 1 and 2 requests that can't play within 700 ms are dropped. A dropped unprompted request spends no budget token.

**Sfx** (chomp, thump, pop, boing, whoosh) are non-vocal and may overlap, at most 2 at once. Two identical clips start at least 120 ms apart, which avoids phasing.

**Loops** (purr, tooth purr, pant) are one household-wide. A second pet being petted gets hearts and no loop.

**Audio host:** all sounds play from **one** window, so there is one AudioContext and one audio utility process. That keeps REPORT fix 8's 30 s close-after-idle rule simple.
- The host is the lead pet's (`pets[0]`) primary window: the one on the display holding the pet's feet.
- Hand the host over to the next pet's window when that window is hidden (shy, paused, Phase 2 merged-stage guest), when the pet is removed, or when it crosses displays (its window is recreated).
- A hidden window must never host audio. With `backgroundThrottling`, timers in hidden windows can be delayed. Hidden pet windows keep `backgroundThrottling: false` only if they host audio; otherwise they are throttled as normal.
- With every pet window hidden (shy), there is no sound anyway. Each clip is panned by the speaker's x (`pan = clamp((x − displayCentre) / (displayWidth / 2), −1, 1) × 0.3`), so you can tell who spoke.

### 2.8 One interruption budget

- **One** `BudgetState` (BEHAVIOUR_SPEC §7), owned by the household and shared by every pet and the director. The capacities and refill rates are unchanged.
- **Solo unprompted events** spend exactly as today. With 3 pets the chooser runs for 3 pets, so `setPiece`, `bubble`, `sound` and `approach` requests compete for the same tokens. Total unprompted events per hour can't exceed the single-pet ceiling.
- **Joint behaviours spend once for the group.** The kinds are set in `social.json` `budgetKinds`:
  - `jointAmbient`: greet, follow, staring contest, copycat, nap near, groom. These spend **no** `setPiece` token. They are calm and side by side, like solo ambient behaviours. Their travel is still gated by `travelAllowed`.
  - `jointSetPiece`: tag, wrestle-boop, duet, heist, hide-and-seek and big-motion specials. These spend **1** `setPiece` token for the whole group, so they compete with solo zoomies.
  - **Banter** spends **1** `bubble` token per exchange, whatever its length. The bubble bucket is 1 per 30 min, so unprompted banter peaks at about 2 per hour, shared with solo idle lines and agent lines. With no token, the joint behaviour plays silently.
  - **Vocal cues** in a joint behaviour spend **1** `sound` token per behaviour, with at most 2 vocals inside it.
- **Visual-noise rule.** While `activity === 'active'`, at most **one** pet travels unprompted at a time, and no joint behaviour with travel starts.
- **Reactions to the user cost no tokens.** That covers Play together, group hug, jealousy wiggle-in and feeding, as today. Each has its own cooldown (§3.6).

**Acceptance (simulation test, §6.3):** run 4 h of `present` activity with 3 pets and with 1 pet. With 3 pets, `bubble + sound + setPiece` spends are ≤ the 1-pet run's spends + 1. With `active`, both are 0.

### 2.9 Brain, chat and agents with several pets

- Chat and voice address the **focus pet**. The others glance at it (`lookAt` the speaker) and stay quiet.
- The live system prompt is the focus pet's. Pair banter is never generated live, only from the cache (§4.3), so a tap never waits on a model and the live lane stays one call at a time.
- Agent roles are in §3.7.

---

## 3. Social behaviour system

### 3.1 Relationship state (per pair of instances)

The key is `pairKey(idA, idB)`, the sorted instance ids joined with `|`. Rows live in `behaviour-state.json` under `household.relationships`. All values are in `[0, 1]`, and the constants are in `social.json` `relationship`.

| Dimension | Starts at | Grows by | Shrinks by | Cap | Rule |
|---|---|---|---|---|---|
| `familiarity` | 0 | +0.03 per hour both are awake and visible on one display (at most +0.12 a day), +0.02 per completed joint behaviour | **never** | 1 | Unlocks: `pals` at ≥ 0.15, contact behaviours at ≥ 0.3 |
| `fondness` | `0.2 + 0.2 × mean(sociable)` | +0.03 per contact behaviour (groom, nap, share, hug), +0.01 per any other joint | **never** | 1 | Feeds share-over-heist, groom and nap pile |
| `playfulness` | pair baseline `0.6 × mean(energetic, silly)` | +0.06 per play behaviour completed, +0.04 while both are `playful` | drifts back to baseline, half-life 2 h | 1 (floor 0.1) | Scales tag, wrestle, duet, hide-and-seek |
| `rivalry` | 0 | +0.08 per contest outcome (staring contest, heist, judge-off, race) | decays to 0, half-life 45 min | **0.5** | Only raises "rematch" utility. It never lowers a positive behaviour's score and never causes avoidance. |

**Stages** (Den wording): `new friends` (familiarity < 0.15), `pals`, `good pals` (familiarity ≥ 0.4 and fondness ≥ 0.4), `best pals` (familiarity ≥ 0.7 and fondness ≥ 0.6).

**No negativity spiral, by construction:**
1. Familiarity and fondness are monotone non-decreasing. Nothing the user or the pets do lowers them.
2. Rivalry is capped at 0.5 and decays in under 2 h. Every contest ends with a **make-up beat** (a sniff, boop or side-by-side sit) inside the same JointRun. After a contest, the pair's next joint behaviour must be positive (`afterContest: positive`).
3. Ruffle (bonks, throws) is per pet and is never attributed to the other pet.
4. While the app is closed nothing changes, and on restore nothing decays except playfulness and rivalry toward their baselines.
5. Nothing guilt-inducing is ever shown:
   - no "they miss each other";
   - no lines about a removed pet;
   - no "they haven't played in a while";
   - no meters that empty.

**First meeting.** The first time two instances are on one display and both available, the director runs `greet` with the `introduction` variant (a longer sniff and a species greet style). It plays once per pair and needs no budget token: a reaction to a new arrival is the pets meeting, not an interruption. Its banter uses context `greet`.

```ts
export interface Relationship { familiarity: number; fondness: number; playfulness: number; rivalry: number; lastJointAt: number; jointCounts: Record<string, number>; introduced: boolean; since: number }
export function initialRelationship(a: Personality, b: Personality, now: number): Relationship;
export function driftRelationship(r: Relationship, dtMs: number, coPresent: boolean, baseline: number): Relationship; // pure; dt clamped to 30 min
export function applyJointOutcome(r: Relationship, def: JointDef, outcome: 'completed' | 'interrupted', now: number): Relationship;
export function stage(r: Relationship): 'new friends' | 'pals' | 'good pals' | 'best pals';
```

### 3.2 Joint behaviour data (`social.json` `behaviours[]`)

```ts
export interface JointDef {
  id: string;
  phase: 1 | 2;
  kind: 'jointAmbient' | 'jointSetPiece';
  category: 'greet' | 'play' | 'contact' | 'contest' | 'mimic' | 'rest';
  pets: [min: number, max: number];          // 2..3
  roles: JointRole[];                        // e.g. chaser/runner, leader/follower, groomer/groomed
  base: number;
  needs: Partial<Record<Need, Curve>>;       // applied to each participant (geometric mean across them)
  traits: Partial<Record<Trait, number>>;
  rel: Partial<Record<'familiarity' | 'fondness' | 'playfulness' | 'rivalry', Curve>>;
  requires: { familiarity?: number; fondness?: number; bothAwake?: boolean; partnerMayBeAsleep?: boolean; sameDisplay: true; maxStartDistance: number /* × width */ };
  gates: Gate[];                             // BEHAVIOUR_SPEC gates + 'roughPlay' + 'social'
  cooldownMs: number;                        // per pair
  durationMs: [number, number];
  window: 'separate' | 'merge';
  tier: 'rest' | 'ambient' | 'motion';       // §5.3
  banter: string | null;                     // banter context (lines/*.json), or null
  effects: Partial<Needs>;                   // per participant, pro-rata
  beats: string[];                           // human-readable script for the rig/behaviour author
  reducedMotion: string;                     // what plays instead
  variants: string[];                        // ids into specials[] that may replace it for a species pair
}
```

### 3.3 The social director

`src/shared/household/director.ts`, pure. It is called from `Household.tick()`.

**When it runs.** It does no polling and has no timer of its own:
1. **Decision point.** A pet's own behaviour has just ended and its chooser is about to run. The director gets first look for that pet.
2. **Proximity tick.** Every 8th SLOW tick (2 s), when ≥ 2 pets are awake on one display, it checks only for un-introduced pairs and for the cheap `nap near` join (a tired pet next to a napping pal).
3. **Live JointRun.** It steps the run's beats on every tick.

**Scoring at a decision point for pet A.** For every joint `j` and every partner set `P` (A plus 1–2 available partners on A's display, at most 6 candidates):

```
score(j, P) = base_j
            × geomean_{p ∈ P} [ Π_need curve(p.needs[n], j.needs[n]) × Π_trait (0.5 + p.personality[t]) ^ j.traits[t] ]
            × Π_dim curve(rel[dim], j.rel[dim])           // rel = the pair row; for trios, the mean of the three rows
            × proximity(d)                                // 1 below 3 widths, linear to 0.4 at 8 widths, 0 on another display
            × gate × cooldown × recency × variety × fatigue × moodBias × inclusion × jitter(0.85..1.15)
            × socialGain                                  // adaptive, below
```

- `curve`, `gate`, `cooldown`, `variety`, `fatigue`, `moodBias` and `jitter` are BEHAVIOUR_SPEC §5.2, reused. `moodBias` uses the mood of the participant with the strongest effect. A `playful` mood gives play × 1.4 and a `sleepy` mood gives rest × 2.
- **`recency`** looks at the pair's last 6 joint ids: the same as the last gives 0, within 3 gives 0.1, within 6 gives 0.5.
- **`inclusion`** (with 3 pets) gives × 1.3 to the partner with the least joint time today. Nobody is left out for long.
- **`socialGain`** starts at 1 and adapts so joint behaviours make up about `socialShareTarget` (0.2) of A's awake picks. Every 10 picks it multiplies by 1.1 when the share is under target and by 0.9 when over, clamped to [0.5, 2]. Pets live their own lives most of the time, and together-moments stay special.

**Pick.** The joint candidates join A's solo candidates (`scoreBehaviour` for each solo behaviour, unchanged) in one tempered softmax, T = 0.6. Drop scores under 0.05 × max as before.
- A joint pick commits **every** participant. Each partner's current ambient behaviour ends with its pro-rata effects applied (BEHAVIOUR_SPEC §3).
- A solo pick proceeds as today.

**Anti-loop rules.** All are enforced in `director.ts` and each has a test (§6.3):

| Rule | Value |
|---|---|
| Never the same joint for a pair twice in a row | recency 0 |
| Household joint gap | 60 s after any JointRun ends before another starts (introductions exempt) |
| Same pair, play category | 3 min cooldown on top of the behaviour's own |
| Per pair per 30 min | at most 3 joint behaviours |
| After 2 play joints in a row for a pair | the next joint must be `rest` or `contact` |
| After a contest | the next joint must be positive (`afterContest`) |
| Contests | at most 2 per pair per hour |
| Echo guard | the director never reacts to an event a JointRun emitted. Copycat can't copy copycat, a reaction can't trigger a joint that triggers the same reaction, and banter never answers banter. |
| Tag | at most 3 role swaps per round, a round lasts at most 20 s, and the cat-dog special ends on the cat's win |
| Run length | a JointRun hard-stops at 1.5 × its max duration |

**Interrupts.** A hard interrupt on any participant ends the JointRun for all: drag, a tap reaction, sleep, shy, DND turning on, or a chat opening for that pet.
- Every other participant plays a graceful exit beat (`sit`, or a `shrug` if it was mid-motion).
- `applyJointOutcome(…, 'interrupted')` counts familiarity only, with no playfulness and no rivalry.
- The pets are never "upset" at being interrupted.

**JointRun** (main-side state, stepped on the tick):

```ts
export interface JointRun { id: string; defId: string; variant: string | null; pets: Record<string, string /* role */>;
  startedAt: number; endsAt: number; beat: number; beatAt: number; sync: { t0: number; periodMs: number } | null; banter: { exchangeId: string; turn: number; nextAt: number } | null }
export function stepJoint(run: JointRun, world: World, now: number, rng: Rng): { run: JointRun | null; actions: { petId: string; action: PetAction }[]; say: { petId: string; text: string; action: string; mood: string } | null };
```

The state machine gains two additive actions: `{type: 'goTo', x, speed: 'walk' | 'run', faceOnArrive?: -1 | 1}` and `{type: 'face', dir}`. Everything else uses the existing `behave` and `react` actions.

### 3.4 Joint behaviours

These are summarised here; the full data is in `social.json`. "P1" means Phase 1 (beta.2).

| Id | Phase | Kind | Window | What happens | Reduced motion |
|---|---|---|---|---|---|
| `greet` | P1 | ambient | separate | Approach to a nose gap of 10 px, sniff (0.8–1.5 s), species greet style (penguin bow, cat headbutt toward the other, dog play-bow, slime sticky boop, dragon formal wing-spread, duck single nod, frog slow blink, bunny nose twitch, hamster freeze then sniff), one `happy`. Plays on first meeting, on a wake, or when two pets come within 3 widths after 20 min apart. | Turn toward each other and look; no approach |
| `tag` | P1 | setPiece | separate | Play-bow, then the "it" pet chases. A boop swaps roles, up to 3 swaps, ending in a mutual flop. | Both `happy` in place, alternating |
| `followLeader` | P1 | ambient | separate | The leader patrols (≤ 600 px), the follower(s) trail at 0.9 × width at the same speed. The leader stops and the follower stops late, giving a little bump and a squash chain. | Both turn the same way in sequence |
| `stareContest` | P1 | ambient | separate | They face each other at 2 widths, both `stare`, blinks suppressed. One blinks (weighted toward the lower `bold`). The winner gives a tiny `happy`, the loser a `shrug`, then the make-up beat: a sniff. | Same: no motion involved |
| `copycat` | P1 | ambient | separate | A does a move from its repertoire (stretch, spin, wave, backflip, dance, sit-loaf). B tries the same 300 ms late at 70 % amplitude. If B's species lacks it, B does `shrug` then `wave`, which is the joke. A glances at the user. | B copies only poses (sit, loaf, stretch) |
| `napNear` | P1 | ambient | separate | Both lie down at a 0.5 × width gap and breathe in sync (`sync.kind = 'breath'`). A tired pet may join a pal who is already asleep; nobody is ever woken. | Same |
| `wrestleBoop` | P2 | setPiece | merge | Play-bow, alternating boops, a short roll together (`tumble` in place), both shake off. | Boops only |
| `groomEachOther` | P2 | ambient | merge | Needs good pals. A grooms B's head while B loafs with closed eyes, then they swap. Species grooming: a dog lick, slime polishing, penguin preening, a hamster face-wash of the other. | Same, smaller |
| `napPile` | P2 | ambient | merge | Contact sleep: lean (heads touching), curl (one curls round the other), or stack (small on big, which needs a size ratio ≥ 1.4). Shared breathing. Up to 3 pets. | Lean only |
| `treatDispute` | P2 | setPiece | separate | A treat lands between two pets who both like it. `share` (probability 0.25 + 0.5 × fondness): the owner eats half and nudges the rest over. `heist` (needs roughPlay): the thief grabs it, runs, trips; the treat splits in mid-air and both get half. Nobody ends up without. | Share only |
| `duetDance` | P2 | setPiece | separate | Phase-locked `dance` (`sync.kind = 'dance'`), one small confetti burst from the midpoint at the end. The cat lacks `dance`: it watches, then does one dignified `spin` exactly on the last beat. | Head bobs in sync |
| `hideSeek` | P2 | setPiece | separate | The seeker covers its eyes (`coverEyes`, NEW, fallback `think`). The hider walks off the nearest display edge until 40 % is visible, a peek with its window clipped. The seeker checks the wrong edge first, then finds it. Both `happy`. Never across displays. | Hider sits behind the seeker's back; seeker turns around |
| `groupHug` | P2 | user | merge | §3.6 | Lean only |

### 3.5 Species-pair specials (`social.json` `specials[]`)

A special replaces or extends its base behaviour when the species pair matches. When eligible it is chosen with probability `chance`, so the base still shows sometimes.

| Id | Pair | Base | Phase | Beat |
|---|---|---|---|---|
| `catDogChase` | cat + dog | tag | P1 | The dog chases, the cat turns and the roles flip. The cat always ends as the winner, sitting. It grooms a paw at once and looks away: it was never playing. The dog flops, delighted. |
| `duckWaddleLine` | duck + any | followLeader | P1 | The duck leads, and the followers adopt a waddle sway. The duck stops dead and everyone bumps in a squash chain; the duck looks back as if it was planned. With 3 pets it is a full line. |
| `catJudgeOff` | cat + cat | stareContest | P1 | Both judge-stare at the same icon, then at each other. Mutual slow blink, a tie. Both groom at the same moment. |
| `penguinBow` | penguin + any | greet | P1 | The penguin bows formally. The partner attempts a bow: a duck nods, a slime folds in half, a dog play-bows. |
| `dragonWarmsPenguin` | dragon + penguin | napNear / own | P2 | The penguin shivers. The dragon puffs a warm shimmer (pet-local effect, no fire particles). The penguin relaxes, then fans itself with a flipper: too warm. A formal bow of thanks. |
| `hamsterCheekStash` | hamster + any | treatDispute | P2 | The hamster stuffs the other pet's treat into a cheek (if cheeks < `CHEEK_MAX`). The other pet looks at the user. The hamster thinks, then produces a seed from the stash and sets it in front of the other pet: a refund. |
| `frogCatchesFly` | frog + cat (also dog, duck) | own | P2 | A fly sticker drifts in. The stalker crouches with a butt wiggle. The frog's tongue snaps it from up to 300 px away. Gulp. The stalker glances at the user and grooms. |
| `bunnySyncBinky` | bunny + bunny (or a hop gait) | duetDance | P2 | Synchronised binkies on a shared phase. A non-bunny partner hops a beat late and lands with a squash. |
| `slimeAbsorbsBall` | slime + dog | user fetch | P2 | The user throws the ball. The dog play-bows, the slime bounces over and absorbs it. The dog stares. The slime pops it back out at the dog's feet and the dog fetches it proudly. |
| `dogGuardsNap` | dog + any asleep | napNear | P2 | The dog sits beside the sleeper facing outward, ears up, on guard. After 20–40 s it slowly lies down and sleeps too. |
| `penguinSlideTrain` | penguin + duck or slime | followLeader | P2 | The penguin belly-slides "for transport purposes" and the partner slides behind it (the slime melt-slides). |
| `dragonToast` | dragon + any, on feed | treatDispute | P2 | The dragon warms the other pet's treat with a puff, then presents it with a formal nod. |
| `freezeBuddies` | hamster + bunny | own | P2 | A sudden cursor jump. Both freeze in sync, then a relieved sniff at each other. |
| `pondMeeting` | frog + duck | stareContest | P2 | Both stand perfectly still. The frog blinks, the duck startles and calls it training. |
| `stickyBoop` | slime + any | wrestleBoop | P2 | The partner boops the slime and its nose sticks briefly, stretching. It pops free. Both `happy`. |

### 3.6 User-triggered social behaviour

None of these spend budget tokens; they are reactions. Each has a cooldown.

**Play together.** Triggered by the popover Play button, the tray, or the local voice intent "play together".
- The director picks the best `play` joint behaviour for the pair (or trio) with the highest playfulness. It ignores `socialGain` and the household gap, but respects cooldowns and the anti-loop rules.
- If a participant is asleep, the awake one boops it: a `wake` reaction with one eye open, then up. The user's explicit request may wake a pet, as a tap does.
- During quiet hours it refuses with one gentle line instead.

**Group hug.** A rub (BEHAVIOUR_SPEC §6 `RubDetector`) whose reversals land in **both** pets' rects within 1.5 s, or a rub over the overlap of two touching pets.
- Both get `pose.pet` and shuffle together to a 0.6 × width gap (P2: merged stage, leaning into each other).
- One hearts burst from the midpoint, and **one** purr loop (the voice lane's loop owner).
- `fondness +0.03`. Cooldown 5 min.

**Jealousy (mild, funny).** The user pets A for ≥ 4 s while B is awake, available, on the same display within 7 widths, and `social.jealousy` is on.
- With probability 0.6, B trots over, wiggles in on the cursor's side and leans (`reach`), so the rub now reaches B too. A shuffles over 24 px with a small `shrug`. Both get petted.
- B never pushes A away, never sulks and gets no ruffle. The tone is "me too?".
- Limits: a 10 min cooldown per B and 3 per hour household-wide.
- A line from B 1 in 3 times (banter context `jealous`). It is a direct-interaction line, so it spends no token. With reduced motion, B looks over and does `reach` in place.

**Feeding several pets.**
- **Feed all**, the popover default with ≥ 2 pets: each awake, visible pet gets its own favourite, dropped in front of it, staggered 250 ms. Chomps are sfx, so up to 2 overlap.
- **Feed one** (picker, or drag a food onto a pet): the targeted pet eats. Any other pet within 4 widths that likes the food (`fav` or `ok`) glances over. If they are at least `pals`, `treatDispute` (P2) may follow. In P1 the other pet only watches, then sits.
- **Disliked food is traded.** If the target refuses (`refusePush`, `bury`) and another pet within 4 widths likes it, the refuser pushes it toward that pet, which eats it happily. Cat-dog shows this off: the cat pushes away dog kibble and the dog takes it. This is P1: it needs no merge, and it is the best two-pet moment for free.
- **Ownership** is per drop. A treat belongs to the pet it was dropped for, and only `treatDispute` may move it.
- **Hamster:** `hamsterCheekStash` (P2).
- **Food coma** is per pet. Two full pets near each other raise `napNear` and `napPile` through tiredness, as expected.
- Per-pet stats count treats per pet.

### 3.7 Coding-agent reactions: split roles

`src/shared/household/agent-roles.ts`, pure:
- **Watcher assignment.** The pet with the highest `curiosity + 0.5 × curious − tiredness` becomes the watcher. With several sessions, watcher *i* takes session *i* (ordered by start time) up to the pet count, and any extra sessions go to the last watcher.
  - So one pet watches Claude Code while another watches Codex, and a third naps.
  - Non-watchers live their own lives. Tiredness naps are welcome: "one watches, one naps" is the picture to aim for.
- **Watching** is a sit facing the screen centre with `listen`, plus `lookAt` toward the screen centre.
- **`agentQuiet`** (waiting for input): the watcher looks at the user (existing behaviour); others unchanged.
- **`agentsDone`:** the watcher celebrates as today. Each other awake pet glances and does a silent `happy`. One effect from the watcher's position, and the line comes from the watcher only.
- **`agentLong`** (running ≥ 30 min): a **shift change** if another pet is awake and available. The watcher yawns, the relief pet walks over and boops it, and they swap roles. The relieved watcher may nap. Banter context `agent`.
- **Lines:** agent lines stay one per 10 min household-wide, through the shared `bubble` budget.

### 3.8 Privacy shy: everyone leaves together

On `hideShy`:
1. The pet nearest a display edge leads and the others follow it (follow-leader at run speed, 120 ms stagger) off that edge.
2. Each window gets `visible=false` once its pet's box has passed the edge. There is no teleport (REPORT offender 6).
3. Reduced motion: all fade out together in 400 ms.
4. Any JointRun is cancelled without the graceful-exit beat. There are no bubbles and no sounds.

On return, the pets come back in reverse order, 400 ms apart. The leader peeks first: 40 % visible for 1 s, then the walk-in. Shy applies to every pet, always. There is no per-pet shy.

---

## 4. Dialogue between pets

### 4.1 Banter shape

- An **exchange** is 2 or 3 turns, alternating speakers. Each turn is ≤ 16 words (kid-safe in both modes) with an action from the **speaker's** species `actions` and a mood from `MOODS`.
- Turns show one bubble at a time (§2.5). The speaker gets `lookAt` toward the listener, and the listener gets `listen` or the turn's reaction.
- **When banter plays:**
  - Joint behaviours name a banter context. The exchange plays at the behaviour's natural pause (after the greet sniff, after the tag flop, during the nap settle).
  - It needs `social.banter`, `speechBubbles`, a `bubble` token, `activity !== 'active'`, and no DND, quiet hours or shy.
  - Introductions and jealousy are reactions and need no token. They still respect `speechBubbles`, DND and shy.
- **Contexts:** `greet`, `play`, `rest`, `contest`, `mimic`, `treat`, `agent`, `jealous`, `idle`, `special`.
- **Slots:** `{name}` is the speaker's own name and **`{other}` (NEW) is the listener's name**. `fillSlots` must gain `other`, because unknown slots are removed silently today. There is at most one slot per exchange.

### 4.2 Seed lines

`design/multi-pet/lines/<a>-<b>.json` ships as `resources/lines/pairs/<a>-<b>.json`.

```json
{ "a": "cat", "b": "dog", "version": 1,
  "exchanges": [ { "id": "cat-dog-01", "context": "greet", "special": null,
    "turns": [ { "by": "b", "say": "...", "action": "happy", "mood": "happy" }, { "by": "a", "say": "...", "action": "sit", "mood": "proud" } ] } ] }
```

**Coverage: 27 pairs × 6 exchanges = 162 exchanges.**
- "All cat and dog pairs" is read as every pair that includes a cat or a dog: 17 pairs, including cat-cat and dog-dog.
- 10 more pairs cover every listed special and the funniest combos: dragon-penguin, duck-penguin, duck-frog, duck-duck, bunny-bunny, bunny-hamster, dragon-hamster, frog-slime, penguin-slime, dragon-slime.

**Serving:** `pickExchange(pool, {pair, context, special?}, recentIds, rng)`.
- Use the least-recently-used exchange for the context. If none exists, fall back to `idle`.
- Never return one of the pair's last 4.
- For a pair with no seed file, use **no banter** (the behaviour plays silently) until the batch generator has filled it.

**Checked by** a validator run over every turn (the §6.3 tests 38–42 do the same; the one-off validator used to write these files was `/tmp/mp-validate/validate.mts`, outside the repo):
- `filterOutput` passes in kid mode and adult mode, with the **union** of both species' Banned lists;
- `clampOutput(say) === say`, so nothing is silently stripped;
- ≤ 16 words;
- the action is in the speaker's species `actions`;
- within a pair, no turn opener is used by more than 2 turns, and word-overlap Jaccard ≤ 0.7 between turns.

Writing rules on top of `safety.md`:
- Pets tease each other's *habits*, never each other's worth. "You're lazy/weird/annoying" is blocked by the insult filter anyway.
- No "die" or "dead", even as a joke ("I'd die for a sock" passes the distress check, but this spec keeps pet-to-pet lines away from it).
- No ghosts in hide-and-seek, no "don't leave", no "I love you", no sarcasm markers.

### 4.3 Batch prompt for pair banter

This is a background refill on the same lane and backoff as `batch.md`. It runs only when:
- smart replies are on;
- the pair exists in the household;
- the machine is on AC power;
- the pair has had no refill in the last 24 h.

One call returns **12 exchanges** for one `(pair, context)` bucket.

**System part: `pair-system.md`** (new; rendered by `renderPairSystemPrompt(a, b, settings)`, byte-stable per pair and mode for the cache):

```text
You write short banter between two small pets who live on the bottom edge of someone's computer screen. They are pets, not assistants. You reply with one JSON object and nothing else.

<pets>
<pet id="a">
{a_name}, a small {a_species}.
{a_character_bible}
Actions {a_name} may use: {a_action_list}
</pet>
<pet id="b">
{b_name}, a small {b_species}.
{b_character_bible}
Actions {b_name} may use: {b_action_list}
</pet>
</pets>

<rules>
- An exchange is 2 or 3 turns. Speakers alternate. Each "say" is at most 16 words, usually 5 to 12. Plain text, no emoji, no markdown, no stage directions.
- Each pet stays fully in its own voice and pet logic from its bible. The joke comes from the two logics meeting.
- They are friends. Teasing is about habits and objects, never about worth, looks, or intelligence. Nobody is left out or made sad. Every exchange ends warm or funny.
- Never about the user's looks, work, family or identity. The user can be "the human" at most once per exchange, kindly.
- No puns or wordplay on species or sounds. No sarcasm. Nothing scary, violent, romantic, gross, or about death. No real people, brands, websites or numbers that look like phone numbers.
- {tone_line}
- "by" is "a" or "b". "action" must be from that speaker's list. "mood" must be one of: {mood_list}.
</rules>

<never_say>
{a_banned_lines}
{b_banned_lines}
</never_say>

<examples>
{pair_examples}
</examples>

Reply with exactly one JSON object: {"exchanges": [{"turns": [{"by": "a" or "b", "say": string, "action": string, "mood": string}]}]}
```

- `{pair_examples}` holds 3 seed exchanges for the pair from `lines/`, chosen per **day**, not per call (cache rule). If the pair has no seed file, use 3 from `cat-dog.json` with the names swapped out, and say so in a comment line.
- `{tone_line}` is `system.md`'s kid or adult line. Pair banter is **always written to the kid bar**: ≤ 16 words and the kid filter, even in adult mode, because two pets talking is ambient content the user never asked for.

**User part: `pair-batch.md` template:**

```text
<task>
Write {n} different exchanges between {a_name} the {a_species} and {b_name} the {b_species}.
Situation: {context_desc}
</task>
<variety>
- Every exchange opens with a different first word, and no two exchanges share a joke.
- About half the exchanges are 2 turns and half are 3. Start with "a" in about half, "b" in the rest.
- Use these angles for at least half of them:
{angles}
- Turns may use {other} (the listener's name) in at most 2 exchanges in total.
</variety>
<avoid>
Do not reuse these exchanges, their openers or their structure:
{existing}
</avoid>
Return {"exchanges": [...]} with exactly {n} exchanges.
```

| context | context_desc |
|---|---|
| greet | you two just met up and sniffed hello |
| play | you just finished a game of tag together |
| rest | you are settling down to nap side by side |
| contest | you just had a staring contest |
| mimic | one of you just tried to copy the other's trick |
| treat | there is one treat between you |
| agent | one of you has been watching a coding agent work for a long time |
| jealous | the human is petting one of you and the other just wiggled in |
| idle | you are sitting near each other with nothing happening |
| special | {special_desc} from social.json |

**Schema (`pair-batch.schema.json`):** strict mode, with `exchanges[].turns[]` of `{by: enum[a, b], say, action: enum(ACTIONS), mood: enum(MOODS)}`.

**Local acceptance (`acceptPairBatch`).** A failing exchange drops only that exchange.
1. Parse with the existing tolerant parsers.
2. Per exchange:
   - 2–3 turns;
   - speakers alternate;
   - every turn passes `validateLine` for the **speaker's** species;
   - every turn passes `filterOutput` with kidMode **true** and the union of both Banned lists;
   - `clampOutput(say) === say`.
3. Dedupe against the pair pool:
   - the normalised first turn must not equal an existing first turn;
   - Jaccard ≤ 0.7 on the concatenated turns;
   - an opener is used at most 2 times per bucket.
4. Store in `userData/lines/pairs/<a>-<b>.json` with `source: 'gen'`. Seed exchanges stay the fallback.
5. Fewer than 4 surviving counts as a failed batch toward backoff.

---

## 5. Performance budget

### 5.1 Targets (total app CPU, % of one core, on the REPORT harness)

| State | 1 pet | 2 pets | 3 pets |
|---|---|---|---|
| Awake idle (apart) | ≤ 1.5 | **≤ 2.5** | **≤ 3.5** |
| Asleep | ≤ 0.3 | ≤ 0.45 | ≤ 0.6 |
| Joint ambient (stare, nap near, follow at rest) | n/a | ≤ 2.5 | ≤ 3.5 |
| Joint motion (tag, 12–20 s bursts) | n/a | ≤ 7 (mean over the burst) | ≤ 8 |
| Paused or shy | ≤ 0.1 | ≤ 0.1 | ≤ 0.1 |
| Total RSS | ≤ 300 MB | ≤ 360 MB | ≤ 420 MB (with §1.1 shared process) |

**Allocation:** main ≤ 0.5 + 0.05 × (N − 1), and each pet window ≤ 0.95 at idle. That gives 1.45, 2.45 and 3.45. The shared pollers are inside main's share once REPORT fix 2 lands.

### 5.2 No extra polling

- The director runs **inside `Household.tick()`**: at decision points, every 8th SLOW tick for the proximity check, and per tick only while a JointRun is live. It has no timer, interval or IPC round trip of its own.
- Banter turn timing, the jealousy delay and shy-exit staggers are deadlines checked on the tick, not `setTimeout` chains. Today's few sound-delay `setTimeout`s stay; they don't loop.
- With N pets there is still **one** cursor sample (2 Hz), **one** `getSystemIdleTime` (every 5 s), **one** agents poller, **one** privacy poller and **one** settings `JSON` write path.
- Snapshots are deduped and sent **per pet to its own window**. A pet that didn't change sends nothing.
- `World` is rebuilt per tick from at most 3 pets: about 100 floating-point operations, so main's share of a joint behaviour is noise against the 4 Hz tick it already runs.

### 5.3 Render tiers while pets interact

Each window keeps its own `targetFps` from its own snapshot, so tiers are per pet. A JointRun's `tier` sets each **role's** ceiling:

| Joint tier | Moving role | Still role | Examples |
|---|---|---|---|
| `rest` | n/a | asleep tier (2–3 fps), shared breath via `sync` (no extra frames: breath is evaluated at whatever fps the tier gives) | napNear, napPile |
| `ambient` | 12 fps | 6 fps, plus micro bursts; a stare with blinks suppressed drops to 5 | stareContest, copycat (watcher), groom, greet sniff |
| `motion` | 24/30 fps (travel) | the onlooker drops to 12 | tag, followLeader, hideSeek, duet |

Further rules:
- **Merged stage (P2):** the host renders at the max of its pets' tiers, and the guest window presents nothing.
- **Battery and Low Power** (REPORT fix 7): under `low`, no `jointSetPiece` starts and `motion` is capped at 12 fps. Under `battery`, `motion` is capped at 20.
- **Effects:** one fx host per display (§2.6), so a duet finale costs one burst, not two.

### 5.4 Perf states to add (for the perf agent; `scripts/perf/` is theirs)

These need `scripts/perf/budget.json` states and a driver hook:
- `idle2` and `idle3`: pets 600 px apart;
- `asleep2`;
- `stare2`;
- `napnear2`;
- `tag2` (forced via the debug env `PERCH_DEBUG_JOINT=tag`);
- `touching2-separate`;
- `touching2-merged` (P2).

Also `input2`: two overlapping pets with the existing `driver.mjs input` sweep, which measures the hover router's IPC cost (target: within 0.2 of the 1-pet `input` run).

Each is 3 runs. Phase 1 ships 2 pets only if `idle2 ≤ 2.5` and `asleep2 ≤ 0.45`, measured on the same build as a passing 1-pet `idle`.

---

## 6. Phased plan

### 6.1 Phase 1: beta.2 (up to 2 pets)

**Scope:**
- `pets[]` with migration;
- the cap of 2;
- popover and Den add, remove and swap;
- Household plus a per-pet controller;
- per-pet windows with the hover router and z-order;
- the bubble layout;
- the voice lane;
- one fx host;
- the shared budget.

Six joint behaviours, all separate-window: `greet`, `tag` (with `catDogChase`), `followLeader` (with `duckWaddleLine`), `stareContest` (with `catJudgeOff`), `copycat`, `napNear`. Plus `penguinBow` as a greet style.

User-triggered:
- Play together;
- Feed all;
- the disliked-food trade;
- jealousy wiggle-in.

Also in Phase 1:
- agent role split;
- shy together;
- pair banter seed lines for all 27 pairs (lines ship for every pair, since they are data);
- the pair batch prompt behind the existing smart-replies switch.

**File-level plan.** New files are marked +.

| File | Change |
|---|---|
| `src/shared/settings.ts` | `PetInstance`, `pets`, `petsAway`, `maxPets`, `social`; `sanitizePets`; `ensurePets` (idempotent on shape); `IPC_READONLY_KEYS += pets, petsAway`; `SETTINGS_VERSION` +1 past current |
| + `src/shared/household/ids.ts` | `newPetId`, `pairKey`, `pairSpecies(a, b)` (sorted, for lines) |
| + `src/shared/household/relationship.ts` | §3.1 |
| + `src/shared/household/director.ts` | §3.3 scoring, pick, anti-loop, `socialGain` |
| + `src/shared/household/joint.ts` | `JointRun`, `stepJoint`, beats to `PetAction`s, graceful exit |
| + `src/shared/household/bubble-layout.ts` | `placeBubble`, turn-taking queue |
| + `src/shared/household/voice-lane.ts` | §2.7 |
| + `src/shared/household/hover-router.ts` | `routeHover` |
| + `src/shared/household/zorder.ts` | `zRank`, `zOrderChanged` |
| + `src/shared/household/keep-apart.ts` | wander and patrol target filter |
| + `src/shared/household/feed-plan.ts` | Feed all, ownership, dislike trade |
| + `src/shared/household/agent-roles.ts` | §3.7 |
| + `src/shared/household/shy-exit.ts` | leader, order, staggers |
| + `src/shared/pair-lines.ts` | `pickExchange`, `fillSlots` + `{other}` (edit `lines.ts`) |
| + `src/shared/pair-batch.ts` | `acceptPairBatch`, `renderPairSystemPrompt` |
| `scripts/gen-species.ts` | also emit `src/shared/species/social-generated.ts` from `design/multi-pet/social.json`, and copy `lines/*.json` to `resources/lines/pairs/` |
| `src/shared/state-machine.ts` | additive `goTo` and `face` actions; existing tests unchanged |
| + `src/main/household.ts` | the singletons lifted out of `pet-controller.ts`, the tick loop, World, director, JointRun, voice lane, shy, the pets lifecycle (add, remove, swap) |
| `src/main/pet-controller.ts` | constructor takes `PetInstance` and `Household`. `tickInner` becomes `tick(dt, env)` without the singletons. Budget, sound, bubble and brain calls go through the household. `start()`, `startTrick`, `say` and `hideShy` keep their names |
| `src/main/behaviour-store.ts` | `{household, pets: {[id]: …}}`, migration from the single shape |
| `src/main/overlay-manager.ts` | windows keyed by `(petId, displayId)`, `sendPet`, `ownerOf`, `setInteractive(petId)` exclusive, `moveAbove` z-order, fx host per display, audio host |
| `src/main/overlay-frame.ts` | unchanged in P1 (`PetBox[]` union in P2) |
| `src/shared/ipc.ts`, `src/main/ipc.ts` | `overlay:covers`, `overlay:hover`, `overlay:pointer`, `pets:*` actions (allow-listed, sender-checked), `TrickMessage.origin`, snapshot additions (§2.2) |
| `src/renderer/overlay/main.ts` | forward hover moves only inside `overlay:covers` rects, accept `overlay:pointer`, `lookAt`, `sync`, `suppress`, `bubbleSide`; check `snap.petId` |
| `src/main/index.ts` | create a `Household`, then one `PetController` per `pets[]` entry; suspend, resume and power events go to the household |
| `src/main/tray.ts` | Pet ▸ list, "Add a pet…", "Play together" |
| popover (menu-den worktree, once merged): `src/renderer/popover/main.ts`, its main-side MenuState | multi-avatar row with focus, "+", context menu, Play together, Feed all and the picker |
| `src/shared/settings-panes.ts`, `src/renderer/settings/*` (Den) | Pets pane; Home Friendships row |
| `src/shared/intents.ts` | "play together", "everyone come here" |
| `README.md`, `docs/GALLERY.md` | multi-pet section and screenshots |

### 6.2 Phase 2 (3 pets and the rest)

**Scope:**
- the cap of 3, with the advanced setting up to 5;
- the `window.open` shared-process mitigation (§1.1), verified first;
- the renderer refactor to `PetView` and the merged stage;
- the remaining joint behaviours: `wrestleBoop`, `groomEachOther`, `napPile`, `treatDispute`, `duetDance`, `hideSeek`, and `groupHug`;
- every remaining special;
- trio variants (`napPile` 3, `duckWaddleLine` 3, `followLeader` 3);
- Friendships stages in the Den.

**Spikes before Phase 2 commits** (real app, half a day each):
1. Do `window.open` children share the opener's renderer process in Electron 45, and can they be transparent, frameless and click-through (§1.1)? This decides the 3-pet RSS budget.
2. The merged-stage handoff: build a guest rig in a host renderer and measure the switch time and the silhouette IoU (§2.3.3).

The OS-level hover-under-reserve proof (§6.4 item 5) is a Phase 1 gate, not a spike.

**Files:**
- `src/renderer/overlay/main.ts` splits into `pet-view.ts` (+), which owns `pet3d`, micro, gait, hit-test and the bubble anchor, and a thin window host that holds `PetView[]`.
- `pet3d.ts` gains `renderMany` with a shared camera.
- `overlay-frame.ts` gains `unionRect(PetBox[])`.
- The rigs gain `coverEyes` (NEW anim, fallback `think`) and contact poses (`lean`, `curl`, `stack` as variants of `sleep`).

### 6.3 Tests (vitest, pure, seeded `mulberry32`)

**`tests/multi-pet/settings.test.ts`**
1. A v6 file with `petId: 'dog'`, `petNames.dog = 'Rex'` and `petColors.dog = 'red'` migrates to one dog named Rex in red, with its position kept.
2. `ensurePets` is idempotent: running it twice gives deep equality.
3. A file with `pets` at an *unknown higher* version keeps its pets.
4. Bad entries are dropped. Duplicate ids are deduped. More than `maxPets` is clamped. An empty result falls back to the migration path.
5. `petId` and `petPosition` mirror `pets[0]` after every update.
6. A renderer write to `pets` is rejected. The `pets:add` action at the cap is rejected.

**`relationship.test.ts`**
7. Over 30 simulated days of any mix of outcomes (fuzz, 1,000 seeds), familiarity and fondness never decrease.
8. Rivalry never exceeds 0.5 and falls below 0.05 within 3 h with no contests.
9. `stage()` thresholds.
10. An interrupted outcome adds familiarity only.

**`director.test.ts`**
11. Across 10,000 decision points (2 pets, random needs), the same joint never happens twice in a row for a pair.
12. The joint share converges to 0.2 ± 0.05 over 2,000 picks (socialGain).
13. Cooldowns, the 60 s household gap, at most 3 per pair per 30 min, and at most 2 contests per hour all hold.
14. After 2 play joints, the next joint is rest or contact. After a contest, the next is positive.
15. No `roughPlay`, `travel` or `setPiece` joint starts when its gate is off. With `activity: active`, no joint with travel starts.
16. With 3 pets, every pet takes part in at least one joint per simulated 2 h (inclusion).
17. A partner that is asleep is never woken by the director (except Play together).
18. The echo guard: copycat never follows copycat, and banter never chains.

**`budget-shared.test.ts`**
19. Over 4 h `present` with 3 pets, total spends are ≤ the 1-pet run's spends + 1. With `active`, there are 0 spends. A joint setPiece spends exactly 1 token for 2 pets.

**`voice-lane.test.ts`**
20. Two vocals never overlap (fuzz).
21. A direct request preempts unprompted but never another direct request.
22. Only one loop at a time.
23. At most 2 sfx at once.

**`bubble-layout.test.ts`**
24. Over 5,000 random layouts of 2–3 pets, the visible bubble rects never intersect, and no bubble covers another pet's face rect.
25. At most 1 unprompted bubble is visible at any time.

**`hover-router.test.ts`**
26. Pet A sits under B's window reserve. A point on A routes to A. A point in empty reserve routes to null. The topmost pet wins inside an overlap.
27. Only one window is interactive at a time.

**`joint.test.ts`**
28. Each P1 JointRun reaches its end beat from a seeded start.
29. An interrupt on any participant ends it for all, with graceful exits.
30. `catDogChase` always ends with the cat as the winner and a `groom`.

**`feed-plan.test.ts`**
31. Feed all gives each awake pet its favourite.
32. The dislike trade moves the food to a pet that likes it, and never to one that dislikes it.

**`agent-roles.test.ts`**
33. Session-to-watcher assignment.
34. The shift change swaps roles and never assigns a sleeping pet as watcher.

**`shy-exit.test.ts`**
35. Every pet exits, and the windows hide only after the box has passed the edge.
36. No teleport.
37. The return order is reversed.

**`pair-lines.test.ts`**
38. Every `design/multi-pet/lines/*.json` turn passes `filterOutput` in both modes with the union Banned list.
39. Every turn satisfies `clampOutput(say) === say`.
40. Every turn is ≤ 16 words.
41. Every action is in the speaker's species `actions`.
42. Within each pair: openers are used at most 2 times, Jaccard ≤ 0.7, ids are unique, there are 6 exchanges, and every pair key is sorted.
43. `pickExchange` never repeats the last 4. `{other}` is filled. An unknown context falls back to `idle`.
44. `acceptPairBatch` drops non-alternating, over-long, wrong-action and filtered exchanges, and fails a batch with fewer than 4 survivors.

**`social-data.test.ts`**
45. `social.json` parses. Every `anim` is in `ANIMS` or listed in `newAnims`. Every special's `base` exists. Every `banter` context exists in at least one lines file. Every species id is real.

### 6.4 Acceptance criteria (Phase 1)

**Automated:**
- All of §6.3 passes.
- `npm run typecheck`.
- The full existing suite stays green: 749+ tests, with no edits to existing state-machine tests.

**Perf:** `idle2 ≤ 2.5`, `asleep2 ≤ 0.45` and `tag2 ≤ 7` (burst mean) on the REPORT harness. The 1-pet `idle` must not regress by more than 0.1.

**Real-app proofs.** Each comes from `npx electron . --user-data-dir=/tmp/perch-mp --remote-debugging-port=9341` with a seeded `settings.json`, over a neutral window and never the user's content. Each screenshot comes with a CDP assertion, and screenshots are saved to `docs/screenshots/multi-pet/`:
1. `two-pets-idle.png`: a cat and a dog apart. CDP: two overlay targets, each with a `petId`, and window bounds about 448 × 397.
2. `greet-sniff.png`: nose to nose. CDP: `joint.id === 'greet'` on both snapshots, and a box gap of 8–14 px.
3. `cat-dog-chase.png`: mid-chase, then `cat-dog-chase-end.png`: the cat grooming, the dog flopped.
4. `banter-turns.png`: a frame strip of one exchange. CDP: never two `.bubble.visible` at once across both windows, and the bubble rects never intersect.
5. `hover-under-reserve.png`: A placed 150 px left of B (under B's reserve). The input must be **OS-level**: CDP `Input.dispatchMouseEvent` goes straight into one renderer and bypasses window stacking and `setIgnoreMouseEvents`, so it would pass even with no router (REPORT.md, hit-testing caveat).
   - Use a small CGEvent helper that posts a real move and click at global coordinates, or the agent-desktop skill. Do not use osascript (HANDOFF rule).
   - CDP is used only to read which pet reacted. It must be A's tap reaction, not B's and not a fall-through to the window below.
   - Plus a manual click check by a person.
6. `nap-near.png`: both asleep side by side. CDP: both `sync.kind === 'breath'` with an equal `t0`.
7. `popover-two-pets.png` and `popover-at-cap.png` (light and dark): two avatars, a ring on the focus pet, "+" disabled at the cap with its tooltip.
8. `den-pets-pane.png` (light and dark).
9. `shy-together.gif`: both walk off the same edge. CDP: both windows `isVisible() === false` and positions never jump.
10. `feed-trade.png`: the cat pushes kibble to the dog, and the dog eats it.

**Manual:**
- A 30 min soak with 2 pets on the default settings. Count unprompted events and compare with a 1-pet soak on the same machine; the 2-pet count must be no higher.
- Listen for any overlapping vocalisation. There must be none (the owner's ear is the judge).

Phase 2 adds proofs for the merged stage (the IoU check, `nap-pile.png`, `group-hug.png`), 3-pet `idle3 ≤ 3.5`, RSS ≤ 420 MB, and `touching2-merged ≤ touching2-separate`.
