# Perch — v1 plan

A small animated pet that lives on top of your desktop. Tap it and it does something fun on screen. Everything is set from a menu-bar / system-tray icon, in the style of Keepwatch. Runs on macOS, Windows and Linux.

Background and sources: [research/RESEARCH.md](research/RESEARCH.md).

## Stack

- Electron + TypeScript + Vite (electron-vite or plain Vite + tsc for main/preload) + electron-builder.
- Targets: dmg (mac, arm64 + x64), nsis (win), AppImage + deb (linux).
- Tests: vitest. Scripts: `npm run dev`, `npm run typecheck`, `npm test`, `npm run build` (compile only), `npm run dist` (package).
- Security: `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true` where possible, a small typed `contextBridge` API only.
- No network access. No OS permissions (no Accessibility, Input Monitoring, Screen Recording).

## Architecture

**Main process**
- Single-instance lock. On macOS `app.dock.hide()` (menu-bar app only).
- Settings: JSON in `app.getPath('userData')/settings.json`, versioned with a `migrate()` function. Defaults in one place.
- Pet packs: built-in packs in `resources/pets/`, user packs in `userData/pets/`. Served to renderers through a custom `protocol.handle('perch-pet', …)` scheme (no `file://`). Path traversal guarded.
- Pet state machine (pure TS module, unit-tested): `idle`, `walk`, `run`, `sit`, `sleep`, `drag`, `fall`, `trick`. Position, velocity, facing, current display. Gravity: the pet lands on the bottom edge of `display.workArea` (so it sits on the Dock / taskbar). Walks left/right, occasionally sits, sleeps after N minutes without interaction (if "Sleep when idle" is on). Main owns global position and hands the pet between displays.
- One overlay window per display (`screen.getAllDisplays()`), rebuilt on `display-added/removed/metrics-changed`. Only the overlay for the display the pet is on draws the pet; others stay empty (or only show effects that cross).
- Settings window (normal window, opened from tray "Settings…").

**Overlay window**
- Frameless, transparent, `hasShadow: false`, `focusable: false`, `skipTaskbar: true`, `resizable: false`, covers `display.bounds`.
- macOS: `type: 'panel'`, `setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true })`, `setAlwaysOnTop(true, 'screen-saver')`.
- Windows: `setAlwaysOnTop(true, 'screen-saver')`.
- Click-through (the usual bug, do it exactly this way):
  - mac/win: start with `setIgnoreMouseEvents(true, { forward: true })`. The renderer hit-tests the pet's rect (and any interactive effect objects, like the ball) on forwarded `mousemove`, and sends IPC `overlay:set-interactive(true|false)` only when the state changes. Main toggles `setIgnoreMouseEvents(false)` / `(true, { forward: true })`.
  - Linux: `forward` is not supported. Use `win.setShape([petRect])` updated as the pet moves (throttled), so only the pet's rect takes clicks. Document the fallback.
  - Never use `-webkit-app-region` on the overlay.
- Rendering: a pet-sized canvas positioned with CSS transform, drawing frames from the sprite sheet at the sprite's fps (not 60 fps). A full-screen effects canvas runs `requestAnimationFrame` only while an effect is alive, then stops. Pause rendering while asleep (just the slow Zzz loop) or when paused.
- Input on the pet: pointer events. Single tap, double tap, long press (≥500 ms), drag (moves > 4 px). Drag sends positions to main; release → `fall` with gravity.

**Linux / Wayland**
- Force XWayland: `app.commandLine.appendSwitch('ozone-platform', 'x11')` at the very top of main, AND `--ozone-platform=x11` in the electron-builder Linux desktop entry `Exec`, AND document `ELECTRON_OZONE_PLATFORM_HINT=x11`. Mark as untested.
- Tray: everything lives in `setContextMenu` (Linux has no tray click events). GNOME needs the AppIndicator extension; say so in the README.

## Tray menu (rebuilt with `setContextMenu` after every change)

