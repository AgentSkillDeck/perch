# Perch attention, play and refresh spec (v1)

Status: design and pure logic, 2026-12-02, for beta.4 (ships with multi-pet, `design/multi-pet/SPEC.md`).
Builds on `design/BEHAVIOUR_SPEC.md` (needs, budget §7, activity §8) and the watch module (meetings, shy).

Companion files:
- `design/attention/attention.json`: every constant below, the species play invites, toys and fetch styles.
- `design/attention/lines/<species>.json`: lines for every ladder step, game and refresh offer, per species.

Everything here is **pure TypeScript** in `src/shared/attention/` (no Electron, no DOM, no timers). Each function takes
`now` and, where it chooses, an `Rng`. Main owns the clock and calls in from the household tick.

---

## 0. Decisions at a glance

| Question | Decision |
|---|---|
| Who seeks attention | **One pet per household at a time** (the "seeker"). Two ladders at once would double the interruptions. |
| When it starts | The user is `present` (at the machine, not typing), has not touched any pet for `ignoreMs` (by level), and the seeker's `boredom` or `affection` need is ≥ 0.6. |
| What counts as a response | Tap, pet (rub), drag or throw of the seeker, throwing or holding its toy, a popover game start. Touching the *other* pet ends the ladder quietly (no delight, no sulk, normal cooldown). |
| Budget | Every unprompted step spends an existing `BudgetKind` (no new kind, so `BudgetState` on disk is unchanged). A step whose token is missing **holds**; it never skips to a louder step. |
| Refresh budget | One `bubble` token per offer (the same bucket the old stretch reminder used). It does not touch the `invite` bucket or its 7-day decline pause, so declining a break never silences "Breathe with me". |
| Settings | `attention: 'chill' \| 'normal' \| 'clingy'` (default `normal`) and `breakReminders: boolean \| null` (default `null` = follow the level: on for Normal and Clingy, off for Chill). The Den toggle writes an explicit boolean. |
| stretchReminders | Folded in. `stretchReminders: true` on disk migrates to `breakReminders: true`; `stretchIntervalMinutes` becomes the break interval. Main keeps `stretchReminders` mirrored to the effective value so an older build behaves and the watch module still suppresses its own long-session nudge (no double nag). |
| Games | Short, end on their own, give affection, render only while active (0 fps at rest holds). |

---

## 1. The attention ladder

### 1.1 Levels

| | Chill | Normal | Clingy |
|---|---|---|---|
| `ignoreMs` before the ladder may start | 45 min | 25 min | 12 min |
| Highest step | 2 (walk closer) | 6 | 6 |
| Gap between steps | 3 min | 2 min | 75 s |
| Cooldown after a response | 60 min | 40 min | 20 min |
| Cooldown after a sulk (ignored) | 3 h | 90 min | 45 min |
| Break reminders by default | off | on | on |

### 1.2 Steps

Each step plays once, then the ladder waits `stepGapMs` for a response before the next.

| # | Step | Body | Budget | Reduced motion |
|---|---|---|---|---|
| 1 | **glance** | head and eyes turn to the cursor, 1.2 s | none (a micro) | same |
| 2 | **approach** | walk to 1.5 widths from the cursor's x, **clamped to the pet's own display** (never crosses; cursor on another display = turn toward that edge and stop) | `approach` | turn and lean (`reach`) in place |
| 3 | **call** | species vocal (`call` sound) with `listen` | `sound` (sounds off: the call is visual only and spends nothing) | same |
| 4 | **invite** | the species play invite (§1.3) | `setPiece` | the invite at 50 % amplitude, no hop |
| 5 | **toy** | fetches its toy from off-screen and drops it 1 width from the cursor x | `approach` | the toy appears beside the pet (fade in) |
| 6 | **stare** | sits square in front of the cursor x, `stare`, blinks slowed; one line | `bubble` for the line (no token: silent stare) | same |

