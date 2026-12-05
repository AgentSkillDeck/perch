# Focus together (work-along sessions)

Opt-in: turn on **Focus together** in the Den's Menu bar pane. Until then nothing about it shows, and nothing runs.

## What the user sees

- In the menu-bar popover: **25 min**, **50 min**, or your own number of minutes (5–120), then a short break (5 after 25, 10 after 50, otherwise a fifth of the time, 3–15 min).
- While the focus part runs, every pet sits calmly and watches, with a small open book by the lead pet's feet. It stays quiet: no unprompted bubbles, sounds, set pieces, wandering or cursor chasing. The status header says "Mochi is working alongside you 📖" and when it ends.
- At the end the pet gets one **focus treat** straight away. It cheers once (a wave and one short line) when you next stop typing for a few seconds. If you are still typing 10 minutes later, the cheer is dropped. It never cheers through shy mode, Quiet, quiet hours, a pause, full screen or a recording.
- A sticky note holds up to three short to-dos (80 characters each). Ticking one off gets a small silent hop.
- "4 focus days together · 2 today 🌱" is the streak. It counts days with a finished session. A missed day just pauses it: nothing resets, and no copy says "lost" or "broken".

## Rules (src/shared/focus.ts, pure, tests/focus.test.ts)

- Focus time is added up from timestamps (`workedMs` grows by the time between ticks). It never counts ticks down.
- **Away:** when `powerMonitor.getSystemIdleTime()` reaches 120 s (the pet's own "away"), the session pauses. The idle time already counted is taken back, because the user left at `now - idle`. When they're back, only the seconds since their first input count.
- **Sleep, lock, quit:** a gap of more than 90 s between ticks isn't counted. `suspend` and `lock-screen` pause it until `resume` or `unlock-screen`. A session saved at quit carries on at the next launch, without the time Perch was closed.
- A clock set backwards adds nothing. The break runs on the wall clock (walking away is the point of a break).
- No keylogging and no new permissions: the only input is the system idle time Perch already reads.

## Main side (src/main/focus.ts)

`FocusKeeper` keeps the data in `focus.json` in userData (written via tmp file and rename). It runs one `setTimeout` (15 s, or sooner at the phase end), and only while a session or a pending cheer exists. With no session there are no timers.

`src/main/focus-flag.ts` holds `'off' | 'on' | 'away'`. `PetController.dnd()` includes it, so the existing interruption budget, household director, intro, greetings, season lines and sounds all go quiet with no extra checks. `manualQuiet()` is the old meaning (shy or Quiet). The opt-in Claude Code **Allow bubble** and the agent "done" notifications use it, so they keep working during a session: the user is still working with their agent.

The overlay prop is a static DOM glyph (`#focus-prop`), like the Zzz. It draws no frames, and the sitting pet falls into the render tier that draws nothing (`render-tiers.ts`).

## API for later features (collection album, care)

`FocusData` in `focus.json`:

| Field | Meaning |
|---|---|
| `treats` | unspent focus treats; `FocusKeeper.giveTreat()` spends one and feeds the pet its favourite through the normal care path |
| `treatsEarned` | every focus treat ever earned (never goes down): use this for an album or milestones |
| `sessions` | finished focus parts |
| `focusDays`, `lastFocusDay` | the gentle streak (local `YYYY-MM-DD`) |
| `today` | `{ day, sessions, minutes }` for the local day |
| `todos` | up to 3 `{ text, done }` |
| `session` | the running phase, or null |

Popover actions (validated in `parseMenuAction`): `focusStart {minutes}`, `focusStop`, `focusTreat`, `todoSet {index, text}`, `todoToggle {index}`, `todoClear`.
