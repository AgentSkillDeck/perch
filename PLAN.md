# Perch — v1 plan

A small 3D pet that lives on top of your desktop. Tap it and it does something fun on screen; squish it, throw it, talk to it. Everything is set from a menu-bar / system-tray icon, in the style of Keepwatch. Runs on macOS, Windows and Linux.

> Revision history: the first cut used 2D sprite sheets. v1 as built renders the pet in 3D (Three.js) with procedural built-in rigs, adds stress-relief interactions, optional AI "brains" for smart replies, and local push-to-talk voice commands. The 2D sprite format is kept as a secondary pack type. v1.1 integrates the Opus design pack (`design/`): a needs/mood/utility-chooser behaviour core, the interaction router (bonk ladder, hover-rub petting, throws), interruption budgets, quiet hours and DND, reduced motion, gentle and kid modes, strict-schema prompts with a local distress check, distance-driven gaits, emoji, feeding, chat-style bubbles, and reactions to the user's AI coding agents. The sections below describe the design as built; `design/BEHAVIOUR_SPEC.md`, `design/BRAIN_CALLS.md` and `design/HANDOFF.md` are the detailed references.

Background and sources: [research/RESEARCH.md](research/RESEARCH.md).

## Stack

- Electron + TypeScript + Vite (renderer) + tsc (main/preload) + electron-builder. Three.js for the pet and effects (no native deps). `@huggingface/transformers` for local Whisper (pure JS/WASM).
- Targets: dmg (mac, arm64 + x64), nsis (win), AppImage + deb (linux).
- Tests: vitest. Scripts: `npm run dev`, `npm run typecheck`, `npm test`, `npm run build` (compile only), `npm run dist` (package).
- Security: `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true` where possible, a small typed `contextBridge` API only.
- No network access by default. Network only when the user turns on an AI brain (their own CLI login or local Ollama) or enables voice commands (one-time Whisper model download). No OS permissions except the microphone, only when voice commands are enabled. No Accessibility, Input Monitoring or Screen Recording.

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
- Rendering (3D): a pet-sized `WebGLRenderer` canvas (`alpha: true`, `premultipliedAlpha: true`, clear colour alpha 0) positioned with a CSS transform. Perspective camera, hemisphere + warm key + cool rim light, a blurred contact-shadow plane. Frame cap: 30 fps moving (24 on Quality › Low), ~10 fps idle, 2 fps asleep, 0 when paused or the window is hidden. Pixel hit-testing reads the rendered alpha. The full-screen effects layer is a second Three.js scene (orthographic, instanced particles, mini pet copies, a 3D ball) whose `requestAnimationFrame` loop runs only while an effect is alive. 2D `sprite` packs use the original canvas path.
- Built-in pets are procedural rigs (`src/renderer/overlay/pets/*.ts`): cat, slime, dog, dragon, duck, penguin, frog. Each implements `PetRig { root, update(pose, dt), setColor, colors }` and animates every state (idle breathing/blink, walk/run, sit, sleep, drag, fall, happy, dizzy, faint, squish, breathe, listen, think, dance, wave, spin, tailchase) plus glance-at-cursor and turn-towards-direction. Custom glTF models are adapted to the same interface with an AnimationMixer and 0.25 s crossfades.
- Input on the pet: pointer events. Single tap, double tap, press-and-hold = squish (≥500 ms), drag (moves > 4 px), rubbing back and forth = petting, Alt/Option-click = listen. Drag sends positions to main; release → `fall` with gravity and a tumble proportional to the throw.

**Linux / Wayland**
- Force XWayland: `app.commandLine.appendSwitch('ozone-platform', 'x11')` at the very top of main, AND `--ozone-platform=x11` in the electron-builder Linux desktop entry `Exec`, AND document `ELECTRON_OZONE_PLATFORM_HINT=x11`. Mark as untested.
- Tray: everything lives in `setContextMenu` (Linux has no tray click events). GNOME needs the AppIndicator extension; say so in the README.

## Tray menu (rebuilt with `setContextMenu` after every change)

