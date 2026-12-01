# Watch module: wiring guide

The Watch module (`src/main/watch/`, pure logic in `src/shared/watch/`) turns the pet into a messenger for privacy alerts (mic, camera, screen share) and occasional "btw" infos, in the spirit of Keepwatch. It is self-contained and emits typed events; this document is the exact integration for the controller, tray and settings owners. Nothing in this module touches `pet-controller.ts`, `tray.ts`, `settings.ts` or the renderer.

## What Perch reads (README text)

Everything is read locally, once every 4 seconds while the privacy watch is on, and never leaves the machine:

- **macOS:** the output of `keepwatch status --json` (mic/camera in use, which bundle ids hold the mic, mic mute, battery, thermal state, running agent CLIs), `keepwatch agents --json` (agent sessions, every 60 s) and `keepwatch security --json` (firewall, FileVault, Gatekeeper, SIP, AirDrop; every 6 hours). Keepwatch itself reads CoreAudio's process list and the camera state, with no mic, camera or Accessibility permission. Plus `ps -axo comm=` (process names, no arguments) for the screen-share heuristic, only while a device is in use. Without Keepwatch, mic/camera watch is **unavailable** and the pet says so once; Perch does not work around it.
- **Windows:** `reg query HKCU\Software\Microsoft\Windows\CurrentVersion\CapabilityAccessManager\ConsentStore\{microphone,webcam} /s` (per-app `LastUsedTimeStart` / `LastUsedTimeStop`; app names come from the key path) and `tasklist /fo csv /nh` (image names) for the heuristic.
- **Linux:** `pactl list source-outputs` (PipeWire-Pulse / PulseAudio: `application.name` of streams recording from a microphone) and the symlinks in `/proc/<pid>/fd` that point at `/dev/video*`, for the user's own processes only (permission errors are skipped), plus `ps -eo comm=`.
- **All:** `powerMonitor.getSystemIdleTime()` for activity, and the battery source the host gives it.

Stored on disk: `userData/watch-agents.json`, one day's agent working minutes. No history of mic/camera events is kept.

## API

```ts
import { Watch } from './watch/index.js';

const watch = new Watch({
  getSettings: () => store.get(),                 // Settings is structurally a WatchHostSettings
  now: () => Date.now(),                          // optional
  exec,                                           // optional; default execFile + args + timeout
  idleSeconds: () => powerMonitor.getSystemIdleTime(),
  battery: async () => batteryFromRenderer(),     // optional; mac falls back to keepwatch status
  agents: async () => agentsModule?.sessions(),   // optional; mac falls back to keepwatch agents
  gate: () => can(budget, 'bubble', gates(now), now), // host interruption budget; host spends on show
  userDataDir: app.getPath('userData'),
  patchWatchSettings: (p) => store.set({ watch: { ...store.get().watch, ...p } }),
  // notify, windowTitles, rng, env, home, platform: optional
});
watch.start();
watch.stop();
const off = watch.on('micOn', (e) => { /* e.app, e.apps, e.message, e.notify */ });
watch.onAny((e) => log(e.type));
watch.isShy();        // true while the pet must be hidden and silent
watch.rescan();       // after "Install Keepwatch", re-locate the CLI
watch.snapshot();     // debugging / smoke
```

### Events (`WatchEvent`, `src/shared/watch/types.ts`)

| type | payload | fires |
|---|---|---|
| `privacyStatus` | `availability: {kind:'ok'} \| {kind:'unavailable', reason}` , `platform` | on change |
| `micOn` | `app` (friendly name), `apps`, `message` (text/action/emoji), `notify` (null unless the system-notification setting is on) | mic edge, debounced 1.5 s |
| `micOff` | | |
| `cameraOn` | as micOn (kid-mode line when `kidMode`) | camera edge |
| `cameraOff` | | |
| `screenShareLikely` | `on`, `app` | heuristic edge |
| `recordingLight` | `on` | while mic or camera stays on (setting `recordingLight`) |
| `shy` | `on`, `reason: 'camera' \| 'screenShare' \| null` | shy-mode hide / show |
| `tip` | `id: 'installKeepwatch'`, `message`, `url` | once, macOS without Keepwatch |
| `btw` | `kind`, `trigger`, `message`, `url?`, `dismissible: true` | already passed the Watch scheduler **and** `gate()` |
| `error` | `scope`, `message` | probe failure (log only) |

All shell calls are `execFile` with args arrays, 4 s timeout, no shell, except the one login-shell `command -v keepwatch` lookup (same pattern as `brain/detect.ts`).

## Settings keys (owner: settings agent)

Add one nested object to `Settings`:

```ts
import { defaultWatchSettings, sanitizeWatchSettings, type WatchSettings } from './watch/settings.js';

export interface Settings { /* ... */ watch: WatchSettings; }
// defaultSettings():      watch: defaultWatchSettings(),
// sanitizeSettings():     out.watch = sanitizeWatchSettings(r.watch, base.watch);
```

