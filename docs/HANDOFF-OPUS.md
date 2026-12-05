# Handoff to the next coding agent

Written at commit `3703374`. The tree was clean apart from the perf agent's files under `perf/` and `scripts/perf/` (theirs; do not commit or edit them).

## Rules that still apply

- Commit locally after each item. **Never fetch, pull, rebase or push.** The coordinator redates commits to the evening and pushes, so local hashes change after a push; work from `git log`, not from remembered ids.
- **Never change OS settings**: no `osascript`, `defaults write`, DND, volume or dark-mode toggles. Theme testing goes through `PERCH_THEME=light|dark` only.
- Do not edit `assets/brand` (except the list in its `build.js`) or `resources/sounds`. Never modify Keepwatch (`/Users/laxmankhatri/Project/Keepwatch` is read-only reference). Never touch the careeros repo.
- Screenshots of the real app must be over your own neutral window, never the user's content.
- One logical commit per item, with regression tests where feasible. Report commits, skipped items with reasons, and test counts.

## Done in this session

| Commit | What |
|---|---|
| `d68289f` | Walking fix and smooth cat tail (details below) |
| `3703374` | Sounds on by default, volume control, cat meows on tap, every clip mapped |

Earlier in the same session, already pushed by the coordinator: review fixes (M/L/N items), gallery rendering fixes, Windows CI test fixes, the Settings window redesign (`96e0754`), release config (`9b66cca`).

### Walking fix (`d68289f`)

Measured in the real overlay: 29 snapshots/s, 1.5 px per snapshot, 30 fps, anim `walk`, gait advancing every frame, yet the cat's leg rotations were exactly 0 once it had sat. None of the four suspected causes (aliasing, render tier, wrong anim, CSS transition) was the cause. The cause was pose-weight handling in the rigs; see "Gotchas".

Not done, and reported by the user since: **the top of the pet is cut off while it jumps** (first item of the queue). Also seen while measuring: hop gaits are slow-motion, because the phase is distance-driven and a frog stride is 1.3 × height (about 2.8 s per hop at walk speed). Shortening `STRIDE_FRACTION` for frog, bunny and dragon in `src/shared/gait.ts` would help; I did not change it.

### Sounds (`3703374`)

Verified over CDP in the real app: a tap loads and plays a clip for all nine species (cat `meow2`, dog `bark3`, duck `quack1`, frog `croak3`, dragon `squeak_roar1`, penguin `squawk2`, slime `bloop`, bunny `snuffle1`, hamster `squeak1`), on a fresh profile for the cat and on migrated v5 `sounds: false` profiles for the rest.

Not verified by eye, so check these when you next run the app:
- the Volume slider row in Settings ▸ Sounds (no screenshot taken; `docs/screenshots/app/settings-sounds-*.png` are stale);
- the tray `Sounds ▸ Volume` submenu;
- the one-time "shh, quiet hours 🤫 (sounds are muted until 08:00)" bubble (unit-tested text only);
- petting loops (cat purr, bunny tooth purr) starting and stopping.

One tap sometimes logs two or three `play` lines (tap sound, then the trick's or reaction's own sound). I did not chase whether that is ever an unwanted double.

## Queue, in order

### 1. Pet-sized window that follows the pet (perf fix #1), plus the jump-clipping fix

Both change the same geometry, so do them together.

