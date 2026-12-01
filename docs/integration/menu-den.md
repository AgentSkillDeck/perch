# Integration notes: menu UI (popover, Den, native menu)

Branch `feat/menu-den`. This note is for whoever merges it next to the overlay/perf, main-process pollers/power, and auto-update branches.

## What landed

| Area | Files |
|---|---|
| Popover window, state, actions, today's stats | `src/main/menu/{index,popover-window,state}.ts` (new) |
| Pure helpers (placement, status text, action allow-list, need bars) | `src/shared/popover.ts`, `src/shared/menu-sections.ts`, `src/shared/day-stats.ts` (new) |
| Popover page and preload | `src/renderer/popover/*`, `src/preload/popover.ts` (new) |
| The Den (the Settings window, renamed) | `src/main/settings-window.ts`, `src/shared/settings-panes.ts`, `src/renderer/settings/{index.html,main.ts,home.ts,settings.css}`, `src/preload/settings.ts`, `src/shared/ipc.ts` |
| Native menu | `src/main/tray.ts` (rewritten), `scripts/gen-menu-icons.ts` (new), `package.json` `build` |
| Settings | `src/shared/settings.ts`: version **7**, `menuSections` |
| Capture | `scripts/capture/{shoot.cjs,settings-preload.cjs,backdrop.cjs,popover-real.mjs}` |

The Settings window file and exports keep their names (`openSettingsWindow`, `settingsWindow`, `SETTINGS_PANES`, `isSettingsPane`), so other code that imports them still compiles. `openDenWindow` is an alias.

## IPC

All handlers check the sender (top frame of the right window) and validate payloads with `parseMenuAction` in `src/shared/popover.ts`.

