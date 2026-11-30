# Perch

A small 3D pet that lives on top of your desktop. Tap it, squish it, throw it, talk to it. Everything is set from a menu-bar / system-tray icon.

Built with Electron, TypeScript and Three.js, packaged with electron-builder for macOS (dmg), Windows (nsis) and Linux (AppImage, deb). No native modules. No network access unless you turn on an AI brain or the voice model download. No OS permissions except the microphone, and only if you enable voice commands.

> Status: v1, developed and verified on macOS only. Windows and Linux builds compile in CI but have not been run on real hardware yet. See "What is untested" before trusting them.

## What it does

**A 3D pet on your desktop**
- Seven built-in pets, each procedurally built from Three.js geometry (no model files) with its own personality, motion and quips: **Mochi** the cat, **Blub** the slime, **Biscuit** the corgi (butt wiggle, tail helicopter, chases its tail), **Pip** the baby dragon (wing flaps, hop-walk, fire sneezes), **Quackers** the duck (waddle, panics), **Admiral** the penguin (belly slide), **Pond** the frog (big hops, throat pulse). Colour presets per pet.
- Walks along the bottom of the screen (on top of the Dock or taskbar), turns towards where it is going, glances at your cursor, blinks, breathes, sits, sleeps.
- Drag it anywhere and throw it; it tumbles, bounces with gravity and gets up dizzy after a hard landing.
- Walks across to another display when the screens touch at floor height. One click-through overlay per display.
- Three 2D pixel-art pets are kept as the `sprite` format example (Pixel Cat, Pixel Slime, Pixel Duck).

**Tap tricks** (pick which ones Random may use, or pin one)
- Hearts, Confetti (3D particles), Backflip (a real flip), Speech bubble, Fireworks, Zoomies, Fetch (3D ball; click it to kick), Pet rain (mini 3D copies), Stickers, Screen shake (overlay only), Spin (turntable), Dance (music notes, species flavour), Wave.
- Double tap → Confetti. Press and hold → **squish**. Drag → pick up and throw.

**Stress relief** (tray › Stress relief)
- **Squish**: press and hold to squash the pet like a stress ball; it boings back with a jelly wobble when you let go.
- **Bonk**: rapid taps escalate: offended ("hey."), then dizzy with orbiting stars, then a dramatic faint, then it gets back up.
- **Pet it**: rub back and forth over it for hearts and a happy face (purr, wag or wiggle by species).
- **Breathe with me**: a minute of 4-7-8 breathing; the pet inflates and deflates with "breathe in… / hold… / breathe out…" bubbles.
- **Bubble wrap**: a sheet drops next to the pet; pop bubbles with clicks, the pet cheers, confetti when you finish.
- **Party mode**: everything at once, briefly, with disco lights on the pet.
- **Stretch reminders** (off by default) at an interval you set. Quips are kind and a bit silly ("I believe in you. also I ate a sock.").
- **Sounds** (off by default): boing, pop, quack, purr, sneeze and friends, synthesized with WebAudio. No audio files.

**Menu-bar / tray menu**
- Pet (with Colour), Tap does, Tricks, Stress relief, Size, Speed, Quality (Low turns off antialiasing and the shadow and caps at 24 fps), Behaviour, Brain, Voice.
- Talk to <pet>…, Pause / Resume, Bring pet here, Import pet…, Open pets folder, Settings…, Launch at login, About, Quit.
- Everything is in the context menu, rebuilt after every change, so it works on Linux desktops that never send tray click events.

**Custom pets**
- Primary format: a folder with `pet.json` and a rigged **glTF/GLB** model; `pet.json` maps Perch states to the model's clip names and Perch crossfades between them. The 2D sprite-sheet format still works (`"type": "sprite"`).
- `Import pet…` validates the pack and tells you exactly which key is wrong. Packs are copied into the pets folder and served over a private `perch-pet://` scheme (path-traversal checked, allow-listed file types).
- [docs/PET_FORMAT.md](docs/PET_FORMAT.md) has the format, where to get free rigged models, and Blender/Mixamo export steps. [examples/gltf-pet](examples/gltf-pet) and [examples/my-first-pet](examples/my-first-pet) are starters.

**Light on the CPU**
- The pet renders into a small WebGL canvas sized to its box: 30 fps while moving (24 on Low), about 10 fps idle, 2 fps asleep, nothing while paused or when the window is hidden.
- The full-screen effects layer runs `requestAnimationFrame` only while an effect is alive, then stops and clears.
- Main ticks the state machine at 30 Hz only while the pet is moving, 4 Hz otherwise. Pauses on lock screen and system sleep.

## Smart replies (AI brains)

Off by default. When on, the pet's lines come from an AI you already have, using your existing login, and the pet performs the action the AI picks (wave, backflip, hearts, sleep…). Everything is validated against a whitelist; the model can never run anything.

