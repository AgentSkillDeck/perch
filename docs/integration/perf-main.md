# Integration notes: main-process perf (branch `feat/perf-main`)

Perf REPORT items #2 (adaptive pollers), #7 (power awareness) and #8 (memory). Everything here is main-process or
`src/renderer/voice/*`, except the `powerProfile` field, which the overlay still has to apply (section 2).

## 1. What changed

| Item | Files |
|---|---|
| #2 agents poller: 5 s while a session works (or just started / just showed CPU), else 30 s; `ps -axo pid=,ppid=,pcpu=,comm=` (no args), argv only for new agent candidates via `ps -o pid=,args= -p`, cached per pid | `src/main/agents/poller.ts`, `src/shared/agents.ts` |
| #2 privacy poll: 4 s while mic/camera in use, pending, or changed in the last 2 min; 12 s quiet; 30 s away (idle >= 5 min) | `src/main/watch/index.ts` |
| #2 one shared `keepwatch status --json` (TTL 3 s, coalesced, failures cached). The agents poller peeks at it and skips `ps` on idle ticks while it lists no agents (re-checks every 4th tick) | `src/main/watch/status-cache.ts`, `keepwatch-cli.ts`, `index.ts` |
| #7 `PowerWatcher` (on-battery, on-ac, thermal-state-change, speed-limit-change + Low Power Mode from the shared keepwatch status) → `RuntimeConfig.powerProfile`, poll multipliers | `src/main/power.ts`, `src/shared/power.ts`, `src/shared/ipc.ts`, `pet-controller.ts` (`config()`, `setPowerProfile`), `index.ts` |
| #8 the shared AudioContext closes 30 s after the last sound, never under a playing clip | `src/renderer/voice/sfx.ts`, `clips.ts` |
| #8 macOS: network and audio services in-process (`NetworkServiceInProcess2`, `-AudioServiceOutOfProcess`); `PERCH_SPLIT_SERVICES=1` opts out | top of `src/main/index.ts` |

## 2. How the overlay should apply `powerProfile`

`RuntimeConfig.powerProfile?: 'normal' | 'battery' | 'low'` (undefined = normal). Main sends it with the normal
`overlay:config` push, only when it changes. Helpers live in `src/shared/power.ts`:

| Profile | When | fps cap | Quality | Main poll intervals |
|---|---|---|---|---|
| `normal` | on AC, nominal | none | user setting | x1 |
| `battery` | on battery | 20 | treat as `low` | x2 |
| `low` | Low Power Mode, thermal `serious`/`critical`, or CPU speed limit < 50 % | 12 | treat as `low` | x3 |

Suggested renderer changes (`src/renderer/overlay/main.ts`), left for the overlay agent:

```ts
import { capFps, effectiveQuality } from '../../shared/power.js';

// targetFps(): cap every non-zero tier; 0 (hidden / paused) stays 0, the asleep/rest tiers are already below 12
function targetFps(now: number): number {
  ...
  return capFps(tierFps, config?.powerProfile);
}
const low = effectiveQuality(config?.settings.quality ?? 'high', config?.powerProfile) === 'low';

// applyConfig(): compare and build with the EFFECTIVE quality, never write it back to settings
const quality = effectiveQuality(cfg.settings.quality, cfg.powerProfile);
const qualityChanged = prevEffectiveQuality !== undefined && prevEffectiveQuality !== quality;
pet3d = new Pet3D(pet3dCanvas, quality);
// Effects3D: pass antialias = quality !== 'low' (REPORT fix 4), and halve the particle cap when powerProfile !== 'normal'
```

Notes:
- A profile flip that changes the effective quality rebuilds `Pet3D` (new canvas, new context), as a quality change
  does today. That happens on plug/unplug only, which is rare enough.
- `low` also implies "no unprompted set-pieces or effects" in the REPORT. That belongs in pet-controller
  (behaviour budget), not in the renderer; not done here.
- Low Power Mode is only known on macOS with Keepwatch installed. Without it the profile falls back to the
  battery/thermal signals.

## 3. `electronLanguages` (for the integrator; `electron-builder.yml` is owned by the auto-update agent)

Saves about 8.5 MB (220 `.lproj` folders in the Electron framework). Perch's UI is English only.

```diff
--- a/electron-builder.yml
+++ b/electron-builder.yml
@@
 asar: true
 npmRebuild: false
+# Only the English Chromium locale pak / .lproj (perf REPORT fix 9: ~8.5 MB). Perch's UI is English only.
+electronLanguages:
+  - en
```

Checked against app-builder-lib (`ElectronFramework.js`, `removeUnusedLanguagesIfNeeded`): a bare `en` keeps
`en.lproj` on macOS and `en-US.pak` / `en-GB.pak` on Windows and Linux (prefix match), so it is safe everywhere.

## 4. Measurements (MacBook Air M3, on battery, Low Power Mode ON, as the user runs it)

