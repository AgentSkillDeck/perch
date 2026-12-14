# Auto-update: integration notes (branch `feat/autoupdate`)

This branch adds auto-update through `electron-updater` and GitHub Releases (`AgentSkillDeck/perch`). It also covers
the licence bits and `electronLanguages: [en]`. It builds no UI: the popover banner and the Den's About pane live on
`feat/menu-den`. This file says how to wire them, what to merge carefully, and how to test.

## What landed

| File | What |
|---|---|
| `src/shared/updates.ts` | Typed `UpdateState`, `UpdatesApi`, `UPDATES_CH` channel names, and the pure policy: channel → `allowPrerelease`, skip rules, the 6 h ± 30 min schedule, release-note sanitizing, the host allow-list, platform mode, status text, friendly errors. |
| `src/main/updater.ts` | The `Updater` class (wraps `autoUpdater`) and `registerUpdatesIpc()`. |
| `src/main/index.ts` | Creates the updater after the pet controller, registers IPC, and registers every Settings/Den window with `updater.addWindow()` through `openSettingsWin()`. |
| `src/preload/settings.ts` | Exposes `window.perchUpdates` (inlined channel names; a test keeps them in step). |
| `src/renderer/global.d.ts` | `perchUpdates: UpdatesApi`. |
| `src/shared/settings.ts` | Settings **v8**: `updateChannel`, `autoCheckUpdates`, `autoDownloadUpdates`, `updateNotify`, `updateBubbleShownFor` (read-only over IPC). v7 is a reserved no-op (see conflicts). |
| `electron-builder.yml` | `publish: github` (draft), `electronLanguages: [en]`, copyright (licence commit), and `files` no longer excludes `node_modules` (production deps = electron-updater only). |
| `scripts/release/update-info.mjs` | `mac`: `latest-mac.yml` + zip blockmaps from the final zips. `merge`: one `latest.yml` from the per-arch Windows ymls. |
| `scripts/release/mac.sh` | **Split arm64 + x64 by default** (`--universal` opts in, `--split` is accepted as a no-op). Builds with a zip target so `app-update.yml` is in the app (asserted). Generates the feed after stapling, uploads it and the blockmaps, and adds them to SHA256SUMS. |
| `scripts/release/lib.sh`, `publish.sh` | `required_assets` / `optional_assets` lists. publish.sh also checks that every `latest*.yml` is for the version and names only attached files. |
| `.github/workflows/release.yml` | Collects `*.blockmap` and `latest-linux*.yml`, renames each Windows `latest.yml` per job, and merges them in the release job (`npm ci --ignore-scripts` for js-yaml). Requires `latest.yml`, `latest-linux.yml` and the x64 exe blockmap. |
| `scripts/release/fake-update-test.mjs` | Local end-to-end test against a fake server (below). |
| `tests/updates.test.ts`, `tests/release-assets.test.ts` | 45 new tests: migration, channel, skip rules, sanitizing, allow-list, mode, parsers, asset names, feed format. |
| `README.md`, `docs/RELEASING.md` | "What Perch connects to", plus the release and auto-update sections. |

## How the dependency was added (exactly)

`node_modules` in this worktree is a symlink to `/Users/laxmankhatri/Project/perch/node_modules`.

1. Installed into the main repo's `node_modules` only:
   `npm install electron-updater --prefix /Users/laxmankhatri/Project/perch --no-save`.
   That added electron-updater 6.8.11 and its small tree; the main repo's `package.json` and lock stay unchanged
   (`git status` there was clean before and after). npm lists it as "extraneous" in the main checkout until this branch
   is merged and `npm install` runs there.
2. In this worktree: moved the symlink aside (`mv node_modules /tmp/perch-autoupdate-nm-link`), ran
   `npm install electron-updater@^6.8.11 --save --package-lock-only`, and moved the symlink back. Result:
   `"dependencies": { "electron-updater": "^6.8.11" }` in `package.json`, plus the lock entries. Packages that
   electron-updater shares with electron-builder (builder-util-runtime, fs-extra, js-yaml, semver, …) lost their
   `"dev": true` flag, because they now ship.
