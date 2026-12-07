# Perch performance report (macOS, Apple M3)

## Guest pets in the stream window (2026-12-07, branch `JKL404/twitch-guest-pets`)

Viewers' guest pets (`!perch`, `src/renderer/overlay/guests.ts`) are drawn only in the "Perch for OBS" window: one
canvas and one WebGL context for all of them, made with the first guest and freed after the last.

- **At rest a guest draws nothing.** Every 5-9 s (10-18 s under power saving) one guest blinks: two keyframes.
- **Arriving and leaving draw frames:** about 1.7 s on the way in and 1 s on the way out, at 30 fps (20 under power
  saving). Five guests arriving together drew 37-38 frames, and leaving together 21-23.

### Measured

- **Method:** the harness's own (`scripts/perf/driver.mjs sample`): cputime deltas of every process of the app tree,
  once a second, as % of one core. The driver itself was not used, because it launches a visible copy; the same
  sampling ran against a hidden test copy (every window at opacity 0), one at a time.
- **State:** streamer mode on (green window, 480x360), one cat awake and idle, pollers and sounds off. 50 s per
  sample after a 14 s settle. Guests came from `PERCH_DEBUG_GUESTS` (unpackaged builds only), through the same path
  as a chat line.
- **Power:** battery with Low Power Mode on (profile `low`).
- **Machine state:** other agents were working; the 1-minute load average was 2-29 during the runs.
- **Frames:** "pet frames" are frames the streamer's own pet drew in the desktop overlay in the sample (`__perchDebug`),
  "guest frames" are frames the guest layer drew.

| Build | State | CPU % total (pet frames, guest frames) per run | Mean |
|---|---|---|---|
| `main` `4d3489f` | Streamer mode, no guests | 7.13 (111, -), 5.09 (81, -), 2.66 (49, -) | 4.96 |
| this branch | Guest pets on, nobody in the window | 4.28 (45, 0), 8.17 (137, 0), 3.98 (47, 0), 4.04 (42, 0) | 5.12 |
| this branch | **5 guests at rest** | 4.38 (99, 8), 4.02 (58, 6), 5.97 (121, 8), 3.66 (50, 8) | 4.51 |

An earlier round, on the first working build of the branch (before guests stepped their rigs by real elapsed time;
the frame counts were the same), with no pet-frame count recorded:

| Build | State | CPU % total (guest frames) per run |
|---|---|---|
| `main` `4d3489f` | Streamer mode, no guests | 4.88, 3.75 |
| first build | Guest pets on, nobody in the window | 4.42, 4.00 |
| first build | 5 guests at rest | **8.63** (6), 3.83 (8) |

The 8.63 % sample (renderer 3.41, GPU 2.89) drew 6 guest frames in its 50 s, like the others. A typecheck and a test
run were started on the same machine during that sample, and the pet's own frames were not counted in that round, so
its cause is not known. It is the reason the later rounds count pet frames and ran with nothing else started.

What the numbers say:
- **Five guests at rest cost nothing that can be measured here.** The mean with five guests (4.51) is below the mean
  with none (5.12) and below `main` (4.96): the difference is noise. Counting the earlier round too, the means are
  5.08 with five guests (6 runs), 4.82 with none (6 runs) and 4.70 on `main` (5 runs): 0.4 of a point apart, where two
  runs of the same state differ by up to 4.5.
- **The spread follows the streamer's own pet,** not the guests: the runs with 42-58 pet frames are at 3.66-4.28 %, the
  runs with 99-137 at 4.38-8.17 %. The guest layer added 6-8 frames in 50 s.
- The last run of each branch row is the final build (40 px guests on the pet's ground line); the first three had
  54 px guests. Size does not change how many frames are drawn.
- Not measured: a busy chat that keeps the window full for minutes (each arrival and exit is the frame burst above),
  Windows and Linux, and AC power.

## v0.1.2 pass, "lighter while idle and asleep" (2026-12-04/05 night, for v0.1.3)

Branch `JKL404/lighter-012`, rebased onto `origin/main` `8ddf016` (v0.1.2) with no conflicts. Measured before the
rebase: before = `594e46c` (frozen at `/tmp/lighter012-prof/app-before2`). v0.1.2's own changes (album, updates,
pet picker) don't touch the overlay timers or the rescue.

### What changed

**`5695161` + `7bff67d`: the pointer rescue is event-driven while the overlay hears the pointer.**
- Electron has no global cursor-move event (`screen` only reports display changes; the `mouse-*` events in
  `electron.d.ts` belong to `Tray`). Short of a native module, main can only learn that the cursor moved by sampling it.
  So the change is in when main needs to sample *fast*.
- The overlay renderer now tells main it heard a pointer move (`overlay:pointer-seen`). It sends the first move at
  once, then at most one every 200 ms (`shared/pointer-seen.ts`). This is macOS only, and only while the mouse moves
  over the overlay.
- Main's rescue samples already show when the cursor moved across a live overlay. If that overlay's renderer reported
  nothing, AppKit has stopped forwarding: that is a **missed move** (`click-through.ts missedMove`).
- **Normal case (forwarding works):** the renderer hit-tests every move itself, so the rescue is only a backstop. It
  polls every 250 ms wherever the cursor is (was 50 ms anywhere within 500 px of a pet). A click on a pet still lands
  within ~300 ms, even if forwarding broke a moment before.
- **After a missed move:**
  - Forwarding is re-armed at once, rather than at the next 2 s re-arm.
  - The rescue polls at the old distance-based rate (50 ms near a pet) while the cursor is moving.
  - A still cursor gets the 250 ms backstop (`7bff67d`). A wrongly flagged miss, such as another window taking the
    pointer, can then never keep 20 Hz polling going while the cursor is parked.
  - The next heard move returns the rescue to the normal case.
- The latch, the force logic and the watchdog are unchanged.

**`b293a36`: quiet timers on one wall-clock grid.**
- Each pet's slow tick (250 ms awake, 1 s asleep) and the rescue's 250 ms backstop ran at whatever phase they started.
  Two pets and the rescue therefore woke main separately, up to 12 times a second.
- They now land on multiples of their period (`shared/tick-grid.ts`), so they fire in the same wakeup.
  - A review found that the first version (`b293a36`) computed the pet's delay from the time at the tick's start, so
    it fired late by the tick's work time. The fix (`e83baa2`) computes it when scheduling.
  - **Checked live** (two pets idle, a hooked test copy, 5 s): the rescue and the lead pet's tick both fire 0-3 ms past
    the same 250 ms grid points. The companion ticked 5 times in the 5 s, on the same grid.
  - Whether the operating system really merges them into one wakeup was not measured on its own.
  - The cadence is unchanged.
  - A pet's first quiet tick after a change is at least a fifth of a period away.
  - The rescue never waits more than 250 ms.

**`548a7c5`: harness.** Each run now records:
- the power source and Low Power Mode;
- the cursor's distance to the nearest pet, at the start and the end of the run;
- main's cursor samples per second (`hook.cjs` counts `screen.getCursorScreenPoint`). This is the rescue's poll rate,
  plus the pet controller's own reads.

### Measured (round 2: before `594e46c` against after `7bff67d`)

- **Method:** 3 runs per state, interleaved (before, after, before, after, and so on), each 45 s after a 12 s settle.
- **Power:** battery with Low Power Mode on (profile `low`), unlike the AC runs of v0.1.1. The two rounds can't be
  compared across.
- **Machine state:** other agents were building and shipping v0.1.2, and `fseventsd`, Time Machine and headless Chrome
  were busy. The 1-minute load average ranged from **5 to 84** during the runs (logged per run in
  `/tmp/lighter012-prof/formal2.log`), so **whole-app CPU % is mostly noise in this round.**
- **The steadiest numbers are main's cursor samples/s and main-process CPU.**
- Cursor distance is to the nearest pet at the start of the run. Laxman's cursor sat wherever it was; the mouse was
  never moved.

| State | Build | CPU % total, mean (runs) | main % (runs) | renderer % | GPU % | cursor samples/s (runs) | cursor to pet, px | WindowServer % |
|---|---|---|---|---|---|---|---|---|
| One pet asleep | before | 1.53 (0.55, 3.50, 0.53) | 0.22, 1.44, 0.30 | 0.06-1.18 | 0.03-0.92 | 5.9, 7.4, 5.9 | 282, 138, 816 | 18-24 |
| One pet asleep | **after** | **0.77 (0.53, 1.25, 0.53)** | **0.19, 0.30, 0.17** | 0.04-0.25 | 0.05-0.09 | 6.0, 6.5, 6.1 | 282, 205, 816 | 19-24 |
| One pet idle | before | 3.18 (2.68, 4.04, 2.81) | 0.76, 1.10, 0.59 | 0.54-1.02 | 0.78-1.11 | **22.3, 26.5, 17.5** | 282, 313, 816 | 18-30 |
| One pet idle | **after** | 4.76 (9.52, 2.92, 1.84) | 3.84, 0.77, **0.29** | 0.46-2.61 | 0.68-1.55 | **7.5, 7.1, 6.8** | 678, 730, 816 | 16-31 |
| Two pets idle | before | 3.06 (4.06, 2.69, 2.44) | 1.02, 0.61, 0.57 | 0.64-1.15 | 0.83-1.25 | **26.1, 17.0, 17.0** | 274, 923, 923 | 6-25 |
| Two pets idle | **after** | **2.87 (4.50, 2.24, 1.87)** | **0.64, 0.40, 0.38** | 0.50-1.03 | 0.69-1.28 | **7.6, 7.0, 6.7** | 817, 923, 923 | 4-25 |