- **Root cause:** vertical motion (jump arcs, hops, flips) is applied to the 3D root inside a fixed pet-sized canvas, so the apex leaves the camera frame. Confirmed for the frog hop: `/tmp/perch-gait/zoom-frog-tall.png` shows the head cut by a straight line.
- **Fix:** split the pose into an in-place part (squash, rotation, limbs) rendered in the canvas, and a world offset (the jump arc's y and x) applied to the canvas/window position via the `petWrap` transform (or the window position once the window follows the pet). Camera framing then stays constant.
- **Rotations:** backflips and spins need the canvas bounds to fit the rotated bounding box. Compute per anim from `fit.ts` with a margin, or use a square canvas sized to the bounding sphere.
- **Hit-testing and the bubble anchor** must follow the offset.
- **Test:** for every rig and every anim, the posed bounding box projected into the canvas stays inside it, sampled over the anim's duration.
- **Proof:** a real-app strip of a frog leap, bunny binky, cat backflip and dog hop with nothing clipped.

Existing related code: `src/renderer/overlay/pets/fit.ts` (`fitHeightFor`, `wideStepFor`, `VISIBLE_TOP`) and `Pet3D.fitWidth` / `wideK` in `pet3d.ts`, which already widens the canvas for lying poses. There is no height equivalent.

### 2. The remaining perf fixes (#2 to #8)

From `perf/REPORT.md`. Done when `scripts/perf/budget-check.sh` passes.

### 3. Menu UI: popover, Den and native menu. MUST-HAVE for beta.1

The user says this is a must-have for the first release. It must also meet the perf budget: the popover is pre-created hidden and nothing polls while it is closed.

Use the `ui:deck-design` skill and the palette in `assets/brand/README.md` (apricot `#FF9446`, rose on dark `#FF8FA6`). Study, read-only: `Keepwatch/Sources/Keepwatch/MenuView.swift`, `Theme.swift` (Panel, SectionHeader, MenuHeading with Eyebrow + ⓘ info toggle, SwitchRow, IconBadge, StatusOrb), `KeepwatchCore/MenuSection.swift`, `DashboardView.swift`, and its screenshots.

**Popover (left-click on mac/win).** A frameless, transparent, rounded BrowserWindow, 340 px wide (about 340×480), 16 px padding, 14 px section spacing, a divider between sections. Anchored under the tray icon on mac, above it on Windows (`tray.getBounds()`, clamped to the display workArea). Vibrancy/acrylic where available (mac `vibrancy: 'menu'`, win `backgroundMaterial: 'acrylic'`) with a solid fallback; follows light/dark. Closes on blur and Esc. Pre-create it hidden so it opens fast. Renders at 2x and never clips at the screen edge. Same security posture as the other windows: contextIsolation, sandbox, narrow preload API, CSP, navigation guards, sender checks, IPC allow-lists.

1. **StatusHeader:** a round orb on the left with the pet's portrait inside a ring showing mood or energy (like StatusOrb's progress ring). Title: name and state ("Mochi is napping 💤", "Mochi is watching Claude Code 👀"). Subtitle: a short caption. On the right a small chip such as "🔊 60%" or "🤫 until 08:00".
2. **Sections, user-configurable like Keepwatch's `MenuSection`** (the user picks which show; order fixed; empty allowed). Each has a small-caps eyebrow title and an ⓘ toggle with one line of help:
   - **Play** (default on): icon buttons 🎤 Talk, 🍖 Feed (favourite treat; long-press for a food picker), ✨ Trick (random; chevron for a picker), 🫧 Breathe, 🎉 Party, 📍 Bring here.
   - **Pet** (default on): round avatar switcher (current one ringed, name on hover) plus colour chips.
   - **Sound & quiet** (default on): switch rows for Sounds (inline volume slider) and Shy in meetings; Quiet chips 30m / 1h / until tomorrow / off.
   - **Smart replies** (default off): provider name and an on/off switch row.
   - **Coding agents** (default on): live sessions like Keepwatch's MenuAgents ("No agents running." when empty, up to 4 rows such as "Claude Code · working · ~/Project/x", then "and N more").
   - **Privacy** (default off): mic/camera state and the watch-alerts switch, in Keepwatch's compact PrivacySwitches style.
3. **Footer row** (borderless buttons, callout font): left, **"Den"** with a house icon, shortcut Cmd/Ctrl+, , opens the main window; then a 🌐 button opening https://agentskilldeck.github.io/perch/; ⏻ **Quit** on the right. A Pause control was in the first version of the spec; keep it reachable.
4. The update banner from the auto-update item lives at the top of the popover.