A step may also carry a line (`ladder1`..`ladder6`). Steps 1–5 show their line only if a `bubble` token is free; it is
never a reason to hold. Step 6 always tries for its line.

After step 6 (or the level's highest step) the ladder waits `finalWaitMs` (25 s). Still nothing:
- **sulk** 6 s: turns its back (`offended` for cat, bunny, duck, dragon; `shrug` for the rest), one `sulk` line if a token is free;
- **forgive**: turns back, small `happy`, one `forgive` line (free: it is the end of an exchange the pet started);
- cooldown `sulkCooldownMs`. Nothing guilt-inducing: no "you ignored me", no "I'm sad", and the guilt filter applies.

### 1.3 Species play invites (step 4)

From `attention.json` `invites`. Every anim is in `vocab.ANIMS`; `strut` and `binky` are new and declare a fallback.

| Species | Invite | Anim (then) | Sound |
|---|---|---|---|
| cat | headbutt toward the cursor, then a chirp | `reach` → `happy` | `chirp` |
| dog | play bow and tail wag | `bow` → `happy` | `call` |
| bunny | binky | `binky` (fallback `hop`) | none |
| hamster | cheek-stuff show: puffs both cheeks, looks proud | `gulp` → `happy` | `squeak` |
| duck | strut past the cursor and back | `strut` (fallback `happy`) | `call` |
| penguin | formal bow | `bow` → `idle` | none |
| frog | leap toward the cursor | `hop` | `call` |
| dragon | smoke puff | `puff` → `happy` | `pop` |
| slime | wobble | `squish` → `happy` | `boop` |

### 1.4 Response

Any response at step ≥ 1 ends the ladder as **delighted**:
- reaction `happy` plus a pet-local hearts burst (reduced motion: 3 hearts);
- `affection −0.35`, `boredom −0.2` (needs go *down* when satisfied);
- one `delighted` line (direct reply: no token);
- cooldown `respondCooldownMs`. If the response was a toy throw, fetch starts (§2.1).

### 1.5 Gates (shared with games and refresh: `mayInterrupt`)

Nothing unprompted (ladder steps, refresh offers) while any of:
- DND/Quiet, quiet hours, or the distress silence;
- shy mode, or a meeting (the watch module's camera/mic/screen-share signal);
- a fullscreen app frontmost (an input to the gate; **the detector is Phase 2 work**, nothing in main detects it today);
- `activity === 'active'` (input in the last 10 s: fast typing, dragging) or `away`;
- the app paused, the pet asleep, held, eating, chatting, or in a joint behaviour or game.

A hard gate (DND, quiet hours, silence, shy, meeting, fullscreen, paused) closing mid-ladder **pauses** it (no sulk);
open again, it resumes the same step after `stepGapMs`. Activity is softer: typing or away only **defers** a due step
to the next `present` tick (and the seeker being busy defers it too), without resetting the gap, so ordinary input
every minute or so never stops the climb (`tests/attention/real-activity.test.ts`). Hide and seek and the multi-pet
shy exit use an **outer** display edge only (a wall another display touches would draw the pet on the neighbour);
with neighbours on both sides they hide in place or fade.
Kid mode changes nothing except the lines' kid filter.

---

## 2. Games

All games: at most 90 s, end on their own, give `affection −0.25` and `boredom −0.3` on a natural end (interrupts give
half), cost no budget token (the user started them), and render only while active. The renderer gets a `play` field in
the pet snapshot (`{ game, toy?, dot?, phase }`); when it is null nothing extra is drawn and the 0-fps rest rule holds.

### 2.1 Fetch

1. The toy lies on the floor (dropped at ladder step 5, or the popover's **Fetch** spawns it beside the pet).
2. The user drags the toy and lets go. Its velocity is the last 80 ms of drag; `stepToy` integrates gravity and floor
   bounce (restitution 0.45, friction 0.85 per bounce) and clamps it to the pet's display: a toy thrown off the display
   hits the wall and drops.
3. When the toy settles (|v| < 20 px/s), the pet **chases** (run; reduced motion: walk), **picks up** (species style:
   `retrieve` carries it, `bat` paws it, `tongue` snaps it from ≤ 300 px, `absorb` swallows it and pops it out,
   `slide` belly-slides into it, `hoard` takes it home first, `peck` nudges it), then **returns** to 1 width from the
   cursor x and **drops** it.
4. Repeat. The game ends after 5 throws, 90 s, or 20 s with the toy untouched. Ends with `happy` and a `fetchDone` line.

### 2.2 Laser (cat)

- On while the user holds **Option (Alt)** with the cursor on the cat's display, or while the popover **Laser** toggle
  is on (it switches itself off after 60 s).
- The dot follows the cursor (rendered as a small red glow; reduced motion: no glow pulse).
- The cat **stalks** (`stare`, rear wiggle) while the dot moves; when the dot stops for 250–600 ms within 5 widths it
  **pounces** (`hop` to the dot x; reduced motion: a paw `reach`). Up to 8 pounces or 45 s, then the cat sits and
  grooms (`laserDone` line). Other species only `lookAt` the dot.

### 2.3 Tug (dog)

- Press and hold the toy within 1.5 widths of the dog. The dog grabs the other end; while the button is held the toy
  oscillates ±12 px (`tugPull(t)`, 1.6 Hz, with a stronger pull every 3rd beat).
- Let go: the dog wins and trots a short lap with the toy (`tugWin`). Hold past 12 s: the dog lets go and play-bows
  ("you win", `tugLose`). Max 15 s.

### 2.4 Hide and seek

- Popover **Hide and seek**, or the pet's response choice after a delighted ladder (20 % if playful).
- The pet walks to the nearer edge **of its own display** until 40 % of its box is visible, then peeks.
- The user taps it within 30 s: it pops out (`hop`, `happy`, `hideFound`). After 30 s it peeks further, then walks out
  on its own (`hideTimeout`: never "you didn't find me").
- Reduced motion: no walk; the pet covers its eyes (`coverEyes`, fallback `think`) in place and a tap "finds" it.

---

## 3. Refresh moments (break reminders)

- **Session.** Continuous activity is measured with the existing idle poll: idle ≥ 5 min is a real break and restarts the
  session clock (same rule as `watch/session.ts`).
- **Due** after `intervalMs` (= `stretchIntervalMinutes`, default **50 min**) of continuous session.
- **Offered at a pause.** A due offer waits for `activity === 'present'` (never during fast typing) and the §1.5 gates,
  then spends a `bubble` token. A due offer simply waits for that pause: it never interrupts typing.
- **One suggestion, two taps.** The bubble names one break and has two buttons: the break (accept) and **Not now**.
  The suggestion rotates by least-recently-offered, skipping play when the pet is asleep and water if offered in the
  last 2 h:
  | id | Button | What happens |
  |---|---|---|
  | `stretch` | Stretch | the pet plays `stretch` for 20 s alongside a 3-step prompt (reduced motion: `breathe`) |
  | `breathe` | Breathe | the existing **Breathe with me** trick (about 1 min) |
  | `play` | Play | a 30 s play burst: fetch if the toy exists, else hide and seek (cat: laser) |
  | `water` | Water 💧 | the pet raises a paw "cheers", then `happy` |
- **Accept:** the break plays; the session clock restarts; affection −0.2 for the pet.
- **Not now / ignored for 60 s:** the bubble closes. Consecutive declines double the next interval (50 → 100 → 200,
  capped at 4 h); an accept resets it. Ignoring is not a decline: it retries once after 15 min.
- Chill: refresh only when `breakReminders === true`.

---

## 4. Lines

`design/attention/lines/<species>.json`, triggers (these are **not** in `vocab.TRIGGERS`, so the LLM batch refill never
spends calls on them; they are served by `pickPlayLine` from the shipped pool only):

`ladder1` … `ladder6`, `delighted`, `sulk`, `forgive`, `fetchDone`, `laserDone`, `tugWin`, `tugLose`, `hideFound`,
`hideTimeout`, `refreshStretch`, `refreshBreathe`, `refreshPlay`, `refreshWater`, `refreshAccept`, `refreshDecline`.

At least 3 lines per trigger per species (laser: cat only; tug: dog only). Style is the seed-line style
(`design/prompts/seed-lines`): short, species-true, varied formats, no "…, though." or "Anyway." cadence, no asterisks
or parentheses, emoji only in the `emoji` array from the species or shared allowlist (💧 joins the shared list for the
water offer). Every line passes `filterOutput` in kid and adult mode with its species' Banned list
(`tests/attention/lines.test.ts`).

---

## 5. Pure modules and tests

| Module | Contents |
|---|---|
| `src/shared/attention/data.ts` | typed view of `attention.json` |
| `src/shared/attention/gates.ts` | `mayInterrupt(ctx)` |
| `src/shared/attention/ladder.ts` | `LadderState`, `stepLadder`, `respondLadder`, seeker choice, budget mapping |
| `src/shared/attention/toy.ts` | `stepToy` (gravity, bounce, display clamp), throw velocity |
| `src/shared/attention/games.ts` | fetch, laser, tug, hide-and-seek state machines |
| `src/shared/attention/refresh.ts` | session, due, offer pick, accept/decline backoff |
| `src/shared/attention/lines.ts` | `pickPlayLine` over the play pool |

Tests in `tests/attention/`: the ladder climbs in order and never skips (holds on a missing token), Chill stops at 2,
a response at every step delights and resets, an ignored ladder sulks then forgives, gates pause without sulking,
one seeker per household, step 2 never targets another display; toy physics stays on its display and settles; each game
ends on its own and grants affection once; the refresh scheduler waits for a pause, backs off on declines, resets on a
break, and respects Chill; every line validates.

## 6. Phase 2 wiring (after the perf branch lands)

- Household: one `LadderState` + `GameState` + `RefreshState`; persisted with the behaviour state.
- Snapshot `play` field; the overlay draws the toy (a small three.js sphere or species toy mesh, one shared material)
  and the laser dot only while `play` is non-null.
- Popover Play section: Fetch, Hide and seek, Laser (cat), Tug (dog). Den Behaviour pane: Attention slider, Break
  reminders toggle (replaces the Stretch reminders row).
- Fullscreen-app detector (macOS: frontmost window bounds equal its display bounds) feeds `mayInterrupt`.
- `PERCH_ATTENTION_FAST=1` test mode divides every attention and refresh timer by 60 for the CDP proofs.

**Status (Phase 2, 2026-12-02).** Wired in `src/main/household.ts`:
- One ladder, game and refresh state per household, stepped once a second on the lead's tick. Only the budget and
  director memories are persisted (`behaviour-state.json` v2 `household`); the ladder and refresh state restart
  fresh on launch (the `attention` slot is reserved).
- Snapshot-side play: `overlay:play` carries `PlayView`; the overlay draws the toy and laser dot as DOM elements (not
  a three.js mesh) only while a game runs, so nothing renders at rest.
- Popover Play tiles (Fetch, Hide and seek, Laser, Tug, Play together, Feed all). Den: Attention segmented control in
  Behaviour, Break reminders replaces Stretch reminders, plus the Pets pane.
- Fullscreen detector: not the frontmost-window check (that needs a spawn or a native module); instead
  `src/shared/fullscreen.ts` flags a display whose menu-bar inset disappeared after one was seen, event-driven plus a
  5 s re-check. Unverified on a real fullscreen Space; an auto-hiding menu bar never triggers it.
- `PERCH_ATTENTION_FAST=1` scales the timers by 60. CDP hooks: `perf.pc.household.debugOpenGates(ms)`,
  `debugLadderStep()`, `debugRefreshOffer()`, `startGame(id, petId?)`, `onToy(msg)`.
