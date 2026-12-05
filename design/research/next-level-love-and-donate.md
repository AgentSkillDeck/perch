# Perch: what would make people love it, and then donate

Research note, 3 December 2026. Scope: the next 10 upgrades for Perch (v0.1.0-beta.7), ranked by expected impact on **love** (people keep it running, show it to others) and **donations** (Ko-fi now, GitHub Sponsors pending).

Evidence labels: **[doc]** is a primary page I opened and read. **[press]** is a news or trade article I opened and read. **[search]** is a claim taken from search-result summaries; I did not open the page, or the fetch failed. Verify [search] items before quoting them publicly. **[inferred]** is my judgement. All numbers carry their source date, because Steam figures move week to week.

---

## 0. Summary

- **The pattern that works.** The desk-side hits of 2024–26 share four traits:
  - they are free or cheap;
  - they stay out of the way while you work;
  - they give a slow trickle of collectible, cosmetic rewards for simply leaving them running;
  - they are easy to show off in a clip.

  The examples are Bongo Cat, Rusty's Retirement, Tiny Pasture and VPet. Perch already has the first two, and has more personality than any of them. It is missing the **collection loop**, the **shareable moment** and a **reason to come back on a given day**.
- **The money pattern that works for free apps.**
  - **An optional, cosmetic-only supporter pack sold where people already pay.** Rusty's Retirement's Supporter Pack sold about 36,000 units, an 11% attach rate and roughly $111k [press, GameDiscoverCo, 2024-08-28]. Krita's store sales pay its full-time developers [search, krita.org posts 2018, 2019, 2021].
  - **A calm in-app appeal shown at a moment of gratitude.** Thunderbird's first in-app appeal (v102, late 2022) was followed by donations of $6.4M in 2022 (the report credits the 102 release and the appeal) [doc, Thunderbird 2022 report], then $8.6M (2023) and $10.3M (2024) [search, Thunderbird reports via Gigazine].
  - Sponsors give "mainly as a means of thanking" the developers of software they use [doc, Zhang et al. 2021]. So time the ask to a moment when Perch just did something nice for you.
- **Today Perch has no support link inside the app.** It is only in `.github/FUNDING.yml` and on the website. The website's support page lists goals but no perks, and the landing page still says beta.6. Fixing that is the cheapest donation lever there is.
- **Three things fall straight out of Perch's own rules:**
  - "Supporter-only" content can't be enforced in an open-source (GPL-3.0) app. Perks have to be honour-system or Steam-delivered, and say so openly.
  - "Contacts nothing but GitHub" rules out checking supporters online and rules out an always-on gallery. Anything online must be opt-in and explicit.
  - Kid-safe mode is on by default, so no ask ever appears there.

---

## 1. Evidence: why desktop pets get loved