**The Den window** replaces and absorbs the Settings window.
- Same sidebar layout as today, plus a new first pane **"Home"**: a large live 3D pet, need bars (energy, affection, curiosity; soft, no guilt), today's stats (taps, treats, tricks, agent time watched, breaths taken), recent lines the pet said, quick actions.
- Then the existing panes, plus a **"Menu bar"** pane to pick the popover sections.
- Window title "Perch". While the Den is open on macOS show the Dock icon (`app.dock.show()`, activation policy regular) and hide it again on close, as Keepwatch does.
- Launching Perch again while it runs (second-instance) opens the Den. So do macOS `activate` / dock click and a Windows/Linux tray double-click.
- Tray "Settings…" deep links open the Den on the right pane.
- Move Size, Speed, Quality, Behaviour, Watch, Brain, Voice, Tap does, Stress relief, Import pet and Open pets folder out of the tray and into the Den (panes exist already).

**Native menu (right-click, and always on Linux, where AppIndicator has no click events):**

```
Open Den  (⌘,)
───
Talk · Feed ▸ · Trick ▸
───
Pet ▸ · Sounds ✓ · Quiet ▸
───
Agents ▸ (only when running)
───
Pause · Check for updates… · Quit
```

- Icons: 16 px and 32 px (@2x) monochrome template PNGs per item, generated at build time (brand build script or SVG rendered to PNG), `nativeImage` with `setTemplateImage(true)` on macOS; coloured or white variants by theme on Windows/Linux. Pet items use the round portrait thumbnails at 16 px.
- Remove the disabled "Add another pet — later" item.
- Hide "Launch at login" when `!app.isPackaged` instead of showing it disabled; keep it in the Den (About or General).

**Verify:** capture the popover (all sections on, and the defaults) and the Den Home pane, each in light and dark with `PERCH_THEME`, at the top-right position; view them next to a Keepwatch screenshot if its repo has one. Capture the native menu if possible, otherwise describe it. Update `docs/screenshots/app/`, `docs/GALLERY.md`, and README wording from "Settings" to "Den" where it means the window.

### 4. Auto-update from GitHub (must be in v0.1.0-beta.1)

Use `electron-updater` with the GitHub provider (`AgentSkillDeck/perch`, public). Mirror the UX and copy of Keepwatch's updater (read-only): `Keepwatch/Sources/KeepwatchCore/UpdateCheck.swift` and `UpdateInstaller.swift`.

1. **Config.** `electron-builder.yml` needs a `publish` entry so `app-update.yml` is generated: `{ provider: github, owner: AgentSkillDeck, repo: perch, releaseType: draft }` (it is `publish: null` today). Keep building with `--publish never`; our scripts upload the assets.
   - `.github/workflows/release.yml`: Windows uploads `latest.yml` plus `*.exe.blockmap`; Linux uploads `latest-linux.yml` (and `latest-linux-arm64.yml` if built) plus the AppImage blockmaps.
   - `scripts/release/mac.sh`: upload `latest-mac.yml` plus the zip and its blockmap. The mac updater needs the zip, and the yml sha512 must match the stapled zip, so generate or regenerate the yml AFTER stapling.
   - Update `publish.sh`'s expected-asset list and `docs/RELEASING.md`.
2. **Platforms.** macOS: Squirrel.Mac needs a signed app with the same Team ID; in dev or unsigned builds disable the updater with a clear log line. Windows: NSIS auto-update works unsigned. Linux: the AppImage auto-updates; for .deb and any non-AppImage Linux only notify, with a "Download" button that opens the release page.
3. **Channels.** Setting `updateChannel: 'stable' | 'beta'`, default beta while only betas exist. `allowPrerelease` follows it. `allowDowngrade: false`.
4. **Behaviour.**
   - Check 30 s after launch, then every 6 h on a timer with jitter. Skip on battery below 20%, in Low Power Mode, or during DND/shy.
   - "Automatically download updates" setting, default on. Install on quit by default.
   - When downloaded: the popover shows a Keepwatch-style banner "Perch 0.1.1 is ready. [Restart now] [Later]" with release notes from the GitHub release body (sanitized plain text, first lines, plus a "What's new" link); the pet shows one gentle bubble, once: "psst, I learned new tricks. restart me later? ✨".
   - Optional system notification, off by default.
   - About pane: current version, a "Check for updates" button with status (checking, up to date, downloading %, ready, error with message), the toggles, the channel picker.
   - Tray native menu: "Check for updates…" near Quit.