What the numbers say:
- **The rescue's poll rate is down 2.5-4 times wherever the cursor sits.**
  - Before, main sampled the cursor 17-27 times a second in idle and two pets idle, because the cursor was within
    500 px of a pet.
  - After, it samples 6.7-7.6 times a second: the 4 Hz backstop, plus the pet controller's own reads.
  - Asleep was already 4 Hz in v0.1.1 with the cursor more than 100 px from the pet. Within 100 px it was 20 Hz;
    round 1 caught that at 80 px, 14.1/s before against 7.8/s after.
- **Main-process CPU is lower in 8 of 9 after runs (0.17-0.77 against 0.22-1.44).**
  - The exception is idle after run 1: 3.84 % in main while the cursor samples stayed at 7.5/s. Renderer and GPU were
    high in that run too (2.6 / 1.5), during a load spike, so it isn't the rescue.
- **Totals against the targets, as medians of 3 because of the noise:**
  - **asleep 0.53 %** (target 0.5): at the line, not clearly under.
  - **idle 2.92 %** (target 2): not met.
  - **two pets idle 2.24 %** (target 3.5): met on battery and Low Power Mode, which caps the frame rate lower than AC.
  - These need a quiet-machine rerun on AC before anyone quotes them.
- **Renderer and GPU:**
  - One instrumented idle run on the final build (`perf/data/runs-v012-r2-after/idle-instr1.json`) shows:
    - no rAF, no `setInterval`, no running CSS animations;
    - 2.4 timer callbacks/s in the overlay;
    - 1.9 presents/s (battery profile; the v0.1.1 AC run had 3.4);
    - main→overlay IPC unchanged (`overlay:pet` 0.18/s, `overlay:config` 0.09/s).
  - Main's quiet timers now come out at 247-249 ms (grid-aligned), plus the 100 ms ambient steps.
  - The new `overlay:pointer-seen` is sent only while the mouse moves over the overlay. With the cursor still there
    is no heartbeat.
  - The v0.1.1 asleep instrumented run (`perf/data/runs-v011-main/asleep-instr1.json`) had no rAF, no animations and
    0.3 timer callbacks/s in the overlay. Asleep was not re-instrumented on this build.
  - No redundant timer, hidden CSS animation or IPC heartbeat was found. What remains is frames that show real motion.
    Cutting them changes what a user sees, so nothing was cut.

Round 1 (before `594e46c` against `b293a36`, without the still-cursor bound) is kept in `perf/data/runs-v012-{before,after}/`.
- Load rose from 8 to above 30 during it, and one after-asleep run had a 20 s burst at 20-30 % from desktop activity.
  Its totals are not used.
- Its cursor samples/s agree: idle 26-30 before against 7-8 after.
- One of its two-pet runs sat at 26/s because a move was flagged as missed (most likely Laxman's own Perch overlay
  taking the pointer over the test copy). `7bff67d` stops a parked cursor from holding that rate.

### Checked in the app (test copy, own profile, CDP only)

- `perf/data/v012-shots/after-idle-overlay.png`: the after build's overlay, a cat at rest, drawn as before.
- In the live copy:
  - real forwarded moves set the overlay's `heardAt`, and synthetic CDP `mouseMoved` events refresh it, so the
    renderer-to-main report works end to end;
  - the forwarding-lost flag stayed clear through 30 s of normal use;
  - cursor samples ran at 5.75/s idle, with the cursor 500+ px from the pet.

### Not done, and why

- **Asleep at or under 0.5 % is not shown.** The median is 0.53 % on battery and Low Power Mode, on a loaded machine.
  - What is left: the 1 Hz sleep tick (now on the shared grid), the 2 s forwarding re-arm, the 0.125 fps sleep
    frames, and the Chromium floor.
  - The v0.1.1 floor table puts 0.25 fps alone at ~0.6 %.
  - Below this needs fewer sleep frames, which is a visible change.
- **Idle at or under 2 %** is not met. The remaining cost is the rest-tier frames (3.4 presents/s at ~0.6-1 % each).
  Lowering it needs a design decision on breathing and twitch rates.
- **The 2 s re-arm was left alone.** A missed move now re-arms at once, so the periodic one could likely go to 10 s.
  It was added for a real click-through bug, though, and the what-if (`asleepNoRearm`) was lost in the noise.
- **Not verified:**
  - a real AppKit forwarding drop. It can't be triggered on demand without moving the mouse; it is covered by
    `tests/click-through.test.ts` with a fake window.
  - Windows (the rescue is macOS only, unchanged there).
  - an AC, quiet-machine rerun.
- **Raw data:**
  - `perf/data/runs-v012-r2-{before,after}/` (round 2);
  - `perf/data/runs-v012-{before,after}/` (round 1; before asleep run 3 failed to launch).

## v0.1.1 pass, round 2 (2026-12-04 evening): asleep rescue rate, memory, the swap heap creep

### Asleep: the pointer rescue polls 4 times a second while every pet sleeps (`35b64df`)

- While every pet is asleep, the rescue samples the cursor every 250 ms wherever it is.
- It returns to the normal rate (50 ms near a pet) in two cases:
  - the cursor comes within 100 px of a pet, bubble or toy core;
  - a snapshot arrives for a pet that is not asleep. This polls at once.
- A click on a sleeping pet still lands within ~300 ms.
- Tests:
  - `tests/click-through.test.ts` drives a real `OverlayManager` with a mocked Electron:
    - at most 17 polls in 4 s while asleep (the old code made ~80);
    - the click lands within 300 ms of the cursor reaching a sleeping pet;
    - one poll at once on wake, then the normal rate.
  - `tests/pointer-rescue.test.ts` covers the delay and `allPetsAsleep` helpers.

Asleep, one pet: 3 runs each, interleaved, 45 s after a 12 s settle, AC power. Before is `305a6c1`, after is
`35b64df`.

| Asleep | CPU % total (runs) | main % | idle wakeups/s |
|---|---|---|---|
| before | 1.35, 1.58, 3.60 | 0.98-1.93 | 2.4-4.1 |
| **after** | **0.94, 1.09, 1.11** | **0.45-0.67** | **0.8-1.0** |

- The main process now sits at the level the earlier no-rescue what-if measured (0.46-0.51).
- What is left of asleep is the 1 Hz sleep tick, the 2 s forwarding re-arm and Chromium's own threads (main ~0.5), plus
  renderer and GPU (~0.4). That is still over the 0.5 % target.
- The before run3 renderer and GPU (1.05 / 0.62) look like desktop noise: WindowServer was busy then.
- Raw runs: `perf/data/runs-v011-r2-asleep-{before,after}/`.

### Memory: where the 420-456 MB is (no change made)

Heap snapshots were taken by `scripts/perf/heap/heap-probe.mjs` (one pet idle, 10 s after launch). Summaries and the
probe log are in `perf/data/heap-v011/`.

