# Perch: Steam store page draft

This is a draft for the owner to paste into Steamworks (*Store page admin*). The process is in [CHECKLIST.md](CHECKLIST.md).

Before pasting:

- Every claim below must be true **on launch day**. Re-read the long description against the README, and against the Windows hardware pass, before you paste it.
- If a feature is still beta on some OS, say so on the page.

## Basics

| Field | Value |
|---|---|
| Name | Perch |
| Type | Game (free) |
| Price | **Free with optional Supporter Pack (cosmetic only, honour-based mirror of the in-app supporter set)** |
| Developer / publisher | the owner's chosen public name (the same as the Windows signing publisher) |
| Languages | English (interface and lines) |
| OS | Windows 10/11 64-bit, macOS 12+ (Apple silicon and Intel), Linux 64-bit (X11 or XWayland) |
| Controller | None (mouse) |
| Steam features | None at launch: no Cloud, no achievements, no inventory or trading |

## Short description

Steam's limit is about 300 characters. Option A is 248 characters.

> A small 3D pet that lives on top of your desktop. Tap it, squish it, throw it, feed it a snack. It naps, wanders and keeps you company. It tells you when your AI coding agent is done, and when the mic or camera turns on. Free, local and no account.

Option B (176 characters):

> A little 3D pet that lives along the bottom of your screen. Pet it, squish it, toss it, feed it. It keeps you company while you work, with no needs to fail and nothing to lose.

## About this game (long description)

Use Steam's BBCode headings (`[h2]`) when you paste. Plain text is shown here.

---

**A small friend for your desktop.**

Perch is a tiny 3D pet that walks along the bottom of your screen while you work. It wanders, naps, grooms, stretches, and glances at your cursor. Then it gets the zoomies for no reason at all.

**Ten pets, each with its own personality**

- Mochi the cat, Biscuit the corgi, Pip the baby dragon, Gerald the duck, Pascal the penguin, Pond the frog, Blub the slime, Clover the bunny, Barnaby the hamster and Nugget the guinea pig.
- Each has its own walk, voice, tricks and favourite snack. The bunny binkies, the hamster stuffs its cheeks, and the guinea pig popcorns when it's happy.
- Pick colours, or make your own, and give yours a name.

**Touch it**

- Tap for a trick.
- Press and hold to squish it.
- Rub back and forth to pet it until it purrs and naps.
- Pick it up and throw it. It tumbles, bounces and dusts itself off.
- Bonk it too often and it gets offended, then forgives you with a heart.

**Feed it**

- Drop a treat and watch it trot over and crunch.
- Every pet has a favourite, a fine snack, and one thing it politely refuses.
- There is no hunger. Too many treats in a row just means a food coma nap.

**Never a chore**

- Nothing in Perch can go wrong.
- No hunger bar, no sickness, no guilt, no streaks to lose. It is happy to see you whenever you come back.

**A quiet helper while you work**

- If you use AI coding agents (Claude Code, Codex, Gemini CLI and others), the pet supervises while they work. It hops up when one is waiting for you.
- When an app turns your microphone or camera on, the pet tells you. In video calls it gets shy and leaves the screen until you're done.
- A gentle stress-relief corner: breathe with me, bubble wrap, and stretch reminders if you want them.
- Quiet mode and quiet hours keep it calm and silent when you need to focus.

**Private and kid-safe**

- No account, no ads, no telemetry.
- Perch runs on your computer, and nothing leaves it unless you turn something on (an optional AI brain that uses your own AI tool, sharing, or Twitch chat).
- Kid-safe mode is on by default. It asks a grown-up before anything goes online.

**For streamers**

- Streamer mode keeps the pet on camera.
- Optional Twitch chat lets viewers give treats, pets and tricks. Chat words never reach the pet, and nothing is posted to chat.

**Free and open source**

- Perch is free, and the same full app is on GitHub under the Apache-2.0 licence.
- Every pet and every feature is free, now and later.

**Optional Supporter Pack**

If Perch makes your day a little nicer, the Supporter Pack is a way to say thanks:

- a few thank-you cosmetics;
- a digital sketchbook of the pets;
- the pets' sounds as a little album;
- your name in the credits if you'd like.

It is cosmetic only and honour-based. It mirrors the supporter set that is already in the app for everyone who chips in another way. It unlocks no pets and no features.

---

## Supporter Pack DLC (separate store page, later)

