# Perch: research (2026-12-01)

Perch is a cross-platform desktop pet. It is a small animated pet that sits on the desktop, walks the screen edges and taskbar, can be dragged, and does fun things when tapped. Users customise everything from a tray or menu-bar icon.

Evidence labels: **[doc]** is an official doc or primary repo that I read. **[search]** is a search snippet I did not open in full. **[inferred]** is my judgement. Items that need a real-hardware check are listed in section 8.

---

## 0. Summary

- **Stack: Electron + TypeScript + plain Canvas/DOM, packaged with electron-builder.** The dev machine has no Rust, and Tauri v2 needs Rust to develop, not just to build [doc: https://v2.tauri.app/start/prerequisites/]. Tauri works for this kind of app (WindowPet, BongoCat) and gives much smaller binaries, so treat it as a later option, not a rejected one.
- **One transparent overlay window per display**, a separate settings window, and a tray menu, all owned by one main process.
- **Linux is the hard platform.** Native Wayland has no always-on-top, and click-through with `forward` is not documented for Linux. For v1, force XWayland and document native Wayland as best-effort.
- **Sprite format:** `pet.json` plus one PNG/WebP sheet, with named animation rows. The layout will be compatible with the Codex-pet atlas that Petty and the "pet" galleries use. Importers for Aseprite JSON and GIF come later.
- **v1 tricks:** confetti, hearts, speech-bubble quips, sleep Zzz, cursor chase, ball fetch, screen-shake (overlay only). None need OS permissions.

---

## 1. Prior art

| App | Stack / platforms | Pack / mod format | Notes |
|---|---|---|---|
| **Shimeji-ee** | Java; Windows, plus a Mac fork | A folder `img/<Name>/shime1.png`..`shime46.png` (fixed slot numbers), plus `conf/actions.xml` and `behaviors.xml`. Both XML files must define ChaseMouse, Fall, Dragged and Thrown. [doc: https://github.com/gil/shimeji-ee] | Big fan-made character library. Users can write XML behaviours, but the format is complex and Java-heavy. The `gil/shimeji-ee` fork has 61 stars and was last pushed in 2019. |
| **eSheep / desktopPet** | Windows (Store build) | `animations.xml` plus one transparent sprite sheet (about 1000x500). It has reserved animation names such as `fall` and `drag`. [search: https://github.com/Adrianotiger/desktopPet] | Tiny, nostalgic, lightweight. It has few features. |
| **Desktop Goose** (Samperson) | Windows and macOS | Drop memes in an assets folder. Notes are editable plain text. Config is a text file. A mod API exists. [search: https://samperson.itch.io/desktop-goose] | The mischief is the charm: it steals the cursor and drags memes in. Reviewers also call it distracting for work. Mods were Windows-only at one point [search]. |
| **BongoCat** (ayangweb) | Tauri, Vue; macOS and Windows (README lists only these) | Live2D models you bring yourself | 24,981 stars, pushed 2026-10-28 [doc via `gh api`]. A cat reacts to keys, mouse and gamepad. This needs input-monitoring permissions [inferred]. Reaching 25k stars shows that "cute and reactive" sells. |
| **VPet Simulator** | C#/WPF; Windows; Steam; Apache-2.0 | PNG frame sequences. Steam Workshop for animations, food, speech, themes and code plugins. [doc: https://github.com/LorisYounger/VPet] | 7,327 stars [doc via `gh api`]. Free on Steam with about 51k reviews rated Overwhelmingly Positive [search: https://store.steampowered.com/app/1920960/VPet_Simulator/]. It has needs and feeding, touch and head-pats, being lifted, and wall-climbing. Workshop sharing drives its longevity. |
| **WindowPet** (SeakMengs) | Tauri, React, TS; Windows, macOS, Linux | 45+ bundled pets, plus custom pets. Issues #20 and #24 ask for docs on how to make one, so the format is effectively undocumented. [doc: https://github.com/SeakMengs/WindowPet] | 674 stars, MIT, last pushed 2025-04. It auto-starts, auto-updates, has per-pixel drag and click-through, and sits above the taskbar. |
| **oneko / xneko** | X11, from 1990 | Fixed bitmaps | The cat chases the cursor. It is the original and the simplest delight loop. [search: https://en.wikipedia.org/wiki/Neko_(software)] |
| **Petty** and **Codex-style pets** (2026) | Small player apps | `pet.json` plus `spritesheet.webp/png`. Atlas is 8 columns by 9 rows (v2: 11 rows) of 192x208 frames. | See below. |
| Others in 2026 | claude-pet, agentpet, QimoBar (Tauri 2, GIF pets), tiny-roommate [search] | | A visible trend is pets that react to AI-agent activity. |

### The Codex-pet format (2025-26 trend)

- A pet is a folder with `pet.json` (`id`, `displayName`, `description`, `spritesheetPath`) and a sheet. The sheet is 1536x1872, 8 columns by 9 rows, 192x208 per cell. [doc: https://raw.githubusercontent.com/sereinmono/dsh-desktop-pet/HEAD/docs/adding-a-pet.md]
- Rows, top to bottom, with frame counts: `idle`(6), `running-right`(8), `running-left`(8), `waving`(4), `jumping`(5), `failed`(8), `waiting`(6), `running`(6), `review`(6). A v2 sheet has 11 rows, and the extra two are not named in the sources I read. [doc: https://raw.githubusercontent.com/crafter-station/petdex/main/README.md]
- Pets install under `~/.codex/pets/` [search: https://skillsmp.com/creators/ruvnet/rupet]. There are public galleries and "hatch pet" tools, for example https://codex-pet.org/.
- I found no repo for Petty, and it has 1 star, so I can't confirm its exact spec. The format details above come from the community sources, which agree on the grid.
- **Why it matters.** There is an existing pool of AI-generated pets in a simple grid format. Supporting it as an import gives Perch a content library on day one. The sheet is "inspired by" Codex, so it is not an official standard.

### What users love [mostly inferred from the sources above]

1. **Autonomous life.** The pet walks, sits, sleeps and falls without being asked (Shimeji, eSheep, VPet).
2. **Physical interaction.** Dragging it, throwing it, and having it land on a surface (Shimeji's Dragged/Thrown, eSheep's `drag`/`fall`, VPet's "being lifted").
3. **Personality and mischief.** Desktop Goose's notes and memes, VPet's feeding and head-pats.
4. **Cheap, community-made content.** Shimeji packs, Goose mods, the VPet Workshop, BongoCat model lists.
5. **Light weight.** eSheep's reputation is that it stays small.

### Common complaints

- **Resource use.** One 2022 blog claims Shimeji-ee uses about 500 MB, against 70 MB for a lighter pet. That is an unverified third-party number [search: https://medium.com/@xiongxiaobai/desktop-app-of-shimeji-browser-extension-vs-desktop-pet-engine-the-best-desktop-pets-141eb284fa11].
- **Distraction** while working (Desktop Goose).
- **Bare-bones UI and hard-to-make packs** (Shimeji XML, undocumented WindowPet format).
- **Multi-monitor and Linux breakage.** From WindowPet's open issues [doc: https://github.com/SeakMengs/WindowPet/issues]:
  - the pet only shows on the main display (#17)
  - black blocks around a pet (#23)
  - a white border on Windows (#19)
  - "interactions not working" on Fedora KDE (#15)
  - the AppImage hiding the taskbar on Linux (#25)
  - AppImage and `.deb` launch failures on Ubuntu 24.04 (#9, #10)
  - pets that freeze for several seconds (#18)
  - Mac launch problems (#16)
- **Takeaway.** Multi-monitor, Linux and "make your own pet" documentation are the places the Tauri-based competitor is weakest. Perch should be strong on all three.

---

## 2. Technical feasibility per OS (Electron)

### 2.1 Transparent, frameless, always-on-top overlay

- `transparent: true`, `frame: false`, `hasShadow: false`, `focusable: false` (this also implies `skipTaskbar` on Windows), `skipTaskbar: true`.
- Electron's docs say a transparent window is not transparent while DevTools is open [search: https://electronjs.org/docs/latest/tutorial/custom-window-styles]. There are also reports that transparency breaks with hardware acceleration on some Linux setups [search].
- `setAlwaysOnTop(true, 'screen-saver')`. Levels (`floating`, `status`, `pop-up-menu`, `screen-saver`, and others) are macOS and Windows only, and "not supported on Wayland". [doc: https://www.electronjs.org/docs/latest/api/browser-window]
- Window `type` [doc: https://www.electronjs.org/docs/latest/api/base-window]:
  - macOS: `panel` "lets the window float over full-screen apps"
  - Linux: `dock`, `toolbar`, `desktop`, `splash`, `notification`
  - Windows: `toolbar` only

### 2.2 Click-through except on the pet

| OS | What works | Source |
|---|---|---|
| macOS | `setIgnoreMouseEvents(true, {forward: true})`. The renderer gets `mousemove`, tests whether the cursor is over the pet's pixels, and flips ignore off or on. | [doc: https://www.electronjs.org/docs/latest/tutorial/custom-window-interactions] |
| Windows | Same. Caveat: forwarding stops while a higher-integrity window, such as an elevated Task Manager, has focus. | [doc: https://www.electronjs.org/docs/latest/api/browser-window] |
| Linux | `forward` is documented for macOS and Windows only. Electron issue #1335 reports click-through with transparency not working on Linux. Workaround: `win.setShape([rect])` (experimental on Windows and Linux) keeps only the pet's rectangle clickable. | [doc: https://github.com/electron/electron/issues/1335] |

- **Linux plan [inferred]:** call `setShape` with the pet's bounding box plus any visible UI (speech bubble), and update it as the pet moves, throttled. Keep a fallback "mini window follows pet" mode: a small pet-sized window moved with `setPosition`. Test both on real X11.
- **Pixel-precise hit-testing:** on mouse move, read the alpha of the pixel under the cursor from the sprite. It is cheap if you cache the frame's ImageData. WindowPet advertises pixel-precise drag and click-through [doc: https://github.com/SeakMengs/WindowPet].
- **Alternative that avoids `forward` entirely [inferred]:** poll `screen.getCursorScreenPoint()` in main at about 30 Hz, compare with the pet's rect, and toggle ignore. This needs no permission on macOS and Windows. It does not work on native Wayland, where the global cursor is not exposed.

### 2.3 Linux: X11 vs Wayland

- Electron runs natively on Wayland from 38.2 and newer [search: https://electronjs.org/blog/tech-talk-wayland].
- On Wayland, GNOME has no programmatic always-on-top or stacking control, by design [search: https://discourse.gnome.org/t/any-way-to-set-window-always-on-top-programmatically/31579]. Overlay apps there usually need a compositor extension or XWayland.
- **v1 decision:** force XWayland with `app.commandLine.appendSwitch('ozone-platform', 'x11')` before `app.whenReady()`. Always-on-top, `setPosition` and click-through (`setShape`) then behave as on X11. Document native Wayland as unsupported. Verify on GNOME/Ubuntu and KDE. wlroots compositors (Sway, Hyprland) have their own layer-shell route and are out of scope.
- **Known Linux risks:** no compositor means no transparency (black box); some GNOME setups need the AppIndicator extension for the tray (see 2.6).
- **X11 vs Wayland stance for docs:** "Perch supports X11 and XWayland sessions. Pure Wayland compositors are not supported."

### 2.4 Multi-monitor

- **One overlay window per display**, not one window spanning all screens. A spanning window breaks with mixed DPI on Windows [inferred, a common Electron pitfall; verify].
- Use `screen.getAllDisplays()` and listen for `display-added`, `display-removed` and `display-metrics-changed`.
- Main process owns the pet's position in global DIP coordinates. When the pet crosses a display boundary, main hands the sprite over to the other window.
- Coordinate spaces: Electron uses DIPs, so scale-factor differences between monitors need care at the seam.
- WindowPet issue #17 (pet cannot go to the second monitor) shows users notice this [doc: https://github.com/SeakMengs/WindowPet/issues].

### 2.5 Above full-screen apps, all workspaces

- macOS: `win.setVisibleOnAllWorkspaces(true, {visibleOnFullScreen: true, skipTransformProcessType: true})` combined with `type: 'panel'` and `setAlwaysOnTop(true, 'screen-saver')`. `visibleOnFullScreen` is macOS-only. `skipTransformProcessType` avoids the brief hide of the window and Dock. [doc: https://www.electronjs.org/docs/latest/api/browser-window]
- Reports conflict on whether this reliably covers apps in native full-screen Spaces. An Apple engineer's reply says macOS does not layer regular foreground apps above other apps' full-screen Spaces. An accessory activation policy (`app.dock.hide()`) is the usual fix [search: https://developer.apple.com/forums/thread/826308]. Test on macOS 15 and 26.
- Windows: `setAlwaysOnTop(true, 'screen-saver')` is typically enough, but exclusive-fullscreen games will cover it. Not worth fighting.
- Linux (X11): `setVisibleOnAllWorkspaces` is supported by Electron on Linux, but behaviour above fullscreen windows depends on the window manager.
- **Plan:** use workspace and fullscreen visibility on macOS, a setting "Show over full-screen apps" (default on), and `app.dock.hide()` since Perch is a tray app.

### 2.6 Tray / menu-bar

| OS | Notes | Source |
|---|---|---|
| macOS | Use a Template image (filename ends in `Template`, with `@2x`), 16x16 and 32x32@2x. `mouse-up` is not emitted when a context menu is set. | [doc: https://www.electronjs.org/docs/latest/api/tray] |
| Windows | ICO icons look best. Give the tray icon a stable `guid`, which works best for code-signed executables. | [doc: same] |
| Linux | StatusNotifierItem, with a `GtkStatusIcon` fallback. The `click` event is not reliably defined across desktops. **Changes to individual MenuItems do not take effect until you call `setContextMenu` again.** | [doc: same] |

- **Design rule:** every action must live in the context menu, never only in a tray click. Rebuild the menu with `setContextMenu` after every checkbox or radio change on all OSes (simplest, and required on Linux).
- Submenus and checkboxes work on all three. Per-pet "Choose pet" can be a radio submenu.
- GNOME does not show tray icons without the AppIndicator extension. Ubuntu ships it enabled, stock GNOME does not [search: https://github.com/ubuntu/gnome-shell-extension-appindicator]. Make the settings window reachable by launching the app a second time (single-instance lock), so users without a tray can still get in.
- Tauri's tray has the same limitation: click events are not emitted on Linux, but right-click menus work [doc: https://v2.tauri.app/learn/system-tray/].

### 2.7 Perching on other windows

- Library: `get-windows` (sindresorhus). Works on macOS 10.14+, Linux and Windows 7+. **Not supported on Wayland**. Returns `bounds {x, y, width, height}`. On macOS, `screenRecordingPermission: false` gives an empty `title`, and `accessibilityPermission: false` skips `url`. [doc: https://github.com/sindresorhus/get-windows]
- It returns the **active** window, not all windows. Perching on non-focused windows needs a window list (CGWindowList on macOS, EnumWindows on Windows, X11 `_NET_CLIENT_LIST`). Those would be native modules. I did not verify whether bounds come back with both permission flags false.
- **Verdict for v1: skip.** Taskbar and Dock edges come for free: compare `display.bounds` against `display.workArea` to find which edge the OS bar occupies. Perching on windows is a v2 opt-in that needs native code, may need a permission prompt, and has no Wayland support.

### 2.8 Performance of an always-running animation

- Idle CPU comes from continuous repaint. Do not clear a full-screen canvas each frame; on 4K and 5K displays that is expensive. [inferred]
- **Move a small pet element with CSS `transform`** (GPU-composited) inside a mostly empty page. Step sprite frames at the sprite's own fps (8 to 12), not at 60.
- Create the effects canvas only while an effect is running, and destroy it after.
- Stop the animation loop when the pet is sleeping and stationary, and pause everything when `powerMonitor` reports `lock-screen` or `suspend`.
- Drive main-process cursor polling at 30 Hz or less, and only when the pet needs it.
- `backgroundThrottling: false` is tempting, but one report says it can cause display problems on transparent windows [search]. Test both settings.
- Budget to aim for [inferred target, not measured]: under 2% of one core at idle on a recent laptop. Measure with Activity Monitor and Task Manager and record the numbers.
- Electron's baseline footprint (a few hundred MB of disk, about 100 MB RAM per renderer) is the cost of choosing it. One overlay window per display adds a renderer each. Optionally, hide the overlay window on displays where the pet is not present. [inferred]

---

## 3. Sprite format for custom pets

### Recommendation: a folder, `pet.json`, one sheet

```
my-pet/
  pet.json
  sheet.png          (PNG or WebP, transparent)
  sounds/            (optional, v2)
```

```json
{
  "schema": 1,
  "id": "mochi-cat",
  "name": "Mochi",
  "author": "you",
  "sheet": "sheet.png",
  "frame": { "w": 192, "h": 208 },
  "anchor": { "x": 96, "y": 200 },
  "scale": 0.5,
  "animations": {
    "idle":  { "row": 0, "frames": 6, "fps": 6,  "loop": true },
    "walk":  { "row": 1, "frames": 8, "fps": 10, "loop": true },
    "sit":   { "row": 2, "frames": 4, "fps": 4,  "loop": true },
    "sleep": { "row": 3, "frames": 4, "fps": 3,  "loop": true },
    "drag":  { "row": 4, "frames": 2, "fps": 6,  "loop": true },
    "fall":  { "row": 5, "frames": 2, "fps": 8,  "loop": true },
    "happy": { "row": 6, "frames": 6, "fps": 10, "loop": false }
  },
  "tricks": ["confetti", "hearts", "quips"],
  "quips": ["hi!", "snacks?"]
}
```

Rules:

- **Required animations:** `idle` and `walk`. Everything missing falls back to `idle`. Authors can add more.
- **Direction:** the sheet is drawn facing right and Perch mirrors it with `scaleX(-1)`. `walk-left` is optional if the art is not symmetric.
- **Row per animation, frames left to right**, because it is the easiest thing for a non-programmer to author in any paint tool. A row's `frames` can be less than the sheet's column count.
- The layout is compatible with the Codex-pet atlas: a Codex pet's `pet.json` plus 8x9 grid can be converted by a fixed mapping (`running-right` to `walk`, `waving` to `happy`, `jumping` to `jump`, `failed` to `fall`, `waiting` to `sit`). I would ship that as an import in v1.x, once the mapping is checked against real packs.
- **Safety:** validate with a schema, copy the pack into the app's data folder, and allow only `.json`, `.png` and `.webp` files. Reject paths outside the folder. Cap the sheet size.
- **Also useful:** an in-app "Pet preview" that plays each row, and a one-page doc with a template PNG grid.

### Importers (rank by value)

1. **Aseprite JSON** (`frameTags`): the de facto sprite-sheet standard, though not formally documented, and exports vary between hash and array layouts [search: https://community.aseprite.org/t/simplified-spritesheet-json/23387]. Support the array layout with tags. Good for pixel artists.
2. **GIF import:** decode with Chromium's built-in WebCodecs `ImageDecoder` [inferred from the Chromium API; verify in Electron], and repack the frames into one sheet as a single `idle`/`walk` loop. It lets anyone make a pet from a meme in 10 seconds. QimoBar (Tauri 2) already sells "GIF pets" [search: https://github.com/Picrew/QimoBar].
3. **Shimeji packs:** `shime1.png` to `shime46.png` plus XML [doc: https://github.com/gil/shimeji-ee]. The XML behaviour language is large, so I would only map the common frames to `idle`, `walk`, `sit`, `drag` and `fall`, and ignore the XML. Do **not** bundle Shimeji fan packs. Many are copyrighted characters, so users bring their own.
4. **Codex-style pets:** see above.
5. Live2D (BongoCat) is a different technology and out of scope.

---

## 4. Tap tricks (ranked by delight / effort)

All of these run inside Perch's own windows. None need OS permissions unless noted.

| # | Trick | Delight | Effort | Permission? | Notes |
|---|---|---|---|---|---|
| 1 | **Hearts float up** (click or petting) | High | Low | No | The canonical "it likes me" feedback. |
| 2 | **Confetti burst** | High | Low | No | A small canvas particle system, created only while active. |
| 3 | **Speech-bubble quips** | High | Low | No | Per-pet quip list from `pet.json`. Bubble must be included in the click region (`setShape` on Linux). |
| 4 | **Sleep with Zzz** (long idle, or a "nap" trick) | High | Low | No | Also the best CPU saver. |
| 5 | **Happy hop / backflip** | High | Medium | No | Needs a `happy` row or a procedural transform (rotate + translate). The procedural one works for any sprite. |
| 6 | **Chase the cursor** (oneko-style) | High | Medium | No on macOS/Windows | Polls `screen.getCursorScreenPoint()`. Not available on native Wayland. The oneko classic. |
| 7 | **Fetch a ball** (the pet runs after a thrown ball) | High | Medium | No | Drag-throw physics from the drag you already have. |
| 8 | **Rain of mini pets** | Medium-high | Medium | No | Spawn 20 copies of the pet's `idle` frame with gravity. Cheap once the particle code exists. |
| 9 | **Fireworks** | Medium-high | Medium | No | Another particle preset. |
| 10 | **Leaves a sticker / poops / paw prints** | Medium | Medium | No | Persistent items on the overlay. Needs a cleanup rule so they do not pile up. |
| 11 | **Screen-shake** | Medium | Low | No | Shake the overlay content only. Moving other apps' windows needs Accessibility permission, so avoid it. |
| 12 | **Double-click and long-press variants** (double-tap is a bigger effect, long-press is petting) | High | Low | No | Multiplies tricks 1 to 11 without new art. |
| 13 | **Eats food dropped on it / feeding** | Medium | High | No | Brings in needs-state as VPet does. A v2 candidate. |
| 14 | **Grabs the cursor and drags it** (Goose-style) | High but intrusive | High | Yes (Accessibility on macOS) | Avoid for v1. |
| 15 | **Reacts to typing / keystrokes** (BongoCat-style) | High | Medium | Yes (Input Monitoring on macOS, global hooks) | Avoid for v1. |

**v1 set:** 1, 2, 3, 4, 5 (procedural), 6, 7, 11, and the double-click and long-press variants (12). Let users enable or disable each trick individually, which is what "pick which tricks" means.

---

## 5. Packaging

### Electron (electron-builder)

- **macOS:** `dmg` and `zip`, arm64 and x64 (or universal).
- **Windows:** `nsis` (the electron-builder default), optionally `portable`. [search: https://electron.build/configuration/nsis]
- **Linux:** `AppImage`, `deb`, and optionally `rpm`, `snap`, `flatpak`. [doc: https://www.electron.build/linux]
- **Auto-launch at login:**
  - `app.setLoginItemSettings({openAtLogin: true})` works on macOS and Windows only. It is not listed for Linux. `openAsHidden` was removed in Electron 45. [doc: https://www.electronjs.org/docs/latest/api/app]
  - On Linux, write an XDG autostart entry: `~/.config/autostart/perch.desktop`. For AppImage, `Exec` must point at `process.env.APPIMAGE`, not at the temporary mount path. [inferred; verify]
  - Since Perch has no main window, it should start straight to the tray and overlay.
- **Single instance:** `app.requestSingleInstanceLock()`, and a second launch opens the settings window. This also rescues users with no visible tray.
- **Unsigned caveats**
  - **macOS:** Keepwatch ships with a Developer ID [doc: Keepwatch README], so sign and notarize Perch with the same account. This avoids the "app is damaged" dialog. electron-builder ad-hoc signs arm64 and universal builds, and does not sign Intel-only builds, when no identity is set. Ad-hoc signed apps cannot be notarized or distributed to others, and Electron's own docs warn that unsigned apps behave inconsistently. [search: https://www.electronjs.org/docs/latest/tutorial/code-signing] Unsigned first-run workarounds changed in recent macOS (System Settings, Privacy & Security, "Open Anyway"). Check on macOS 15 before documenting.
  - **Windows:** unsigned NSIS installers show SmartScreen "Unknown publisher". EV certificates no longer bypass SmartScreen on their own [search]. Options are Azure Artifact Signing or a standard cert, or accept the warning for a hobby release and document it.
  - **Linux:** AppImage needs FUSE on some distros (Ubuntu 24.04 needs `libfuse2`). WindowPet's issues #9 and #10 show Ubuntu 24.04 `.deb` and AppImage failures [doc: https://github.com/SeakMengs/WindowPet/issues], so test on a stock Ubuntu 24.04 VM.
- **Auto-update:** `electron-updater` works for NSIS, AppImage, and signed macOS builds. An unsigned macOS app cannot auto-update. Defer.
- **CI:** build each OS on its own GitHub Actions runner. You cannot build a signed macOS app on Linux.

### Tauri v2 (for comparison)

- Needs Rust via `rustup`, plus WebKitGTK 4.1 on Linux, Xcode CLT on macOS and MSVC build tools plus WebView2 on Windows [doc: https://v2.tauri.app/start/prerequisites/]. The dev machine has none of the Rust parts, so it would be a first-hour tax.
- Pros: binaries are much smaller and RAM use is lower, and WindowPet and BongoCat prove the concept. Cons: the system webview differs per OS (WebKit on macOS and Linux), so rendering and transparency bugs differ between platforms, and a Rust learning curve for window logic. WindowPet's Linux issue list is a warning [doc].

---

## 6. Stack comparison

| | Electron | Tauri v2 | Other (Flutter, native per-OS) |
|---|---|---|---|
| Needs Rust? | No | **Yes, to develop** | No (but needs Dart, or three codebases) |
| Dev machine fit | Node 22 and npm only | Needs a Rust install | Different toolchains |
| Rendering consistency | Same Chromium on all OSes | System webview differs per OS | Varies |
| Click-through | `forward` (mac and Win), `setShape` (Win and Linux) | `set_ignore_cursor_events`, polling patterns | Native APIs, per OS |
| Tray | Mature; Linux notes above | Mature; no click events on Linux | Varies |
| Size / RAM | Larger | Smaller | Varies |
| Community prior art | Few Electron pets found | WindowPet, BongoCat | VPet (WPF, Windows only) |

**Verdict:** Electron. The main reason is the Rust constraint, and the second is identical rendering of a transparent canvas on all three OSes, which is exactly where the Tauri-based WindowPet has open bugs. Revisit Tauri if binary size becomes a user complaint.

---

## 7. Recommendation and architecture

### Stack

Electron (current stable, 38.2 or newer for Wayland behaviour), TypeScript, Vite for the renderer builds, electron-builder, plain Canvas 2D or DOM `<div>` sprite for the pet, a tiny particle engine for effects. Settings UI in React or Svelte (any lightweight framework), `electron-store` or a JSON file for settings, `zod` for pack validation. No Rust.

### Processes

```
main process
  - app lifecycle, single-instance lock, dock hidden on macOS
  - tray + context menu (rebuilt on every state change)
  - OverlayManager: one transparent BrowserWindow per display
  - PetBrain: position, velocity, state machine (idle / walk / sit / sleep / drag / fall / trick)
       - owns global DIP coordinates and hands the pet between displays
       - edge/taskbar detection from display.bounds vs workArea
  - Cursor poll (~30 Hz, only when needed), powerMonitor pause
  - PackManager: load, validate and copy pet packs, importers
  - Settings store + IPC
overlay renderer (per display, click-through)
  - draws the pet, bubble and effects; reports pixel-hit and tap events
  - effects layer created on demand
settings window (normal window, opened from tray)
  - pet picker and uploader, tricks on/off, behaviour sliders
    (activity level, speed, size, sleep after N min), multi-monitor
    choices, "show over full-screen apps", launch at login, pause
```

The state machine lives in main so the pet stays consistent across displays. The renderer only draws and forwards input.

### Settings (matches the "behaviour settings" brief)

Pet choice, size, speed, activity level (calm to chaotic), per-trick toggles, quip list, "stay on taskbar only vs roam the screen", "only on display N", "hide when a full-screen app is active", launch at login, pause for 1 hour, and "quiet mode".

### Tone

Keepwatch's README is plain and feature-forward (bold one-line features, a short list under each heading, honest "Beta" blockquotes). Perch's menu and README should follow that: short, concrete, no hype.

### v1 scope vs later

**v1**
- macOS, Windows, and Linux (X11 and XWayland)
- Overlay per display, walking, edge and taskbar sticking, drag and throw, fall
- 3 to 5 bundled original pets (originals only, no third-party IP)
- Tray menu with pet, tricks, size, pause, launch at login, settings
- Tricks 1 to 7 and 11, plus double-click and long-press variants
- `pet.json` plus sheet, with an "import folder" button and a validator
- Unsigned or signed `dmg`, `nsis`, `AppImage` and `deb`

**v1.x**
- Aseprite JSON import, GIF import, Codex-pet atlas import
- Pet gallery (links, not bundled third-party art)
- Multiple pets at once

**Later (v2+)**
- Perching on other windows (native module, opt-in permission)
- Needs and feeding, sound, rain of mini pets, fireworks
- Auto-update
- Pet reacts to AI-agent activity (the 2026 trend; a natural tie-in for a Keepwatch user)
- Native Wayland path, possibly via a GNOME extension or layer-shell

---

## 8. Open items to test on real hardware before committing

1. Click-through plus `setShape` on Ubuntu 24.04 (GNOME on XWayland and X11) and KDE.
2. A macOS `panel` window over native full-screen apps on macOS 15 and 26, with and without `app.dock.hide()`.
3. Mixed-DPI two-monitor setup on Windows (overlay per display, seam hand-off).
4. Idle CPU with a 1-pet, 2-display setup, with and without `backgroundThrottling`.
5. Whether `ImageDecoder` GIF decoding is available in the chosen Electron version.
6. Whether the Codex-pet v2 sheet's two extra rows are named anywhere official.

---

## Sources

Official docs and primary repos
- Electron custom window interactions: https://www.electronjs.org/docs/latest/tutorial/custom-window-interactions
- Electron BrowserWindow: https://www.electronjs.org/docs/latest/api/browser-window
- Electron BaseWindow: https://www.electronjs.org/docs/latest/api/base-window
- Electron Tray: https://www.electronjs.org/docs/latest/api/tray
- Electron app (login items): https://www.electronjs.org/docs/latest/api/app
- Electron Wayland talk: https://electronjs.org/blog/tech-talk-wayland
- Electron issue 1335 (Linux click-through): https://github.com/electron/electron/issues/1335
- electron-builder Linux: https://www.electron.build/linux
- Tauri prerequisites: https://v2.tauri.app/start/prerequisites/
- Tauri system tray: https://v2.tauri.app/learn/system-tray/
- get-windows: https://github.com/sindresorhus/get-windows
- WindowPet: https://github.com/SeakMengs/WindowPet (issues via `gh`)
- BongoCat: https://github.com/ayangweb/BongoCat
- VPet: https://github.com/LorisYounger/VPet
- Shimeji-ee (gil fork): https://github.com/gil/shimeji-ee
- eSheep: https://github.com/Adrianotiger/desktopPet
- Desktop Goose: https://samperson.itch.io/desktop-goose
- Codex-pet format: https://raw.githubusercontent.com/sereinmono/dsh-desktop-pet/HEAD/docs/adding-a-pet.md and https://raw.githubusercontent.com/crafter-station/petdex/main/README.md
- Petty: https://github.com/LeslieLeung/petty
- GNOME Wayland always-on-top: https://discourse.gnome.org/t/any-way-to-set-window-always-on-top-programmatically/31579
- Apple forum on overlays above full-screen Spaces: https://developer.apple.com/forums/thread/826308
- Aseprite JSON discussion: https://community.aseprite.org/t/simplified-spritesheet-json/23387
