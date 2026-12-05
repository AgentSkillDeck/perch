# Several screens, HiDPI and full screen

An audit of how Perch handles more than one display, mixed scale factors, displays coming and going, the menu bar
and Dock on each screen, and full-screen apps. Written for the Windows and Steam work, which will meet all of these
more often than macOS does.

Tested with fake display layouts and a mocked Electron `screen` (see below). Real multi-monitor hardware was **not**
tested; the Mac used here has one Retina screen.

## How it works

- **One overlay window per display** (`src/main/overlay-manager.ts`). Each covers its whole display, is transparent
  and click-through, and is hidden while its display has nothing to draw. A hidden overlay is not composited, so an
  extra screen costs nothing while the pet is elsewhere.
- **All geometry is in DIP**, Electron's global coordinate space. A display left of or above the main one has a
  negative origin. Mixed scale factors do not change DIP geometry, so the state machine never multiplies by
  `scaleFactor` (`src/shared/state-machine.ts`).
- **Each display has its own floor and walls**: the bottom of its work area, and its work area's sides. The work area
  already leaves out the menu bar, the Dock and the Windows taskbar on that display, wherever they sit (top, left,
  bottom). A Dock on the left of a secondary screen is a wall; the pet walks up to it, not under it.
- **The pet never changes display on its own.** Walks, chases, zoomies and fetch stay inside its own display's walls.
  Only a drag, a throw, Bring here, or its display going away move it to another one (`tests/multi-display.test.ts`).

## What this change adds

### Choose a screen (Den › Behaviour › On screen › Screen)

All screens (default), Main screen, or one named display. The row is hidden while only one screen is connected.

- One choke point: `OverlayManager.displays()` returns only the allowed displays (`src/shared/screens.ts`
  `allowedDisplays`). Every pet, the household, window ledges, throws and Bring here see that list. The overlay windows
  still cover every display.
- A chosen display is matched by id, then by name. Windows can give a monitor a new id after a reconnect.
- If the chosen display is unplugged, the pet waits on the main screen and the Den says so. The choice is kept, so
  the pet goes home to that screen when it is plugged back in.
- Changing the choice moves the pet straight away: it walks in onto an allowed screen.

### Drag across screens

With All screens, the pet can be dragged onto any screen. The overlay window where the drag started holds the
pointer, so it now stays up until the drop. Before this change it hid once the pet was about 300 px into the next
screen, which ended the drag mid-air. The same holds for any household pet being carried. The renderer listens for
pointer moves and the release on `window`, not on the pet, so it keeps getting the drag after the pet has left its
screen. With one screen chosen, a drag toward another screen stops at the edge, and a
throw bounces off that wall.

### A display disconnects

Before, the pet dropped into the middle of the primary display from near the top. Now it appears at the edge of the
nearest remaining (allowed) display, on the side facing where it was, and walks a few body lengths in
(`walkBackIn`). A sleeping pet is just put there. While paused or with travel off (Do Not Disturb, reduced motion), it
is placed and does not walk.

If a display moves or changes resolution or scale, the pet keeps its relative spot on that display, as before. If only
the work area changes (the Dock following the cursor to another screen), nothing happens.

### HiDPI and mixed DPI

eSheep's top complaint is a pet that is tiny on HiDPI, because it sizes in device pixels. Perch sizes in DIP, so a
pet is the same size on a 1×, 1.5× or 2× screen, and the OS scaling setting is respected.

- The 3D canvas renders at the display's pixel ratio (capped at 2× for speed). On this Mac: a 110×138 CSS box backed
  by a 220×276 canvas.
- 2D sprite packs draw at their native frame size and are scaled by CSS with `pixelated`, so they stay crisp.
- Each overlay is told its own display's `scaleFactor`. When a scale changes (resolution or HiDPI toggled), the
  overlay gets a fresh init with the new one and sets its pixel ratio again.
- Windows, mixed DPI: an overlay window created on a monitor whose scale differs from the primary's can come up sized
  with the primary's scale. Perch now sets its bounds once more right after creating it.

### Full-screen apps

Unchanged, documented here:

- macOS: each overlay is `visibleOnFullScreen` per the "Show over full-screen apps" switch.
- The quiet gate (no remarks or offers) uses a heuristic: a display whose menu bar inset was seen and is now 0 is
  showing a full-screen app. It is "any display", not "the pet's display": a full-screen app anywhere quiets the pet.
- It misses full screen on secondary displays when "Displays have separate Spaces" is off (no menu bar there to
  hide), and users with an auto-hiding menu bar never trigger it. Both fail safe: the pet stays chatty, never stuck
  quiet.
- Windows and Linux: the heuristic is off (always false). The Windows work needs a real check
  (`SHQueryUserNotificationState` or a foreground-window rectangle test), done on events, not by polling.

## Cost

No new timers or polling. `displays()` was already called once per tick; it now also reads the main display's id and
filters a short list. Nothing per frame. The overlay that holds a cross-screen drag stays up only until the drop.

## Tests

- `tests/screens.test.ts`: the screen choice, the Den's list and select, walking back in, drags and throws toward a
  screen that is not allowed, menu bar, Dock and taskbar per screen, and the same path at 1×, 1.5×, 2× and 3×. Fake
  layouts: three screens side by side at 1×, 2× and 1.5×, a screen stacked above (negative y) with its Dock on the
  left, and a 125% screen with a taskbar on top.
- `tests/overlay-displays.test.ts`: OverlayManager with Electron's `screen` mocked. One overlay per display with its
  own scale factor, filtering by choice, plugging in and unplugging while running (debounced), a scale change re-sent
  to its overlay, and the drag window staying up until the drop (for the lead pet and a companion). Runs on macOS,
  Windows and Linux in CI.
- `tests/multi-display.test.ts`: updated for the walk back in.