3. Nothing else touched the main worktree.

After the merge, run a plain `npm install` in the main checkout so the lock and `node_modules` agree.

What ships: `app.asar` gains `node_modules/` with electron-updater, builder-util-runtime, fs-extra, graceful-fs,
jsonfile, universalify, js-yaml, argparse, lazy-val, lodash.escaperegexp, lodash.isequal, semver, sax, debug, ms and
tiny-typed-emitter. That is about 3 MB on disk; `app.asar` was 29 MB in an arm64 build. electron-builder copies
production `dependencies` only. `tests/review-fixes.test.ts` (M9) now pins that list to `['electron-updater']`.

## IPC surface

Types are in `src/shared/updates.ts`.

| Channel | Kind | Payload / result |
|---|---|---|
| `updates:state` | invoke | → `UpdateState` (null for an unregistered sender) |
| `updates:check` | invoke | user-initiated check: ignores the battery/quiet skip rules; in auto mode it also downloads, even with auto-download off. Resolves with the `UpdateState` after the check (usually `downloading`, `up-to-date` or `error`). |
| `updates:restart` | send | "Restart now". Only acts when `status === 'ready'`: `quitAndInstall(isSilent=true, forceRunAfter=true)`. |
| `updates:open-release` | send | "What's new" / "Download". Main opens `releaseUrl` (a github.com URL main built itself; never one from a renderer). |
| `updates:changed` | main → renderer | `UpdateState`, pushed on every change to every registered window. |

```ts
type UpdateStatus = 'disabled' | 'idle' | 'checking' | 'up-to-date' | 'available' | 'downloading' | 'ready' | 'error';
interface UpdateState {
  status: UpdateStatus;
  mode: 'auto' | 'notify' | 'disabled';   // notify = Linux .deb etc.: show "Download", not "Restart now"
  disabledReason: string | null;          // plain text for mode 'disabled'
  currentVersion: string;
  channel: 'stable' | 'beta';
  availableVersion: string | null;
  progress: number | null;                // 0..100 while downloading
  releaseNotes: string | null;            // sanitized PLAIN TEXT, ≤ 6 lines, ≤ 600 chars. Use textContent.
  releaseUrl: string | null;              // github.com release page
  error: string | null;                   // short, friendly
  lastCheckedAt: number | null;
  message: string;                        // ready-made status line for the About pane
}
```