Harness: a copy of `scripts/perf/driver.mjs` with its user-data dirs moved to `/tmp/perch-perfmain/` (the shared
`/tmp/perch-perf/ud-*` prefix is `pkill`ed by other agents' runs, which killed one of these runs). Raw JSON in
`/tmp/perch-perfmain/runs-*`. The "pollers" state = idle pet with the agents poller and privacy watch on. A Claude Code
session was working on this Mac during every run, so the agents poller sat at its working interval.

### Spawns per minute (pollers state, measured)

| Build | ps | keepwatch status | Total |
|---|---|---|---|
| before (`2d2d414`) | 13 (with args) | 17 | **30** |
| after #2 (multiplier 1) | 13.5 (no args; argv fetched once, then cached) | 5.5 | **19** |
| after #7 (this Mac resolves to `low`: x3) | 4.5 | 2.5 | **7** |

### Cost per spawn (bash `time`, n=30, 713 processes)

| Command | CPU per spawn |
|---|---|
| `ps -axo pid,ppid,pcpu,comm,args` (old) | 53.7 ms |
| `ps -axo pid=,ppid=,pcpu=,comm=` (new) | 37.3 ms |
| `ps -o pid=,args= -p <pids>` (new, only for unseen candidates) | 2.0 ms |
| `keepwatch status --json` | 49.1 ms |

Main-thread parse + classify per tick: 0.81 ms (old, 127 KB) vs 0.57 ms (new, 73 KB).

Child-process CPU, % of one core: before 2.56 %; after #2 1.29 %; after #7 0.40 %.

### Simulated (unit tests with fake timers, `tests/perf-pollers.test.ts`), normal profile

| Situation | Before | After |
|---|---|---|
| No agents, nothing in use | 27/min | 5.5/min (keepwatch 5, ps 0.5) |
| Agents running, all quiet | 27/min | 7/min (keepwatch 5, ps 2) |
| An agent working | 27/min | 17/min (keepwatch 5, ps 12) |
| Mic or camera in use | 27/min | 17-27/min (keepwatch back at 15, ps 2-12) |
| User away | 27/min | 2.5-4/min (keepwatch 2, ps 0.5-2) |

App-process CPU in the awake pollers runs is too noisy to isolate the poller (before 5.2 / 8.6 %, after #2
13.5 / 9.4 %, after #7 11.7 / 8.9 %; the pet's own activity varies run to run). The paused-pet table below is the
clean comparison.

### Pollers CPU with the pet paused (renderer and GPU idle, so main reflects spawning and parsing)

60 s per run, two runs per build. App-process CPU, % of one core; child-process CPU is extra (see above).

| Build | Spawns/min | main (run 1 / run 2) | Total app (run 1 / run 2) |
|---|---|---|---|
| before | 31 / 30 | 0.48 / 1.63 | 0.60 / 3.00 |
| after #2 | 19 / 19 | 0.68 / 0.40 | 1.12 / 0.47 |
| after #7 (`low`) | 6 / 6 | 1.05 / 0.35 | 2.31 / 0.44 |

The quiet runs (0.48 -> 0.40 -> 0.35 main) show the trend. One run per build is disturbed by other load on the Mac
(renderer and GPU wake in those runs), which is the noise floor here. Two idle runs of near-identical builds
differed by 12.5 vs 4.4 %, so app-CPU deltas under a few points are not meaningful on this machine.
Adding child CPU (spawns x cost per spawn): before about 3.0 % of a core in total, after #7 about 0.8 %.

### Memory (idle state, total tree RSS)

| Build | main | renderer | GPU | network | audio | Total |
|---|---|---|---|---|---|---|
| split services (after #7) | 190 | 150 | 104 | 47 | 46 | **537 MB** |
| in-process services (#8) | 183 | 126 | 93 | - | - | **402 MB** |

- Closing the AudioContext 30 s after the last sound works (`[perch sound] audio context closed after 30 s idle`),
  but on its own it does NOT end the 46 MB audio utility process: it stayed alive for 3+ minutes after the close,
  with and without `--audio-service-quit-timeout-ms=5000`. Running the audio service in-process removes it.
- `NetworkServiceInProcess2` via `app.commandLine.appendSwitch` takes effect (no network utility process) and
  `perch-pet://`, `perch-sound://` and main-process `net.fetch` keep working. Main RSS does not visibly grow.
- Verified with in-process audio: a clip plays again after the idle close (new context, cached buffer), and mic
  capture (`getUserMedia` + `MediaStreamSource`, with `--use-fake-device-for-media-stream`) delivers the same
  non-silent frames as the split build. So push-to-talk keeps working.
- **Feature switches clobber each other.** `app.commandLine.appendSwitch('enable-features' | 'disable-features', …)`:
  the last call wins. If any other change adds features, merge them into ONE comma-separated value per switch.
- Risk of in-process services: a crash in the network or audio service now takes main down with it instead of
  being restarted. Both are macOS-only here; Windows and Linux were not measured and keep the default.