Defaults (`src/shared/watch/settings.ts`):

| key | default | meaning |
|---|---|---|
| `watch.privacy` | `true` | poll mic/camera every 4 s |
| `watch.shyInMeetings` | `true` | hide + go silent while camera on / screen share likely |
| `watch.recordingLight` | `true` | red dot while mic/camera on |
| `watch.systemNotifications` | `false` | also raise an Electron Notification for micOn/cameraOn |
| `watch.btwFrequency` | `'normal'` | `'off' \| 'rare' (2 h) \| 'normal' (45 min)` |
| `watch.btw.battery` | `true` | 20 %, 10 %, fully charged, thermal |
| `watch.btw.longSession` | `true` | 90 min continuous activity (see stretch note) |
| `watch.btw.agentRecap` | `true` | "you and Claude Code worked for 2h 14m today" |
| `watch.btw.security` | `true` | mac only, weekly, firewall / FileVault |
| `watch.btw.facts` | `true` | did-you-know facts + Perch tips |
| `watch.btw.timeOfDay` | `false` | morning hello, "wrap up? 🌇" |
| `watch.workdayStart` / `workdayEnd` | `'09:00'` / `'17:30'` | for timeOfDay |
| `watch.keepwatchTipShown` | `false` | written by the Watch via `patchWatchSettings` |
| `watch.lastSecurityNudgeAt` | `0` | written by the Watch via `patchWatchSettings` |

**Migration note:** bump `SETTINGS_VERSION` to 5 and add `migrateV4toV5` that only sets `version: 5`; `sanitizeSettings` fills `watch` with defaults when missing, so no data is transformed. `sanitizeWatchSettings(undefined)` already returns defaults, and the Watch calls it on every read, so it works before the migration lands too.

**Stretch reminder:** the existing `stretchReminders` / `stretchIntervalMinutes` keys stay. When `stretchReminders` is on, the Watch's `longSession` nudge is suppressed (it reads `stretchReminders` from the host settings) so the user never gets two stretch nudges. Tray copy suggestion: show "Long session (stretch)" under btw as disabled with "(using Stretch reminders)" while `stretchReminders` is on.

## Tray items (owner: tray agent)

A `Watch` submenu after Sounds:

```
Watch
  ☑ Mic & camera alerts                        set({ watch: { ...w, privacy } })
  ☑ Shy in meetings (hide while on camera)     shyInMeetings
  ☑ Recording light                            recordingLight
  ☐ Also notify the system                      systemNotifications
  ───
  btw infos:  ( ) Off  ( ) Rare  (•) Normal     btwFrequency
  ☑ Battery  ☑ Long session  ☑ Agent recap  ☑ Security (mac)  ☑ Facts  ☐ Morning & wrap-up
  ───
  Privacy: Keepwatch ok / not installed…        enabled: false; label from `privacyStatus`
  Install Keepwatch…   (mac, only when unavailable)  shell.openExternal(KEEPWATCH_URL); watch.rescan()
  Open mic privacy settings  /  Open camera privacy settings   privacySettingsUrl(platform, device)
```

Labels: `BTW_FREQUENCY_LABELS`, `BTW_KIND_LABELS` in `src/shared/watch/settings.ts`. `isAllowedExternalUrl` (`settings-urls.ts`) gates every `openExternal`.

## Controller hooks (owner: pet-controller agent)

Create the Watch in `index.ts` next to the controller and hand it `pet`:

```ts
watch.on('micOn', (e) => pet.watchAlert('mic', e.message));
watch.on('cameraOn', (e) => pet.watchAlert('camera', e.message));
watch.on('recordingLight', (e) => pet.setRecordingLight(e.on));
watch.on('shy', (e) => (e.on ? pet.hideShy(e.reason) : pet.returnFromShy()));
watch.on('btw', (e) => pet.btw(e));
watch.on('tip', (e) => pet.say({ text: e.message.text }));  // once; a click could openExternal(e.url)
watch.on('error', (e) => console.warn('[perch:watch]', e.scope, e.message));
```

Suggested controller methods:

- `watchAlert(device, message)`: a **reaction**, not an unprompted bubble: it does not spend the budget and is shown even in DND (a privacy alert is the point). Call `say({ text, action, emoji })`. Then the species flourish for 2 s: cat → `reaction 'gentle'` with the paws-over-ears / eyes pose if the rig has one, else `anim 'offended'`; dog `anim 'listen'`; others `anim 'stare'`. If `watch.isShy()` is already true, skip the bubble (the pet is hidden) and show nothing. For `cameraOn` the bubble shows for about 2.5 s **before** `hideShy` runs (the `shy` event follows the `cameraOn` event in the same poll; delay the hide by `BUBBLE_HOLD_MS`).
- `setRecordingLight(on)`: add `recording?: boolean` to `PetSnapshot`; the renderer draws a 6-px red dot near the pet's head and breathes it at 1 Hz (well under the 3 flashes/s cap).
- `hideShy(reason)`: walk to the nearest screen edge at normal speed (`travelAllowed`), then set `visible: false` in the snapshot (or move the window off-screen). While shy: `gates()` must return `dnd: true`-equivalent silence: no sounds, no bubbles, no set pieces, no approaches. Simplest: `private shyUntilCleared = true` and OR it into the `dnd` field of `gates()` and into `soundsAllowed()`. Interactions still work if the user finds the pet (it is off-screen, so they will not).
- `returnFromShy()`: set `visible: true` at the edge and walk back to the previous x. The Watch already waits 20 s after the trigger clears.
- `btw(e)`: already passed the Watch's own 45-min gap, DND, quiet hours, shy and activity gates **and** `gate()`. The host now spends: `this.budget = spend(this.budget, 'bubble', now)` and calls `say({ text: e.message.text, action: e.message.action })`. The `gate` dep must be `() => can(this.budget, 'bubble', this.gates(now), now)`; when it returns false the Watch requeues the btw and retries on its next 30-s tick (for up to 15 min). `e.dismissible` is always true: a tap on the bubble dismisses it; a tap on a `btw` with `e.url` may `openExternal(e.url)` after `isAllowedExternalUrl` (fact sources are Wikipedia; security nudges deep-link to System Settings).
- Battery for non-mac: either `powerMonitor.isOnBatteryPower()` plus a renderer `navigator.getBattery()` snapshot over IPC (`watch:battery` → `{ percent, charging }`), or leave `battery` undefined to get only what the platform offers (mac: keepwatch).
- Agents: no agents module exists today. If one lands, pass `agents: () => module.sessions()` returning `AgentSession[]` (`agent`, `pid`, `activity: 'working' | 'idle'`). Until then macOS uses `keepwatch agents --json`.

### Line triggers and bubble usage

Watch lines live in `src/shared/watch/lines-data.ts` (mirrored in `design/watch/seed-lines.json`), keyed by `WatchTrigger`: `micOn`, `micOff`, `cameraOn`, `cameraOnKid`, `screenShare`, `battery20`, `battery10`, `batteryFull`, `thermal`, `longSession`, `agentRecap`, `securityFirewall`, `securityFileVault`, `morning`, `wrapUp`, `perchTip`, `fact`, `keepwatchTip`. They are **not** added to the behaviour vocabulary's `Trigger` union, so the species seed packs, `pickLine` and the line cache are untouched. The Watch picks and fills the line itself (`pickWatchLine`: species variant half the time, last 6 ids excluded, slots `{app} {name} {percent} {duration} {recap} {fact} {time}`), so every event arrives with a ready `message.text`. `message.action` is a rig anim hint (`listen`, `wave`, `stretch`) the controller may map or ignore. Emoji in the text are from the shared set plus 🎤 📷 🔋 ⚡ 🔥 🏠 🌇 ☀️ 🧠 💇; if the bubble renderer strips non-allowlisted emoji, add these to `SHARED_EMOJI` or render watch bubbles unfiltered.

Facts: `src/shared/watch/facts-data.ts`, 15 per species (cat, dog, dragon = real lizards, duck, penguin, frog, slime = slime moulds, bunny, hamster) and 10 Perch tips, each with a source URL (tested). `bunny` and `hamster` have facts and lines ready for when those species ship.

## Behaviour budget fit (BEHAVIOUR_SPEC §7)

- Privacy alerts are reactions to the world: they bypass the `bubble` bucket but respect `speechBubbles` off (then only the recording dot and, if enabled, the system notification remain).
- btw = unprompted → `bubble` bucket (1 per 30 min) **and** the Watch's own 45-min gap, so the pet never says more than one btw per 45 min, none during `active` typing, DND, quiet hours or shy mode.
- Shy mode is stricter than DND: hidden, silent, no bubbles at all.

## Tests

`npx vitest run tests/watch`: parsers per platform with fixtures (keepwatch JSON, `reg query`, `pactl`, `/proc` fd list), friendly names, meeting heuristic, scheduler (gap, frequency, gates, toggles, urgent, TTL), battery thresholds, shy state machine, edge debounce, fact-pack schema (source URL required), seed-lines sync, and a Watch integration test with a fake provider.

## Gaps

- Keepwatch reports *that* the camera is on but not *which app*; `cameraUsers` stays empty on macOS until Keepwatch adds it (the line then reads "an app"). The screen-share heuristic still works off the mic user.
- Browser meetings (Meet, Teams web) need window titles; no dep provides them yet (`windowTitles` is optional). Without it a browser on the mic does not count as a meeting.
- Windows: `LastUsedTimeStop == 0` can linger after a crash; a stale entry only matters if that app is still running (the heuristic checks `tasklist`; the micOn bubble does not).
- Linux camera detection sees only the user's processes; Flatpak/Snap sandboxes may hide fds.
- No Perch agents module exists; the recap uses `keepwatch agents --json` on macOS only.