| Channel | Direction | Payload |
|---|---|---|
| `popover:state` | main → popover | `MenuState`, pushed before show, after the page loads, and on changes **only while visible** |
| `popover:act` | popover → main | `MenuAction` (full list: `MENU_ACTION_TYPES`) |
| `popover:height` | popover → main | measured content height, clamped 160–900 |
| `den:home` | Den → main (invoke) | returns `HomeState` (needs, today's stats, recent lines, the menu state) |
| `den:act` | Den → main | `MenuAction`: the play subset plus `openPrivacy` (`HOME_ACTION_TYPES`) |

Nothing in the popover polls. The Den's Home pane refreshes every 5 s, and only while Home is the visible pane and the window is visible.

## For the auto-update branch

Settings versions are agreed: this branch takes **7** (`menuSections`), the updater takes **8**. At merge, keep the v6→v7 body from here and put `migrateV7toV8` after it.

**Den, About pane.** The placeholder row has stable ids. Replace its contents, but keep the ids:

```html
<div class="row" id="updates-row">
  <div class="text"><span class="label">Updates</span><span class="help" id="updates-status">Version <span id="updates-version"></span>. …</span></div>
  <button id="updates-check" class="secondary small" disabled>Check for updates</button>
</div>
```

The Den renderer sets `#updates-version` from `SettingsSnapshot.version` on every render. Your code may overwrite `#updates-status` freely.

You'll need to add your channels (`updates:state`, `updates:check`, `updates:restart`, `updates:open-release`, push `updates:changed`) to `src/preload/settings.ts` and `SettingsApi`. Gate them in main with the same sender check as `settings:*`: `settingsWindow()?.webContents === e.sender` plus the top frame.

**Popover banner.** The popover has an empty `<div id="update-banner" hidden>` between the status header and the sections. Suggested wiring, so the popover stays push-only:

1. Add `update?: { version: string; notes: string; ready: boolean } | null` to `MenuState` (`src/shared/popover.ts`), and fill it in `buildMenuState` (`src/main/menu/state.ts`) from your `UpdateState`.
2. Call `menu.refresh()` (the `MenuHandle` returned by `installMenu`) when your state changes. It pushes only if the popover is open.
3. Add `updateRestart`, `updateLater` and `updateNotes` to `MenuAction`, `MENU_ACTION_TYPES` and `parseMenuAction`, and handle them in `runAction` (`src/main/menu/index.ts`). `tests/menu-popover.test.ts` checks that every action type is covered.
4. Render the banner in `src/renderer/popover/main.ts` `render()`. Keepwatch's `BannerView` look is: a tinted rounded box with a small text line and two small buttons.

**Native menu.** `TrayDeps.checkForUpdates?(): void` exists. Pass it in the `new PerchTray({...})` call in `src/main/index.ts` and "Check for updates…" appears above Quit (with an `update` template icon already generated).

## Behaviour notes

- **Tray clicks.** On macOS and Windows the tray has no `setContextMenu` (it would take the left click). `click` toggles the popover and `right-click` calls `popUpContextMenu`. On Linux the native menu is always the context menu. A click within 300 ms of a blur-hide is ignored, so clicking the icon while the popover is open closes it.
- **Opening the Den.** `second-instance`, macOS `activate` (Dock click, Finder relaunch) and a Windows/Linux tray double-click all open the Den. Opening the Den hides the popover.
- **Dock icon.** It is shown with `app.dock.show()` (awaited) before the Den shows, and hidden on `closed`.
- **Debug hooks.**
  - `PERCH_SHOW_POPOVER=1` opens the popover 1.5 s after start and keeps it open on blur (for screenshots and probes).
  - `PERCH_SHOW_POPOVER=once` opens it once and lets it behave normally.
- **Day stats.** These are kept in `userData/day-stats.json`. Counting uses one optional hook on the controller, `pet.onStat`. Agent time is accumulated from the poller's existing events, and no timer was added.
- **Menu icons.** `scripts/gen-menu-icons.ts` (part of `npm run build`) writes `resources/icons/menu/`. That folder is gitignored and shipped by the existing `resources/icons → icons` extraResource, so `electron-builder.yml` is untouched. It needs `sharp`; without it the build logs a warning and the menu has no icons.
- **Privacy links.** The old Watch ▸ submenu's status line, "Open mic/camera privacy settings" and "Install Keepwatch…" now live in two places: the popover's Privacy section (links under the tiles) and the Den's Privacy pane (a Status row). Both use one action, `openPrivacy {target: 'microphone' | 'camera' | 'keepwatch'}`. Main resolves the URL, gates it with `isAllowedExternalUrl`, and rescans the watch after the Keepwatch link.
- **Random tricks.** The popover's ✨ and the tray's "Random trick" call the new `pet.randomTrick()`, which uses the same pool as a tap (`disabledForRandom()`: reduced motion and the speech-bubble switch). "Take a nap" is in Trick ▸.
- **macOS app menu.** While the Den makes Perch a regular app, the menu bar shows a short App / Edit / Window menu (`Menu.setApplicationMenu`, set once in `settings-window.ts`), so copy and paste work in the Den's fields and Electron's default View/Help menus never show.
- **Linux.** The popover window is not created on Linux, where tray clicks never arrive, so it costs nothing there.
- **For the perf owner.** On macOS and Windows the popover is one always-resident hidden renderer, created at startup so it opens at once. It does no work while hidden: no timers, and pushes return early. The Den's Home 3D preview runs at 24 fps only while Home is visible.
- **Removed from the tray** (all are in the Den): Size, Speed, Quality, Behaviour, Watch, Brain, Voice, Tap does, Stress relief (now inside Trick ▸), Import pet, Open pets folder, the About dialog and "Add another pet".

## Custom colours (extra item)

- **Settings.** `petColors[id]` is now a preset id **or** `{ custom: { body, belly?, markings?, eyes? } }`. `savedColors[id]` holds up to 6 swatches. Both are validated in `src/shared/pet-palette.ts` and are hex only. They are folded into the unreleased v7, and old preset strings stay valid unchanged.
- **One generic rig path.** `pet3d.setColor(choice)` and `pet3d.load(pack, choice)` accept either form.
  - A preset id goes to `rig.setColor`.
  - A custom colour goes to `rig.applyPalette(derivePalette(species, custom))`.
  - Switching from a custom colour back to a preset rebuilds the rig, so the eyes and the preset-only parts reset cleanly. No rig `setColor` was changed.
- **Overlay main.ts.** Not edited. It passes `settings.petColors[id]` straight to `pet3d.load`/`setColor` and still compiles, because the types widened. One follow-up for the overlay owner: `petColour()` (the chat sender dot) falls back to the first preset for a custom colour. Use `derivePalette(species, choice.custom).base` there.
- **Popover actions.** The new actions are `customColor`, `saveColor` and `removeSaved {index}`. While dragging, the popover writes at most about 12 times a second, and the Den about 8 times a second. The Den's own preview follows every frame.
- **Not recoloured.**
  - The popover's orb and avatar portraits are pre-rendered PNGs, so they stay in the preset colours.
  - Sprite (2D) and glTF pets offer no "+".

## Expected conflicts

| File | Why | How to resolve |
|---|---|---|
| `src/main/index.ts` | About 40 lines, all small: the popover paths, `let menu`, the `openDen` helper on `second-instance` and the new `activate`, `menu?.destroy()` in `before-quit`, `menu?.onAgents(...)` in the poller event, `menu?.refresh()` on `privacyStatus`, the `privacy()` / `rescanWatch` deps, the `openSettings` wrapper hiding the popover, the `installMenu({...})` block after `registerIpc`, and `onClick` / `onDoubleClick` in `new PerchTray`. | Keep both sides. If the power/poller branch moved the poller wiring, re-attach `menu?.onAgents(workingCount)` to wherever agent events land. |
| `src/shared/settings.ts` | `SETTINGS_VERSION = 7`, `menuSections` (field, default, sanitize line, `migrateV6toV7`). The updater adds v8 on top. | Keep the v6→v7 step from here, then their v7→v8. |
| `src/main/tray.ts` | `rebuild()` was rewritten, and the long submenus are gone. | Take this side. Re-add any new item another branch put in the old menu only if it belongs in the short list; otherwise it goes in the Den. |
| `src/main/pet-controller.ts` | About 25 added lines: the `onStat` field, three `this.onStat?.(...)` calls (tap, trick/breath in `startTrick`, treat in `feed`), the `needsView()`, `mode()` and `recentLines()` getters, and `randomTrick()`. | Keep both sides. |
| `src/renderer/settings/*`, `src/shared/settings-panes.ts` | Home and Menu bar panes, the `#updates-row`, the title. | Keep both sides; pane ids are unchanged. |
| `tests/sound-map.test.ts`, `tests/review-fixes.test.ts`, `tests/settings-panes.test.ts` | Version pin loosened; the tray kid-mode check now asserts the tray never writes `kidMode`; the tray deep-link regex changed. | Keep this side. |
| `src/renderer/overlay/pet3d.ts` | Custom colours: `applyColorChoice()` helper, `setColor(choice)`, `load(pack, choice)`, `customColor` / `lastPack` fields (about 25 lines). | Keep both sides; the overlay agent edits this file heavily. |
| `src/renderer/overlay/pets/{cat,dog,dragon,duck,frog,hamster,penguin,slime,bunny}.ts` | One new `applyPalette(p)` function after each `setColor` (6–11 lines), one `applyPalette,` in the returned object, one `import type { PetPalette }` line. | Keep both sides. If a rig renamed a material, point its `applyPalette` line at the new name; `tests/pet-palette.test.ts` checks every rig paints the body colour. |
| `src/renderer/overlay/pets/rig-utils.ts` | `Eyes.setColors(pupil, white?)` (5 lines). | Keep both sides. |
| `src/renderer/overlay/pets/types.ts` | `applyPalette?(p: PetPalette)` on `PetRig`, and an import. | Keep both sides. |
| `docs/screenshots/app/settings-*.png` | Deleted and replaced by `den-*.png` and `popover-*.png`; README and GALLERY now point at the new names. | If the site links to `settings-light.png` / `settings-dark.png`, point it at `den-home-light.png` / `den-home-dark.png`. |

Not touched: `src/main/agents/**`, `src/main/watch/**`, `electron-builder.yml`, and `src/renderer/overlay/main.ts`. Under `src/renderer/overlay/**` only the custom-colour lines listed above changed: the coordinator asked for them, and they are kept minimal.