| Product | What it is | Numbers (date) | Why people keep it running or share it |
|---|---|---|---|
| **Bongo Cat** (Steam, Irox Games) | A free cat that bongos your taskbar as you type | Released 2025-03-05. 96% positive of 32,358 English reviews [doc, Steam page, fetched 2026-12-03]. All-time peak ~194.5k concurrent players [search, Steambase]. The CEO estimated ~half the players were bots [search, PC Gamer / Dexerto via Eurogamer]. | **Hats** are the core loop. They drop as you use it, with rarity odds of Common 90%, Uncommon 9.5%, Rare 0.49%, Epic 0.01% and Legendary 1 in 500,000 [doc, Steam]. Seasonal limited drops: a winter event with 70 items and an Advent Calendar, Halloween skins, a Summer 2026 event from 16 June to 14 July [search, GameGrin]. Up to 100 friends on screen in co-op [search, Steam patch notes / PC Gamer]. Five paid cosmetic DLC packs at about A$6.50–13 each, sold "to support the game's development" [doc, Steam; press, GameGrin 2025-10-11]. **Caveats.** The dev says it is "actually losing us money" and works as marketing for their next game [search, PC Gamer / GamesRadar headlines]. Tradeable drops attracted farming bots. |
| **Rusty's Retirement** (Mister Morris) | An idle farm in a strip at the bottom of the screen, $7 | ~330k Steam units by Aug 2024. ~140k wishlists at launch. Supporter Pack DLC: 36k units, 11% attach, ~$111k [press, GameDiscoverCo 2024-08-28]. ~550k by July 2025 [search, Wikipedia]. | "Designed to sit at the bottom of your screen" while you work. Low stress, and nothing is lost while you're away. Spread on TikTok, Reels and Twitter. A Twitch integration spawns viewers on the farm, and subscribers get gold name tags [doc, GameDiscoverCo; search, Twitch guide]. The dev says it **spawned a genre** [press, GamesRadar]. |
| **Tiny Pasture**, **Ropuka's Idle Island**, **My Little Life** | Desk-side idle games, 2025 | Tiny Pasture: 5,640 concurrent players within hours of launch on 2025-02-18 [press, Gamepressure 2025-02-18]. ~161k units by July 2026 (medium confidence) [search, Raijin]. | "Little cozy games that just hang out at the bottom of your screen." Low prices and remote work help [press, Gamepressure]. 940 Idler-tagged games shipped in 2025 and 1,566 by late Sept 2026 [search, Steam Page Analyzer]. The genre is crowded, so personality matters. |
| **VPet Simulator** (LB Game) | A free, **Apache-2.0, open-source** desktop pet on Steam | Released 2023-08-13. "Overwhelmingly Positive"; 95% of 3,767 English reviews and ~51k reviews in all languages [doc, Steam page]. 7,337 GitHub stars [doc, gh api, 2026-12-03]. | **Steam Workshop** for animations, food, speech, themes and code plugins. Feeding, head-pats, being lifted. It is the closest precedent to Perch: free, open source, Workshop, and a (free) skin DLC on Steam. Its user tags also show Workshop moderation risk ("Sexual Content", "Nudity"). |
| **Desktop Mate** (infiniteloop) | A free anime-mascot app; characters **sit on top of your windows** and chase your cursor | Released 2025-01-07. **Mixed**: 61% of 5,432 English reviews [doc, Steam]. 49 paid character DLCs, mostly A$23.60 [doc, Steam]. | **Love:** licensed characters (Miku, Hello Kitty) and window-perching. **Hate:** "overpriced DLC", no mods, heavy on resources (8 GB RAM minimum) [doc, Steam; search, Vaporlens]. Time-limited DLC that is later delisted (Snow Miku 2025). |
| **MateEngine** | An open-source alternative to Desktop Mate | 3.2k GitHub stars (third-party figure). ~97% positive on Steam [search]. | Its pitch is a direct reaction to Desktop Mate's DLC pricing: **free on GitHub, paid on Steam to fund development**, Workshop since 1.7.2 [search, SteamDB patch notes]. |
| **Desktop Goose** (Samperson) | A goose that steals your cursor and drags in memes | Released 2020-01-30 on itch.io, **pay what you want** [search, PC Gamer; Automaton]. Itch Games of the Month, Feb 2020 [search]. Still updated in 2025 [search]. | Pure mischief, which makes it the funniest thing to film. Users drop their own memes into a folder. It spread through YouTube [search, itch comments]. Seen as distracting for real work. |
| **Shimeji / Shimeji-ee** | Characters that climb, sit on and throw your windows | The Shimeji Browser Extension has about 1–2M Chrome users [search, Chrome Web Store, figure varies by locale]. | **Fan-made character packs** are the whole draw. Climbing windows and falling off them is the signature moment. The XML pack format is hard to author. |
| **oneko / Neko (1989)**, **eSheep** | A cat that chases your cursor; a sheep that walks on your windows | oneko.js: 1,358 stars; desktopPet (eSheep): 1,178 stars [doc, gh api, 2026-12-03] | The smallest possible delight loop: it **notices you**. It is light and nostalgic, and still being embedded in personal websites today. |
| **Tamagotchi** | A pocket pet | Passed 100 million units shipped, July 2025 [search, Bandai; Gamebiz]. Revived in 2025 by Tamagotchi Paradise and the reissued Original. | Attachment through care and time. Nostalgia brings back adults. |
| **Neko Atsume** (Hit-Point) | Put out food and toys; cats visit; take photos | 10M downloads by Dec 2015. 22M by 2018. 33M+ for the series [search, Wikipedia; App Store]. | Check in for 30 seconds. **Nothing dies.** Collecting visitors and photos. Fan communities kept it alive [search]. This is Perch's tone exactly: no hunger, no guilt. |
| **Claude Code `/buddy`** (April 2026) | A terminal pet that briefly appeared in Claude Code | Reported 18 species with rarity tiers from Common 60% to Legendary 1%, rolled per account. A wave of community clones followed [search, dev.to, Product Hunt; **not confirmed by Anthropic**]. | It shows that Perch's audience (people using coding agents) reacts strongly to **rarity and "my pet is different from yours"**. |
| **BonziBuddy** (cautionary) | A "helpful" purple gorilla, 1999–2004 | FTC fined Bonzi Software $75,000 (2004-02-18) for collecting personal data from children under 13 without parental consent [doc, FTC]. It was also classed as adware or spyware, and its ads looked like Windows dialogs [search, Wikipedia]. | A cute companion that turns into a data or ad channel destroys trust permanently. Perch's local-only stance is its moat. |

### What the hits have in common [inferred from the table]