**Sender rule.** Handlers answer only top-frame senders registered with `updater.addWindow(win)`. `index.ts` does
this for every Settings/Den window it opens (`openSettingsWin`). The popover does **not** use this IPC (see "Wiring
the popover banner").

**Preload.** Sandboxed preloads cannot import `../shared`. The Den gets this block from `src/preload/settings.ts`; if
the Den gets its own preload, move the block there.

```ts
import type { UpdatesApi, UpdateState } from '../shared/updates.js';
const updates: UpdatesApi = {
  state: () => ipcRenderer.invoke('updates:state'),
  check: () => ipcRenderer.invoke('updates:check'),
  restart: () => ipcRenderer.send('updates:restart'),
  openRelease: () => ipcRenderer.send('updates:open-release'),
  onChanged(cb) { ipcRenderer.on('updates:changed', (_e, s: UpdateState) => cb(s)); },
};
contextBridge.exposeInMainWorld('perchUpdates', updates);
```

`tests/updates.test.ts` checks that `src/preload/settings.ts` contains every `UPDATES_CH` name.

## Wiring the Den's About pane (`#updates-row`)

The spec: current version, a "Check for updates" button with status, the toggles, and the channel picker. The hooks
from feat/menu-den (docs/integration/menu-den.md there) are `#updates-row`, `#updates-status`, `#updates-check` and
`#updates-version`. In the sketch below, `statusEl = #updates-status`, `checkBtn = #updates-check`, and
`#updates-version` shows `s.currentVersion`. The Restart, Download and What's new buttons are additions to that row.

```ts
const row = document.querySelector('#updates-row')!;
const render = (s: UpdateState) => {
  statusEl.textContent = s.message;                       // "Checking for updates…", "Downloading Perch 0.1.1… 42%", …
  checkBtn.disabled = s.status === 'checking' || s.status === 'downloading' || s.mode === 'disabled';
  restartBtn.hidden = s.status !== 'ready';               // "Restart now"
  downloadBtn.hidden = !(s.mode === 'notify' && s.status === 'available');   // .deb: opens the release page
  whatsNew.hidden = !s.releaseUrl;
};
void window.perchUpdates.state().then((s) => s && render(s));
window.perchUpdates.onChanged(render);
checkBtn.onclick = () => void window.perchUpdates.check();
restartBtn.onclick = () => window.perchUpdates.restart();
downloadBtn.onclick = whatsNew.onclick = () => window.perchUpdates.openRelease();
```

The toggles are ordinary settings through `perchSettings.set(...)`:

| Control | Setting | Default |
|---|---|---|
| Check for updates automatically | `autoCheckUpdates` | on |
| Download updates automatically | `autoDownloadUpdates` | on (hide or disable when `mode === 'notify'`) |
| Notify me when an update is ready | `updateNotify` | off |
| Get early test versions (beta) | `updateChannel` (switch: on = `'beta'`, off = `'stable'`) | stable (since 0.1.2, settings v10) |

Main reacts to changes live: the channel and auto-download apply to the next check, and turning auto-check on
schedules a check in 30 s. When `mode === 'disabled'`, show `s.message` (the reason) and disable the controls.

## Wiring the popover banner (through main; the popover gets no updates IPC)

Agreed with feat/menu-den: the popover is push-only, and its preload has exactly three channels, pinned by a test. So
it gets **no** `perchUpdates` block and **no** `updater.addWindow(popover)`. Main feeds the banner through
`MenuState` instead (src/main/menu/ on that branch; details in its docs/integration/menu-den.md):

1. `MenuState.update?: { version: string; notes: string | null; ready: boolean }` is exactly `MenuUpdate` from
   src/shared/updates.ts. In `buildMenuState` set `update: updater?.menuUpdate()`. It returns undefined when there
   is nothing to show or after "Later" for that version. `ready: true` means "Restart now"; `ready: false` is notify
   mode (Linux .deb), so "Download".
2. Refresh on change. Pass `onState: () => menu?.refresh()` in `new Updater({...})` in index.ts. `refresh()` is a no-op
   while the popover is closed, so nothing polls.
3. Add `updateRestart` / `updateLater` / `updateNotes` to `MenuAction` and `parseMenuAction`, and handle them in
   `runAction`:
   - `updateRestart` → `updater?.menuUpdate()?.ready ? updater.restart() : updater?.openRelease()`
   - `updateLater` → `updater?.later()` (hides the banner for this version; the update still installs on quit)
   - `updateNotes` → `updater?.openRelease()` ("What's new")

Banner copy (Keepwatch style): **"Perch {version} is ready." [Restart now] [Later]**, then the first lines of `notes`
(plain text: use `textContent` with `white-space: pre-line`) and a "What's new" link. In notify mode:
"Perch {version} is available." with [Download] [Later]. Element: `<div id="update-banner" hidden>`.

The Den keeps the IPC route: the `perchUpdates` block in src/preload/settings.ts and `addWindow` for the Settings/Den
window (index.ts already does this through `openSettingsWin`).

## Tray: "Check for updates…"

feat/menu-den already declares `TrayDeps.checkForUpdates?()` and the menu item. The wiring is one line in `index.ts`:

```diff
--- a/src/main/index.ts
+++ b/src/main/index.ts
-import { registerUpdatesIpc, Updater } from './updater.js';
+import { checkForUpdatesFromMenu, registerUpdatesIpc, Updater } from './updater.js';
@@       tray = new PerchTray({
+        checkForUpdates: checkForUpdatesFromMenu,
```

`checkForUpdatesFromMenu()` (src/main/updater.ts) opens the Den's About pane, where the status shows, and starts a
user check (no skip rules). Before startup it does nothing. In dev or unsigned builds it only opens the pane, which
shows the "disabled" reason. If the menu item isn't on that branch, add
`{ label: 'Check for updates…', click: () => this.deps.checkForUpdates?.() }` between Pause and Quit.

## Behaviour summary

- **Modes.** macOS updates only when the running app's TeamIdentifier is `S99G3X6RPM`, read with
  `codesign -dv` (read-only). Dev and unsigned builds log
  `[perch updates] disabled: …` once and never load electron-updater. Windows (NSIS, unsigned) and Linux AppImage
  use auto mode. Linux .deb and other non-AppImage installs use notify mode: check only, and "Download" opens the
  release page. Notify mode never auto-downloads, so the DebUpdater's `pkexec dpkg` path is never reached.
- **Channel.** `allowPrerelease = (updateChannel === 'beta')`. `autoUpdater.channel` is never set: setting it would
  look for `beta-mac.yml` (never uploaded) and flips `allowDowngrade` to true. `allowDowngrade` stays false.
  The default is stable since 0.1.2 (settings v10). `updateChannelTouched` (set by the store, read-only over IPC)
  records a user's own pick from now on. A v8/v9 file on beta stays on beta, because those versions defaulted to beta
  and never recorded a choice; only files that never had a channel (v7 and older) start on stable.
- **Log on disk.** Packaged builds also write every `[perch updates]` and electron-updater line to the logs folder
  (`~/Library/Logs/Perch/updater.log` on macOS, `%APPDATA%\Perch\logs` on Windows, `~/.config/Perch/logs` on Linux),
  cleaned by the bug report's `redact` (home folder, emails, long ids, URL queries). It rotates to `updater.old.log`
  at 512 KB, so the pair stays under 1 MB (src/main/update-log.ts). Squirrel.Mac's own install steps are in
  `~/Library/Caches/dev.jkl404.perch.ShipIt/ShipIt_stderr.log`.
- **Schedule.** First check 30 s after launch, then 6 h ± 30 min. An automatic check is skipped while shy; Perch
  looks again in 30 min (a look reads the power and Quiet state only, no network).
- **Quiet** (manual Do Not Disturb, the tray's Quiet, quiet hours) follows the Low Power Mode rule below: only the
  frequent checks are skipped, and the daily check and its download still run, silently. While Quiet is on, no update
  notification or bubble shows; each looks again every 15 min and shows once Quiet ends (updater.log: "update
  notification for X held back (quiet)"). The automatic restart waits while Quiet is on and you are at the computer,
  at any deadline, and goes ahead once Quiet ends or you have been away for 60 s (updater.log: "automatic restart:
  waiting (Quiet is on and you are at the computer…)"). The pet's line before the restart needs it to be allowed to
  talk, so in Quiet the restart is silent.
- **Low Power Mode and a low battery** (`pmset -g`; battery below 20 % from `pmset -g batt`,
  `/sys/class/power_supply/BAT*/capacity` or `Win32_Battery`) skip only the frequent checks (`autoCheckPlan`). Once
  the last successful check (`lastUpdateCheckOkAt`, main-owned: an answer from GitHub, update or not) is 24 h old,
  or there is none, the check runs anyway, at launch too. A daily check that fails waits 6 h before the next try, so
  an offline laptop never loops; a found update downloads once, as usual. updater.log says which: "automatic check
  skipped (low-power-mode; last successful check 3 h ago); only the once-a-day check runs, due in about 21 h" (once
  per state, then every 6 h) or "automatic check runs in spite of low-power-mode (…): the once-a-day check". Windows
  battery saver is not read: the low-battery rule matches its default 20 % threshold. The automatic restart has no
  power rule, so it also happens in Low Power Mode. A user check ignores all of these. All timers are `unref`'d and
  stopped on `before-quit`.
- **Install on quit.** `autoInstallOnAppQuit = true`. "Restart now" calls `quitAndInstall(true, true)`; the existing
  `before-quit` brain flush still runs once.
- **The pet's bubble.** Once per version: "psst, I learned new tricks. restart me later? ✨". If the pet can't talk
  now (shy, Quiet, quiet hours, bubbles off, paused), it retries every 15 min.
  `updateBubbleShownFor` records the version, so a relaunch doesn't repeat it. With the automatic restart on, this bubble is skipped:
  the pet says its own line just before the restart instead.
- **Automatic restart** (`autoRestartUpdates`, default on; src/main/auto-restart.ts, policy in src/shared/updates.ts
  `autoRestartDecision`). Auto mode only (macOS signed, Windows NSIS, Linux AppImage; never .deb). Once the update is
  `ready`, main polls every 30 s:
  - **Good moment:** the system has had no keyboard or mouse input for 60 s (`powerMonitor.getSystemIdleTime`) and
    nothing is going on that a restart would interrupt.
  - **Blockers:** a pet held, dragged, squished, rubbed or thrown (`hold`); Perch's own mic open, or the lyrebird or
    cockatoo copying or singing back (`mic`); the chat open or a reply on its way (`chat`); the Den with unsaved
    input: a text field changed since it was focused, a bug report or Codex link typed, a sheet open (`den`); full
    screen (`fullscreen`); shy or another app's mic or camera (`meeting`); a coding-agent Allow / Deny bubble
    (`agent`). Page state is pulled from each overlay (`window.__perchBusy`) and the Den (`window.__perchDenBusy`)
    with a 1 s timeout, so a crashed page can't leave a stale flag.
  - **Deadlines** (awake time only; a poll gap from system sleep counts as one 60 s step): after 3 h idle is no longer
    needed; after 8 h the other blockers are waived once you have been away for 60 s (`hold` and `mic` never are), so a
    stuck full-screen guess or a forgotten Den can't keep it pending for ever, while a real presentation with you
    at the keyboard still holds it back.
  - **Sequence:** the pet says "Back in a tick, I'm getting an upgrade! ✨" (if it may talk), 3 s later the blockers
    are checked again (anything new: wait again), `autoRestartTriedFor` is written and flushed, every pet saves its
    spot (`savePositionNow`), the settings and behaviour files are flushed, then `quitAndInstall(true, true)`.
  - **No loop:** `autoRestartTriedFor` (main-owned) stops a second automatic restart for the same version, across
    launches, so a failed install that comes back on the old version and downloads the update again is left to
    "Restart now" and install-on-quit. If Perch has not quit 60 s after the install was asked for, that is logged.
  - **Off:** today's flow ("Restart now", installs on quit).
  - Every step is one `automatic restart:` line in updater.log (a wait reason is logged when it changes, not per poll).
- **"Updated to vX".** On the first launch after an upgrade (`lastRunVersion`, main-owned, older than this build; for
  an install from before the field existed, any install that had run before) the pet says "Updated to vX! Tap me to
  see what's new." once (src/main/updated-bubble.ts). The version waits in `updatedBubblePendingFor` (main-owned, so a
  relaunch keeps it) and is looked at every 10 s from 20 s after launch, with no try limit. It shows once Quiet,
  quiet hours and shy are over, the pet may talk, and there was keyboard or mouse input in the last 10 s, so after an
  overnight restart it shows at the first touch in the morning. It is cleared when shown and dropped only when a newer
  version has installed since. updater.log: `"Updated" bubble … pending / waiting (quiet-hours | quiet | shy |
  cannot-talk | away) / shown / dropped`. A tap opens the release page main builds from its own version. Never on a
  fresh install or a downgrade.
- **Notification.** Optional (`updateNotify`, default off), silent. Clicking it opens the Den's About pane.

## Security

- Every updater request goes through electron-updater's own session partition (`electron-updater`).
  `webRequest.onBeforeRequest` cancels any URL that isn't https on `github.com`, `objects.githubusercontent.com` or
  `release-assets.githubusercontent.com`; redirects pass through the same check. Loopback is allowed only for the
  dev fake-server test (`PERCH_UPDATE_TEST_FEED`, which a packaged app ignores). The blocked-host test below shows the
  cancel.
- **Deviation from the spec.** The spec lists only `github.com` and `objects.githubusercontent.com`. GitHub now
  redirects release downloads to `release-assets.githubusercontent.com` (Keepwatch's `GitHubOnlyRedirects` allows it
  too); without it every real download would fail. The README lists all three.
- The GitHub provider uses `github.com/…/releases.atom` and `github.com/…/releases/latest`. It never calls
  `api.github.com`, which the allow-list blocks.
- electron-updater verifies the sha512 from `latest*.yml` before it installs. On macOS, Squirrel.Mac also checks that
  the new app's code signature satisfies the running app's designated requirement (same Team ID).
- The renderers' CSPs are unchanged (no GitHub in `connect-src`); only main talks to GitHub. The UI never supplies a
  URL: `openRelease` opens a URL main built from a semver version and checked against
  `^https://github.com/AgentSkillDeck/perch/releases…`.
- Release notes are sanitized in main: tags, scripts and styles are stripped, entities are decoded (and stripped
  again), link and image URLs are dropped (only their text is kept), bare URLs are removed, control and bidi
  characters are removed, and the result is capped at 6 lines and 600 chars.

## Local verification (fake server)

`npm run build && node scripts/release/fake-update-test.mjs` (macOS, dev build). The script:

1. builds a temp dir with an unsigned `Perch.app` zip and a `latest-mac.yml` for 0.1.1 (package.json is 0.1.0), with
   hostile release notes;
2. serves it on `127.0.0.1`;
3. points the app at it with `PERCH_UPDATE_TEST_FEED=<dev-app-update.yml>`. That sets `forceDevUpdateConfig`,
   `updateConfigPath`, allows loopback and sets `autoInstallOnAppQuit=false`, so it stops before Squirrel;
4. opens the Den/Settings window with a second launch;
5. drives `window.perchUpdates` over CDP;
6. kills every process it started and deletes the temp dir and the updater cache.

Output on this Mac (2026-12-01):

```
state before : idle | Perch 0.1.0
check()      : downloading | Downloading Perch 0.1.1… 0%
final state  : { "status": "ready", "mode": "auto", "currentVersion": "0.1.0", "channel": "beta",
                 "availableVersion": "0.1.1", "progress": null,
                 "releaseNotes": "What's new\n• Cats purr\n• x",
                 "releaseUrl": "https://github.com/AgentSkillDeck/perch/releases/tag/v0.1.1",
                 "message": "Perch 0.1.1 is ready. It installs when Perch quits.", … }
pushed       : checking → downloading 0% → downloading 100% → ready
server log   : GET /latest-mac.yml?noCache=…, GET /Perch-0.1.1-mac-arm64.zip
app log      : [perch updates] Found version 0.1.1 (url: Perch-0.1.1-mac-arm64.zip)
               [perch updates] New version 0.1.1 has been downloaded to ~/Library/Caches/perch-updater-fake-…/pending/…
               [perch updates] 0.1.1 downloaded and verified; installs on quit
               [perch updates] fake-server test: restart requested; stopping before the install step
PASS: check, download and "ready" work; stopped before the install step
```

`node scripts/release/fake-update-test.mjs --blocked` points the feed at `https://example.com/perch/`:

```
pushed       : checking → error → error
app log      : [perch updates] blocked host: https://example.com/perch/latest-mac.yml?noCache=…
               [perch updates] error: net::ERR_BLOCKED_BY_CLIENT
               (state.message: "Couldn't update: The update server is not on the allow-list.")
PASS: a feed on a non-GitHub host was refused
```

In an earlier manual run of the same flow, the one-time bubble fired and `settings.json` recorded
`"updateBubbleShownFor": "0.1.1"`.

An unsigned local package (`CSC_IDENTITY_AUTO_DISCOVERY=false npx electron-builder --mac zip --arm64 --publish never`)
was also checked. It had `Contents/Resources/app-update.yml`
(`owner: AgentSkillDeck, repo: perch, provider: github, releaseType: draft, updaterCacheDirName: perch-updater`),
electron-updater inside `app.asar`, and locales pruned to `en`/`en_GB` `.lproj`. electron-builder wrote its own
`latest-mac.yml` and zip blockmap, and `update-info.mjs mac` produced a byte-identical blockmap and the same sha512
from that zip. Ad-hoc signed and launched, it logged
`[perch updates] disabled: This copy of Perch is not signed by its developer…`. (When `codesign` times out or gives no
clear answer the log says `signature check timed out…` or `signature check gave no answer…` instead; the updater stays
off, tries again after 15 s, 1 min and 5 min, then every 30 min, and starts in the same session once the signature is
confirmed.) The real-release test for beta.1 →
beta.2 is in `docs/RELEASING.md` ▸ Auto-update.

Not exercised: the Squirrel.Mac install itself (needs a signed build and a real release), NSIS and AppImage installs
(no hardware here), and the Windows battery query.

## Expected merge conflicts

- **`src/shared/settings.ts`** (feat/menu-den). Both branches bump `SETTINGS_VERSION` and add fields, defaults,
  sanitize lines and a migration. Agreed by message with `opus-menu-den`: they take **v7** (popover sections) and
  this branch takes **v8**. They confirmed it. Their v7 also adds custom pet colours (`petColors[id]` may be
  `{ custom: {...} }`, validated in src/shared/pet-palette.ts) and `savedColors[id]`. Their `migrateV6toV7` body
  (menuSections and savedColors defaults) replaces the placeholder here; keep `migrateV7toV8` after it and
  `SETTINGS_VERSION = 8`. Union the `Settings` fields, `defaultSettings()` and `sanitizeSettings()` lines. If
  they also extended `IPC_READONLY_KEYS`, union it.
- **`src/main/index.ts`** (feat/menu-den, feat/perf-main). This branch changed:
  - the electron import (`ipcMain`) and an `updater.js` import;
  - `openSettingsWin` near the top of `main()`;
  - the `second-instance` handler;
  - `updater?.stop()` in `before-quit`;
  - the updater block just before `registerIpc(deps)`.

  If the Den replaces `openSettingsWindow`, keep the `updater?.addWindow(w)` call in whatever opens it. Also add
  `onState: () => menu?.refresh()` to the Updater deps, and the three menu actions (see the popover section).
  Do not add `addWindow(popover)`.
- **`src/preload/settings.ts`**: an appended `perchUpdates` block. If the Den has a new preload, move it there.
- **`src/renderer/global.d.ts`**: one import and one field.
- **`electron-builder.yml`** (this branch owns it). `files` dropped `"!node_modules/**"` and added `!**/*.d.ts` and
  `!**/*.md`. It also has `electronLanguages: [en]`, `publish: github`, and the copyright. If perf-main also added
  `electronLanguages`, keep one copy.
- **`tests/review-fixes.test.ts`** (M9) and **`tests/sound-map.test.ts`** (version 6 → `SETTINGS_VERSION`): small
  edits. A branch that also bumps the version touches the same lines.
- **`package.json` / `package-lock.json`**: `dependencies` and `license`. Any other branch that adds a package
  conflicts in the lock. Regenerate with `npm install` after the merge rather than hand-merging.
- **`docs/RELEASING.md`, `scripts/release/*`, `.github/workflows/release.yml`**: release-prep may edit these too.
  mac.sh's default changed to split (coordinator's request), and publish.sh now requires feeds and blockmaps.
- **`README.md`**: new "What Perch connects to" section before "Build", and "License" at the end. The Den rename
  ("Settings" → "Den") may touch nearby lines.
