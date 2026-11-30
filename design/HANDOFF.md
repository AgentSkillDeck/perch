# Handoff: design to code (for the Fable coder)

Read `BEHAVIOUR_SPEC.md` §0 (the vocabulary) first. Everything else references it.

## Ground rules

- Every change is **additive**. Keep the signatures of `apply` and `step`, and keep the existing tests green.
- All new logic is **pure**, lives in `src/shared/`, takes `now`/`dt`/`Rng`, and has seeded vitest tests.
- `design/` is the source of truth. Code consumes it through a generator; nobody hand-copies data.

## Steps, in priority order

Each step lists its files (new files are marked NEW), what to do, and how it is accepted.

**P0: safety and correctness**

1. **Vocabulary and the species data pipeline.**
   - Files:
     - NEW `src/shared/behaviour/vocab.ts`
     - NEW `scripts/gen-species.ts`, which writes NEW `src/shared/species/generated.ts`
     - NEW `src/shared/species/index.ts` (`getSpecies(id)`)
     - `package.json`: add the script `gen:species`, and add it to `gen`.
   - What to do:
     - The generator embeds `design/species/*.json`, `design/prompts/seed-lines/*.json`, and each bible's Bible / Few-shot / Banned sections as typed consts. For each Banned entry it also emits a match form with any trailing `(…)` annotation stripped.
     - It does not use JSON imports, because main is built with `tsc` under NodeNext and the renderer with Vite.
   - Accept when:
     - `tests/behaviour/species.test.ts` passes (spec tests 37 to 39);
     - a test fails if `generated.ts` is stale (it re-runs the generator in memory and compares);
     - cat and slime colour ids equal the rig `colors`.

2. **Brain: strict schema, prompts, lanes and the distress check.**
   - Files:
     - `src/shared/brain-types.ts`: `MOODS` becomes the 8 values; `buildPrompt` is replaced.
     - NEW `src/shared/brain-prompt.ts`: `renderSystemPrompt`, `renderUserPrompt`, `sanitizeUserText`, the angle and length pickers.
     - NEW `src/shared/brain-schema.ts`
     - NEW `src/shared/safety.ts` and NEW `src/shared/safety-patterns.ts`
     - `src/main/brain/index.ts`: split into `askLive` and `runBatch`.
     - `providers/claude.ts`, `codex.ts`, `gemini.ts`, `ollama.ts`
     - NEW `resources/helplines.json`
   - What to do: follow `BRAIN_CALLS.md` §1 to §6 and `prompts/safety.md`. Chat and voice run in this order: `detectDistress`, then the existing `parseIntent` (`src/shared/intents.ts`), then the LLM. The distress check must come **before** `parseIntent`.
   - Codex needs:
     - `--output-schema`, with the file written in `prepare`;
     - `--ignore-rules`;
     - effort chosen through `pickCodexModel()`, never hardcoded to `minimal`.
   - The other providers:
     - **Claude:** strip `$schema` with `schemaForCli`.
     - **Gemini:** use `-o json --approval-mode plan`.
     - **Ollama:** send the schema object as `format`, plus `think: false` and `keep_alive`.
   - Accept when:
     - the tests in `BRAIN_CALLS.md` §7 and `safety.md` §6 pass;
     - a manual `claude` call and a manual `codex` call each return a schema-valid reply (`src/main/brain/smoke.ts`);
     - the build warns while `helplines.json.reviewedBy` is null.

3. **Settings v4 migration** (`src/shared/settings.ts`, `tests/settings.test.ts`).
   - What to do:
     - Add `dndUntil: number | null`.
     - Add `quietHours: { enabled: true, start: '22:00', end: '08:00' }`.
     - Add `reducedMotion: 'system' | 'on' | 'off'`, default `'system'`.
     - Add `gentleMode: false`, `mischief: false` and `kidMode: true`.
     - Add `petNames: Record<string, string>`.
     - Remove `brainTapRatio`.
   - Accept when:
     - a v3 object migrates with every v3 value preserved and `brainTapRatio` gone;
     - garbage values fall back to defaults;
     - `'25:00'` is rejected.

**P1: the behaviour core (pure)**

4. **Needs, mood, chooser, budget, activity, micro and lines.**
   - Files: NEW `src/shared/behaviour/{needs,mood,chooser,budget,activity,micro,interactions,rub}.ts` and NEW `src/shared/lines.ts`.
   - What to do: implement exactly the signatures in BEHAVIOUR_SPEC §3 to §9 and §11.
   - Accept when: spec tests 1 to 36 pass. Use `mulberry32` in `tests/helpers/rng.ts`.

5. **State-machine integration** (`src/shared/state-machine.ts`, `tests/state-machine.test.ts`).
   - What to do:
     - Add `PetState.behaviour` and `TrickState.anim`.
     - Add the `PetEnv` fields `choose`, `systemIdleMs`, `travelAllowed` and `nowMs`.
     - Add the actions `behave` and `react`.
     - Implement the body to mode mapping in §2 and the `animationFor` precedence.
     - The hard-sleep rule (§8.3) applies only when `systemIdleMs` is defined.
   - Accept when:
     - every existing test passes unchanged;
     - new tests cover each `body` mapping;
     - `travelAllowed: false` never produces walk or run;
     - with `choose` absent, the legacy `decide()` still runs.

**P2: wiring in main**

