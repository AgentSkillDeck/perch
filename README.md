<p align="center"><img src="assets/brand/logo.svg#gh-light-mode-only" alt="Perch" height="72"><img src="assets/brand/logo-dark.svg#gh-dark-mode-only" alt="Perch" height="72"></p>

<h1 align="center">Perch: a 3D desktop pet</h1>

<p align="center"><img src="docs/screenshots/readme-hero.gif" alt="Perch: a corgi and a cat on the desktop play-fight in a dust cloud, then make up with hearts" width="640"></p>

**Perch is a free, open-source 3D desktop pet for Mac, Windows and Linux.** A little virtual pet that walks along your screen, lives in your menu bar, and lets you know when your coding agent is done.

- **Downloads (v0.1.16, sizes as the releases page lists them):** Mac dmg 138 MB (Apple silicon) or 147 MB (Intel), Windows installer 119 MB (x64) or 113 MB (Arm), Linux AppImage 132 MB or deb 106 MB (x86_64; the arm64 files are 133 MB and 101 MB). About 290 MB once installed on a Mac. It is an Electron app.
- **Homebrew (Mac):** `brew install --cask agentskilldeck/tap/perch` installs the same notarised dmg for Apple silicon or Intel. Perch then updates itself.
- **Signing:** the Mac build is signed and notarised. The Windows installer is unsigned, so SmartScreen will warn (More info, then Run anyway). Every release has a `SHA256SUMS` file.
- **Tested on macOS only.** The Windows and Linux builds are started by a smoke test in CI and that is all: nobody has run them on a real machine yet. If you do, please [tell me how it went](https://github.com/AgentSkillDeck/perch/issues/new/choose).
- **Network:** nothing by default except an update check with GitHub, which you can switch off. See [What Perch connects to](#what-perch-connects-to).
- **Your coding agents:** it reads the list of running processes, including their arguments. See [Agent watching and privacy](#agent-watching-and-privacy).

<p align="center">
  <a href="https://github.com/AgentSkillDeck/perch/releases/latest"><img src="https://img.shields.io/github/v/release/AgentSkillDeck/perch?label=download&color=f59e0b" alt="Latest release"></a>
  <a href="https://github.com/AgentSkillDeck/perch/releases/download/v0.1.18/Perch-0.1.18-mac-arm64.dmg"><img src="https://img.shields.io/badge/macOS-Apple%20silicon%20dmg-111827?logo=apple&logoColor=white" alt="Download for macOS (Apple silicon)"></a>
  <a href="https://github.com/AgentSkillDeck/perch/releases/download/v0.1.18/Perch-0.1.18-mac-x64.dmg"><img src="https://img.shields.io/badge/macOS-Intel%20dmg-111827?logo=apple&logoColor=white" alt="Download for macOS (Intel)"></a>
  <a href="https://github.com/AgentSkillDeck/perch/releases/latest"><img src="https://img.shields.io/badge/Windows-exe-0078d4?logo=windows&logoColor=white" alt="Download for Windows"></a>
  <a href="https://github.com/AgentSkillDeck/perch/releases/latest"><img src="https://img.shields.io/badge/Linux-AppImage%20%7C%20deb-e95420?logo=linux&logoColor=white" alt="Download for Linux"></a>
  <a href="LICENSE"><img src="https://img.shields.io/github/license/AgentSkillDeck/perch?color=4b5563" alt="GPL-3.0 licence"></a>
</p>

<p align="center"><a href="https://agentskilldeck.github.io/perch/"><b>Website</b></a> · <a href="https://github.com/AgentSkillDeck/perch"><b>GitHub</b></a> · <a href="https://ko-fi.com/laxsociety"><b>Ko-fi</b></a> · <a href="https://github.com/AgentSkillDeck/perch/releases/latest"><b>Download the latest release</b></a> · <a href="docs/GALLERY.md">Gallery</a> · <a href="https://agentskilldeck.github.io/perch/support/">Support</a></p>

<p align="center"><a href="https://ko-fi.com/laxsociety"><img src="https://ko-fi.com/img/githubbutton_sm.svg" alt="Support Perch on Ko-fi"></a></p>

## What it does

- **Fifteen 3D pets** with their own walks, voices and moods: a cat, corgi, retriever, doodle, baby dragon, duck, penguin, frog, slime, bunny, hamster, guinea pig, kangaroo, lyrebird and cockatoo.
- **Tap it, squish it, throw it.** Tricks, petting, bonks and a pet that tumbles and lands on its feet.
- **Up to three pets at once** that chase, play-fight and make up.
- **Make one like your own pet:** colours from a photo, their ways and the little things they did. Cats come in nine coats (tabby, tortie, tuxedo, calico and more) with a long-hair switch, and you can paint on their own markings: the white sock, the patch over one eye.
- **Their real birthday and gotcha day:** a party hat, confetti and a happy sound on the day. A pet who has died gets a quiet day instead, with a soft glow and a gentle line.
- **Feed it** its favourite. No hunger, no sickness, no guilt.
- **Deliver a note:** type a few words in the menu and your pet fetches a sticky note from the edge of the screen and drops it on your desktop. It stays until you tap its ✕, and only ever comes when you ask.
- **Focus together** (opt-in): a 25 or 50 minute session where your pet sits quietly beside you, a three-line sticky note, and a treat when you finish. Missing a day never costs you anything.
- **Knows when your coding agent is done:** Claude Code, Codex, Gemini CLI, Aider and more.
- **Taps you on the shoulder** when the mic or camera turns on.
- **Private by default:** no account, no tracking, nothing sent anywhere except a check for updates, which you can switch off.

Everything is set from a menu-bar / system-tray icon.

Built with Electron, TypeScript and Three.js, packaged with electron-builder for macOS (dmg), Windows (nsis) and Linux (AppImage, deb). No native modules. No network access except the update check (and, on Windows and Linux, a spell-check dictionary), unless you turn on smart replies, voice or Twitch chat, or browse the pet gallery (see [What Perch connects to](#what-perch-connects-to)). No OS permissions except the microphone, and only if you enable voice commands or let the lyrebird or the cockatoo copy your voice. (macOS also asks whether Perch may show notifications the first time it sends one, such as after you save a photo.)

> Status: developed and verified on macOS only. The Windows and Linux builds compile and pass a start-up smoke test in CI, but have not been run on real hardware yet. See "What is untested" before trusting them.

## Agent watching and privacy

Perch notices coding agents by looking at the list of running processes. It is on by default, and tray › Agents turns it off. This is exactly what it reads:

- **The process list.** Every 5 seconds while an agent is working and every 30 seconds otherwise (two to three times slower on battery or in Low Power Mode), [src/main/agents/poller.ts](src/main/agents/poller.ts) lists every process with its id, parent, CPU and executable name.
- **Process arguments, in memory only.** On macOS it then asks for the arguments of only the processes whose executable is named like one of the ten agents (`ps -o pid=,args= -p <pids>`). On Linux and Windows the arguments of every process come with the list (`/proc/<pid>/cmdline`, `Get-CimInstance Win32_Process`). So if you start an agent as `claude -p "<your prompt>"`, that prompt passes through Perch's memory. Perch uses the arguments to tell a real session from a helper or a desktop app ([src/shared/agents.ts](src/shared/agents.ts)). It never writes them to disk, logs them or sends them anywhere.
- **The working folder's path**, where the system allows it (`lsof` on macOS, `/proc/<pid>/cwd` on Linux, not on Windows). Only the path: Perch does not open the folder, your files, your terminal or your windows.
- **What it keeps:** a daily total of working time per agent name and a count of sessions, in `watch-agents.json` and `day-stats.json` in Perch's own data folder. No arguments, no folders, no prompts.
- **What it sends:** nothing.

**Answering Claude Code from the bubble** is a separate switch and is off by default. Turning it on shows a dialog first, then backs up `~/.claude/settings.json` and adds one hook command to it ([src/main/agents/hooks-install.ts](src/main/agents/hooks-install.ts)). That hook ([src/main/agents/hook-script.ts](src/main/agents/hook-script.ts)) passes Perch the session id, the folder, the tool name and up to nine short fields of the tool call (`command`, `description`, `file_path`, `notebook_path`, `path`, `pattern`, `url`, `query`, `subagent_type`, 400 characters each), never your prompts or the conversation. It goes over a local socket that only your user account can open ([src/main/agents/hook-server.ts](src/main/agents/hook-server.ts)), never the network. Another program already running under your account could read that socket's token; Perch does not guard against that. Turning the switch off removes only Perch's entries.

## Gallery

![Perch on a desk](docs/screenshots/hero.gif)

Fifteen pets, each with its own moves, colours and quirks. Full gallery with every trick and window: [docs/GALLERY.md](docs/GALLERY.md).

| | | |
|---|---|---|
| ![Mochi the cat](docs/screenshots/pets/cat.png) | ![Biscuit the corgi](docs/screenshots/pets/dog.png) | ![Pip the dragon](docs/screenshots/pets/dragon.png) |
| ![Gerald the duck](docs/screenshots/pets/duck.png) | ![Pascal the penguin](docs/screenshots/pets/penguin.png) | ![Pond the frog](docs/screenshots/pets/frog.png) |
| ![Blub the slime](docs/screenshots/pets/slime.png) | ![Clover the bunny](docs/screenshots/pets/bunny.png) | ![Barnaby the hamster](docs/screenshots/pets/hamster.png) |
| ![Nugget the guinea pig](docs/screenshots/pets/guineapig.png) | ![Banjo the kangaroo](docs/screenshots/pets/kangaroo.png) | ![Echo the lyrebird](docs/screenshots/pets/lyrebird.png) |
| ![Goldie the retriever](docs/screenshots/pets/retriever.png) | ![Teddy the doodle](docs/screenshots/pets/doodle.png) | ![Sunny the cockatoo](docs/screenshots/pets/cockatoo.png) |

**Tricks and moves**

| Tail chase | Belly slide | Fireworks |
|---|---|---|
| ![](docs/screenshots/moves/dog-tailChase.gif) | ![](docs/screenshots/moves/penguin-bellySlide.gif) | ![](docs/screenshots/tricks/fireworks.gif) |

**Stress relief**: squish, pet, bonk (offended, dizzy, faint), breathe with me, bubble wrap.

![Squish](docs/screenshots/relief/squish.gif)

**Chat** (light and dark, offline lines or your own AI tool)

| Light | Dark |
|---|---|
| ![](docs/screenshots/chat/reply-light.png) | ![](docs/screenshots/chat/reply-dark.png) |

**The menu bar** opens a small popover (left-click on macOS and Windows): status, play, pet, sound and quiet, coding agents. **The Den** is the main window: a live 3D pet, how it is doing today, and every setting. Both follow the system theme.

| Popover | Den |
|---|---|
| ![](docs/screenshots/app/popover-defaults-light.png) | ![](docs/screenshots/app/den-home-dark.png) |

## On YouTube

- **How to install:** [Get a Free Desktop Pet That Lives on Your Screen](https://youtu.be/wsAYhCMOGQA) (8:41 guide): download and install Perch on Mac, Windows and Linux, then every feature: the menu bar and the Den, the pets, the Gallery, coding-agent watching, a pet from your photo and privacy.
- [4 Chargers on My Desk. I Bought 1.](https://youtube.com/shorts/l8F0YBzwWUs) (29 s Short): four chargers on the desk and only one was bought, then the penguin drops an animal fact with its source (one of the btw infos): Adélie penguins sometimes steal their neighbours' pebbles.
- [Blub Is Flat. Honestly, Same.](https://youtube.com/shorts/XnS0Cs7S5AQ) (30 s Short): after a bad review, a bonk on the desktop slime, who squashes flat, says Blub needs a minute, and pops back.
- [I Pressed "Not Now" Four Times](https://youtube.com/shorts/jRCqsOMwKNA) (29 s Short): the duck offers a stretch (stretch reminders, off by default), each "Not now" makes him wait longer before asking again, and after the fourth it was time to stand up.
- [3 Notes From a Dragon](https://youtube.com/shorts/bDeCfqnvR9Q) (26 s Short): three notes from a desktop dragon in one day: fully charged, a hot laptop, and at half past five, time to wrap up.
- [He Leaves Before Every Meeting](https://youtube.com/shorts/s5cHZ0gRR4A) (27 s Short): a desktop frog who leaves the moment the camera turns on (the Shy in meetings setting) and strolls back after the call.
- [The Slow One on My Team Is Me](https://youtube.com/shorts/M0kCspH0V3w) (30 s Short): Claude Code finishes the ticket and the lyrebird hops up to say it is waiting for you.
- [Don't Close the Window He's On](https://youtube.com/shorts/IhJ8_I7kQ3U) (28 s Short): a desktop guinea pig sits on top of the open window, and that was the tab being closed.
- [Timesheet Says 10 Hours. The Bunny Says 2.](https://youtube.com/shorts/024GXQ4O6Uw) (26 s Short): the bunny reports how long you and Claude Code really worked today.
- [A Cockatoo Audited My Mac](https://youtube.com/shorts/38PApxRxlNQ) (26 s Short): the cockatoo's weekly Mac check finds the firewall turned off.
- [A Cat Just Saved My Job](https://youtube.com/shorts/2IdsMLj56fM) (30 s Short): after the call, a red dot by the cat's head shows an app still has the mic.
- [20% Battery. The Hamster Had an Idea.](https://youtube.com/shorts/L4XSO6ftPnE) (25 s Short): low battery, no charger, and a desktop hamster offering to run the wheel.
- [I Told My Laptop to Sit](https://youtube.com/shorts/dN9ltpjFiJQ) (25 s Short): a voice command in an open office; the desktop doodle sits (so does Dave).
- [My Dog Reviews My Reports](https://youtube.com/shorts/ZgjJhnNjDoU) (28 s Short): a report read aloud to the desktop retriever, who turns around twice and goes to sleep.
- [My Penguin Likes Mondays](https://youtube.com/shorts/WOZITEZhWiU) (24 s Short): Monday morning, 47 unread emails, one tap on the desktop penguin and he dances.
- [Is This a Cartoon or an App?](https://youtube.com/shorts/44o1xdtdFQg) (22 s Short): a desktop kangaroo takes a trick request from the menu bar and spins, live, on a Mac.
- [I Explain My Bugs to a Duck (He's an App)](https://youtube.com/shorts/z3u0WrtJzYA) (25 s Short): a test that has failed all morning, explained to the duck line by line; the duck takes the credit.
- [It's 35°C. He Refused the Ice.](https://youtube.com/shorts/eZG0HtmGUlU) (24 s Short): a 35-degree day, a desktop dragon who turns his back on an ice cube, then takes a gem, his favourite.
- [What I Actually Do in Long Meetings](https://youtube.com/shorts/SPmH4EJSI04) (24 s Short): a meeting that could have been an email, and a game of fetch with a desktop corgi from the menu bar.
- [Day 1 With a Desktop Duck](https://youtube.com/shorts/lU01yrwdulE) (22 s Short): day 1 with a desktop duck: thrown, bounced off the screen edge, squeezed and tapped.
- [Don't Tap Your Desktop Pet 10 Times](https://youtube.com/shorts/Hs7sEoltBtg) (21 s Short): ten taps on a desktop cat: annoyed, offended, dizzy, then it faints.
- [My Cat Supervises Claude Code](https://youtube.com/shorts/x6bft1GgNC0) (21 s Short): Claude Code works, the cat takes the credit.

## Features in detail

**A 3D pet with a personality**
- Fifteen procedural pets (no model files): **Mochi** the cat, **Blub** the slime, **Biscuit** the corgi, **Goldie** the retriever, **Teddy** the doodle, **Pip** the baby dragon, **Gerald** the duck, **Pascal** the penguin, **Pond** the frog, **Clover** the bunny, **Barnaby** the hamster, **Nugget** the guinea pig, **Banjo** the kangaroo, **Echo** the lyrebird and **Sunny** the cockatoo. Each has colour presets plus any custom colour (a picker with Body, Belly, Markings and Eyes, and six saved swatches), its own gait (trot, waddle, hop, bounce, flutter, scurry), voice and lines. Rename yours in the Den.
- The bunny binkies when happy (rump and head twist mid-air), flops on its side, periscopes, thumps a hind foot when wronged (dust ring, a real thump clip), chin-marks things, digs at the taskbar and naps with its eyes open. The grey one is a lop. The hamster stuffs its cheeks (a 0–3 cheek morph that persists across restarts), runs a wheel in place, hoards into a stash once the cheeks are at least half full, popcorns, freezes mid-whisker, burrows into a bedding pile to sleep and wakes with a shred on its head.
- The retriever and the doodle are built on the corgi's rig with their own ears, legs, snout, tail and coat. Goldie the retriever (a Labrador, golden or mixed-breed build) brings you a gift, leans on you, and stares hopefully when there's food about; its bark is the dog recordings pitched lower and softened. Teddy the doodle (a Cavoodle-style poodle cross) has curly fur, prances when happy, follows you from window to window and tilts its teddy-bear head; its voice is higher and brighter.
- Cats come in nine coats, drawn on the cat itself: tabby, mackerel tabby, tortoiseshell, tuxedo, calico, colourpoint, ginger, solid black and solid grey, plus a long-hair switch (a ruff and a plumed tail). Den › Pets › Coat & markings lets you paint patches on a cat or a dog in six colours, with undo. A cat made from a photo starts in the closest coat.
- Each pet can have its real birthday and the day it came home (call it gotcha day or adoption day if you like), set in Den › Pets. Not sure of the year? Leave it out. A pet born on 29 February celebrates on 28 February in other years. Until you set a day, pets celebrate the day they joined Perch. For a pet who has died, there's an optional day to remember them: a soft glow and a gentle line, no party and no sounds.
- The guinea pig popcorns when happy (straight up, a twist at the top), wheeks when it hears food or you come back, purrs while petted, chuts as it strolls, chatters its teeth when bonked, freezes when startled, flops flat, chews hay and hides in a little wooden hideout. Colours include tricolour, Abyssinian rosettes and a Peruvian long-hair. It loves bell pepper, cucumber and lettuce, and turns down cheese (plant eaters, no dairy).
- The kangaroo never walks: it hops on both feet with its tail out as a counterweight and lands with a soft thump. It stands tall on its tail when something catches its eye, does a big boing when thrown, lounges on its side, and a shy joey peeks out of the pouch now and then. Double-tap it for a shadow-box: little red gloves, soft jabs at the air, a bow. Colours include a red roo, an eastern grey, a sandy wallaby and a white roo. It loves sweet potato and politely turns down bread (not good for roos).
- The lyrebird is a theatrical mimic. It scratches through leaf litter for worms, struts, glides down from high places and hops back up (it never flies upward), and a few times a day it throws its silver lyre tail up over its head for a short display: a shimmering veil, a narrow mohawk with wing flaps and bobs, then a fold. Its voice is all synthesised (a ringing whistle, the double "plik", a cackle, a soft alarm), and now and then it copies another bird, another pet's call in its own higher voice, or one of Perch's chimes. Teach it a phrase from its menu (one line, up to ten) and it says it now and then and at break reminders, sung through the same bird voice as a copy of yours. "How often" in its Phrases sheet (or the Den) sets the pace: Rarely (every 45 to 90 minutes, the default), Sometimes (15 to 30) or Often (5 to 10). Double-tap it for a mini display. Colours include superb, rufous, mountain mist and moonlight.
- The cockatoo is a cheeky sulphur-crested larrikin, and its yellow crest shows how it feels: flat when it's asleep or busy with a nut, half up when it's curious, fanned right out when it's chuffed, talking or cross. It flaps and glides about, lands on window tops, and now and then flies up to the top of the screen to hang upside down and swing. Rest the cursor on its head and it bows for a scratch, crest up. Double-tap it and it dances on the beat with moves that change as it goes, after Snowball, the famous dancing cockatoo. On a Mac it also dances now and then when sound has been playing for a while (it checks `pmset`, never the microphone, and not during calls or meetings). Its calls are all synthesised: a raspy contact call, soft chatter, a happy whistle, an annoyed squawk, a landing flap and, very rarely, a short, soft screech. It holds its food in its left foot. Teach it a phrase from its menu and it says it in its own parrot voice, as often as you choose in its Phrases sheet. Colours include sulphur-crested, pink (after the Major Mitchell's), galah and corella.
- Every pet's behaviour comes from a data file (`design/species/<id>.json`): needs (tiredness, boredom, affection, curiosity) drift in real time, a body mood is derived from them, and a utility chooser picks what to do next (loaf, groom, stretch, slow-blink, wander, patrol, chatter, zoomies, naps, a rare knock-something-off if you allow mischief). Nothing is ever a crisis: there is no hunger, no sickness, no guilt.
- It walks along the bottom of the screen with legs that step in time with the distance it travels (no foot sliding), turns into the walk, glances at your cursor, blinks, twitches an ear, breathes.
- Drag it anywhere and throw it; it tumbles, bounces and dusts itself off. A third throw in a minute makes it dizzy first.
- **Perch on windows (beta, off by default; Den ▸ Behaviour)**: now and then the pet hops onto the top of your frontmost window, walks along it and rides along when you move the window. Close or minimise the window (or cover the spot it sits on) and it falls and lands the way it does after a throw, with its landing sound. Throw it at a window and it can land there too. It never perches on a full-screen app or on Perch's own windows, never sleeps up there (it hops down first), comes down when it goes shy, and won't hop up while quiet, in quiet hours, with reduced motion or with your cursor busy right next to it. Plainly: **while this is on and the pet is awake, Perch asks a small helper about twice a second (a few times a second for a moment while the window under the pet is being moved) for each on-screen window's position and size, plus its window id, layer and owner process id** (used to tell normal windows from menus and from Perch's own). macOS: `osascript` reading those columns of `CGWindowListCopyWindowInfo`; Windows: PowerShell with `EnumWindows`. It never reads window titles, app names or what is in the windows, so macOS asks for no Screen Recording permission. Linux is not supported; the Den says "Not available on this system".

**Touch**
- Tap → "Tap does" trick. Double tap → the species' own trick (confetti, fireworks, hearts). Press and hold → **squish** (jelly spring with three overshoots on release, hearts if you held long). Hover and rub back and forth → **petting** (eyes close, purr, 45 s gets kneading, 90 s and it naps). Drag → pick up and throw. Stroke slowly over its head → a **headpat** (it leans into your hand, eyes closed). Rub its tummy → it flops **belly-up** and wriggles. Pat it while it naps → a **sleepy stretch** or a **roll-over**, and it dozes off again. Tricks › **Sit pretty** → it sits up and holds still for 8 s, for a photo or a clip.
- **Bonks**: from the third quick tap it stops doing tricks and escalates: surprised, annoyed, offended (turns its back), dizzy, faint, then it gets up and forgives you with a heart. At most three faints an hour; Gentle mode stops at "annoyed".

**Tricks and stress relief** (tray › Tap does, Tricks, Stress relief)
- Hearts, Confetti, Backflip, Speech bubble, Fireworks, Zoomies, Fetch (species style: the dog retrieves, the cat bats it off-screen, the duck ignores it), Pet rain, Stickers, Screen shake, Spin, Dance, Wave.
- Breathe with me (4-7-8 for a minute), Bubble wrap, Party mode, stretch reminders (off by default), sounds (on by default).
- **Sounds**: real recorded clips per species (cat purr and chirp, dog barks, grunt, sneeze and a panting loop after zoomies, duck quacks, penguin squawks, frog croaks, dragon squeak-roars, slime bloops, bunny snuffles, thumps and tooth-purr, hamster squeaks, chitter and a wheel loop, guinea pig wheeks, a bubbling purr loop and purr bursts, a rumble and teeth chatter (public-domain recordings), treat crunches) served over a private `perch-sound://` scheme, with the old WebAudio synthesis as the fallback for anything not recorded. Sources, licences and the ElevenLabs-generated takes (dog sneeze and pant, hamster squeaks and wheel, bunny thumps, cat lapping) are credited in [resources/sounds/CREDITS.md](resources/sounds/CREDITS.md); unpicked candidates stay out of the bundle.

**Feeding** (tray › Feed, `Ctrl+Alt+T` drops the favourite at the cursor, or say "give him a fish")
- Each species has a favourite, an okay snack and something it dislikes (the cat pushes dog kibble off the ledge, the dog buries broccoli, the dragon sneezes fire after chilli, the duck adores bread, the slime absorbs anything and takes its colour). Everyone likes cookies.
- Treats fall from above, bounce once, the pet runs over and chomps with crumbs (a real crunch or, for the cat, lapping). Treats nudge affection up a little. There is **no hunger**. The fourth treat in **30 minutes** is a food coma ("I regret nothing 😵‍💫", a 60 s nap: the bunny flops, the hamster burrows and empties its cheeks, everyone else lies on its back) and then it politely declines for ten minutes.
- Bunny: 🥕 favourite, 🥬 and 🍪 fine, 🧅 nose-pushed away with a kind explanation. Hamster: 🌻 goes in a cheek, 🥦 and 🍪 fine, 🍋 refused. A favourite treat gives the bunny a binky.

**It watches your coding agents** (tray › Agents; on by default)
- Perch reads the local process list (every 5 s while an agent is working, every 30 s otherwise) and recognises Claude Code, Codex, Gemini CLI, Aider, OpenCode, Goose, Amp, Cursor Agent, Qwen Code and Crush (the same list as [Keepwatch](https://github.com/AgentSkillDeck/keepwatch)). It uses process names, arguments, CPU and, where readable, the working folder's path. Nothing is sent anywhere. Claude Code's idle helpers (`--bg-spare`, `claude daemon`) and Perch's own brain calls are ignored.
- Plainly: **Perch runs `ps -axo pid=,ppid=,pcpu=,comm=` and then `ps -o pid=,args=` for the agent-named processes (macOS), reads `/proc/<pid>/stat` and `/proc/<pid>/cmdline` (Linux), or runs a PowerShell `Get-CimInstance Win32_Process` query (Windows), and looks at process names, arguments and CPU.** It reads none of your files, windows or terminal output, keeps only a daily total of working time per agent, and sends nothing anywhere. The full list is in [Agent watching and privacy](#agent-watching-and-privacy). Perch's own brain calls (`claude -p`, `codex exec`) are excluded by PID.
- **Answer from Perch (opt-in, off by default).** Den › Coding agents › *Answer Claude Code from the bubble*. After a dialog that says exactly what changes, Perch backs up `~/.claude/settings.json` and adds one hook command (its small `perch-agent-hook.cjs`, run by your own Node.js; macOS and Linux for now) on PermissionRequest, Notification, Stop, UserPromptSubmit and SessionEnd. When Claude Code asks permission, the pet's bubble shows the tool, a short summary (the command, file or site) and the folder, with **Allow** and **Deny**. Perch never answers on its own: only a click does, and Claude Code's own prompt in the terminal still works (whichever you answer first wins). Perch's own smart-reply calls are skipped. The hook passes Perch only the session id, folder, tool name and a few short fields over a private local socket (0600, never the network); not your prompts or the conversation. Paused, Quiet, quiet hours, speech bubbles off or Perch closed: the hook steps aside at once and the terminal decides. The menu bar's Coding agents section then shows each session as working, waiting or done, with the time. Turning it off backs the file up again and removes only Perch's entries. With it off (the default), everything below still holds: Perch only reads the process list.
- While an agent works the pet supervises: sits facing the terminal, does a 👀 micro, or naps. When an agent goes quiet after working (probably finished or waiting for you) the pet hops up: "Claude Code's waiting for you 👀". Long runs get a "still cooking" now and then (one agent line per 10 min at most, all through the bubble budget, DND and quiet hours); when the last agent exits it celebrates once. The tray's Agents ▸ shows the live list and the toggles (React to coding agents, Celebrate when done, Notify when waiting on me; the notification is off by default).

**It watches the mic and camera** (tray › Watch; on by default)
- When an app turns the microphone or camera on, the pet says so ("🎤 Zoom has the mic") straight away, even in Quiet, and a small red dot breathes near its head while a device stays on. **Shy in meetings**: while the camera is on or a screen share is likely, the pet leaves the screen and stays silent until 20 s after it ends. Optional system notifications link to the OS privacy settings.
- What it reads, every 4 s while on, all local: on macOS the JSON from [Keepwatch](https://github.com/AgentSkillDeck/keepwatch) (`keepwatch status --json`; without Keepwatch mic/camera watch is unavailable and the pet says so once), on Windows the `CapabilityAccessManager\\ConsentStore` registry keys, on Linux `pactl list source-outputs` and the user's own `/proc/<pid>/fd` links to `/dev/video*`, plus process names for the screen-share heuristic. Details and the exact commands are in [design/watch/WIRING.md](design/watch/WIRING.md).
- **btw infos** (Off / Rare / Normal): at most one every 45 min and only through the same interruption budget: battery at 20 % and 10 %, fully charged, thermal throttling, a 90-minute-session nudge (suppressed when Stretch reminders are on), "you and Claude Code worked for 2 h today", a weekly firewall/FileVault check (macOS), did-you-know animal facts with sources, and an opt-in morning hello / wrap-up.

**Quiet, kid-safe, accessible**
- **Quiet** (tray, or `Ctrl+Alt+Q`): 30 min, 1 h or until tomorrow. No set pieces, sounds, bubbles or approaches; taps still react, silently. **Quiet hours** (22:00–08:00 by default) hard-sleep the pet; a tap opens one eye.
- An interruption budget caps unprompted things (one set piece per 15 min, one bubble per 30 min, two sounds an hour), and nothing unprompted happens while you are actively typing (`powerMonitor` idle time).
- **Reduced motion** follows the system setting (or force it): no travel beyond a slow wander, no spins or flashes, particles capped at 3.
- **Kid-safe replies** (off by default; a switch in the Den): simpler, never sarcastic, extra output filter, no questions about the child, 4-turn chat memory only, and turning on smart replies asks a grown-up to confirm.

**Chat**
- Talk in the popover (or the right-click menu), or double-tap-and-hold, opens a compose field under the pet. Your message shows as a sent bubble, the pet types three dots, then answers in a received bubble with its name on top, iMessage style, in the system light or dark theme (`PERCH_THEME=light|dark` pins it inside Perch for screenshots; Perch never changes the OS appearance). The bubble stays inside the screen and its tail points at the pet's head.
- **Voice first**: with the mic enabled the field's button is a 🎤 when empty and a send arrow once you type. Tap the mic to listen (live level strip, stops on 1.5 s of silence or a second tap), hold it for push-to-talk and slide left to cancel. "Open chat with: Voice / Keyboard" decides whether the field starts listening; when the mic is off or denied the button explains and offers Enable.
- Pets use a few emoji, sparingly, from a short per-species allowlist (🐟😼💤🧶 for the cat, 🦴🎾🐾💛 for the dog…). Anything else a model sends is dropped.

**Menu bar: the popover, the menu and the Den**
- **Popover** (left-click on macOS and Windows): the pet's portrait in a ring that shows its energy, what it is up to ("Mochi is napping 💤", "Mochi is watching Claude Code 👀"), the sound level or quiet time, then the sections you pick in the Den's Menu bar pane: Play (Talk, Feed, Trick, Breathe, Party, Bring here), Pet and colour, Sound & quiet (Sounds with volume, Shy in meetings, Quiet 30m / 1h / tomorrow / off), Smart replies, Coding agents, Privacy. Footer: Den (⌘,), the website, Pause and Quit. It does no work while closed.
- **Right-click menu** (and every click on Linux, where AppIndicator has no click events): Open Den, Talk, Feed ▸, Trick ▸, Pet ▸ (with portraits), Sounds, Quiet ▸, Agents ▸ (while one runs), Pause, Quit.
- **The Den** (the main window, formerly Settings): Home (a large live pet, energy / affection / curiosity, today's taps, treats, tricks, breaths and time spent watching agents, recent lines, quick actions), then Pet, Tricks & Tap, Stress relief, Feeding, Chat & Voice, AI brain, Coding agents, Privacy & btw, Sounds, Behaviour & Quiet hours, Menu bar and About. Launching Perch again, clicking its Dock icon or double-clicking the tray icon (Windows, Linux) opens it; on macOS Perch shows in the Dock only while the Den is open.

**Custom pets**
- A folder with `pet.json` and a rigged **glTF/GLB** model (`"type": "gltf"`), or the 2D sprite-sheet format (`"type": "sprite"`). `Import pet…` validates the pack and names the key that is wrong. Served over a private `perch-pet://` scheme. See [docs/PET_FORMAT.md](docs/PET_FORMAT.md), [examples/gltf-pet](examples/gltf-pet) and [examples/my-first-pet](examples/my-first-pet).

**Light on the CPU**
- The pet renders into a small WebGL canvas: up to 30 fps while it runs, plays or you touch it, up to 15 fps for a stroll, 10 fps for a stationary animation (grooming, kneading), and while it rests or sleeps only the few frames a blink or an ear flick needs. Nothing when paused or hidden. On battery the top rate is 20 fps, and 10 fps in Low Power Mode. Jumps and flips move the canvas instead of the model, so nothing is cut off. No `preserveDrawingBuffer`; the hit test re-renders once before reading a pixel.
- The overlay window is hidden while the pet is paused, shy or on another screen. The full-screen effects canvas is only a layer while an effect runs, renders at up to 1.25x without MSAA, and gives its GPU context back 10 s after the last effect.
- Main ticks the state machine at 30 Hz only while the pet is moving, 4 Hz when it is awake and still, 1 Hz while it sleeps, every 5 s while it is paused or shy, and pauses on lock screen and sleep.

Measured on 7 December 2026 with v0.1.16, one cat and the default settings, nobody touching it, on a MacBook Air (M3, 8 cores, 16 GB, macOS 26.5). CPU is each process's CPU time over a 100 s window divided by the wall time, as a percentage of one core, added up over every Perch process:

| One cat | Main | Renderer | GPU | Audio | **Total CPU** |
|---|---|---|---|---|---|
| At rest: loafing, with walks, cursor chasing and naps switched off | 1.3 % | 1.1 % | 1.2 % | 0.1 % | **3.7 %** |
| Living normally: loafing, grooming, a short walk | 1.5 % | 2.6 % | 2.3 % | 0.5 % | **7.0 %** |
| Living normally, with Perch's battery and Low Power Mode savings | 1.5 % | 2.1 % | 1.9 % | 0.7 % | **6.2 %** |

- **Memory:** 135 to 190 MB of memory footprint (the Memory column in Activity Monitor) across those runs, added up over every Perch process. Adding up resident size (RSS) instead gives about 500 MB, because it counts the pages the processes share once per process.
- The installed app on the same Mac, after a day of use with the maximum of three pets, read 8.4 % CPU over 60 s, 193 MB of footprint and 319 MB RSS.
- How it was measured, and what that leaves out: the Mac was on battery with macOS Low Power Mode on for every run, which slows the processor, so the same work on mains power should read lower. For the first two rows Perch was told it was on mains power, so it drew at its normal rates; the third row is Perch as it found the Mac. The test copies ran from a development build with a hidden window (the frame rates were checked against the list above in an earlier run), next to the installed Perch and the usual desktop apps. Each row is one run. Intel Macs, Windows and Linux are not measured. `sh scripts/measure-cpu.sh 60` prints live per-process CPU for a running Perch.

## Smart replies (AI brains)

Off by default. When on, chat replies come from an AI you already have, using your existing login, and the pet performs the action the model picks. Everything is validated against a strict JSON schema and a whitelist; the model can never run anything.

- **Taps never call a model.** Every tap, squish, bonk, throw, greeting and agent reaction is served instantly from a per-species pool: about 280 hand-written seed lines for most pets, 168 for the lyrebird and the cockatoo (`design/prompts/seed-lines/`) plus lines pre-generated in the background. The background refill has its own lane: only when smart replies are on, the app has run 5 min, you are away or idle, not on battery, at most one every 10 min, 4 an hour and **20 a day**. Live calls happen only when you type or speak to the pet: one in flight, 3 s apart, at most N per hour (default 30).
- **Providers**: Claude Code (`claude -p --output-format json --json-schema … --system-prompt … --tools "" --setting-sources "" --disable-slash-commands --strict-mcp-config --no-session-persistence`, never `--bare`), Codex CLI (`codex exec --output-schema … -s read-only --ephemeral --ignore-user-config --ignore-rules`, reasoning effort chosen per model from `~/.codex/models_cache.json`, `minimal` only when the model supports it, with a one-time retry at `low`), Gemini CLI (`-p … -o json --approval-mode plan`), Ollama (local HTTP, schema as `format`, `think: false`), Local only. All CLIs run in an empty temporary folder with stdin closed, argument arrays only, 12–25 s timeouts, 64 KB output cap.
- **Prompts** are the design pack's: a byte-stable system prompt per pet (character bible, three few-shot examples plus one with emoji, banned lines, guardrails, kid or adult tone) so the provider's prompt cache hits, and a per-call user part with the time, mood, tap count, recent lines to avoid, a random "angle", a length hint and the last four turns. User text is sanitised (240 chars, `<`/`>` replaced, backticks removed) and always fenced as data.
- **Safety, honestly**: before any model call a local, offline distress check runs on the raw text (typed or transcribed). On a hit, or when the model sets `crisis: true`, the pet goes gentle, everything unprompted is silenced for ten minutes, and a fixed message with a Resources panel appears (US: 988 call/text; everywhere: findahelpline.com; "your local emergency number"). Nothing is stored or logged. The model's output is filtered too (AI talk, links, phone-number-like digits, guilt or dependence lines, insults, each pet's banned list, kid-mode words).
  **Needs human review:** the crisis copy (`src/shared/safety.ts`) and `resources/helplines.json` have not been reviewed by a clinician or a crisis-line organisation. `npm run build` prints a warning until `reviewedBy` is set. Only 988 and findahelpline.com are shipped; other numbers stay in an `unverified_do_not_ship` block.
- **Privacy**: what is sent is the pet name and species, the time of day, the body mood, the tap count, the last lines it said, your message and the last four turns (kept in memory only; four turns max in kid mode, digits and handles scrubbed). Never the screen, files, window titles, clipboard or the agent process list. A one-time dialog explains this when you turn it on.
- **Voice output**: Off, Gibberish (per-species WebAudio blips tuned from `species.voice`) or Read aloud (Web Speech).
- `PERCH_FAKE_BRAIN=1` returns canned replies without spawning anything (tests and demo mode).

## Voice commands

Off by default. Push-to-talk only: the mic opens when you press **Ctrl+Alt+Space**, choose tray › Listen…, or hold Alt/Option while clicking the pet; it stops when you press again or after 1.5 s of silence, and the stream is released immediately.

- Speech is recognised **locally** with Whisper via `@huggingface/transformers` (`whisper-tiny.en` by default, about 41 MB, downloaded once after you enable the mic). WebGPU when available, else WASM.
- The distress check runs on the transcript first, then common commands run instantly with no AI (dance, backflip, sit, sleep, come here, feed, treat, switch to dragon, be quiet, bigger…), and anything else goes to the brain if Smart replies is on. What it heard shows as your sent bubble.
- **Conversation mode** (on when the mic is enabled): after the pet answers a spoken message the mic re-opens for a 6 s follow-up with a soft glow, so you can keep talking hands-free. It closes on silence, Esc or a click elsewhere and never stays open longer.
- macOS asks for microphone permission when you enable it.

**The lyrebird copies your voice** (off by default; the Den › Chat & Voice › "Let the lyrebird copy your voice")
- A playful trick: hold the lyrebird (or choose "Copy me" in its menu) and talk for up to 5 s, and it sings your words back the way a lyrebird or a parrot would. It tracks your pitch, rhythm and loudness and whistles them back in its own range (about 0.8 to 3 kHz): a trill on a long vowel, a "plik" on a hard consonant, liquid glides between syllables, an intro whistle, and sometimes the last syllable again. A thin, band-limited copy of your voice sits underneath, so you can just make out the words.
- The mic is open only while it listens, with a "Listening" badge on the bird. The recording stays in memory on this computer, is never saved or sent, and is dropped once it has sung it back. macOS asks for microphone permission when you first turn it on; if it is refused, or there is no microphone, the bird says so and the setting turns back off.

**The cockatoo talks back** (off by default; the Den › Chat & Voice › "Let the cockatoo copy your voice")
- Hold the cockatoo (or choose "Copy me" in its menu) and talk for up to 5 s, and it says your words back like a parrot: a beak click, then your words in your own timing, a bit higher, nasal and raspy, and sometimes a squawk and the last word again. The words stay clear enough to understand.
- Each talking pet has its own switch and its own phrases, and the same privacy as the lyrebird: the mic is open only while it listens, the recording stays in memory, is never saved or sent, and is dropped once it has said it back.

## How click-through works

The overlay windows are transparent, frameless, non-focusable and always on top (`screen-saver` level; `panel` type on macOS so they float over full-screen Spaces).

- **macOS / Windows:** the window starts with `setIgnoreMouseEvents(true, { forward: true })`. The renderer gets forwarded `mousemove` events, hit-tests the pet (rendered alpha for 3D, sprite pixels for 2D), the bubble, the treat or ball, stickers, bubble wrap and the chat box, and asks main to flip `setIgnoreMouseEvents(false)` only while the cursor is over something clickable. The hover rub for petting comes from those forwarded moves.
- **Linux (X11 / XWayland):** `forward` is not supported, so the renderer sends the rects to keep and main applies `win.setShape()`. While an effect is alive the shape covers the whole window and main polls the cursor to re-enable clicks over the pet. Untested on real hardware.
- `-webkit-app-region` is never used on the overlay. WebGL uses `alpha: true`, `premultipliedAlpha: true`, clear alpha 0.

## Linux notes

- Perch forces XWayland: `app.commandLine.appendSwitch('ozone-platform', 'x11')` at the top of main, and the packaged desktop entry passes `--ozone-platform=x11`. Native Wayland is unsupported.
- GNOME shows no tray icon without the AppIndicator extension. Launch Perch a second time to open the Den.
- Launch at login writes `~/.config/autostart/perch.desktop`; for AppImage it points at `$APPIMAGE`. AppImage needs FUSE (`libfuse2`).

## What Perch connects to

By default, one thing: the update check. Everything else below is off until you turn it on or click it.

- **Update checks** (on by default; Den ▸ About ▸ "Check for updates automatically"). 30 s after launch and then about
  every 6 hours (once a day in Quiet, in Low Power Mode or on battery under 20 %, and not while the pet is shy), the
  main process asks GitHub for the newest release of `AgentSkillDeck/perch`: `github.com` (the releases feed, `latest*.yml` and the
  download redirect), then `objects.githubusercontent.com` or `release-assets.githubusercontent.com` (where GitHub
  serves release files). Any other host is refused, and so are the renderer windows: only main talks to GitHub.
  Downloads are checked against the sha512 in the release's `latest*.yml` before electron-updater installs them, and
  macOS also requires the new app to carry Perch's Developer ID signature. Nothing about you or your pet is sent;
  GitHub sees an ordinary HTTPS request from your IP address. Turn automatic checks off and Perch only contacts GitHub
  when you click "Check for updates". Development builds and unsigned Mac builds never check.
- **Smart replies** (off by default) run your own AI CLI (Claude Code, Codex, Gemini) or a local Ollama; those tools
  talk to their own services with your login. See above.
- **Voice commands** (off by default) download the Whisper model from Hugging Face once, then run offline.
- **The pet gallery** (only when you click "Browse pets" in Den ▸ Gallery, preview a pet or install one). The main
  process fetches the list, the previews and the pet packs of `AgentSkillDeck/perch-gallery` from
  `raw.githubusercontent.com`, or from `github.com` and its two release-file hosts when a pack is a release file. Any
  other host is refused. A pack is checked against the sha256 in the list and is data only: nothing in it is run.
- **A Codex pet from a link** (only when you paste a link in the Den and import it) is fetched from
  `raw.githubusercontent.com` (the `legeling/awesome-codex-pet` repo), through the same guarded session.
- **Links you click** (the website, release notes, Ko-fi, a helpline, "Report a bug") open in your own browser.
  Perch sends nothing itself: a bug report opens as a GitHub issue you can read and edit before you post it.
- **Twitch chat commands** (off by default; Den ▸ Streaming). The main process opens one WebSocket to
  `irc-ws.chat.twitch.tv` and reads one channel's chat anonymously (`justinfan` login, no account, no token). It
  never writes to the chat. Only `!treat`, `!pet`, `!trick` and `!dance` do anything (and `!perch`, if you turn on
  [Guest pets](#guest-pets-on-stream), which uses the same connection and opens no other); other chat text is dropped.
  In kid-safe mode a grown-up confirms before it turns on. Streamer mode itself (the "Perch for OBS" window) stays on
  this computer. See [docs/STREAMING.md](docs/STREAMING.md).

Spell checking is off, and Perch downloads no dictionary. Electron's built-in spell checker can fetch a dictionary for
your language from the Chromium CDN, which Google runs, on Windows and Linux. Perch turns that spell checker off and
gives it no languages each time it starts, so it has nothing to fetch (macOS never downloads one). The start-up test
in CI fails on Windows and Linux if a dictionary download begins; nobody has watched the network on a real Windows or
Linux computer yet.

## Guest pets on stream

Streaming on Twitch? Turn on **Guest pets** (Den ▸ Streaming, off by default) and a viewer who types `!perch` in your
chat gets their own small pet in the "Perch for OBS" window, with their name over its head. It stays for about a
minute, then waves and pops away.

- **Turning it on:** Streamer mode, Chat commands and Guest pets, all in Den ▸ Streaming.
- **Same viewer, same pet.** The pet and its colour come from the viewer's name. Subscribers get a party hat.
- **Limits:** five guests at once, a minute each, and one guest per viewer every two minutes. Extra requests are
  dropped quietly.
- **Off switches:** you and your moderators can type `!perch off` and `!perch on` in chat, and **Clear guests** in the
  Den sends everyone away at once.
- **Kept to itself:** guests only ever appear in the stream window, make no sound, can't be clicked, and stay away
  while Perch is paused or in Quiet.
- **Nothing new on the network.** It uses the read-only chat connection described above. A viewer's name is cut to
  25 characters and shown as plain text.

More in [docs/STREAMING.md](docs/STREAMING.md#guest-pets-perch).

## Build

```sh
npm install
npm run typecheck        # tsc for main/preload/shared/scripts/tests and for the renderer
npm test                 # vitest
npm run build            # helplines review warning; tsc → out/main, out/preload; vite → out/renderer
npm run dev              # build and run
npm run demo             # build and run with --demo: cycles pets, tricks and reactions every 3 s, fake brain
npm run dist             # dmg / nsis / AppImage + deb into dist/
npm run gen:species      # regenerate src/shared/species/generated.ts from design/ (species, seed lines, bibles)
npx vite --config vite.preview.config.ts   # rig preview: http://localhost:5179/?rig=dog&anim=walk or ?grid=1
npx tsx src/main/brain/smoke.ts claude     # one real brain call through the full prompt pipeline
npx tsx scripts/stt-check.ts               # Whisper end-to-end check with macOS `say`
sh scripts/measure-cpu.sh 60               # idle CPU of a running Perch, every 5 s
```

Local package check: `CSC_IDENTITY_AUTO_DISCOVERY=false npx electron-builder --mac --dir`. Local builds are unsigned. The Mac builds on the releases page are signed and notarised.

## Layout

- `design/`: the behaviour spec, species JSON + schema, prompt templates, character bibles, seed lines, safety rules and the handoff. Source of truth; code consumes it through `scripts/gen-species.ts`.
- `src/shared`: pure modules used by both processes and the tests: `watch/` (privacy parsers, shy state, btw scheduler, lines and facts), `behaviour/` (vocab, needs, mood, chooser, budget, activity, interactions, rub, touch, micro), `species/` (generated data + extra lines), `lines.ts`, `gait.ts`, `food.ts`, `agents.ts`, `brain-prompt.ts`, `brain-schema.ts`, `safety.ts` + `safety-patterns.ts` + `blocklist.ts`, `emoji.ts`, `batch.ts`, `state-machine.ts`, `tricks/`, `settings.ts` (v7), `menu-sections.ts`, `popover.ts`, `day-stats.ts`, `intents.ts`, `pet-format.ts`, `ipc.ts`.
- `src/main`: app lifecycle and consent dialogs (`index.ts`); tray; overlay windows; the pet controller (needs, chooser, interaction router, activity, budgets, quiet hours, crisis path, batch scheduling, persistence to `userData/behaviour-state.json`); `agents/` (process poller); `watch/` (privacy providers per platform, the Watch); `sounds.ts` (`perch-sound://`); `brain/` (providers, detection, lanes, line cache, helplines); packs + `perch-pet://`; settings store; the Den window (`settings-window.ts`); `menu/` (popover window, its state and actions, today's stats).
- `src/renderer/overlay`: Three.js pet (`pet3d.ts`, `pets/` rigs, `effects3d.ts`), gestures, chat bubbles, micro-idles, voice (`../voice`). `src/renderer/settings`: the Den (Home with a live 3D pet, every settings pane). `src/renderer/popover`: the menu-bar popover.
- `assets/brand`: logo, mark and icons (source). `resources/`: pets, icons, helplines, sounds (+ CREDITS.md). `scripts/`: generators and checks. `tests/`: vitest suites.

Security: `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true` on every window; every IPC payload is type-checked in main; settings are sanitised field by field; model output is schema-validated, whitelisted and filtered before anything acts on it; helpline links open only from the bundled data file.

## What is untested

Honest list. Everything below compiles and is covered by unit tests where the logic is pure, but has not been tried on the real platform.

- **Windows:** not yet run on a real Windows machine. CI starts the packaged app, waits for the overlay to load and quits (a smoke test); nothing else has been tried: click-through forwarding, `.ico` tray icons, NSIS, login items, the PowerShell process poller (`Get-CimInstance`/`Get-Process` argument building is unit-tested only), the mic flow.
- **Linux:** not yet run on a real Linux machine. CI starts the packaged app under Xvfb, waits for the overlay to load and quits (a smoke test); nothing else has been tried: `setShape` click-through, AppIndicator tray, XDG autostart, packaging, `/proc` cwd reading, the ozone switch. Native Wayland is unsupported by design.
- **Multi-monitor:** hand-off is unit-tested with synthetic displays; only run on a single-display Mac.
- **Long sessions:** the 30-minute silent run, the 31-minute lock/unlock greeting and the 24-hour batch cap have not been watched in real time; the pure parts (chooser rhythm, budgets, activity, batch preconditions) are unit-tested with simulated clocks.
- **Mouse interaction:** tricks, reactions, gait and bubbles were verified via `--demo`, a debug wander and screenshots; taps, squish, drag, hover-rub petting, bubble wrap, treats and the chat box have no automated test with a real mouse.
- **Brains:** Claude Code and Codex are tested with live calls. Gemini CLI and Ollama are not yet tested live; their flag sets come from documentation and mocked tests.
- **Crisis copy and helplines:** not reviewed by a human with crisis-support background (see the warning above).
- **Bunny and hamster:** the rigs are checked by screenshots of the idle pose and the hop gait; the binky, flop, thump, dig, wheel, ball roll, burrow nap, cheek morph and the Dutch / panda markings have not each been checked frame by frame. The stash pile is bookkeeping only (count persisted, nothing drawn yet); the chin sparkle and dig dust are simple sprites.
- **Privacy watch:** the parsers are fixture-tested per platform and the Watch has an integration test with a fake provider, but not yet in a real meeting: the micOn/cameraOn bubbles, the recording dot and shy mode have not been seen live (Keepwatch's own status output has). Shy mode teleports the pet past the screen edge rather than walking there. Battery btw on Windows/Linux has no renderer battery source yet (main's `powerMonitor` only).
- **Agents:** the poller is tested against a real process list on a Mac (it detects Claude Code sessions); the quiet, long-run and celebrate reactions are tested only in unit tests with a simulated clock.
- **Mic UI:** the voice-first compose field is checked by screenshots; real capture and the OS permission prompt are not yet tested.
- **glTF packs:** the loader and crossfade are implemented, but not yet tested with a real `.glb`.
- **Perch on windows:** the macOS helper is tested from Electron on one Mac (first snapshot in about 250 ms, about 2 ms per snapshot after that); the hop, ride and fall logic is unit-tested with synthetic windows. The Windows helper (PowerShell + C#) has not been run on Windows. The no-Screen-Recording claim rests on Apple's documented rule (only `kCGWindowName` is gated); it is not yet checked on a Mac that has never granted that permission.
- Not yet: more than three pets at once, GIF/Aseprite import, Windows and Linux code signing, always-on listening.

## Support

Perch is free, with no ads and no tracking. If it makes your desk a little happier, you can tip on [Ko-fi](https://ko-fi.com/laxsociety) or see [other ways to help](https://agentskilldeck.github.io/perch/support/).

<img src="docs/kofi-qr.png" alt="QR code for the Lax Society Ko-fi page (ko-fi.com/laxsociety)" width="140">

<sub>Scan to support on Ko-fi</sub>

## Licence

GPL-3.0-or-later (versions up to 0.1.5 were Apache-2.0). Perch is free and open source. Sound credits in resources/sounds/CREDITS.md.

Perch also carries a small [linking exception](LICENSE-EXCEPTION.md) under GPL section 7. It lets Perch be built and shipped with store SDKs such as Steamworks (for achievements and Workshop later on) and changes nothing else. Contributions are welcome under the same terms; see [CONTRIBUTING.md](CONTRIBUTING.md).

You're welcome to fork Perch. Please give your fork its own name and icon, keep the copyright notices, the [LICENSE](LICENSE) and the [NOTICE](NOTICE) file, and share the source of your changes when you distribute them. The details are in [TRADEMARKS.md](TRADEMARKS.md).

**Official downloads:** only the [releases on github.com/AgentSkillDeck/perch](https://github.com/AgentSkillDeck/perch/releases) and [agentskilldeck.github.io/perch](https://agentskilldeck.github.io/perch/) are official. Mac builds are signed and notarised with our Developer ID. Windows and Linux builds are not code-signed yet.