5. **Security and privacy.** Only contact `github.com` and `objects.githubusercontent.com`. sha512 from the yml is verified by electron-updater; never execute anything except through its install path. Add those hosts to the README "what Perch connects to" section and say checks can be turned off: add `autoCheckUpdates`, default on. CSP and URL allow-lists permit this in the main process only, not the renderers.
6. **Tests.** The settings migration, channel → `allowPrerelease`, the skip conditions (battery/DND), release-note sanitizing, expected asset names in `publish.sh`.
7. **Local verification without a real release.** Point the updater at a local fake server (`dev-app-update.yml` + `forceDevUpdateConfig`, generic provider on a temp dir holding a higher-version `latest-mac.yml` and an unsigned zip) and confirm check, download and "ready" up to the install step. Skip the mac install (needs a signed build). Document the real end-to-end test for when v0.1.0-beta.1 and beta.2 exist.

Settings are at version 6 now; the popover section choices and the updater settings each need a migration step, so this lands on version 7 or 8 (`updateChannel`, `autoCheckUpdates`, auto-download, notification toggle).

### 5. Licence bits

`LICENSE` (GPL-3.0-or-later since 0.1.6; Apache-2.0 before) and `NOTICE` are already at the repo root.
- `"license": "GPL-3.0-or-later"` in `package.json`.
- A short "License" section at the end of `README.md`: "GPL-3.0-or-later. Sound credits in resources/sounds/CREDITS.md."
- electron-builder `copyright`: "Copyright © 2026 agentskilldeck contributors", if not already set.

### 6. Stop for the release

Everything above ships in v0.1.0-beta.1. After item 5, stop and report so the coordinator can cut the release.

## Where the code lives

| Area | Path |
|---|---|
| Main entry, lifecycle, env hooks | `src/main/index.ts` |
| Pet controller (ticks, gestures, reactions, sounds, agent and watch reactions, feeding, chat) | `src/main/pet-controller.ts` |
| State machine (modes, tricks, `animationFor`, `isTravelling`) | `src/shared/state-machine.ts` |
| Overlay windows | `src/main/overlay-manager.ts` |
| Overlay renderer (snapshots, render tiers, gestures, sounds, chat UI) | `src/renderer/overlay/main.ts` |
| 3D host (camera fit, canvas widening, hit test) | `src/renderer/overlay/pet3d.ts`, `pets/fit.ts` |
| Rigs | `src/renderer/overlay/pets/{cat,dog,duck,frog,dragon,penguin,slime,bunny,hamster}.ts`, helpers in `pets/rig-utils.ts` |
| Gait | `src/shared/gait.ts` |
| Sound tables | `src/shared/sound-map.ts`; players in `src/renderer/voice/{clips,sfx}.ts`; clips in `resources/sounds/manifest.json` |
| Tray | `src/main/tray.ts` |
| Settings schema and migrations | `src/shared/settings.ts`, store in `src/main/settings-store.ts` |
| Settings window and panes | `src/main/settings-window.ts`, `src/shared/settings-panes.ts`, `src/renderer/settings/{index.html,settings.css,main.ts}` |
| IPC, sender checks, navigation guards | `src/main/ipc.ts`, `src/main/web-security.ts`, `src/shared/ipc.ts` |
| Brain (AI CLI providers) | `src/main/brain/`, `src/shared/brain-*.ts` |
| Privacy watch (mic/camera, shy in meetings) | `src/main/watch/`, `src/shared/watch/` |
| Coding agents | `src/shared/agents.ts` and the poller under `src/main/` |
| Species data | `design/species/*.json` → `src/shared/species/generated.ts` |
| Packs and portraits | `src/main/packs.ts`, `scripts/copy-portraits.ts` |
| Release | `electron-builder.yml`, `.github/workflows/release.yml`, `scripts/release/`, `docs/RELEASING.md` |
| Capture harness | `scripts/capture/` |