| Field | Value |
|---|---|
| Name | Perch: Supporter Pack |
| Price | about US$4.99 (research #4) |
| Short description | Say thanks for Perch. A few cosmetic extras, a sketchbook and the pets' sounds as a little album. Cosmetic only: every pet and feature stays free for everyone. |
| What it is | Cosmetic only, an honour-based mirror of the in-app supporter set. It is delivered as a content-only depot of asset files that Perch finds on disk; there is no Steamworks SDK and no online check. |
| Never | Exclusive pets, features, time-limited items, random drops or trading |

## Tags

- Steam lets the developer suggest up to 20 tags; players can add more.
- Order matters: the first few weigh most.
- [verify] Each one against Steam's current tag list in the store page tool.

1. Cute
2. Casual
3. Relaxing
4. Cozy
5. Free to Play
6. Simulation
7. Life Sim
8. Pet (or "Pets", whichever Steam offers)
9. Idler
10. Cartoony
11. Colorful
12. Family Friendly
13. 3D
14. Stylized
15. Animals (or "Cats", if only species tags exist)
16. Indie
17. Wholesome
18. Singleplayer
19. Sandbox
20. Utilities (Steam's "Utilities" tag exists for software-like apps [verify]; drop it if it hurts discovery)

Avoid the "Clicker" and "Incremental" tags: they bring players who expect number-go-up loops.

## Capsule art briefs

General:

- [verify] The pixel sizes against the Steamworks *Graphical assets* page on the day you upload.
- Every capsule shows the **logo** (`assets/brand/logo.svg` / `logo-dark.svg`) and **one pet doing something**, never a static pose.
- Style:
  - use the in-game render style (soft 3D, rounded, warm light);
  - use a desk or the bottom edge of a screen as the setting;
  - no fake UI or price text;
  - no "Free!" stickers (Steam rejects them).
- Read test: is the pet still readable at 120 px wide?

| Asset | Size (verify) | Brief |
|---|---|---|
| Header capsule | 920×430 | Mochi the cat sitting on the bottom edge of a screen, paws dangling over the taskbar, looking up at a mouse cursor. Logo top-left. A soft desk-lamp glow. |
| Small capsule | 462×174 | A close-up of the cat's face and paws peeking over the edge, with the logo on the right. It must read at 120 px, so keep it simple and high contrast. |
| Main capsule | 1232×706 | A line-up of 4–5 pets (cat, corgi, dragon, duck, bunny) walking along the taskbar, the corgi mid-zoomies, hearts popping. Logo centred above. |
| Vertical capsule | 748×896 | The dragon stacked above the cat and the hamster on a tall window edge, confetti falling. Logo at the top. |
| Page background | 1438×810 | A blurred, desaturated desk scene with a soft gradient. No pets (it sits behind text). |
| Library capsule | 600×900 | The cat, tall framing, curled asleep on a laptop's top edge with a small "zzz". Logo at the bottom. |
| Library hero | 3840×1240 | A wide, calm desk at dusk with three pets spread along the bottom edge. No text: the logo is a separate asset. |
| Library logo | 1280×720 (transparent PNG) | The wordmark only, from `assets/brand/logo.svg`. |
| Library header | 920×430 | The same art as the header capsule. |
| App icon | 32×32 / 184×184 | From `assets/brand/icon.*`. |

## Screenshots

- At least 5, at 1920×1080. The first 4 show in search results, so they must sell it.
- Take them only from a **demo instance** (`npm run demo` or `PERCH_DEMO=1`, see docs/GALLERY.md), with a clean desktop and wallpaper and no personal windows, names or folders. Capture only Perch's own windows over a neutral backdrop.
- Existing captures in `docs/screenshots/` are good references, but most are smaller than 1920×1080 and need re-shooting.

| # | Shot | Source or reference |
|---|---|---|
| 1 | The hero: a pet walking along the taskbar of a tidy desktop, mid-step, with a speech bubble | `docs/screenshots/hero.gif` (re-shoot at 1080p) |
| 2 | All ten pets lined up (multi-pet household) | `docs/screenshots/multi-pet/` |
| 3 | A squish or petting close-up with hearts | `docs/screenshots/relief/squish.gif` |
| 4 | Feeding: a treat falling, the pet running over | `docs/screenshots/feeding/` |
| 5 | A trick: fireworks or the corgi's tail chase | `docs/screenshots/tricks/fireworks.gif`, `moves/dog-tailChase.gif` |
| 6 | Coding-agent buddy: "Claude Code's waiting for you 👀" beside a terminal window. Use a mock terminal with no real paths. | `docs/screenshots/agents/` |
| 7 | Privacy watch: "🎤 Zoom has the mic" with the red dot | `docs/screenshots/privacy/` |
| 8 | The Den (main window), light theme, home pane | `docs/screenshots/app/den-home-*.png` |
| 9 | The Den in dark theme, colours pane with a custom colour | `docs/screenshots/colours/` |
| 10 | Streamer mode on a stream layout | `docs/screenshots/streaming/` |

Also capture 3–4 short clips (5 s, no sound needed) for the trailer and for social posts.

## System requirements

| | Minimum | Recommended |
|---|---|---|
| OS | Windows 10 64-bit / macOS 12 / Ubuntu 22.04 or similar (X11 or XWayland) | Windows 11 / macOS 14+ |
| Processor | Any 64-bit dual core from the last 8 years | Quad core |
| Memory | 4 GB RAM | 8 GB RAM |
| Graphics | Any GPU with WebGL 2 (integrated is fine) | Integrated or better |
| Storage | 500 MB | 500 MB |
| Notes | Microphone optional (push-to-talk voice commands, off by default). | |

[verify] Measure the real install size and RAM use of the Steam depot on Windows before publishing. Desktop Mate's reviews punish heavy apps.