```
Perch
──────────
Pet ▸            (radio: every installed pack)
Tap does ▸       (radio: Random trick, or one specific trick)
Tricks ▸         (checkbox per trick: which ones Random can pick)
Size ▸           (radio: Small 0.75x, Normal 1x, Large 1.5x, Huge 2x)
Speed ▸          (radio: Lazy, Normal, Zoomy)
Behaviour ▸      ✓ Walk around  ✓ Sleep when idle  ✓ Chase cursor sometimes  ✓ Speech bubbles
──────────
Pause / Resume
Bring pet here   (move pet to the display with the cursor)
Add another pet  (later: v1 can be one pet; keep the state machine multi-instance ready)
──────────
Import pet…      (choose a folder or .zip containing pet.json)
Open pets folder
Settings…
✓ Launch at login
About Perch
Quit Perch
```

Tray icon: macOS template image (`trayTemplate.png` + `trayTemplate@2x.png`, black + alpha), Windows `.ico`, Linux PNG. Generate them with a script; no external art.

## Tap tricks (v1, no permissions needed)

Each trick is a module with `id`, `name`, `run(ctx)`; registered in one list so adding one is a single file.

1. **Hearts**: hearts float up from the pet.
2. **Confetti**: confetti burst with gravity.
3. **Backflip / hop**: procedural squash, jump and spin of the sprite.
4. **Speech bubble**: a random quip from a user-editable list.
5. **Fireworks**: 2–3 bursts above the pet.
6. **Zoomies**: runs fast across the screen and back.
7. **Fetch**: throws a ball; the pet runs to it and brings it back. The ball can be clicked (interactive hit area).
8. **Pet rain**: a dozen mini copies of the pet fall from the top and bounce away.
9. **Stickers**: leaves a few emoji/stamp stickers on screen that fade after a while (click one to remove it early).
10. **Screen shake**: shakes only the overlay contents (the pet and effects), never other windows.

Gestures: single tap → setting "Tap does"; double tap → Confetti; long press → pet sits and purrs (hearts); drag → pick up and throw.

## Pet packs (custom pets)

Folder with `pet.json` + one sprite sheet (PNG or WebP):

```json
{
  "format": 1,
  "id": "pixel-cat",
  "name": "Pixel Cat",
  "author": "you",
  "sheet": "sheet.png",
  "frameWidth": 64,
  "frameHeight": 64,
  "scale": 1,
  "animations": {
    "idle":  { "row": 0, "frames": 4, "fps": 6 },
    "walk":  { "row": 1, "frames": 6, "fps": 10 },
    "run":   { "row": 2, "frames": 6, "fps": 16 },
    "sit":   { "row": 3, "frames": 2, "fps": 3 },
    "sleep": { "row": 4, "frames": 2, "fps": 2 },
    "drag":  { "row": 5, "frames": 2, "fps": 8 },
    "fall":  { "row": 6, "frames": 2, "fps": 8 },
    "happy": { "row": 7, "frames": 4, "fps": 10 }
  },
  "quips": ["meow", "feed me"]
}
```

- `idle` and `walk` are required. Any missing animation falls back to `idle` (and `run` → `walk`).
- Sprites face right; the app mirrors for left.
- Validator is pure TS and unit-tested; clear error messages shown in a dialog on import.
- Built-in pets are generated by a script (`scripts/gen-pets.ts`) that draws pixel-art frames to canvas/SVG → PNG, in exactly this format. At least two: a cat and a blob/slime. No fan art, no Shimeji art bundled.
- `docs/PET_FORMAT.md` explains it with a five-minute "make your own pet" guide, and `examples/my-first-pet/` is a working minimal pack.

## Settings window

A small, clean window that mirrors the tray menu, plus: edit quips, idle-to-sleep minutes, per-trick toggles, preview of the selected pet, list of installed pets with Remove (user packs only).

## Verification

- `--demo` flag (and `PERCH_DEMO=1`): the pet runs every trick in turn every ~3 s, so a screenshot can prove the overlay renders.
- vitest: pack validation, settings migration, state machine transitions, trick registry.
- `npm run typecheck && npm test && npm run build` must pass.
- GitHub Actions matrix workflow (macos, windows, ubuntu) that runs typecheck, tests and `electron-builder --dir`. Copy the shape of Keepwatch's CI. Do not push or create a remote.

## Not in v1

Perching on top of other app windows (needs native code + macOS permission), cursor grabbing, keystroke reactions, multiple simultaneous pets, Shimeji/GIF/Aseprite import, code signing and notarization, auto-update.