## Gotchas

- **Pose weights must blend, never replace.** Rigs ease weights like `sitK`, `sleepK`, `loafK` with `approach()`. `if (sitK > 0) rx = 0.35 * sitK` replaces whatever the gait computed and, because the weight only got asymptotically close to 0, it did so for ever after the first sit. `approach()` now lands on its target within 1e-4, and cat, dog, dragon, frog and duck use `rx = lerp(rx, pose, weight)`. Write every new pose that way. `tests/gait-fix.test.ts` runs sit → sleep → walk on the cat and dog rigs.
- **Gait is distance-driven.** `applyPet` advances the target phase from snapshot dx; `frame3d` draws `stepGaitShown` (at most a quarter cycle per frame). Stride per rig is `STRIDE_FRACTION` × height.
- **Render tiers** (`targetFps` in the overlay): 0 when hidden or paused, 3 asleep, 6 resting, 15 for a micro twitch or settling spring, 20 for a stationary ambient anim, 24/30 for travel, tricks and input. Any translation forces the top tier. A debug or test hook that reads leg state must do so after `pet3d.frame()`.
- **Env hooks:** `PERCH_THEME=light|dark`, `PERCH_DEMO=1` (cycles pets and tricks every 3 s), `PERCH_DEMO_EVENTS=agentQuiet,micOn,recording`, `PERCH_FAKE_BRAIN`, `PERCH_DEBUG_WALK=1` (forces a 6 s walk every 6 s), `PERCH_DEBUG=1` (overlay exposes `window.__perchDebug` with `snaps` and `frames`, including leg rotations for cat and dog).
- **Real-app probing:** `npx electron . --user-data-dir=/tmp/x --remote-debugging-port=9341`, then a node script on the CDP WebSocket of the `overlay/index.html` target (`Runtime.evaluate`, `Runtime.consoleAPICalled`, `Input.dispatchMouseEvent`). The clip player logs `[perch sound] loaded <file>` and `[perch sound] play <key>`. Pre-seed `<user-data-dir>/settings.json` to pick a pet. Foreground `sleep` is blocked in this harness; use `node -e "setTimeout(()=>{},N)"`. Kill with `pkill -f "user-data-dir=/tmp/x"`.
- **Capture harness:** `scripts/capture/run.sh <group> [filter]` (pass the two as separate arguments under zsh); `scripts/capture/peek.sh x.gif out.png` tiles frames. `run.sh settings` writes `docs/screenshots/app/den-<pane>-<theme>.png` (the Den, formerly Settings); `run.sh settings min` writes the 720×480 set to `/tmp/perch-capture/settings-min`. The harness is a preview page, not the real app: the walking bug did not show there.
- **Settings:** every field needs a default in `defaultSettings()`, a line in `sanitizeSettings()`, and a migration step if the meaning of old data changes. Keys a renderer must not write go in `IPC_READONLY_KEYS`. The store sets `soundsTouched` itself when `sounds` changes.
- **Tests are type-checked** by `npm run typecheck`; dynamic imports in tests need the `.js` extension.
- `scripts/perf/driver.mjs` seeds a version 5 settings file; after the sound change that file migrates to `sounds: true`. Tell the perf agent if its numbers should stay silent.

## Commands

```
npm run typecheck
npx vitest run                      # 749 tests in 46 files at 3703374
npm run build
CSC_IDENTITY_AUTO_DISCOVERY=false npx electron-builder --mac --dir
npx electron . --user-data-dir=/tmp/perch-x --remote-debugging-port=9341
scripts/capture/run.sh settings
```