```
Perch
──────────
Pet ▸            (radio: every installed pack; Colour ▸ presets for the built-in 3D pets)
Tap does ▸       (radio: Random trick, or one specific trick)
Tricks ▸         (checkbox per trick: which ones Random can pick)
Stress relief ▸  Breathe with me · Bubble wrap · Party mode · ✓ Stretch reminders · ✓ Sounds
Size ▸           (radio: Small 0.75x, Normal 1x, Large 1.5x, Huge 2x)
Speed ▸          (radio: Lazy, Normal, Zoomy)
Quality ▸        (radio: Low / High)
Behaviour ▸      ✓ Walk around  ✓ Sleep when idle  ✓ Chase cursor sometimes  ✓ Speech bubbles
Brain ▸          ✓ Smart replies · Auto / Claude Code / Codex / Gemini CLI / Ollama / Local only · Rescan brains · status line
Voice ▸          Off / Gibberish / Read aloud · ✓ Voice commands (mic) · Listen… (Ctrl+Alt+Space)
──────────
Talk to <pet>…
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

11. **Spin**: turntable. 12. **Dance**: bounce + sway with music notes, species flavour. 13. **Wave**.

Hidden reactions (not in menus, reached by behaviour): offended → dizzy → faint (bonk streak of 3 / 5 / 7 taps), purr (petting), boing (squish release), tailchase (cat/dog idle), firepuff (dragon idle).

Stress relief: squish (press and hold; jelly physics in the rig), petting, throw tumble, Breathe with me (3 × 4-7-8, ~57 s, bubble cues from `shared/breathing.ts`), Bubble wrap (DOM grid, pops with sound), Party mode (several tricks + disco lights), stretch reminders, WebAudio-synthesized sounds (off by default).

Gestures: single tap → setting "Tap does"; double tap → Confetti; press and hold → squish; double tap then hold → chat box; rub → petting; drag → pick up and throw.

## Pet packs (custom pets)

`pet.json` with `"type": "gltf"` (primary: a `.glb`/`.gltf` plus a `clips` map from Perch states to clip names; `idle` and `walk` required, fallbacks as for sprites), `"type": "sprite"` (below), or `"type": "procedural"` (a built-in rig by id). See docs/PET_FORMAT.md. Legacy sprite packs:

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

## Smart replies (brains)

- `src/main/brain/`: provider interface `{ id, name, detect(), ask(prompt, opts), buildArgs() }` for Claude Code, Codex CLI, Gemini CLI, Ollama and Local. Detection runs `command -v` through the login shell (GUI apps lack the shell PATH) with fallback dirs; cached; tray "Rescan brains".
- Shared prompt builder + JSON reply parser/validator (`shared/brain-types.ts`): `say` ≤ 140 chars, control chars stripped; `action` whitelisted (trick ids + sleep/none) else `none`; `mood`, optional `sound`. User text is fenced as data in the prompt.
- Measured: live calls take 3–8 s, so taps are served from a per-(species, event) line cache (offline seeds + background batch refills of 10 lines, rate limited); live calls only for typed/spoken chat. One request at a time, ≥ 5 s apart, ≤ N per hour.
- Off by default; one-time consent dialog naming the provider, its cost and what is sent. `PERCH_FAKE_BRAIN=1` for tests and demo.

## Voice commands

- Push-to-talk only (global shortcut, tray item, Alt-click). Local Whisper via `@huggingface/transformers` in the overlay renderer (WebGPU, else WASM), model downloaded on first use after the mic is enabled. Mic stream released after each utterance. macOS: `askForMediaAccess`, usage description, audio-input entitlement.
- `shared/intents.ts`: a fast local intent parser for common commands (unit-tested); everything else goes to the brain as chat.

## Behaviour core (v1.1, `src/shared/behaviour/`, pure)

- `vocab.ts` is the single vocabulary (needs, traits, body moods, reply moods, actions, sounds, triggers, anims); `scripts/gen-species.ts` embeds `design/species/*.json`, seed lines and bibles into `species/generated.ts` (a test fails when it is stale).
- `needs.ts` drift + interaction effects (30-minute offline cap); `mood.ts` ruffle decay, body mood, tempo; `chooser.ts` the utility score (curves, traits, gates, cooldown, recency, variety, fatigue, day flavour, mood bias, jitter) with a tempered softmax; `budget.ts` token buckets + quiet hours; `activity.ts` powerMonitor idle classes and the return greeting; `interactions.ts` the gesture router (bonk ladder, faints cap, throws, petting timers, line policy); `rub.ts` the hover-rub detector; `micro.ts` Poisson micro-idles; `lines.ts` least-recently-used line picking with mood preference and slots; `gait.ts` distance ÷ stride leg phase.
- The state machine gained `behaviour`, `behave`/`react` actions, `choose`/`systemIdleMs`/`travelAllowed` env fields and the body→mode mapping; legacy `decide()` still runs when `choose` is absent.
- Main (`pet-controller.ts`) owns the clock and all state, persists to `userData/behaviour-state.json`, polls `powerMonitor.getSystemIdleTime()` every 5 s, subscribes to lock/unlock/resume/user-did-become-active, and routes every unprompted thing through the budget, DND and quiet hours.

## Settings window

A small, clean window that mirrors the tray menu, plus: edit quips, idle-to-sleep minutes, per-trick toggles, preview of the selected pet, list of installed pets with Remove (user packs only).

## Verification

- `--demo` flag (and `PERCH_DEMO=1`): the pet runs every trick in turn every ~3 s and cycles through the built-in pets, with the fake brain, so a screenshot can prove the overlay renders a shaded 3D pet on a transparent background.
- vitest: pack validation (sprite, gltf, procedural), settings migration (v0→v3), state machine (incl. squish, reactions, hand-off), trick registry (all tricks run against a fake context), zip reader, brain parsing/validation/rate limiter/detection/provider args/line cache, intent parser, STT gate.
- `npm run typecheck && npm test && npm run build` must pass.
- GitHub Actions matrix workflow (macos, windows, ubuntu) that runs typecheck, tests and `electron-builder --dir`. Copy the shape of Keepwatch's CI. Do not push or create a remote.

## Not in v1

Perching on top of other app windows (needs native code + macOS permission), cursor grabbing, keystroke reactions, multiple simultaneous pets, Shimeji/GIF/Aseprite import, code signing and notarization, auto-update, always-on listening.