| Process | RSS MB | What is in it |
|---|---|---|
| main | 175-198 | Only **65.6 MB private** (`process.getProcessMemoryInfo`); the rest is shared Electron framework pages. The JS heap is **14.7 MB**: 7.9 MB strings (the generated species, social and season line tables, and the modules' own source text), 3.6 MB compiled code, and 192 modules (3 MB of source). |
| overlay renderer | 121-141 | The JS heap is **8 MB**: 2.2 MB code, 2.1 MB external strings (the bundles' source), 0.5 MB strings. The rest is Blink, V8 and the compositor, outside the JS heap. |
| GPU | 95-103 | The pet's WebGL context and compositor surfaces. |

- **No clear, low-risk win.**
  - The largest JS item that could load lazily is the generated line tables in main, a few MB at most (2-3 % of main's
    RSS). The pet controller reads them from startup.
  - The overlay's JS heap is already small.
  - Most of the RSS is the Electron / Chromium per-process floor, which Perch can't shrink from JS.
  - Nothing was changed, so there is no before/after RSS.
- **What would move it:**
  - **Count physical footprint instead of RSS.** RSS counts shared framework pages once per process. This changes the
    measure, not the memory, and can only be done honestly in a report.
  - **One renderer for the popover and the overlay.** That is a design change.

### The overlay heap creep while swapping pets: not a leak (corrected in round 3)

The heap was diffed between swap rounds 2 and 6. Each round is 10 species swaps plus a second pet added and removed. A
GC was forced before each snapshot. The heap went from 9.07 to 9.81 MB:

- **587 KB is compiled code:** V8 optimising more rig functions as they run (warm-up).
- **80 more `WebGLProgram` objects (20 a round), held by the lead pet's live WebGL context.** Round 2 read this as
  undisposed materials. **Round 3 measured the GL programs directly and found no leak:**
  - `scripts/perf/heap/program-probe.mjs` wraps `createProgram` / `deleteProgram` in the overlay of a running copy.
  - Every swap deletes as many programs as it creates: a swap creates 1-3 and deletes 1-7, matching the rig it
    leaves.
  - Adding a second pet creates 3, and removing it deletes those 3.
  - The live program count stays at **1-3 across two full rounds** (output: `perf/data/heap-v011/program-probe.txt`).
- The 20 extra objects a round equal the programs created per round (18 for the swaps plus 3 for the second pet). They
  are the wrappers of programs already deleted, still listed by the context: about 100 bytes each in the heap, with no
  GL memory behind them.
- **So swapping leaks no material, texture or shader program.** Nothing needed fixing, and no change was made. Overall
  RSS levelled off after ~5 rounds in the 8-round run (496-498 MB).

## v0.1.1 pass (2026-12-04): what costs what now, and the pointer rescue poll

Measured with `scripts/perf/driver.mjs` (frozen app copies, hook loaded, pollers off), **45 s per run after a 12 s
settle**, on **AC power, Low Power Mode off** (profile `normal`), on the same MacBook Air M3. The user was working on
the machine during the runs (WindowServer 8-31 %), so CPU varies run to run; frame counts and presents/s are the
steadier numbers. Raw runs: `perf/data/runs-v011-*` (see the end of this section).

Builds:
- `old base` = `0927a97` (before tonight's history rewrite), the first baseline.
- `main` = `fc76073` (v0.1.0) plus the harness commit only (`17a765c`): the before column.
- `after` = `main` plus the pointer rescue change (`305a6c1`).

### Baseline (`main`, v0.1.0)

| State | Target | CPU % mean (runs) | main / renderer / GPU | RSS MB | pet fps | presents/s | frame work p99 ms | frame interval p50 / p99 ms |
|---|---|---|---|---|---|---|---|---|
| One pet idle | <= 2 | 2.62 (3.52, 1.73) | 0.83 / 0.80 / 0.99 | 437-439 | 3.5 | 3.4 | 2.5 | 104 / rest gaps |
| One pet asleep | <= 0.5 | 1.16 (1.27, 1.29, 0.91) | 0.85 / 0.17 / 0.14 | 419-420 | 0.28 | 0.28 | 1.2 | rest gaps |
| Two pets idle | <= 3.5 | 4.08 (4.08; old base 3.79, 3.85) | 1.00 / 1.38 / 1.70 | 443 | 4.9 + 2.0 | 5.9 | 2.5 | 106 / rest gaps |
| Two pets, pair play (tag) | - | 18.83 (instr; old base 12.39, 18.68) | 2.84 / 7.69 / 8.30 | 456 | 17.8 + 19.8 | 24.5 | 3.1 | 38 / 137 |
| Walking (one pet) | 60 fps asked; 15 by design | 11.75 (instr; old base 8.82, 7.90) | 2.18 / 4.86 / 4.71 | 442 | 15.0 | 15.0 | 2.0 | 68 / 105 (old base 68 / 71) |
| Dragon flying (flap loop) | - | 14.80 (instr) | 2.22 / 5.88 / 6.71 | 446 | 22.1 | 22.1 | 2.2 | 37 / 107 |
| Effects (confetti / fireworks every 4 s) | 60 fps asked; 30 by design | 19.73 (instr) | 2.02 / 8.26 / 9.46 | 459 | pet 23.1, fx 22.8 | 24.0 | 2.1 | fx 33 / 889 between bursts |
| Panel open (pinned popover) | - | old base 2.55, 5.04 | 0.68 / 1.47 / 1.66 | 555-584 | 2.7 | 2.6 | 3.2 | rest gaps |

Frame data come from the instrumented run of each state (`*-instr1.json`):
- **fps:** gl.clear calls per second on each pet canvas.
- **presents/s:** an estimate. Draws on any canvas closer than one vsync (16.7 ms) are counted as one presented frame.
- **frame work:** the duration of each timer or rAF task that drew a frame. Frames drawn inside an IPC snapshot
  handler are timed from the first clear to the end of the task.
- **frame interval:** the gap between draws on the lead pet's canvas.

What the numbers say:
- **Smoothness is fine.**
  - Per-frame work p99 is 1-3.5 ms in every state, far under 20 ms. There were no long tasks, except one of 77 ms
    when the first effect created its WebGL context.
  - A walk draws a steady 15 fps (interval p50 68 ms, p99 71-105 ms against 67 intended).
  - The interval p99 in idle and asleep states is the gap between rest frames (0 fps at rest, by design), not a hitch.
- **Effects draw at 30 fps, not 60.**
  - The `fx` canvas runs at 22.8 fps on average, with interval p50 33 ms.
  - This is `FPS.motion = 30` in `render-tiers.ts`, a deliberate cap from the earlier passes.
  - Effects cost 19.7 % at 30 fps. 60 fps would roughly double that, so the cap was left alone.
- **Two pets:**
  - Two pets idle are 3.9-4.1 %, against a 3.5 % target.
  - Pair play (tag) is 18.8 %: the two canvases draw 17.8 + 19.8 fps, which presents as 24.5 frames/s.
- **The dragon:** a dragon looping its flap (the flight attempt) is 14.8 %, at 22 fps.
- **Panel open:** the pinned popover adds a 140-170 MB renderer (RSS 555-584 MB in total, old base). Its CPU (2.6-5 %)
  is in line with idle, because the popover draws only on change.
- **Memory is over the 400 MB target in every state: 420-456 MB total RSS.**
  - It splits as main ~198 MB, overlay renderer ~141 MB and GPU ~103 MB.
  - No change in this pass touches memory. See "Not done".
- **Asleep is over target (0.9-1.3 %, target 0.5).** The main process is 0.67-0.91 % of that. It was 0.38-0.47 % on
  the old base.

### What changed

**`305a6c1`: pointer rescue polls only as often as the cursor could reach a pet.**
- v0.1.0 added a macOS pointer rescue (`overlay-manager.ts`, `click-through.ts`). Main samples the real cursor every
  50 ms (20 Hz), all the time, asleep included, so that a pet stays clickable when AppKit stops forwarding pointer
  moves.
- That timer is the main-process cost that appeared between the old base and `main`.
- The poll now keeps 50 ms while the cursor is within 500 px of a pet, bubble or toy core.
- Farther away, it waits only as long as a very fast flick (10,000 px/s) needs to cover the distance, capped at
  250 ms. With the cursor far from every pet, that is 4 polls a second instead of 20.
- The rescue still fires before the cursor can arrive, so behaviour is unchanged. The latch and the force logic are
  untouched.
- Tests: `tests/pointer-rescue.test.ts` (distance, delays, and the reach bound).

Measured (`main` against the rescue build, runs interleaved, the desktop in use, the cursor wherever the user left it):

| Asleep, one pet | CPU % mean (runs) | main % | idle wakeups/s | rescue polls/s |
|---|---|---|---|---|
| `main` (20 Hz poll) | 1.16 (1.27, 1.29, 0.91) | 0.74-0.91 | 2.4-3.8 | 20 |
| rescue build, cursor 340 px from the pet | 1.10 (1.40, 0.80) | 0.60-1.04 | 2.2-3.6 | 19.4 (still inside the 500 px fast zone) |
| what-if: no rescue poll at all (the ceiling) | 0.85 (0.91, 0.80) | 0.46-0.51 | 0.2-0.5 | 0 |
| rescue build, hit cores 5000 px from the cursor (test copy) | - | - | - | 4.0 |

- **On this 1470x956 screen, with the cursor parked 340 px from the pet, the poll stays at 20 Hz, so there is no gain.**
  The same holds on a small screen wherever the cursor is near the pet.
- **The gain comes when the cursor is more than 500 px from every pet:** over other apps on a large screen, or on
  another display. The poll then drops to 4-5 Hz, which recovers most of the 0.3-0.4 points the what-if shows.
- **The what-if is the honest measure of the v0.1.0 regression.** The 20 Hz rescue poll alone costs main about 0.3-0.4
  points while asleep.
  - The next step would be to make it event-driven: poll only after the renderer has stopped hearing pointer moves
    while the cursor moved.
  - That changes how the rescue works, so it was left for a design pass.

### Tried and left out (no measurable gain, or a non-issue)

- **A shared main tick for two pets.** Each pet's fast tick was nudged onto the other's tick grid, so both snapshots
  would arrive together and present as one frame. It was combined with joining a due settle or ambient frame of one
  pet onto the other's drawn frame.
  - Pair play went from 23.4 to 22.2 presents/s, which is within noise.
  - During tag one pet usually walks (a 15 fps travel tick) while the other plays a trick (a 30 Hz tick). Those rates
    can't share a grid without uneven steps, and the rate guard rightly skips them.
  - Not shipped. The patch with its tests is kept at `perf/data/v011-unshipped-shared-tick.patch`.
- **Not re-broadcasting the overlay config on a saved position.** The idle runs showed one config push every ~11 s,
  and each push makes the overlay draw a 1.2 s settle window.
  - A stack trace showed these were one-off first-run events of the fresh test profiles: a wardrobe gift, then the
    pet putting it on. They were not periodic position saves, and a build skipping position-only pushes measured the
    same config rate.
  - Not shipped. In normal use there is nothing to fix.

### Walking at 15, 24 and 30 fps (old base, one instrumented run each, same session)

| Stroll cap | Drawn fps | CPU % | frame interval p50 / p99 ms |
|---|---|---|---|
| 15 (shipped) | 15.3 | 8.7 | 68 / 71 |
| 24 | 22.8 | 15.0 | 43 / 79 |
| 30 | 28.4 | 16.8 | 34 / 57 |

- The variants patch `STROLL_FPS` and the normal profile's `min` in the frozen build: `travelFps` otherwise gives
  ~16 fps for a stroll whatever the cap.
- 24 fps adds about 6 points of CPU for every second the pet walks. With the default "walk around", a pet walks for a
  good part of its awake time, so idle with walking would no longer fit 2 %.
- **Recommendation:** keep 15 fps for strolls.
  - If walks look choppy to users, 20 fps on AC only (not on battery or Low Power Mode) is the most to try.
  - That should be measured with `RUNS=3` on a quiet desktop first.

### Leaks

- The 10 min heap check from the earlier pass still stands.
- The new swap probe (`driver.mjs swap`: 10 pet swaps a round, plus a companion added and removed, GL objects, heap
  and RSS per round): 8 rounds (80 swaps, 8 companions added and removed) on the rescue build.
  - Total RSS rose from 419 to 496 MB over the first five rounds, then levelled off (496-498 MB). The renderer
    settled at ~165 MB and the GPU at 111.5 MB.
  - Canvases stayed at 4: no canvas or context is left behind. Each removed companion's context is force-lost, which
    frees its GPU objects; the GL counters only count creations.
  - The overlay heap after a forced GC went 4.3 → 6.6 MB over five rounds, then crept +0.06-0.28 MB a round.
  - That is either warm caches (all ten species' rigs and lines loaded) or a small retained object per companion. A
    longer run with a heap snapshot diff would tell. **Possible small leak, not proven either way.**
- The photo picker (Den › Scrapbook) was not covered. It lives in the Den window, which is a separate renderer.

### Not done

- **Memory:** 420-456 MB against < 400.
  - main ~198 MB is mostly Electron and Chromium itself (Perch's main JS heap is ~12 MB).
  - The renderer (~141 MB) and GPU (~103 MB) carry one small WebGL context per pet, plus the full-screen effects
    context once an effect has run.
  - No safe cut fitted tonight's timebox.
- **The 30 min soak** was not run.
- **Drag** was not measured: the harness can't drag without moving the real mouse.
- **Asleep under 0.5 %** is not met (1.1-1.2 % with the cursor near the pet). See the rescue section for what is left.
  - The remaining main-process cost is the 1 Hz sleep tick, the 2 s forwarding re-arm (added this week for a real
    click-through bug, so it was left alone) and Chromium's own threads.
- **Two pets idle under 3.5 %** is not met. Each pet's twitches and settle windows present their own frames.

### Raw data

| Folder | What it holds |
|---|---|
| `perf/data/runs-v011-old-base/` | the first baseline on `0927a97` (idle, asleep, two idle, two asleep, pair, walking, panel, each 2 runs + 1 instrumented) |
| `perf/data/runs-v011-main/` | `main` (v0.1.0 + harness): every state above plus dragon, effects and the no-rescue what-if |
| `perf/data/runs-v011-after/` | the rescue build, plus `swap*.json` from the leak probe |
| `perf/data/runs-v011-walk24/` and `perf/data/runs-v011-walk30/` | the walking variants |
| `perf/data/runs-v011-shared-tick/` and `perf/data/runs-v011-cfg/` | the two unshipped experiments |

- The first dragon runs on the old base asked for `flightAttempt` as a trick, but it is a species behaviour, so the
  pet only sat. They were discarded.
- The dragon state now drives the `flap` anim directly.

Harness (committed in `17a765c`, what-ifs added with this report):
- `PERF_PORT=9411 PERF_UD_ROOT=/tmp/<name>-prof PERF_APP=<frozen app> node scripts/perf/driver.mjs state <name> <run> [--instrument] [--profile]`
- `... driver.mjs swap --rounds 8`

## Opus pass (2026-12-02): 0 fps at rest, speed-driven walking, popover on demand

Measured with `scripts/perf/driver.mjs` (frozen app, hook loaded, pollers off), **3 x 60 s per state, median**, on
**battery with Low Power Mode on** (profile `low`) for both columns.

- Before = `27cf9f8` (main, beta.2), frozen at `/tmp/perch-opus/app-before`.
- After = `3ec593d`, frozen at `/tmp/perch-opus/app-after`. The later Zzz commit `d6d6675` only moves a DOM element
  inside frames that are drawn anyway.
- Raw runs: `perf/data/runs-opus-before/` and `perf/data/runs-opus-after/`. Each holds a `power.log` with the power
  source and Low Power Mode state for every run.

**Caveat: the machine was much busier during the after runs.**
- WindowServer averaged 18-37 % during the after runs, against 4-28 % before. The user was active.
- Pointer moves are forwarded to the overlay, so main rose in every state, including effects, which this pass did not
  touch.
- Per-run values are listed so the spread is visible.
- The first two after rounds ran on AC with Low Power Mode off (`normal` profile). They were moved to
  `perf/data/runs-opus-after-ac/` (indicative only) and re-run on battery.

| State | Target | Before (runs) | **After median** (runs) | main / renderer / GPU after | Budget now |
|---|---|---|---|---|---|
| Asleep | <= 0.5 | 0.75 (0.75, 0.72, 4.10) | **1.18** (1.18, 2.77, **0.37**) | 0.53 / 0.35 / 0.30 | 1.2 |
| Idle | <= 2 | 3.03 (3.03, 2.62, 4.13) | **2.32** (2.32, 5.24, **1.52**) | 1.15 / 0.69 / 0.62 | 2.5 |
| Walking | <= 8 | 8.40 (8.40, 8.40, 10.68) | **7.28** (7.28, 9.69, **5.93**) | 1.90 / 2.55 / 2.83 | 8 |
| Effects | <= 14 | 12.60 | 14.40 (15.45, 14.40, 13.43) | 1.87 / 6.05 / 6.35 | 15 |
| Paused | <= 0.2 | 0.30 | 0.30 (0.30, 0.30, 0.27) | 0.22 / 0.05 / 0.02 | 0.35 |
| Hidden | <= 0.2 | 0.32 | 0.32 (0.32, 0.32, 0.34) | 0.22 / 0.08 / 0.00 | 0.4 |
| **Total RSS, MB** | < 400 | 500-528 | **317-392** | see below | 420 |

What the frame counters show (CDP trace `Display::DrawAndSwap` plus the `PERCH_DEBUG` frame log):
- **Asleep:** 0 presented frames in 20 s.
- **Idle (loaf):** about 0.5 frames/s. Blinks, ear flicks and tail twitches draw 2 frames each, plus the hover glance.
  Before, idle drew 1 fps, plus a 6 fps burst for every twitch.
- **Ambient anims** (knead, groom, stretch) still draw at 5 fps under Low Power Mode. That is the source of the
  5.24 idle run.

The quiet runs (asleep 0.37, idle 1.52, walking 5.93) show the effect when the desktop is quiet. The medians include
pointer activity:
- every move near the pet wakes the glance for 400 ms;
- a pointer over the pet re-renders for the hit test.

Memory per process (RSS, MB, at idle). Renderers were mapped to windows with `webContents.getOSProcessId()`.

| Process | Before | After |
|---|---|---|
| main (with the in-process network service) | 192-196 | 157-193 |
| GPU | 99-108 | 73-93 |
| overlay renderer | 120-125 | 108-125 |
| popover renderer (resident from startup) | 98 | **0** (created on open, gone 60 s after close) |
| **Total** | 500-528 | **317-415** |

V8 heap (`Runtime.getHeapUsage` after a forced GC), over 10 min of walking with a tap every 2 s (299 taps): **no leak.**
- The overlay heap stayed flat, 4.25 → 4.6 MB.
- DOM nodes stayed at 146-147 and listeners at 32.
- The main heap stayed at 11-12.5 MB.
- An earlier run grew 0.24 MB/min. That growth came from the `PERCH_DEBUG` frame log, which only the probe enables.
- `--max-old-space-size` was not set. With heaps of 5-13 MB there is nothing to cap.

### What changed

**`ead86f5`: 0 fps at rest and asleep, speed-driven walking.**
- **At rest the loop draws nothing.** The last frame stays on the transparent window. CDP captures after 4 s at rest,
  after 30 s asleep, and after pause → unpause → 60 s all still show the pet.
- **Micro twitches.** A twitch fires in an update-only step (no WebGL draw, no style write), then draws two keyframes:
  its peak and its settled end. Easing twitches (glance, ear flick, feather) end later, using per-rig measurements.
- **Wake windows.** A state change draws a 1.2 s settle window. A hover inside the 420 px glance radius draws 400 ms.
- **Asleep:** no frames and no hover wakes. The Zzz is a static DOM ladder.
- **Rig integration.** Long rig steps run in ~30 Hz substeps, so springs and eases stay correct. Twitches start on the
  last substep.
- **Fewer presents.** Only snapshots that change pixels wake the loop. The pet-box transform moves inside the drawn
  frame, so one render presents one frame.
- **Walking.** The frame rate comes from on-screen speed and leg phase (`src/shared/travel.ts`):
  - a stroll caps at 15 fps, and at 8 fps under Low Power Mode (6 px and 1/8 stride per frame);
  - main ticks at the same rate, and the overlay draws one frame per snapshot.
- **Twitch rate.** Twitches come 1.5x less often on battery and 2x less often under Low Power Mode.
- **Recording dot.** It is now steady: its infinite CSS animation presented ~60 frames/s.

**`6f38cd3` and `7a2860c`: the popover is created on demand.**
- It is created on first open and shown once its page has the state and has measured itself, so no blank panel shows.
- It is destroyed 60 s after it closes, and its renderer process exits (verified 5 times).
- Cold open takes 156-226 ms under Low Power Mode; warm open takes 5-27 ms.
- The cold open is over the 150 ms target. So a 120 ms dwell on the tray icon pre-warms the window, and the click then
  opens it warm (5-11 ms in the probe).
- `PERCH_POPOVER_PRECREATE=1` restores the always-resident window.

**`3ec593d`: paused.** The agents poller is suspended and the 60 s Low Power Mode refresh is skipped until unpause.
The privacy poll keeps running while shy, because it is what ends shy.

**`d6d6675`: Zzz anchor.** This fixes the user report "the zzz is too far".
- The Zzz now hangs 6 px above the projected top of the head (head bounding box, ears included), on the facing side.
- Strip of all 9 pets asleep: `docs/screenshots/moves/sleep-zzz-strip.png`.
- The hamster's burrow nap shows only its ears, feet and bedding. That is by design.

**Tests** (977 pass in total):
- `render-tiers.test.ts`:
  - no frames at rest, and asleep is silent;
  - at most 2 frames per twitch, for every species;
  - one minute at rest under Low Power Mode;
  - travel fps and the main travel tick.
- `micro-keyframes.test.ts`:
  - every rig's twitches are back at rest by the end keyframe, at tempo 1 and at tempo 0.6;
  - a blink is shut at its peak keyframe.
- `popover-lifecycle.test.ts`: lazy create, reveal, warm reopen, idle destroy, pre-warm.
- `zzz-anchor.test.ts`.

### Audio stress (in-process audio)

The script is `/tmp/perch-opus/audio-stress.mjs`, repointed from `/tmp/perchtools`. Each run does:
- 60 s of taps (235);
- purr loop start/stop x10;
- a 35 s wheel loop;
- a 40 s idle close;
- a fake mic.

| Mode | Runs | Result |
|---|---|---|
| Out of process | 3 | Clean; the AudioContext closed every time. |
| In process (`PERCH_INPROC_AUDIO=1`) | 3 | No crash, no `child-process-gone` or `render-process-gone`, no errors, fake mic worked. One run never logged the 30 s idle close of the AudioContext. |

**In-process audio stays opt-in.** It saves memory only after the first sound, and the missed close is unexplained.

### Not achieved, and why

- **Asleep 0.5 % and paused/hidden 0.2 %.** With 0 frames, what remains is main at 0.22-0.3 %:
  - Chromium's own threads, plus the 1 Hz (asleep) or 5 s (paused) tick;
  - about 0.1 % for the perf hook itself (integrator's measurement);
  - pointer forwarding whenever the user moves the mouse.
  The one quiet asleep run measured 0.37.
- **Noisy medians.** See the caveat above. Asleep, idle and walking need a re-run on a quiet desktop.
- **Ambient anims at 5 fps (Low).** Knead, groom and stretch are real animations. Keyframing them (2-3 poses each) is
  the next lever for idle.
- **Effects** were not touched. They went from 12.6 to 14.4 because the machine was busier: main 0.98 → 1.87, while
  renderer and GPU stayed level.
- **Lazy rig loading** was not done. Rigs are already built only for the active pet, the rig code is under 1 MB, and
  the overlay heap is 4.6 MB, so there was nothing to gain.
- **The 30 min soak** was not run. Only the 10 min walking-and-taps heap check above was.

## Integrator pass (2026-12-01): current numbers and known issues for beta.2

Measured with `scripts/perf/driver.mjs` (frozen app, hook loaded, pollers off), **3 x 60 s per state, median**, on
battery with **Low Power Mode on** (as found; the profile resolves to `low`: 10 fps cap, Low quality). AC power was not
available, so nothing here is an AC number. Raw runs: `perf/data/runs-int-before/` (HEAD b6657da, after the three
merges), `runs-int-after1/`, `runs-int-after2/`. WindowServer CPU per run is in each JSON (`windowServerCpu`); it
stayed at 0.4-3 % except where noted.

| State | Target | Before (b6657da) | After (3843361) | main / renderer / GPU after | Budget now |
|---|---|---|---|---|---|
| Asleep | <= 0.5 | 3.45 | **1.20** (0.95 in one run with the final 0.125 fps tier) | 0.27 / 0.30 / 0.65 | 1.2 |
| Idle | <= 2 | 5.13 | **3.53** | 0.43 / 0.92 / 2.20 | 4.0 |
| Walking | <= 8 | 10.98 | **9.06** | 0.77 / 3.12 / 5.18 | 10 |
| Effects | <= 14 | 12.81 | **13.03** | 0.70 / 4.90 / 7.43 | 14 |
| Paused | <= 0.2 | 0.37 | **0.27** | 0.20 / 0.05 / 0.02 | 0.35 |
| Hidden | <= 0.2 | 0.32 | **0.32** | 0.23 / 0.07 / 0.02 | 0.4 |

No network or audio utility processes exist (in-process services); with `PERCH_SPLIT_SERVICES=1` paused was the same
(0.50 vs 0.47-0.50 total in a side-by-side, utilities ~0). The perf hook itself adds ~0.1 % to main: paused without
it measured 0.25 / 0.30 (main 0.18).

### Where idle CPU goes: the platform floor

A minimal Electron 45 app (`/tmp/perch-floor`, not in the repo): one display-sized, transparent, frameless,
always-on-top, click-through `type: 'panel'` window with the overlay's exact options, a 220x220 CSS canvas.

| Variant | Total % (median) |
|---|---|
| WebGL clear, 0 fps (no frames at all) | 0.07-0.12 |
| 0.25 fps | 0.57-0.62 (GPU 0.45) |
| 1 fps | 0.98-1.64 |
| 2 fps | 1.66-2.94 |
| 5 fps | 3.2-5.2 (varies with machine state) |
| 5 fps, 2D canvas instead of WebGL | 2.95 |
| 5 fps, no mouse forwarding | 3.17 |
| 5 fps, `disable-gpu-vsync` / `disable-mac-overlays` / `disable-gpu-compositing` | no gain / no gain / worse |
| 5 fps, pet-sized window | 1.9-2.5 (but in Perch, compact mode at rest measured the same as full size) |
| 0 fps + one infinite CSS animation | 5.6-8.2 |

So **every presented frame costs ~0.6-1 % of a core**, mostly in the GPU process, and an isolated frame costs the most
(~2 %: `sample` shows a CVDisplayLink thread spun up per frame). The renderer's own JS is ~0.3 ms/frame. Frame count is
the only lever; WebGL vs 2D, forwarding, vsync and compositor flags do not change it.

### What changed (commit 3843361)

- Tiers: rest 2 fps (1 on Low/battery/LPM), ambient 10 (5), micro 10 (6), asleep 0.125 fps with no twitch wake-ups;
  Zzz is a 24 s ladder stepped by the sleep frame; the micro settle window is 400 ms.
- The main fast tick follows the power profile's fps cap (no 30 Hz snapshots to a 10 fps overlay); the LPM cap is 10.
- Paused/shy main tick 5 s (was 1 s); unpause and the shy return reschedule at once.
- A late sleep-tier timer is brought forward when something changes, so waking never waits 8 s.

### Known issues for beta.2

- **Asleep, idle and walking stay over the targets.** Asleep needs 0 fps (a fully static sleeping pet) to reach
  0.5 %. Idle needs ~1.5 fps on average while ambient anims and micro twitches want 5-10. Options: render micro
  twitches as two keyframes instead of a burst, fewer ambient anims under Low Power Mode, merging rig meshes (52 draw
  calls per frame) to cut GPU time per frame.
- **Not measured on AC / without Low Power Mode.** Normal-profile tiers are higher (motion 30 fps), so walking will
  cost more there.
- Paused/hidden are at the Electron main-process idle floor (~0.2-0.3 %); `sample` shows it spread over Chromium's
  own threads, no Perch timer behind it.
- The audio-service stress test (taps, purr/wheel loops, fake mic) was written (`/tmp/perchtools/audio-stress.mjs`)
  but not run before the release cut; in-process audio stays as merged from feat/perf-main.


Harness: `scripts/perf/` (run.sh, driver.mjs, hook.cjs, inject.js, summarize.mjs, budget.json, budget-check.sh).
Raw data: `perf/data/runs/*.json`. Summary: `perf/data/summary.{json,md}`. Per-spawn cost: `perf/data/spawn-cost.json`.

## How it was measured

- **Machine:** MacBook Air M3 (8 cores), 2560x1664 Retina. The overlay is 1470x956 CSS px at devicePixelRatio 2, on one display.
- **Power:** every run was **on battery with Low Power Mode ON** (`pmset`, logged each minute). That is the user's setting and was not changed. Low Power Mode lowers clocks, so the same work shows a higher CPU %. The verdicts don't depend on this: every failing state is 3-60x over its budget.
- **Builds:** `c01de81` (plus the coder's uncommitted src at that time) and `9b66cca` (`out:bc7b6834de64`). Neither touched the overlay renderer, pet-controller, watch or agents code, so their runs are pooled. Every JSON records its build.
  - The app is frozen to `/tmp/perch-perf/app` before a matrix, so a rebuild of `out/` mid-run can't change what is measured.
  - Not measured: the coder's current uncommitted gait changes in `src/renderer/overlay/*`.
- **Launch:** dev Electron with `--user-data-dir=/tmp/perch-perf/ud-*` and `PERCH_FAKE_BRAIN=1`. `settings.json` and `behaviour-state.json` are seeded per state, with the morning greet already marked done. The walking state uses `PERCH_DEBUG_WALK=1`.
- **Driving states:** `scripts/perf/hook.cjs` is loaded with `NODE_OPTIONS=--require`. It wraps `PetController.prototype.start`, which gives the harness the live controller (`startTrick`, `say`, `hideShy`) without touching src/. It also counts every child-process spawn (`ChildProcess.prototype.spawn`).
- **State checks:** the state is asserted every 5 s. Runs whose state drifted are dropped: asleep run 2 woke into a trick.
- **Pollers:** the pet states run with the watch and agents pollers OFF, because this Mac runs many agent CLIs and their reactions would pollute the pet numbers. The pollers are measured separately: "pollers" is idle plus the default pollers, and "defaults" is everything as shipped with quiet hours off.
- **CPU mean:** exact, from `ps` cputime deltas per process per second, summed over the app tree (main, renderer, GPU, utility). Each run is a 15 s settle then 60 s of sampling.
- **CPU p95, energy and wakeups:** per second from `top -l -s 1 -stats pid,cpu,idlew,power`. Energy impact is the POWER column.
- **Child-process CPU:** this is not in the app's own process times. It is added as spawns x measured CPU per spawn (`run.sh spawncost`, n=20).
- **Run count:** two session restarts cut the matrix short, so most states have **1-2 valid runs, not 3** (listed in the table). run.sh is resumable and skips runs it already has.

## 1. Results against budget (total app CPU, % of one core)

| State | Target | App procs | + spawned children | **Total** | p95 (1 s) | Energy impact avg | Valid runs | Verdict |
|---|---|---|---|---|---|---|---|---|
| Asleep | <= 0.3 | 7.80 | 0 | **7.80** | 10.6 | 7.7 (target < 1) | 2 | **FAIL** |
| Awake idle (micro-idles; includes a self-chosen nap) | <= 1.5 | 8.66 | 0 | **8.66** | 18.7 | 8.9 (target < 1) | 2 | **FAIL** |
| Walking (continuous, PERCH_DEBUG_WALK) | <= 4 | 18.87 | 0 | **18.87** | 25.4 | 19.8 | 2 | **FAIL** |
| Effect bursts (confetti/fireworks every 4 s) | <= 12 | 19.05 | 0 | **19.05** | 26.9 | 19.1 | 2 | **FAIL** |
| Chat bubble showing | <= 4 | 7.94 | 0 | **7.94** | 15.3 | 7.8 | 1 | **FAIL** |
| Paused | ~0 (<= 0.1) | 0.40 | 0 | **0.40** | 1.1 | 0.4 | 1 | **FAIL** (close; energy PASS) |
| Hidden (shy, pet off-screen) | ~0 (<= 0.1) | 6.59 | 0 | **6.59** | 12.0 | 6.4 | 1 | **FAIL** |
| Do Not Disturb / Quiet | <= 1.5 | 7.28 | 0 | **7.28** | 12.6 | 7.7 | 1 | **FAIL** |
| Smart replies on, batch refill idle | <= 1.5 | 6.89 | 0 | **6.89** | 23.3 | 8.9 | 1 | **FAIL** |
| Idle + watch & agents pollers (defaults) | <= 1.5 | 17.82 | 2.49 | **20.31** | 33.9 | 19.3 | 1 | **FAIL** |
| As shipped (all defaults, awake) | <= 1.5 | 11.43 | 2.59 | **14.02** | 21.5 | 10.6 | 1 | **FAIL** |

Per process (mean CPU %, median of runs):

| State | main | overlay renderer | GPU | network | WindowServer (baseline 23.2 with app off) |
|---|---|---|---|---|---|
| Asleep | 0.42 | 3.26 | 4.61 | 0 | 29.0 |
| Idle | 1.03 | 3.32 | 4.30 | 0.01 | 26.9 |
| Walking | 2.03 | 9.41 | 7.43 | 0 | 31.5 |
| Effects | 2.21 | 7.81 | 8.71 | 0.01 | 36.3 |
| Paused | 0.33 | 0.07 | 0 | 0 | 23.1 |
| Hidden | 0.45 | 2.45 | 3.68 | 0 | 24.8 |
| Pollers | 4.22 | 5.95 | 7.65 | 0 | 26.4 |

**WindowServer:** whenever Perch draws anything, WindowServer adds about 3-13 points over the app-off baseline. This is noisy because the user was active. The cost falls outside Perch's own processes and comes from compositing a full-screen transparent window.

**Memory: total tree RSS is 432-603 MB against the <= 300 MB target: FAIL.**
- main: ~180-200 MB
- overlay renderer: 113-227 MB. It rises after the first effect creates the full-screen effects WebGL context.
- GPU: 91-114 MB
- network service: 47 MB
- audio utility: 46 MB, from the first sound played

RSS double-counts shared framework pages, so the physical footprint is lower. The renderer's +100 MB step is still real (offender 4).

### Instrumented observations (inject.js counters, smoke runs on the same build)

| State | pet canvas WebGL fps | RAF/s | renderer setTimeout/s | running CSS animations | main timers/s |
|---|---|---|---|---|---|
| Asleep | **5.05** (documented: 3) | 0 | 5.1 | **3 (`zzz`, infinite)** | 5.2 (pet-controller 250 ms tick) |
| Idle (sitting, kneading) | **19.8** | 0 | 19.8 | 0 | ~4 |
| Paused | 0 | 0 | 0 | 0 | ~2 |

- **Effects canvas `#fx`:** it is a full-window element (1470x956 CSS) even when idle. It has no context until the first effect (backing 300x150), which is good. After that it stays at 2940x1912 with MSAA (antialias is hard-coded `true`).
- **Pet canvas:** 220x220 backing at dpr 2, which is fine.
- **No long tasks** over 50 ms in idle or asleep.
- **The hit-test cache works:** readPixels only runs inside the pet rect.

## 2. Top offenders (ranked by measured impact)

1. **Every rendered frame composites a full-screen transparent window.**
   - The GPU process and WindowServer pay for this at any frame rate. Asleep at ~5 fps still costs renderer 3.3 + GPU 4.6 = 7.9 %, and WindowServer rises ~6 points. Paused, with no frames, is 0.4 %.
   - So frames are cheap to draw (a 220x220 canvas) but expensive to present, because the overlay is a `transparent: true` window the size of the display (`overlay-manager.ts:133`).
   - This is the root cause of every idle-ish failure.
2. **The pollers cost ~5.7 % of a core at idle.**
   - The agents poller runs `ps -axo ...args` every 5 s: 12 spawns/min at **59.5 ms CPU each**, on this Mac's long process list.
   - The privacy poll runs `keepwatch status --json` every 4 s: 17/min at **45.9 ms each**.
   - Together that is 2.5 % in child processes, plus ~3.2 % in Electron main, which spawns them and parses ~1000-line `ps` output (main is 4.22 % with pollers vs 1.03 % idle).
   - With the pollers on, the pet also reacts to agent events, which raises renderer and GPU from 3.3/4.3 to 5.9/7.7.
3. **Idle renders at 15-20 fps most of the time.**
   - Stationary ambient anims (knead, groom, stare, stretch) get the 20 fps tier (`main.ts:366`). Micro twitches and spring settling get 15 fps (`main.ts:362`). Only a fully still pose drops to 6.
   - A cat at rest is in an ambient anim most of the time, so idle sits near 20 fps.
4. **The effects canvas is full-screen at dpr 2, with MSAA forced on, and it is kept forever.**
   - `new Effects3D(..., true)` (`main.ts:101`) ignores Low quality.
   - `setPixelRatio(Math.min(2, dpr))` (`effects3d.ts:197`, `:226`) means a 2940x1912 multisampled target.
   - After a burst, `frame()` only calls `renderer.clear()` (`effects3d.ts:547`). The context and its buffers stay resident: ~+100 MB renderer RSS from the first effect on, plus GPU memory.
   - Effects runs measured 17-21 % against a 12 % budget.
5. **Asleep is not "3 fps + a compositor-only Zzz".**
   - (a) `tick3d` shortens its delay for every micro in `micro.next` (`main.ts:397`), including those `dueMicros` suppresses while asleep. The loop therefore wakes and renders for timers that never fire: measured 5.05 fps, not 3.
   - (b) The `#zzz` spans run an infinite CSS animation (`overlay.css:86`), which keeps compositor frames flowing for the whole sleep.
   - A what-if run with the animation switched off (`asleep+nozzz-run1.json`, injected CSS) did **not** lower renderer or GPU CPU (3.1 / 3.6 vs 2.6-3.3). That run also drifted: the pet woke briefly.
   - So the zzz animation is a minor cost, and the asleep cost is mostly offender 1 plus the extra frames from (a) and offender 7. Fix 6 still applies, but the asleep target needs fix 1.
6. **Hidden (shy) costs 6.6-11.6 % because the pet is not actually hidden. This is a functional bug as well as a perf one.**
   - `hideShy()` teleports the pet to `workArea.width + 1.5*width` (`pet-controller.ts` `hideShy`). The state machine's `teleport` (`state-machine.ts:414`) then puts it in `fall`, and the next step clamps it back inside the display. Measured x was 1415 of 1470 in every sample, so the pet sits at the right edge, on screen.
   - The snapshot says `visible: false`, but the renderer ignores `snap.visible`: `petVisible` comes only from the rect (`main.ts` `applyPet`).
   - Measured with the pet "hidden" (`hidden-instr1.json`): the pet canvas still renders at **16 fps**, and the effects canvas at 4.4 fps with its full 2940x1912 backing and a live RAF loop (8.7 RAF/s).
   - Fix: in `applyPet`, `petVisible = snap.visible && <rect on screen>`. Skip the wall clamp while shy, or don't teleport at all and rely on `visible`. Then apply fix 5 (hide the window), so shy costs what paused does (0.4 %).
7. **The main process ticks at 4 Hz in every awake or asleep state** (`pet-controller.ts:621`, `SLOW_TICK_MS = 250`).
   - Each tick samples the cursor (every 500 ms), steps the state machine and `JSON.stringify`s the snapshot.
   - That is 0.4 % asleep and ~1 % idle: small, but it is the whole asleep budget.
8. **There is no power awareness.**
   - powerMonitor is only used for idle time, suspend and lock, plus one `isOnBatteryPower()` gate on the brain batch (`pet-controller.ts:696`).
   - Nothing reacts to `on-battery`/`on-ac`, `thermal-state-change` or `speed-limit-change`.
   - Low Power Mode is never read, although `keepwatch status --json`, which Perch already polls every 4 s, reports `power.lowPowerMode` and `power.thermal`.
9. **Memory is over budget at startup:** 432 MB RSS before any effect.
   - main ~180 MB
   - a separate 47 MB network service, for an app that only serves custom protocols
   - a 46 MB audio service that stays alive after the first sound

## 3. Recommended fixes (ranked by expected gain)

The expected gains are estimates scaled from the measured per-process numbers above. All changes are in src/ for the coder; line numbers are at HEAD `9b66cca`.

### Fix 1: Stop presenting a full-screen window every frame (biggest gain, all states)

**Option A (recommended): a pet-sized overlay window that moves with the pet.**
- Main already knows the pet rect (`petGlobalRect()`).
- Keep the full-screen window only while effects are alive. The `overlay:effects-active` message already exists for Linux (`main.ts:990`).
- Otherwise `setBounds()` the window to the pet box plus a margin for the bubble, at most ~20 Hz while walking.

**Option B (smaller): keep the full-screen window, but present only when something changed** (fixes 3 and 5). Also hide the full-screen `#fx` canvas while no effect is alive, so the compositor doesn't carry a full-screen layer:

```diff
--- a/src/renderer/overlay/main.ts
+++ b/src/renderer/overlay/main.ts
@@ effects.onAliveChange = (alive) => {
 effects.onAliveChange = (alive) => {
+  fxCanvas.style.display = alive ? '' : 'none'; // no full-screen layer in the compositor while idle
   if (init?.platform === 'linux') perch.effectsActive(alive);
```

**Expected gain:** GPU process plus WindowServer, ~4-8 points of a core in idle, asleep and walking. This is the fix that decides whether the idle budget is reachable at all.

### Fix 2: Adaptive pollers, no double spawning (-4 to -5 % at idle)

```diff
--- a/src/main/agents/poller.ts
+++ b/src/main/agents/poller.ts
@@ -31 +31,2 @@
-export const POLL_INTERVAL_MS = 5000;
+export const POLL_INTERVAL_MS = 5000; // while any agent session is working
+export const POLL_IDLE_MS = 30_000;   // no session, or all idle
@@ start(): void {
-    void this.tick();
-    this.timer = setInterval(() => void this.tick(), this.intervalMs);
-    this.timer.unref?.();
+    const loop = async () => {
+      await this.tick();
+      if (!this.timer) return;
+      const working = this.state.some((s) => s.state === 'working');
+      this.timer = setTimeout(loop, working ? this.intervalMs : this.state.length ? POLL_IDLE_MS / 2 : POLL_IDLE_MS);
+      this.timer.unref?.();
+    };
+    this.timer = setTimeout(loop, 0);
```

Follow-ups for this change:
- `stop()` must use `clearTimeout`.
- `maxDtMs` becomes `POLL_IDLE_MS * 3`.
- Narrow the poll to `ps -axo pid=,ppid=,pcpu=,comm=` (no `args`). Fetch `args` only for pids whose `comm` matches the agent list. Most of the 59.5 ms goes to formatting and parsing ~1000 full command lines.

```diff
--- a/src/main/watch/index.ts
+++ b/src/main/watch/index.ts
@@ -73 +73,3 @@
-export const PRIVACY_POLL_MS = 4000;
+export const PRIVACY_POLL_MS = 4000;        // while mic/camera in use, or changed in the last 2 min
+export const PRIVACY_POLL_QUIET_MS = 12_000; // nothing in use, nothing changed for 2 min
+export const PRIVACY_POLL_AWAY_MS = 30_000;  // system idle > 5 min
```

- Replace the `setInterval` at `watch/index.ts:187` with a `setTimeout` loop that chooses its interval from `this.edges.mic || this.edges.camera`, the time of the last edge, and `idleSeconds()`.
- Keep the 4 s interval whenever anything is in use, so the shy hide and return stay fast. The worst-case camera-on latency becomes 12 s, and only after 2 quiet minutes.
- On macOS, when Keepwatch is present, the agents poller can read the `agents` block of the same `keepwatch status --json`, so one spawn serves both pollers.

**Expected gain:**
- Spawns drop from 29/min to ~7/min, so child CPU drops from 2.5 % to ~0.6 %.
- Main's spawn and parse overhead drops from ~3.2 % to ~0.8 %.
- In total, about 4.3 % of a core saved at idle, or about 5 % with the `args` narrowing.

### Fix 3: Lower idle frame-rate tiers (idle ~-4 %)

```diff
--- a/src/renderer/overlay/main.ts
+++ b/src/renderer/overlay/main.ts
@@ -362 +362 @@
-  if (!busy && (now < microBusyUntil || !(pet3d?.settled ?? true))) return 15;
+  if (!busy && (now < microBusyUntil || !(pet3d?.settled ?? true))) return 12;
@@ -366 +366 @@
-    if (stationaryAnim) return 20;
+    if (stationaryAnim) return low ? 8 : 12; // knead/groom/stare read fine at 12
@@ -369 +369 @@
-  return m === 'sleep' ? 3 : 6;
+  return m === 'sleep' ? 2 : 5;
```

**Expected gain:** idle falls from ~20 to ~10 fps on average, and renderer plus GPU from ~7.6 % to ~4 % before fix 1. Combined with fix 1, idle reaches the budget.

### Fix 4: Effects canvas honours quality, caps dpr, and is released after the burst (effects -6 to -9 %, renderer ~-100 MB)

```diff
--- a/src/renderer/overlay/main.ts
+++ b/src/renderer/overlay/main.ts
@@ -101 +101 @@
-const effects = new Effects3D(fxCanvas, stickersEl, () => (is3d ? pet3d?.makeCopy() ?? null : spriteMiniRig(sprite)), true);
+const effects = new Effects3D(fxCanvas, stickersEl, () => (is3d ? pet3d?.makeCopy() ?? null : spriteMiniRig(sprite)), false);
--- a/src/renderer/overlay/effects3d.ts
+++ b/src/renderer/overlay/effects3d.ts
@@ -197 +197 @@
-    r.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
+    r.setPixelRatio(Math.min(1.25, window.devicePixelRatio || 1)); // full-screen particles: 1-1.25x is plenty
@@ -226 +226 @@
-    this.renderer?.setPixelRatio(Math.min(2, window.devicePixelRatio || 1)); // display scale can change (review L18)
+    this.renderer?.setPixelRatio(Math.min(1.25, window.devicePixelRatio || 1)); // display scale can change (review L18)
@@ -547 +547,3 @@
-      this.renderer?.clear();
+      this.renderer?.clear();
+      // drop the full-screen GL context 10 s after the last effect; ensureRenderer() recreates it on demand
+      this.releaseTimer = window.setTimeout(() => this.releaseRenderer(), 10_000);
```

`releaseRenderer()` needs to do the following:
- Dispose the instanced meshes.
- Call `renderer.dispose(); renderer.forceContextLoss()`.
- Swap `this.canvas` for a fresh `<canvas id="fx">`, because a lost context can't be recreated on the same element.
- Set `renderer = null`.
- `wake()` clears `releaseTimer`.

Turning MSAA off and capping dpr at 1.25 (a 1838x1195 target) cuts per-frame fill about 10x.

**Expected gain:** effects drop from ~19 % to ~10-12 % (PASS), and the renderer loses ~100 MB RSS once the context is released.

### Fix 5: Hidden and paused cost nothing because the window is hidden (hidden -6.5 %, paused -0.3 %)

```diff
--- a/src/main/overlay-manager.ts
+++ b/src/main/overlay-manager.ts
@@ broadcastPet(pet: PetSnapshot): void {
-    for (const o of this.overlays.values()) if (o.ready && !o.win.isDestroyed()) o.win.webContents.send('overlay:pet', pet);
+    const show = pet.visible && !pet.paused;
+    for (const o of this.overlays.values()) {
+      if (!o.ready || o.win.isDestroyed()) continue;
+      o.win.webContents.send('overlay:pet', pet);
+      if (show && !o.win.isVisible()) o.win.showInactive();
+      else if (!show && o.win.isVisible()) o.win.hide(); // not composited at all; document.hidden stops the loop (main.ts:344)
+    }
```

- Don't hide while a chat or bubble is open on that display.
- In main, slow `tickInner` to 1 Hz while paused (`pet-controller.ts:621`: `env.paused ? 1000 : ...`).

### Fix 6: Asleep runs at a true 3 fps, with no infinite CSS animation and a 1 Hz main tick (asleep from 8.3 % to under 1 %, together with fix 1)

```diff
--- a/src/renderer/overlay/main.ts
+++ b/src/renderer/overlay/main.ts
@@ -397 +397,7 @@
-  for (const id in micro.next) delay = Math.min(delay, Math.max(16, micro.next[id] - after));
+  // wake early only for micros that can fire now (asleep: sleepOk only); suppressed ones are rescheduled
+  const asleepNow = pet?.mode === 'sleep';
+  for (const d of getSpecies(species())?.micro ?? DEFAULT_MICROS) {
+    if (asleepNow && !d.sleepOk) continue;
+    const due = micro.next[d.id];
+    if (due !== undefined) delay = Math.min(delay, Math.max(16, due - after));
+  }
--- a/src/renderer/overlay/overlay.css
+++ b/src/renderer/overlay/overlay.css
@@ -86 +86 @@
-  animation: zzz 3.6s ease-out infinite;
+  animation: zzz 3.6s ease-out 3; /* three drifts, then still; restarted by frame3d every ~30 s while asleep */
```

- Better still: drive the three spans from the 3 fps sleep tick by setting transform and opacity in `frame3d` while `pet.mode === 'sleep'`. That adds no frames.
- `pet-controller.ts:621`: use `this.state.mode === 'sleep' ? 1000 : SLOW_TICK_MS`.

### Fix 7: Power awareness

In `src/main/index.ts`, next to `powerMonitor.on('suspend', ...)` (`:447`):

```ts
const applyPower = () => controller?.setPowerSaving({
  onBattery: powerMonitor.isOnBatteryPower(),
  thermal: powerMonitor.getCurrentThermalState(),        // 'nominal' | 'fair' | 'serious' | 'critical'
  lowPowerMode: watch.snapshot().lowPowerMode ?? false,  // keepwatch status power.lowPowerMode (already polled)
});
for (const ev of ['on-battery', 'on-ac', 'thermal-state-change', 'speed-limit-change'] as const) powerMonitor.on(ev as 'on-ac', applyPower);
applyPower();
```

Add `powerSaving: 'off' | 'battery' | 'low'` to RuntimeConfig, with these levels:
- **battery:** `targetFps` capped at 20 for motion and 8 for ambient, quality treated as `low` (no MSAA, no shadow), the effects particle cap halved, and poller intervals doubled.
- **low** (Low Power Mode, or thermal `serious`/`critical`): 12 fps for motion, 5 for ambient and 1 asleep. No unprompted set-pieces or effects. The agents poller runs every 60 s and the privacy poll every 12 s.

Electron 45 has no Low Power Mode API (checked against `electron.d.ts`). Keepwatch already returns `power.lowPowerMode`, so this costs no extra spawn.

### Fix 8: Memory

- Release the effects context (fix 4).
- Close the sfx `AudioContext` 30 s after the last clip (`src/renderer/voice/sfx.ts`). That ends the 46 MB audio utility process; recreate the context on the next sound.
- Try `app.commandLine.appendSwitch('enable-features', 'NetworkServiceInProcess2')` to fold the 47 MB network service into main. Measure before shipping.
- Take a heap snapshot of main (~180 MB RSS).
- `run.sh soak` records, every minute for 30 min: main heap, renderer heap after GC, live GL objects, DOM nodes and listeners.

### Fix 9: Bundle (288 MB app)

What's in the bundle:

| Part | Size | Notes |
|---|---|---|
| Electron Framework binary | 198 MB | |
| Framework Resources | 34 MB | 8.7 MB of it is 220 `.lproj` locale folders |
| libvk_swiftshader | 16 MB | software GL fallback; keep |
| app.asar | 28 MB | 26.9 MB of it is `ort-wasm-simd-threaded.asyncify.wasm` |

Changes:
- **Safe:** add `electronLanguages: [en]` to `electron-builder.yml`, saving ~8.5 MB.
- **Worth doing:** download the ORT wasm on first voice use, as is already done for the Whisper model. That takes 27 MB off the download.
  - The 14 MB non-asyncify build is *not* a drop-in replacement, because STT uses WebGPU when it's available.
- Nothing else is large: three.js plus the app is 0.9 MB, transformers.js 0.6 MB.

### Startup

- **Already lazy:** STT/ORT (`transformers.web-*.js` and the wasm) sits behind `import()` (`stt.ts:126`) and only loads on first listen. Brain detection runs as `void theBrain.rescan()` and doesn't block the overlay.
- **Startup spawn:** the watch resolves Keepwatch with a login shell (`$SHELL -lc 'command -v keepwatch'`, 19 ms CPU, once per launch). Probing `KEEPWATCH_DIRS` first would avoid that spawn.
- **Not yet measured:** first-frame timings. The `startup` stage (cold and warm launch to first pet frame, main event-loop blocking in the first 5 s, spawns in the first 10 s) was cut by the restarts.

### Hit-testing and input

- From the code: mousemove goes through `updateHover` to `overPet`, which checks the rect first. Only inside the pet rect does `hitPixel` re-render and call `readPixels` (a GPU sync), cached per frame and per 12 px. Outside the pet the cost is a few comparisons per event.
- `driver.mjs input` measures this. It sweeps synthetic mouse moves across the overlay, through the pet, at 60 Hz for 10 s, and compares against a control with the same 60 Hz main timer sending nothing.
- Caveat: this synthetic input bypasses the OS path that forwards mouse events (`setIgnoreMouseEvents(true, {forward: true})`).

## 4. Perf budget (automated)

`scripts/perf/budget.json` holds the budget and `scripts/perf/budget-check.sh` enforces it.
- It launches the built `out/` in each listed state: by default asleep, idle, paused, hidden and pollers, 30 s each, with its own `/tmp` profile.
- It exits 1 when total CPU (app processes plus measured child-process CPU), energy impact or total RSS is over budget, or when the state drifted.

```
npm run build && scripts/perf/budget-check.sh
STATES="asleep idle" SECS=20 SLACK=1.2 scripts/perf/budget-check.sh   # noisier machines
```

| Budget item | Limit |
|---|---|
| Asleep | <= 0.3 % CPU, energy < 1 |
| Idle, DND, smart replies, pollers, as shipped | <= 1.5 %, energy < 1 |
| Walking | <= 4 % |
| Chat bubble | <= 4 % |
| Effects burst | <= 12 % |
| Paused, hidden | <= 0.1 % |
| Total RSS | <= 300 MB |
| Startup | cold <= 1.5 s, warm <= 0.8 s |
| Effects frames | p95 <= 16.7 ms, no long task > 50 ms |

Unit-testable rules that need no app launch:
- `targetFps()` returns 0 when hidden or paused, <= 3 asleep, and <= 12 for a stationary ambient anim.
- The `tick3d` delay is >= 300 ms asleep unless a `sleepOk` micro is due.
- The agents poller interval is >= 30 s when no session is working.
- The privacy interval is >= 12 s after 2 quiet minutes.
- The Effects3D renderer is null 15 s after the last effect.

## Gaps

Fill these with `scripts/perf/run.sh states instr whatif input startup soak`, which resumes and skips runs it already has:
- 3 runs per state.
- `instr` for every state: RAF and timer rates, per-canvas fps, frame-time p95 during effects, long tasks and GL object counts.
- `whatif`: rerun asleep with the zzz animation off. The one run was inconclusive because the pet woke.
- `startup`, `input` and the 30 min `soak`.