- **Providers**: Claude Code (`claude -p`, all tools disabled), Codex CLI (`codex exec` in a read-only sandbox), Gemini CLI (`gemini -p` in approval mode "plan"), Ollama (local HTTP, nothing leaves the machine), and Local only (the built-in lines). Tray › Brain lists them; missing ones are greyed out with the reason, and "Rescan brains" looks again. Auto picks the first available in that order.
- **Cost and speed**: a live call costs one short request on your subscription or usage. Measured on this machine: Claude haiku about 3–4 s, Codex about 7–8 s per reply, so taps never wait for the AI. Taps use a per-species cache of pre-generated lines (refilled in the background, ten at a time, rate limited) plus offline seed lines; live calls only happen when you type or speak to the pet. Caps: one request at a time, at least 5 s apart, at most N per hour (default 30, in Settings).
- **Privacy**: what is sent is the pet name and species, the time of day, the event (tap, squish, bonk, message, idle, morning, voice) and the text you typed or said, plus the last six turns of the chat (kept in memory only). Never the screen, files, window titles or clipboard. A one-time dialog explains this when you turn it on.
- **Guard rails, honestly**: Claude Code runs with `--tools ""` and a JSON schema. Codex cannot fully turn tools off; Perch runs it with `--sandbox read-only --ephemeral --ignore-user-config` inside an empty temporary folder, which is the guard. Gemini CLI has no schema flag, so its output is parsed tolerantly. All CLIs are spawned with argument arrays, never shell strings, with a 20 s timeout and a 64 KB output cap.
- **Text chat**: tray "Talk to <pet>…" or double-tap-and-hold opens an input next to the pet; Esc closes it. The pet shows a thinking face, then answers in its bubble.
- **Voice output**: tray › Voice: Off, Gibberish (Animal Crossing style WebAudio blips, per species) or Read aloud (Web Speech `speechSynthesis` with a local voice; if the system has no voices, text only).
- `PERCH_FAKE_BRAIN=1` returns canned replies without spawning anything (used by tests and demo mode).

## Voice commands

Off by default. Push-to-talk only: the mic is opened when you press **Ctrl+Alt+Space** (a global shortcut, no Accessibility permission), choose tray › Listen…, or hold Alt/Option while clicking the pet; it stops when you press again or after 1.5 s of silence, and the stream is released immediately so the OS mic indicator turns off.

- Speech is recognised **locally** with Whisper via `@huggingface/transformers` (`whisper-tiny.en` by default, about 41 MB; `whisper-base.en`, about 77 MB, in Settings), on WebGPU when available, else WASM. The model is downloaded from Hugging Face once, only after you enable the mic, and cached in Electron's storage. The ONNX runtime (about 27 MB, 7 MB compressed) comes from jsDelivr on first use.
- Common commands run instantly without any AI: dance, backflip, spin, sit, go to sleep, wake up, come here, go left/right, party, breathe with me, bubble wrap, switch to dragon/dog/…, be quiet / unmute, hide / pause / resume, bigger / smaller. Loose phrasing works ("can you dance for me"). Anything else goes to the brain as a chat message, if Smart replies is on.
- What it heard is shown briefly under the pet.
- macOS asks for microphone permission when you enable it (`NSMicrophoneUsageDescription` and the audio-input entitlement are set). On Windows and Linux a denied mic shows a short error and nothing else happens.

## How click-through works

The overlay windows are transparent, frameless, non-focusable and always on top (`screen-saver` level; `panel` type on macOS so they float over full-screen Spaces).