1. **A slow, free collection loop that rewards leaving it running.** Examples: Bongo Cat hats, Rusty's crops, Neko Atsume's cats and photos.
2. **A shareable moment that reads in 3 seconds without sound.** Examples: the cat bongoing, the goose dragging a meme, a Shimeji falling off a window.
3. **Seasonal reasons to come back:** Bongo Cat's winter, Halloween and summer events.
4. **Community content:** VPet's Workshop, Shimeji packs, MateEngine's Workshop.
5. **Low distraction.** It sits at the bottom of the screen and is light on resources. When it gets heavy or pushy, reviews punish it: Desktop Mate's RAM, the Goose as a distraction.
6. **Monetise only what is optional and cosmetic.** Rusty's Supporter Pack, Bongo Cat's DLC, MateEngine "paid on Steam, free on GitHub". Overpriced character DLC (Desktop Mate) and tradeable random drops (Bongo Cat's bots) both backfired.

---

## 2. Evidence: why people donate to free and open-source tools

- **Donations are thanks, not purchases.** GitHub sponsors give "mainly as a means of thanking the developers of OSS that they use." Sponsorship is long-tail, and social status predicts receipts more than need does [doc, Zhang et al., arXiv 2111.13323, 2021]. Receiving donations correlates with others in your community donating [doc, Shimada et al., ICSE-SEET 2022]. **For Perch:** ask right after the pet did something kind, and make other supporters visible.
- **Most projects that ask get little.** 25,885 GitHub projects asked for donations, few raised enough to fund an engineer, and there was no clear effect on project activity [search, Overney et al., ICSE 2020, "How to Not Get Rich", abstract]. Under 40% of ~9,000 Sponsors-enabled developers had received anything [search, 2024 paper citing GitHub data]. **For Perch:** a donate button alone will not do it. It needs a reach channel (Steam, shareable clips) and a reason (gratitude, perks).
- **A calm in-app appeal works.** Thunderbird's 2022 report says donors gave $6,442,704 and credits the Thunderbird 102 release and "a first-of-its-kind, in-app donation appeal at the end of year" [doc, Thunderbird blog 2023-05]. Later reports put contributions at $8.6M (2023, 300k+ contributors) and $10.3M (2024, 335k+ donors), with a median gift of about $11 [search, Thunderbird reports via Gigazine / gHacks]. The share caused by the appeal itself is not isolated. Its lead said users barely registered it as an ad, which suggests it read as a message rather than an upsell [search, LWN GUADEC 2024].
- **Guilt backfires.** English Wikipedia editors reached a "broad, near-unanimous consensus" (RfC closed 2022-11-24) that the fundraising banners should not run in their current form. They called them guilt-tripping and misleading about whether the site would stay online [search, Wikipedia Signpost 2022-11-28].
- **Pay what you want.**
  - Plain PWYW brings in many low payers. PWYW combined with a cause raised the average payment from $0.92 to $5.33 [search, Gneezy et al., *Science* 2010, via Stanford GSB / Scientific American].
  - Many people skip a PWYW purchase rather than pay "too little". A fixed low price can beat it, and being watched lowers what people pay [search, Gneezy et al., *PNAS* 2012, abstract].
  - Low suggested amounts raise the number of donors and lower the average gift; high suggestions do the reverse [search, Goswami & Urminsky, *JMR* 2016, abstract].
  - **For Perch:** show clear, small, fixed suggestions (one coffee, three coffees) with a stated purpose. Never show who paid how much.
- **Perks that work in software.**
  - Obsidian Catalyst: one-time $25 / $50 / $100 for badges, early-access builds and a Discord lounge. Core app free [search, Obsidian help pages].
  - GitHub Sponsors: tiers support early access, a README mention or sponsors-only repo access, granted and revoked automatically [search, GitHub docs; GitHub blog 2022-02-02].
  - Rusty's Supporter Pack: cosmetics plus "support the dev", 11% attach [press].
  - Krita: the paid store build of the same free app funds its developers [search, krita.org].
- **What destroys trust.**
  - Audacity's 2021 plan for opt-in telemetry led to a revolt, a reversal and forks [search, The Register, Hackaday, LWN].
  - BonziBuddy (above).
  - Perch already promises "no network unless you turn it on". Any donation feature must keep that promise to the letter.

---

## 3. Top 10 upgrades, ranked

Effort is for one developer working with agents, given the codebase as it stands: Electron + TypeScript + Three.js, procedural rigs in `src/renderer/overlay/pets/`, behaviour from `design/species/*.json`, and no native modules. **S** is a few days, **M** is one to two weeks, **L** is several weeks.

### 1. A thank-you loop: in-app Support page, one gratitude-moment ask, and a supporter wall

**What, concretely**
- **Den › Support Perch** is a new pane, with a small ♥ in the popover footer next to ⟳. It contains:
  - one honest paragraph from the maker;
  - what the money buys, using the four goals already on the website (Windows signing certificate first);
  - a progress bar toward the current goal, hand-updated in the release;
  - fixed buttons: ☕ one coffee, ☕☕☕ three coffees, monthly. Each opens Ko-fi in the browser, plus GitHub Sponsors once approved.
- **One gratitude-moment ask, ever, plus once a year.** It appears as a card in the **Den's Home**, never in the overlay, after a real milestone:
  - 30 days together;
  - the 100th time Perch told you an agent finished;
  - the first year.

  The pet says one line in character ("We've watched Claude Code finish 100 times together 🐾"), and the card underneath reads: "Perch is free and made by one person. If it's made your days nicer, you can say thanks." It shows two buttons, **Say thanks** and **Not now**. Not now is permanent until the next milestone.
- **A supporter wall.** `resources/supporters.json` ships in each release: names (or "anonymous") that supporters opted in on Ko-fi. The Den shows them as "Pet parents" credits, and the pet occasionally "reads" one name in About.
- **Release notes and the auto-update "what's new" end with one line**: "Perch is free. ☕ ko-fi.com/laxsociety".

**Why it works**
- Today there is no in-app path to donate at all. Most users never see GitHub's Sponsor button.
- Thunderbird's in-app appeal is the clearest precedent. Its own 2022 report credits the appeal for record donations, and reported contributions kept rising to about $10.3M in 2024 [search for 2024].
- Sponsors donate as thanks (Zhang 2021), so the ask must follow a moment when the pet visibly helped.
- Small fixed suggestions raise how many people give (Goswami & Urminsky 2016; Gneezy 2012).
- A visible supporter wall uses the community effect found by Shimada 2022.

**Donation link, ethically.** This is the donation engine. Its rules:
- never in the overlay;
- **Kid-safe mode (on by default):** the passive Support pane stays visible, but its Ko-fi and Sponsors links sit behind the existing grown-up confirmation (the same pattern Perch uses before turning on smart replies). The milestone card and the pet's in-character line are switched off there.
- never during Quiet, shy or meetings;
- never more than one milestone card per 30 days;
- never a countdown or guilt;
- no network call to check who paid.

**Effort: S.**
- A new Den pane in `src/renderer/settings/`.
- A milestone counter in `src/shared/day-stats.ts`, which today keeps only the current day, so it needs a small cumulative counter.
- A static JSON file.

**Risks**
- Feeling salesy. Mitigate with the copy above, and let users switch off "Show support card" for good.
- Supporter names are personal data. Use opt-in only, and allow first names or handles.

### 2. A wardrobe: hats and accessories you earn by spending time together

**What, concretely**
- A **head anchor** on every rig, plus 20–30 small procedural accessories: party hat, beanie, flower crown, tiny headphones, wizard hat, bow tie, bandana, glasses, a cardboard crown.
- Accessories **arrive as gifts from the pet** after time together (every few active hours). The pet drops a little wrapped box, and you click to open it. That is Bongo Cat's loop, delivered in Perch's voice.
- **Rare colourways** ("shiny" variants with a rarity tag) for the coding-agent crowd who loved `/buddy`'s rarity.
- The Den gets a **Wardrobe** page with a collection grid that shows silhouettes for undiscovered items.
- There are no duplicates, no trading and no buying random drops.

**Why it works**
- Hats are Bongo Cat's entire retention loop (96% positive across 32k reviews).
- Collecting is Neko Atsume's whole draw.
- `/buddy`'s rarity tiers spread through developer communities.
- It gives a reason to keep Perch running that fits "no guilt": you only ever **gain** things.

**Donation link, ethically**
- A **Thank-you set**: three or four cosmetics only (a ♥ scarf, a little "patron" crown, a golden bow tie).
- The set is honour-system: "If you've supported Perch, tick this box". Say openly that it is honour-based, because the code is open source (GPL-3.0) and anyone could switch it on anyway.
- Optionally deliver it as a Steam DLC (see #4).
- Nothing in the set is better than the free items, and no pet is ever paywalled.

**Effort: M.**
- `PetRig` has only a `mouth` anchor today, so adding `head` and a per-rig hat offset and scale is needed for each of the 10 rigs.
- An accessory library in Three.js, the gift-box set piece in `effects3d.ts`, unlock state, and the Wardrobe pane.

**Risks**
- Clipping on ears and horns: the bunny's ears and the dragon's horns need per-rig offsets.
- Scope creep. Start with 12 items.

### 3. Share the moment: one-click clip or GIF, a scrapbook, and a "Year with Mochi" card

**What, concretely**
- **📸 Snap / 🎬 Clip** in the popover and on right-click. It records the **pet's own canvas** for the last or next 5 seconds to WebM or GIF, using `captureStream` and `MediaRecorder` plus a pure-JS GIF encoder.
  - This needs no screen-recording permission and captures nothing but the pet.
  - Clips get an optional small "perch" watermark.
- A **Scrapbook** in the Den: the pet "takes photos" of nice moments (first binky, food coma, napping with the second pet), Neko Atsume style.
- **A Year with Mochi** (each December, local only): a shareable card with hours together, treats, favourite trick, agents watched and the funniest line, rendered as a PNG.

**Why it works**
- Shareability is the shared trait of every viral desktop pet: the Goose on YouTube, Rusty's on TikTok and Reels.
- Recaps are the strongest share format there is: Spotify Wrapped 2025 had 500M shares in 24 hours [search, IBTimes / Music Business Worldwide].
- Perch currently makes users screen-record by hand.

**Donation link**
- The year card's last panel says "Perch is free and open source. ☕ Say thanks", and is the natural annual ask.
- The watermark and the link in the share text drive new installs. More users means more of the small share who donate.

**Effort: M.**
- The canvas capture is straightforward.
- The year card needs a **daily history log**, because `day-stats.ts` keeps only today. Add an append-only local `days.jsonl`.
- GIF encoding off the main thread.

**Risks**
- File sizes. Cap at 5 s and 480 px.
- Privacy. The card must contain no folder names or agent working directories.

### 4. Steam: free, with an optional Supporter Pack

**What, concretely**
- List Perch on Steam as a **free** app, the same build as GitHub.
- Add one **Supporter Pack DLC** at about US$4.99: the Thank-you set from #2, a digital artbook of the pet sketches, the soundtrack (the pets' sounds as a little album), and the supporter's name in the credits if they like.
- Deliver the DLC as **a content-only depot** of asset files that the app finds on disk. That avoids adding a Steamworks native module [inferred; verify in the Steamworks DLC docs].
- Add Steam Workshop later as a second home for #7.

**Why it works**
- Steam is where desk-side pets are discovered: Bongo Cat, VPet, Desktop Mate, Rusty's, Tiny Pasture.
- Rusty's Supporter Pack got an **11% attach rate** (~$111k).
- VPet proves an Apache-2.0 pet can be free on Steam and Overwhelmingly Positive.
- MateEngine proves "free on GitHub, paid on Steam" is accepted by players when the free version is complete.
- Krita funds full-time developers this way.

**Donation link.** It is the most "normal" way people pay for things they like, and it is entirely optional and cosmetic. The GitHub build stays complete, and the Thank-you set there is honour-system (#2).

**Effort: L.**
- The Steam Direct fee is US$100, recoupable after $1,000 of revenue [search, Steamworks docs].
- Store page, trailer, capsule art, achievements (optional), the DLC depot, and a Steam build without electron-updater, because Steam updates it.
- Depends on #8.

**Risks**
- Steam reviews are unforgiving about Windows bugs and "it's just a pet".
- Bongo Cat shows that tradeable item drops attract bots. **Do not** enable Steam inventory drops or trading.

### 5. Perch on windows: the pet sits on top of the window you're using

**What, concretely**
- The pet can hop onto the **title bar of the frontmost window**. It walks along it, dangles its legs and naps there.
- When you move the window it rides along or wobbles. When you minimise or close it, the pet **falls** with the existing tumble and land animation and dusts itself off.
- It is opt-in at first as "Perch on windows (beta)", and stays off during shy mode and full-screen.
- The README lists "perching on other apps' windows" as not in v1, and it isn't built yet: there is no window-bounds code in `src/main`.

**Why it works**
- It is the defining move of Shimeji, eSheep and Desktop Mate ("characters sit on top of your windows"), and literally the product's name.
- The window-closes-and-pet-falls moment is the most filmable thing a desktop pet can do: it reads in three seconds with no sound. That makes it the best TikTok or Shorts hook Perch could have [inferred from Shimeji's fan culture and Desktop Goose's YouTube spread].

**Donation link.** Indirect: this is a love and reach feature. Name it in the release, and let the first "it fell off my window" clip carry the Ko-fi link in the video description.

**Effort: L.**
- Electron exposes no other app's window bounds.
- **macOS:** a tiny signed Swift helper (Keepwatch already sets the pattern) using `CGWindowListCopyWindowInfo`. It reads **bounds only**, never window titles, which avoids the Screen Recording permission. [inferred; verify on macOS 15+]
- **Windows:** `EnumWindows` / `GetWindowRect` through a small helper. Polling PowerShell is too slow for riding along with a moving window.
- **Linux:** X11 only.
- The pet controller then needs a "surface" concept beyond the bottom of the screen.

**Risks**
- Privacy perception. Say in plain words that Perch reads only window rectangles, never titles or contents.
- CPU cost from polling window bounds. Poll at 2–4 Hz, and only while the pet is perched.
- It is the riskiest new platform-specific surface.

### 6. Seasons and little holidays (start with Winter, this month)

**What, concretely**
- Local, date-based events with no network:
  - **Winter** (1 Dec – 6 Jan): snow settles on the taskbar or along the bottom edge; the pet makes a tiny snow-pet; winter lines; a scarf gift.
  - **Lunar New Year**, **spring** (petals), **Halloween** (a pumpkin to hide in, costume gifts).
  - The **pet's birthday**, which is its adoption date: cake, confetti, "1 year together".
- Events **come back every year**. Nothing is lost forever.
- Respect the user's region for hemisphere and holidays (a setting), and give an "Events: on / off" toggle.

**Why it works**
- Bongo Cat runs winter (70 items plus an Advent Calendar), Halloween and summer events, and each one is a press beat on GameGrin and similar sites.
- Seasonal returns give lapsed users a reason to reopen the app and give the maker something new to post [inferred].

**Donation link.** The Winter recap card (see #3) and the birthday card are natural gratitude moments for the one-a-year ask in #1. No event item is ever paid.

**Effort: S for snow, lines and confetti; M with costumes** (depends on #2's head anchor). The work is mostly `effects3d.ts`, the seed lines in `design/prompts/seed-lines/` and a date check in the controller.

**Risks**
- Cultural assumptions. Keep events playful and secular-leaning, and let users opt out.
- Southern-hemisphere users see snow in summer, so add a region setting or make the season visuals optional.

### 7. A pet gallery: browse and install community pets, plus Codex-pet and Shimeji import

**What, concretely**
- **A gallery page on the website**, backed by a public GitHub repo (`perch-pets`). Each pack is a folder with a preview GIF and a licence. PRs are reviewed by the maintainer. Data only, never code.
- In the Den, **Browse pets (opens a list from GitHub)** is an explicit, opt-in fetch from `raw.githubusercontent.com`, in the same spirit as the existing update checks. Installing reuses the existing validator from `Import pet…`.
- **Importers** for the 2025–26 **Codex-pet sprite atlas** (8×9 cells of 192×208) and, later, Shimeji `img/shime*.png` folders. That gives Perch a large existing library on day one; research/RESEARCH.md §1 already maps both formats.
- Wardrobe packs (#2) can be shared the same way.

**Why it works**
- Community content is the longevity engine for VPet (Workshop), MateEngine (Workshop added in 1.7.2) and Shimeji (1–2M extension users).
- Desktop Mate's lack of mods is one of its top complaints.

**Donation link**
- Credit pack makers in the gallery.
- An optional "Pet of the month" chosen by **supporter vote**, which is a cheap, non-exclusive perk: everyone gets the pet, supporters choose which one.

**Effort: M.**
- The pack format and validator exist (`src/shared/pet-format.ts`, docs/PET_FORMAT.md).
- New: the gallery repo and site page, a fetch-and-install path in main (host allowlist like `updater.ts`), and an atlas importer that maps Codex rows to Perch anims.

**Risks**
- Moderation: VPet's Workshop carries adult tags. Use curated PRs only. In Kid-safe mode, put Browse pets behind the grown-up confirmation and show only packs marked kid-safe.
- IP: fan characters. Require pack licences and honour takedowns.
- Never allow scripts in packs.

### 8. Windows, verified and signed

**What, concretely**
- Run Perch on real Windows 10 and 11 hardware: click-through, tray, NSIS, login item, PowerShell poller, mic.
- Fix what breaks.
- Buy a code-signing certificate so SmartScreen stops warning.
- Then do the same for one Linux distro.

**Why it works**
- The desktop-pet audience is largely on Windows. Desktop Goose, Shimeji and eSheep all started there.
- Windows is 93.7% of Steam users (October 2026) [search, GamingOnLinux 2026-11].
- Today every Windows user sees "Windows protected your PC" and an untested build. Nobody falls in love with a SmartScreen warning.

**Donation link**
- This is already the **first goal on the support page** ("A signed Windows installer").
- Make it a visible Ko-fi goal with a progress bar in the Den (#1). Concrete, nameable goals are the easiest to give to [inferred].
- Thank the people who funded it in the release notes.

**Effort: M.** Mostly testing time and certificate cost; the code paths exist.

**Risks.** Bugs found in public. Ship Windows as "beta" with a feedback link, and test before any Steam launch (#4).

### 9. Desk friends: pets visit each other (opt-in, local first)

**What, concretely**
- **Same network:** your pet can visit a colleague's or housemate's Perch over the LAN (mDNS discovery, explicit accept). Visitors walk in from the screen edge, greet your pet using the existing two-pet social scenes (`design/multi-pet/`), and leave after a few minutes.
- **Remote:** export a **Pet card**, a tiny file with species, colour, name and wardrobe that a friend imports as a guest for an afternoon. No server.

**Why it works**
- Bongo Cat's "Meowtiplayer" (up to 100 friends' cats on one screen) kept it in the top charts and made press.
- Perch already has the hardest part: 27 pairs with their own exchanges and pair moments.
- The social aspect is what makes people recruit friends [inferred].

**Donation link.** Indirect, through growth. A supporter could get a special visitor "postcard" frame (cosmetic, honour-system).

**Effort: L** for LAN discovery and sync; **S–M** for Pet-card import, which is a good first step.

**Risks**
- Networking breaks Perch's "contacts nothing" promise unless it is strictly opt-in and local.
- Office-network policies.
- Kid-safe mode should allow Pet cards only.

### 10. Streamer mode: OBS-friendly and chat-reactive

**What, concretely**
- A **Streamer mode** toggle:
  - renders the pet into a separate capturable window, transparent or on a green background, for OBS Window Capture;
  - turns off privacy bubbles (mic, camera, agent folder names) on stream;
  - uses bigger bubbles.
- Optional **Twitch chat**: read-only, anonymous IRC over WebSocket, no login and no tokens. Viewers type `!treat`, `!pet` or `!trick`, rate-limited through the existing interruption budget. A viewer's name appears on the treat ("from @viewer"). Subscribers or VIPs get a gold sparkle, following Rusty's gold name tags.

**Why it works**
- Rusty's Twitch integration (viewers spawn on the farm, subscribers get gold name tags) and Pirate Software's stream drove its launch [press, GameDiscoverCo].
- Bongo Cat's appeal on stream is its whole meme.
- Streamers are the cheapest distribution a free app can get.

**Donation link**
- Streamers who use Perch get a "Made with Perch" credit line they can paste.
- A streamer Ko-fi tier: honour-system custom pet name tags.
- Never take a cut of the streamer's own donations.

**Effort: M.** The second window reuses the overlay renderer. The Twitch IRC client is about 150 lines over WebSocket, as an opt-in network feature added to "What Perch connects to".

**Risks**
- Chat abuse. Commands only, no free text to the pet and no LLM on chat input, with a blocklist (`src/shared/blocklist.ts`) on viewer names.
- In Kid-safe mode, require the grown-up confirmation to turn it on.
- **It conflicts with shy mode.** Shy mode hides the pet whenever the camera is on or a screen share is likely, which is exactly when a streamer is live. Streamer mode must override shy mode and the mic and camera bubbles, or the pet vanishes when the stream starts. Make the override explicit and visible ("Streamer mode: shy is off").

### How the ranking was decided (scores 1–5)

#1 goes first because it multiplies every other item: without an in-app way to say thanks, extra love turns into almost no money. The other nine are ordered by **Love + Donations**, the brief's criterion. Ties are broken by Love first, then by Effort (5 = easiest).

| # | Upgrade | Love | Donations | Love + Donations | Effort (5 = easy) | Risk (5 = safe) | Note |
|---|---|---|---|---|---|---|---|
| 1 | Thank-you loop | 2 | 5 | 7 (multiplier) | 5 | 4 | The bottleneck: there is no in-app way to give today |
| 2 | Wardrobe | 5 | 4 | 9 | 3 | 4 | A proven retention loop with a clean supporter cosmetic |
| 3 | Clips and year card | 4 | 4 | 8 | 3 | 4 | Growth, plus the natural yearly ask |
| 4 | Steam and Supporter Pack | 3 | 5 | 8 | 1 | 3 | The biggest money lever; **ship after #8** (Windows) and with #2 (the cosmetics it sells) |
| 5 | Perch on windows | 5 | 2 | 7 | 1 | 3 | The signature move and the most shareable clip |
| 6 | Seasons | 4 | 3 | 7 | 4 | 4 | Cheap, recurring reasons to come back, starting now |
| 7 | Pet gallery and import | 4 | 3 | 7 | 3 | 3 | Keeps people around through community content |
| 8 | Windows, verified and signed | 3 | 4 | 7 | 3 | 4 | Reach, and the funding goal already on the support page |
| 9 | Desk friends | 4 | 1 | 5 | 2 | 2 | Delightful, but it pushes against the privacy promise |
| 10 | Streamer mode | 3 | 2 | 5 | 3 | 3 | Cheap distribution |

**Order of building is not the order of impact.** A sensible sequence:
1. #1, the winter part of #6, and the history log for #3 (this week).
2. #2 (wardrobe).
3. #8 (Windows).
4. #3 (clips and year card).
5. #4 (Steam).
6. #5, #7, #10 and #9.

---

## 4. Quick wins doable this week

1. **Den › Support Perch pane and a ♥ in the popover footer** (from #1). It reuses the website copy and the four goals. In Kid-safe mode, the outbound links go behind the grown-up confirmation. S, about 1 day.
2. **A one-line Ko-fi footer in the release notes** (and in an in-app "what's new" card, if one is added later), plus a "Pet parents" credits list in About (start with "Your name here 🐾"). Under an hour.
3. **Winter starter pack** (from #6): snow settling on the bottom edge, 20 winter seed lines per pet, and a snow-pet set piece. Date-gate it from 1 December so it lands this month. Ship it with an "Events" on/off toggle and a hemisphere setting (snow off for the south). S, 2–3 days, using `effects3d.ts`.
4. **A Ko-fi goal for the Windows signing certificate**, with the same number shown in the Den's Support pane (from #8). Under an hour, outside code.
5. **Website:**
   - fix the version shown on the landing page (it still says beta.6);
   - put the support link in the header;
   - add a "Community pets" section that links to `docs/PET_FORMAT.md` and `examples/`, ready for #7.

   Under an hour.
6. **A 10–15 s vertical clip of the throw, squish and food-coma moments** (no sound needed) for Shorts and TikTok, with Ko-fi in the description. That tests which moment people share before building #3.
7. **Start a `days.jsonl` history log now** (from #3). It is invisible today, but the year card a year from now needs a year of data.

---

## 5. Things to avoid

- **Paywalling any pet, trick, game or core feature.** Every hit above that monetises well keeps the core free. Desktop Mate's mixed reviews centre on DLC pricing.
- **Paid randomness and tradeable drops.** That means loot boxes, buying rerolls and Steam Market trading. Bongo Cat's drops drew bot farms (~half the players by the CEO's estimate), and paid random items carry legal risk with children.
- **Exclusive items that vanish forever.** Desktop Mate delists seasonal DLC. Let events return yearly and never sell a time-limited item.
- **Nag screens, countdowns and guilt.** Wikipedia's own editors rejected guilt-tripping banners (2022). Never put an ask in the overlay, never have the pet beg or sulk about money, and keep every ask inside the existing interruption budget, ideally in the Den only.
- **Any ask in Kid-safe mode.** BonziBuddy's FTC case was about children; the bar for kids is higher.
- **Network checks for supporters, accounts, licence keys or telemetry.** They break Perch's core promise (Audacity 2021). Perks are honour-system; say so plainly.
- **Showing donation amounts or a leaderboard.** Being watched lowers what people pay and adds social pressure (Gneezy 2012). Names only, opt-in.
- **Mischief that fights the user by default.** Goose-style cursor stealing or blocking windows is funny for a day and gets uninstalled from a work laptop. Keep it as an opt-in "chaos mode", if at all.
- **Steam before Windows works.** First-week Steam reviews are permanent.
- **Code in community packs.** Keep packs data only, validated by the existing importer.

---

## 6. Sources

Product and market
- Bongo Cat, Steam store page (fetched 2026-12-03): https://store.steampowered.com/app/3419430/Bongo_Cat/
- Bongo Cat player stats: https://steambase.io/apps/3419430
- PC Gamer, "Bongo Cat is 'actually losing us money' says dev": https://www.pcgamer.com/gaming-industry/game-development/top-10-steam-game-bongo-cat-is-actually-losing-us-money-says-dev-which-is-fine-because-its-been-great-for-business-before-we-knocked-on-50-doors-now-they-are-coming-to-us
- GamesRadar, Bongo Cat as a marketing tool: https://www.gamesradar.com/games/simulation/steams-fourth-most-popular-game-isnt-really-a-game-at-all-but-its-doubling-as-a-marketing-tool-so-effective-its-devs-dont-mind-that-its-actually-losing-us-money
- Dexerto, Bongo Cat revenue and bots: https://jamtest.dexerto.com/gaming/one-of-steams-most-popular-games-is-actually-losing-the-devs-money-3220149
- PC Gamer, Bongo Cat multiplayer (100 cats): https://www.pcgamer.com/games/life-sim/bongo-cat-still-one-of-the-biggest-games-on-steam-gets-even-bigger-with-multiplayer-you-can-now-have-up-to-100-cats-on-your-screen-at-once-all-of-them-happily-bapping-away-as-their-owners-type
- GameGrin, Bongo Cat winter event and Advent Calendar: https://www.gamegrin.com/news/winter-has-arrived-to-bongo-cat-check-out-the-new-limited-time-drops-and-advent-calendar/
- GameGrin, Bongo Cat Summer 2026 event: https://www.gamegrin.com/news/bongo-cat-summer-2026-event-every-item-available/
- GameGrin, Bongo Cat supported DLC cosmetics (2025-10-11): https://www.gamegrin.com/news/a-new-animal-joins-bongo-cat-supported-dlc-cosmetics-available-now/
- GameDiscoverCo, "How Rusty's Retirement idle-farmed…" (2024-08-28): https://newsletter.gamediscover.co/p/how-rustys-retirement-idle-farmed
- GamesRadar, Rusty's Retirement spawning a genre: https://gamesradar.com/games/simulation/after-selling-100000-copies-of-its-idle-stardew-valley-like-rustys-retirement-dev-celebrates-spawning-a-genre-of-games-that-run-at-the-bottom-of-your-screen
- Rusty's Retirement, Wikipedia: https://en.wikipedia.org/wiki/Rusty%27s_Retirement
- Rusty's Retirement Twitch integration guide: https://gameplay.tips/guides/rustys-retirement-official-twitch-integration-guide.html
- Gamepressure, "From Rusty's Retirement to Tiny Pasture" (2025-02-18): https://www.gamepressure.com/newsroom/from-rustys-retirement-to-tiny-pasture-the-new-wave-of-desktop-bu/z679b4
- Tiny Pasture estimates: https://raijin.gg/app/3167550/Tiny_Pasture
- Idler games on Steam, counts: https://www.steampageanalyzer.com/niches/idler
- VPet Simulator, Steam: https://store.steampowered.com/app/1920960/VPet_Simulator/
- VPet, GitHub: https://github.com/LorisYounger/VPet
- Desktop Mate, Steam: https://store.steampowered.com/app/3301060/Desktop_Mate/
- Desktop Mate review analysis: https://vaporlens.app/app/3301060/desktop_mate
- GamesRadar, Desktop Mate Miku DLC: https://gamesradar.com/platforms/pc-gaming/for-just-usd15-you-can-hang-out-with-hatsune-miku-every-day-at-work-thanks-to-the-power-of-steams-latest-desktop-mascot-hit
- MateEngine, Steam: https://store.steampowered.com/app/3625270/MateEngine/
- MateEngine, GitHub releases: https://github.com/shinyflvre/Mate-Engine/releases
- Desktop Goose, itch.io: https://samperson.itch.io/desktop-goose
- PC Gamer, Desktop Goose: https://www.pcgamer.com/the-horrible-goose-can-now-live-on-your-desktop-and-steal-your-cursor
- Automaton, Desktop Goose release (2020-02-02): https://automaton-media.com/articles/newsjp/20200202-112244/
- Shimeji Browser Extension, Chrome Web Store: https://chromewebstore.google.com/detail/shimeji-browser-extension/gohjpllcolmccldfdggmamodembldgpc
- oneko.js: https://github.com/adryd325/oneko.js
- eSheep / desktopPet: https://github.com/Adrianotiger/desktopPet
- BongoCat (ayangweb, open source): https://github.com/ayangweb/BongoCat
- Bandai, Tamagotchi 100 million units: https://www.bandai.co.jp/en/company/strengths/
- Gamebiz, Tamagotchi 100 million units: https://gamebiz.jp/news/411504
- Neko Atsume, Wikipedia: https://en.wikipedia.org/wiki/Neko_Atsume
- Japan Times, Neko Atsume (2015-06-29): https://www.japantimes.co.jp/news/2015/06/29/business/tech/japanese-cat-collecting-game-is-apps-meow
- FTC, Bonzi Software COPPA settlement (2004-02-18): https://www.ftc.gov/opa/2004/02/bonziumg.htm
- BonziBuddy, Wikipedia: https://en.wikipedia.org/wiki/BonziBuddy
- Claude Code `/buddy` (community write-ups, unofficial): https://dev.to/damon_bb9e4bba1285afe2fcd/claude-buddy-the-complete-guide-to-your-ai-terminal-pet-all-18-species-rarities-hidden-22da
- Buddy Tamagotchi, Product Hunt: https://www.producthunt.com/products/buddy-tamagotchi
- GamingOnLinux, Steam survey October 2026: https://www.gamingonlinux.com/2026/11/steam-survey-october-2026-shows-an-uptick-for-the-linux-user-share/
- Spotify Wrapped 2025 shares: https://www.musicbusinessworldwide.com/spotify-wrapped-campaign-hit-200m-engaged-users-in-24-hours-a-19-yoy-increase
- IBTimes, Spotify Wrapped 2025 record: https://www.ibtimes.com/record-breaking-spotify-wrapped-2025-sees-200m-engage-500m-shares-day-3792059

Donations and open-source funding
- Overney et al., "How to Not Get Rich: An Empirical Study of Donations in Open Source", ICSE 2020: https://par.nsf.gov/biblio/10190350
- Never Work in Theory review of Overney et al.: https://neverworkintheory.org/2021/10/13/an-empirical-study-of-donations-in-open-source.html
- Shimada et al., "GitHub Sponsors: Exploring a New Way to Contribute to Open Source", ICSE-SEET 2022: https://arxiv.org/abs/2202.05751
- Zhang et al., "Who, What, Why and How? … GitHub's Sponsor Mechanism", 2021: https://arxiv.org/abs/2111.13323
- Thunderbird 2022 financial report: https://blog.thunderbird.net/2023/05/thunderbird-is-thriving-our-2022-financial-report
- Thunderbird financials tag (2023, 2024): https://blog.thunderbird.net/tag/financials
- Gigazine, Thunderbird annual report 2023–2024: https://wbgsv0a.gigazine.net/gsc_news/en/20241003-thunderbird-annual-report-2023-2024
- LWN, GUADEC 2024 Thunderbird talk: https://lwn.net/Articles/982610/
- Gneezy et al. 2010, *Science*, Stanford GSB summary: https://www.gsb.stanford.edu/insights/frank-flynn-pay-what-you-want-pricing-charitable-giving
- Scientific American on Gneezy et al. 2010: https://www.scientificamerican.com/blog/observations/name-your-price-approach-boosts-charitable-donations-and-corporate-profits/
- Gneezy et al. 2012, *PNAS*, "Pay-what-you-want, identity, and self-signaling in markets": https://pmc.ncbi.nlm.nih.gov/articles/PMC3358869
- Goswami & Urminsky 2016, *JMR*, "When should the ask be a nudge?": https://www.chicagobooth.edu/research/rustandy/social-impact-research/research-papers/2016/when-should-the-ask-be-a-nudge-the-effect-of-default-amounts-on-charitable-donations
- Wikipedia Signpost, fundraising banner RfC (2022-11-28): https://en.wikipedia.org/wiki/Wikipedia:Wikipedia_Signpost/2022-11-28/News_and_notes
- Obsidian Catalyst licence: https://obsidian.md/help/catalyst
- GitHub Sponsors, managing tiers: https://docs.github.com/en/sponsors/receiving-sponsorships-through-github-sponsors/managing-your-sponsorship-tiers
- GitHub blog, sponsors-only repositories (2022-02-02): https://github.blog/2022-02-02-new-sponsors-only-repositories-custom-amounts-and-more/
- Krita, "Funding Krita 2017": https://krita.org/en/posts/2018/funding-krita-2017/
- Krita, "The Inside View: How Krita is Developed" (2019): https://krita.org/en/posts/2019/the-inside-view-how-krita-is-developed/
- Krita, "Bumping the Store Prices for Krita 5.0" (2021): https://krita.org/en/posts/2021/bumping-the-store-prices-for-krita-5-0/
- Steamworks, Steam Direct fee: https://partner.steamgames.com/doc/gettingstarted/appfee
- The Register, Audacity telemetry (2021-05-14): https://www.theregister.com/2021/05/14/audacity_telemetry/
- Hackaday, Audacity telemetry debate (2021-05-17): https://hackaday.com/2021/05/17/telemetry-debate-rocks-audacity-community-in-open-source-dustup
- Perch support page: https://agentskilldeck.github.io/perch/support/

Perch codebase facts used for effort estimates (local)
- `~/Project/perch/src/renderer/overlay/pets/types.ts`: `PetRig` exposes only a `mouth` anchor; there is no head anchor.
- `~/Project/perch/src/shared/day-stats.ts`: keeps the current day only, with no history.
- `~/Project/perch/src/main/`: no window-bounds or window-perching code. The README lists perching on windows as not in v1.
- `~/Project/perch/.github/FUNDING.yml`: Ko-fi plus the support page. There is no in-app support link in `src/`.
- `~/Project/perch/research/RESEARCH.md` §1: earlier prior-art notes and the Codex-pet atlas format.