6. **Pet controller** (`src/main/pet-controller.ts`, `src/main/index.ts`).
   - What to do:
     - Own `NeedsState`, `ChooserMemory`, `InteractionState`, `BudgetState` and `ActivityState`.
     - Persist them to `userData/behaviour-state.json` every 60 s and on quit.
     - Poll `powerMonitor.getSystemIdleTime()` every 5 s.
     - Subscribe to `lock-screen`, `unlock-screen`, `resume` and `user-did-become-active`.
     - Pass `env.choose`.
     - Replace the `handleGesture` mapping with `route()` (§6). Keep "Tap does" for plain taps, and use `species.doubleTapTrick`.
     - Reduced motion comes from `systemPreferences.getAnimationSettings()`.
   - Add `mood`, `tempo`, `behaviourId`, `reaction` and `bonkLevel` to `PetSnapshot` (`src/shared/ipc.ts`).
   - Add a pre-ship seed-pack check: every seed line passes `filterOutput` in kid mode.
   - Accept when:
     - over a 30-minute silent run with `PERCH_DEMO` off, nothing repeats back to back and there is at most 1 set piece per 15 min;
     - eight rapid taps produce the bonk ladder, then a recovery;
     - locking the screen for 31 min and then unlocking plays the greeting.

7. **Tray and DND** (`src/main/tray.ts`, `src/renderer/settings/*`).
   - What to do:
     - Add a "Quiet ▸" submenu (30 min, 1 h, until tomorrow, off) and the global shortcut `Control+Alt+Q`.
     - Add the quiet-hours editor, the reduced-motion radio, and the Gentle mode, Mischief and Kid-safe replies checkboxes.
     - Turning on smart replies while kid mode is on shows a "grown-up confirm" dialog.
   - Accept when:
     - every unprompted event stops within one tick of entering DND, while taps still react without sound;
     - the settings window mirrors the tray.

**P3: renderer and rigs**

8. **Gestures** (`src/renderer/overlay/gestures.ts`, `src/renderer/overlay/main.ts`).
   - What to do:
     - Add `onPress` (the immediate squash acknowledgement) and `onLongPressEnd(heldMs)`.
     - Feed `rubStep` from the forwarded hover `mousemove` over the pet rect.
     - Send `squishStart`, `squishEnd` and `rub` over IPC. Add them to `GestureKind`.
   - Accept when:
     - a pointerdown visibly squashes within one frame;
     - a hover rub of 3 or more reversals starts petting, with the button up, on macOS and Windows.

9. **Micro-idle layer, anims and voice** (`src/renderer/overlay/main.ts`, `pets/*.ts`, `pets/types.ts`, plus the voice module).
   - What to do:
     - Drive the micro-idles from `dueMicros`.
     - Implement the NEW `ANIMS` per rig, following each species JSON `recipe`. Start with `loaf`, `groom`, `stretch`, `stare`, `hop`, `offended`, `shrug` and `puff`.
     - `pose.tempo` scales the time.
     - Gibberish and TTS take their parameters from `species.voice`. The existing `src/renderer/voice/tts.ts` maps as follows:
       - `tts.pitch` and `tts.rate` go to `VoiceProfile.pitch` and `.rate` (the values already match);
       - `gibberish.basePitchHz` goes to `blipHz`, and `wave` goes to the blip spec's `type`;
       - `pitchJitter` becomes `jitter` in semitones, ≈ `12·log2(1 + pitchJitter)`;
       - `syllablesPerSec` becomes `durMs + gapMs` ≈ `1000 / sps`;
       - `contour` sets the sign of `glide`: rise +, fall −, flat 0, and bounce or question alternate.
       - Keep `tts.ts`'s ear-tuned per-species blip specs wherever the JSON and the code disagree on feel.
   - Rename the rigs:
     - the duck becomes **Gerald**, because "Pip" is already the dragon;
     - the penguin becomes **Pascal**, because "Pingu" is a trademarked character.
     - Use `species.defaultName` and `species.tagline` as the source.
   - Accept when:
     - every `anim` named in the species JSON renders something different from `idle`;
     - with reduced motion on, nothing travels, flashes or spins.

**P4: line cache**

10. **Line pool and batch refill.**
    - Files:
      - **extend the existing** `src/main/brain/line-cache.ts`: keep its `species|trigger` keys and file shape; raise `DEFAULT_LOW_WATER` from 4 to 10 and `DEFAULT_MAX_PER_BUCKET` from 30 to 60; replace the species-agnostic `SEED_LINES` with the generated per-species seed packs; add `level`, `usedCount` and `lastUsedAt`, and use `pickLine` (mood preference, never the last 8);
      - the batch scheduler in `src/main/brain/index.ts`;
      - `acceptBatch` in `src/shared/lines.ts`.
    - What to do: follow `BRAIN_CALLS.md` §5.3 and `prompts/batch.md`.
    - Accept when:
      - taps never spawn a process (assert this in a test with a spy provider);
      - at most 20 batches a day;
      - no batch runs on battery or while the user is active;
      - with smart replies off, only seed lines are served.

## Things I decided that you might otherwise ask about

- **Taps stay instant.** A tap still runs "Tap does". The bonk ladder only takes over from the third tap within 1.5 s.
- **Petting is a hover-rub, not a pressed drag.** A pressed rub can never work, because the gesture tracker turns any pressed move over 4 px into a drag.
- **Mood split.** Reply moods are the 6 existing ones plus `gentle` and `concerned`. Body moods are a separate derived type.
- **No new trick ids.** LLM and seed actions use only existing tricks and existing rig anims.
- **Codex effort is `low` today.** `minimal` is rejected by every model on this account.
- **Only 988 and findahelpline.com ship.** Other helpline numbers stay unverified until a human reviews them.