- **macOS / Windows:** the window starts with `setIgnoreMouseEvents(true, { forward: true })`. The renderer gets forwarded `mousemove` events, hit-tests the pet (reads the rendered alpha for 3D, the sprite's pixels for 2D) plus the ball, stickers, bubble wrap and chat box, and asks main to flip `setIgnoreMouseEvents(false)` only while the cursor is over something clickable.
- **Linux (X11 / XWayland):** `forward` is not supported, so the renderer sends the rects to keep (pet, bubble, bubble wrap, chat, interactive objects) and main applies `win.setShape()`. While an effect is alive the shape covers the whole window, the window ignores mouse events, and main polls the cursor at 30 Hz to re-enable them over the pet. Untested on real hardware.
- `-webkit-app-region` is never used on the overlay.
- WebGL in a transparent window: both canvases use `alpha: true`, `premultipliedAlpha: true` and `setClearColor(0x000000, 0)`; the window itself is `transparent: true`. Verified by screenshot on macOS.

## Linux notes

- Perch forces XWayland: `app.commandLine.appendSwitch('ozone-platform', 'x11')` at the top of main, and the packaged desktop entry passes `--ozone-platform=x11`. If you launch the binary some other way, set `ELECTRON_OZONE_PLATFORM_HINT=x11`. Native Wayland has no always-on-top and no click-through forwarding, so it is not supported.
- GNOME shows no tray icon without the AppIndicator extension (Ubuntu ships it on; stock GNOME does not). Launch Perch a second time to open Settings.
- Launch at login writes `~/.config/autostart/perch.desktop`; for AppImage it points at `$APPIMAGE`.
- No compositor means no transparency. AppImage needs FUSE (`libfuse2` on Ubuntu 24.04).

## Build

```sh
npm install
npm run typecheck        # tsc for main/preload/shared/scripts/tests and for the renderer
npm test                 # vitest: pack validation, settings migration, state machine, tricks, zip, brain, intents, STT gate
npm run build            # tsc → out/main, out/preload; vite → out/renderer
npm run dev              # build and run
npm run demo             # build and run with --demo: cycles pets and tricks every 3 s, fake brain
npm run dist             # dmg / nsis / AppImage + deb into dist/
npx vite --config vite.preview.config.ts   # rig preview page: http://localhost:5179/?rig=dog&anim=walk or ?grid=1
npx tsx src/main/brain/smoke.ts claude     # one real brain call, prints the parsed JSON and latency
```

Unsigned local package check: `CSC_IDENTITY_AUTO_DISCOVERY=false npx electron-builder --mac --dir`. Nothing is signed or notarized; on macOS an unsigned build needs "Open Anyway" in System Settings › Privacy & Security, and on Windows SmartScreen will warn.

## Layout

- `src/main`: app lifecycle, single instance, global shortcut, consent dialogs (`index.ts`); tray; overlay windows per display; pet controller (ticks the state machine, routes gestures, tricks, chat and voice intents, demo mode); pack manager + `perch-pet://`; settings store; login item; settings window; IPC with input validation; `brain/` (providers, detection via the login shell, rate limiter, line cache, CLI runner).
- `src/shared`: pure modules used by both processes and the tests: `state-machine.ts`, `tricks/` (one file per trick, hidden reactions in `reactions.ts`, the registry in `index.ts`), `pet-format.ts`, `settings.ts` (v3, `migrate()`), `breathing.ts`, `intents.ts`, `brain-types.ts` (prompt builder, reply parser/validator), `pet-colors.ts`, `zip.ts`, `ipc.ts`.
- `src/renderer/overlay`: `pet3d.ts` (Three.js pet renderer, glTF adapter), `pets/` (seven procedural rigs + `rig-utils.ts`), `effects3d.ts` (instanced particles, mini pets, ball), `sprite.ts` (2D path), `gestures.ts`, `main.ts`. `src/renderer/voice`: `stt.ts` (Whisper), `tts.ts` (speech + gibberish), `sfx.ts`. `src/renderer/settings`: the settings page. `src/renderer/preview`: dev rig preview.
- `scripts`: zero-dependency PNG/ICO encoder and the 2D pixel-art generators. `resources/pets`, `resources/icons`, `build/icon.png`: committed.
- `tests`: vitest suites (310 tests). `docs/PET_FORMAT.md`, `examples/`.

Security: `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true` on every window; every IPC payload is type-checked in main; settings are sanitized field by field; AI output is whitelisted before anything acts on it.

## What is untested

Honest list. Everything below compiles and is covered by unit tests where the logic is pure, but has not been exercised on the real platform.

- **Windows:** nothing has been run on Windows. `setIgnoreMouseEvents(forward)`, the `.ico` tray icon, NSIS packaging, `setLoginItemSettings`, `where claude` detection and the mic flow are per docs only.
- **Linux:** nothing has been run on Linux. The `setShape` click-through path, the effects-alive cursor polling, AppIndicator tray, XDG autostart, AppImage/deb packaging and the ozone switch are untested. Native Wayland is unsupported by design. WebGL transparency on Linux depends on the compositor.
- **Multi-monitor:** hand-off logic is unit-tested with synthetic displays; only run on a single-display Mac. Mixed-DPI seams on Windows are a known risk.
- **macOS full-screen Spaces:** `type: 'panel'` + `visibleOnFullScreen` is set, but not checked against another app's native full-screen Space.
- **Mouse interaction on macOS:** rendering, tricks and pet cycling were verified via `--demo` and screenshots; taps, squish, drag, petting, bubble wrap and the chat box were not driven by a real mouse in this session.
- **Voice:** the mic capture, Whisper download and transcription, and the RMS silence thresholds have not been run end to end; the intent parser and the "never load STT while the mic is off" rule are unit-tested. Gibberish and sound-effect tone has not been listened to.
- **Brains:** Claude Code and Codex were smoke-tested live on this machine (see latencies above). Gemini CLI and Ollama were not installed here, so their flag sets and parsing are from documentation and mocked tests.
- **glTF packs:** the loader, clip mapping and crossfade are implemented but no real `.glb` was imported in this session.
- **Idle CPU** has not been measured.
- **Launch at login on macOS/Windows:** only enabled in the packaged app; not clicked through end to end.
- Not in v1: perching on other apps' windows, more than one pet at once, Shimeji/GIF/Aseprite import, code signing, auto-update.
