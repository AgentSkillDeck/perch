# Perch on Steam: checklist

Research item #4 ("Steam: free, with an optional Supporter Pack"). The store copy is in [STORE_PAGE.md](STORE_PAGE.md); the steamcmd templates are in [steamcmd/](steamcmd/).

Evidence labels follow the research doc:

- **[search]** came from search summaries and must be checked on the Steamworks site before you rely on it.
- **[verify]** is something Steam's rules may have changed since this was written.

Who does what:

- **Owner** steps need an account, a fee, an identity or tax check, or accepting an agreement. Agents can't do them.
- **Repo** steps are already done in this branch, or are code anyone can run.

## 0. The gate: Windows first

> **Ship on Steam only after the Windows smoke tests pass.** The research is blunt about it: "Steam before Windows works" is on its *don't* list, because first-week Steam reviews are permanent, and Steam reviews are unforgiving about Windows bugs. Windows is about 94% of Steam users [search, Steam survey Oct 2026].

All of these must be true before step 7 ("Release"):

- [ ] The CI smoke test is green on `main` for Windows x64 and Linux x64 (`.github/workflows/ci.yml`, steps "Smoke test").
- [ ] The `steam-depots` workflow is green for the release tag, so the Steam depots themselves pass the smoke test as Steam builds.
- [ ] The **real-hardware pass** in [docs/WINDOWS_SIGNING.md](../../docs/WINDOWS_SIGNING.md#real-hardware-pass-before-telling-anyone-windows-works) is clean on Windows 10 and 11. CI proves the app starts; it does not prove click-through, the tray or the mic work.
- [ ] The Windows build is signed (research #8). Steam itself does not require it, but a signed `Perch.exe` avoids antivirus false positives, and the GitHub build should not look worse than the Steam one.

## 1. Steamworks account (Owner)

1. [ ] Sign in at https://partner.steamgames.com with the Steam account that will own the app. Turn on Steam Guard (mobile authenticator).
2. [ ] Accept the **Steam Distribution Agreement**. This is a legal agreement, so read it yourself; an agent must not accept it.
3. [ ] Fill in **company or personal legal details**, **bank details** and the **tax interview**. Steam verifies identity, which can take days.
4. [ ] Pay the **Steam Direct fee**.
   - It is US$100 per app [search, Steamworks docs].
   - It is recouped once the app earns US$1,000 gross [search]. A free app only recoups it through the Supporter Pack DLC.
   - [verify] Whether a separate fee applies to DLC (it used not to).
5. [ ] Note the waiting rules [verify each]:
   - about 30 days between paying and the first release;
   - the store page must be public as "Coming soon" for at least two weeks before release;
   - Valve reviews the store page and the build, each taking a few business days.

## 2. The app ID and its settings (Owner, in Steamworks)

1. [ ] **Create the app** from the paid fee slot. You get an **App ID**.
   - App type: **Game**. Bongo Cat, VPet Simulator, Desktop Mate and Rusty's Retirement are all Games; "Software" brings different store placement.
2. [ ] **Price: Free.** Free apps cannot later become paid [verify]. That suits Perch: the GitHub build stays complete and free forever.
3. [ ] **Depots** (*SteamPipe › Depots*): add three depots and set each one's OS filter.

   | Depot | OS filter | Built by |
   |---|---|---|
   | `<APPID+1>` Perch Windows | Windows, 64-bit | `steam-depots` workflow, `win-x64` |
   | `<APPID+2>` Perch macOS | macOS | the maintainer's Mac, `npm run dist:steam` (universal) |
   | `<APPID+3>` Perch Linux | Linux + SteamOS | `steam-depots` workflow, `linux-x64` |

4. [ ] **Launch options** (*Installation › General*): one per OS, from the `<depot>.txt` file the build writes.

   | OS | Executable | Arguments |
   |---|---|---|
   | Windows | `Perch.exe` | (none) |
   | macOS | `Perch.app` | (none) |
   | Linux | `perch` | `--ozone-platform=x11` |

   - [ ] [verify] On Linux, test inside the **Steam Linux Runtime**. Its container may block Chromium's sandbox. If Perch fails to start there, add `--no-sandbox` to the Linux arguments only. Write down why: it is a security trade-off.
5. [ ] **Steam Cloud: off.** Perch keeps everything local, and settings must not sync anywhere.
6. [ ] **Inventory, item drops and trading: never.** Bongo Cat's tradeable drops drew bot farms (about half its players, by the CEO's estimate). Paid randomness also carries legal risk with children.
7. [ ] Achievements, Workshop, trading cards: **not now**. Workshop is a later home for the pet gallery (#7).
8. [ ] **Publish** the settings (*Publish › Prepare for publishing*).

## 3. Content survey and disclosures (Owner)

- [ ] **Mature content:** none. Mild cartoon "violence" (bonk, faint, then forgives you) is worth one honest line.
- [ ] **AI-generated content disclosure** [verify the current form]. Steam asks about both kinds:
  - **Pre-generated:** some sound takes were generated with ElevenLabs (listed in `resources/sounds/CREDITS.md`).
  - **Live-generated:** the optional AI brain writes the pet's lines through the user's own AI tool (Claude Code, Codex, Gemini CLI, Ollama). It is off by default, runs locally or on the user's own account, and the safety filters in `src/shared/safety*` apply. Describe those guardrails; Steam asks for them.
- [ ] **Privacy:** say it plainly. Perch has no accounts, no telemetry and no online checks. It reads the local process list for coding agents and the mic and camera state (README, "It watches…"). Nothing leaves the computer unless the user turns on an AI brain, sharing or Twitch chat. Kid-safe mode asks a grown-up first.
- [ ] **Donation links in a Steam build** [verify against the Steam Distribution Agreement and the Steamworks guidance on external payments]. Perch's Ko-fi link and the honour-based supporter set also exist in the Steam build, and the Supporter Pack is sold on Steam. **Owner decision:** keep the Ko-fi link in Steam builds (it is optional, behind the grown-up check, and never nags), or hide it when `distribution === 'steam'`. Hiding it is a one-line check on `isSteamBuild()` in `src/main/distribution.ts`. Ask Valve if unsure.

## 4. Store page (Owner, with STORE_PAGE.md)

- [ ] Paste the short and long descriptions, the tags and the system requirements from [STORE_PAGE.md](STORE_PAGE.md).
- [ ] Upload the capsule art, at the sizes the Steamworks *Graphical assets* page lists on the day you upload [verify]. The sizes changed in 2024 and 2025.
- [ ] Upload at least 5 screenshots at 1920×1080. The list is in STORE_PAGE.md.
- [ ] A trailer (optional, strongly recommended): 30–60 s. Open on the pet doing something within 3 seconds.
- [ ] Submit the page for review, then set it to **Coming soon**, so wishlists start.

## 5. Build the depots (Repo)

Same app and the same version as the GitHub release. The only differences:

- no installer (Steam installs the folder);
- no `app-update.yml`;
- `perchDistribution: "steam"` in the packaged `package.json`.

With that marker Perch never starts electron-updater (`src/shared/distribution.ts`, tested in `tests/distribution.test.ts`). The Den's About pane says "Steam keeps this copy of Perch up to date."

Steps:

1. [ ] Tag the release as usual (docs/RELEASING.md).
2. [ ] **Windows and Linux depots:**
   - Run the **steam-depots** workflow (*Actions › steam-depots › Run workflow*) with the tag.
   - Each job builds the depot, then smoke-tests it and requires `"distribution":"steam"`.
   - Download both artifacts and untar them into `dist-steam/depots/`. They are tarballs on purpose: zips lose the Linux executable bits.
3. [ ] **macOS depot**, on the maintainer's Mac with the Developer ID certificate in the keychain:

   ```sh
   git checkout v<VERSION>
   npm ci
   npm run dist:steam          # universal by default; --arch arm64 for a quick local test
   ```

   - With a Developer ID identity, electron-builder signs the app.
   - Notarize and staple it before uploading (`xcrun notarytool submit … --wait`, then `xcrun stapler staple dist-steam/depots/mac-universal/Perch.app`). Alternatively, set electron-builder's notarize environment (`APPLE_KEYCHAIN_PROFILE`, or `APPLE_API_KEY` / `APPLE_API_KEY_ID` / `APPLE_API_ISSUER`) [verify the variable names for electron-builder 26].
   - **If the script prints "Ad-hoc signing it for local testing; do not upload this depot", don't upload that build.** No Developer ID identity was found. An ad-hoc build runs on the build Mac only.
4. [ ] Check each `dist-steam/depots/<depot>.txt`. It says "Auto-update: off", and the file count looks sane.
5. [ ] Quick local check of any depot: `SMOKE_EXPECT_DISTRIBUTION=steam scripts/smoke-test.sh <path to the executable>`.

There is no Steamworks SDK in Perch, on purpose. Perch does not need it to run from Steam: no overlay, achievements or DLC checks yet. When the Supporter Pack DLC arrives, it ships as a content-only depot of asset files that Perch finds on disk (research #4).

## 6. Upload with steamcmd (Owner, or a builder account the owner creates)

1. [ ] Create a **separate Steam account for uploads**, with Steam Guard. Give it only the "Edit app metadata" and "Publish app changes to Steam" permissions for this app. Never use the owner account in scripts.
2. [ ] Install steamcmd (https://developer.valvesoftware.com/wiki/SteamCMD).
3. [ ] Copy `design/steam/steamcmd/*.vdf.example` to a working folder and drop the `.example` suffix. Then fill in `<APPID>`, the three depot IDs and `<VERSION>`.
   - The templates point `ContentRoot` at `dist-steam/depots/`.
   - They exclude `steam_appid.txt` and `app-update.yml`.
4. [ ] Upload from **macOS or Linux** (Windows loses the Linux executable bits):

   ```sh
   steamcmd +login <builder account> +run_app_build "$PWD/design/steam/steamcmd/app_build_<APPID>.vdf" +quit
   ```

   - The build lands on the private **internal** branch (`SetLive "internal"`).
   - Never commit the filled-in `.vdf` files if they hold anything private.

## 7. Test, then release (Owner)

1. [ ] In Steamworks, create the `internal` beta branch, with a password if you like. Opt in from a Steam client on:
   - a Windows 10 PC;
   - a Windows 11 PC;
   - a Mac;
   - Linux, or a Steam Deck in desktop mode.
2. [ ] On each machine:
   - [ ] install, launch and quit from Steam;
   - [ ] the pet appears and click-through works;
   - [ ] the tray works;
   - [ ] the Den's About pane says Steam keeps Perch up to date;
   - [ ] no update prompt ever appears;
   - [ ] uninstall from Steam leaves the user's settings alone (they live in the user's app-data folder, not the depot).
3. [ ] Push a second build and check that Steam updates Perch while it is closed. If Perch is running, Steam waits. Perch has no updater of its own fighting it.
4. [ ] Submit the build for review (*Release › Request review*). Once approved, set the build live on the **default** branch and press **Release**.
5. [ ] The research's gate again: the Windows smoke tests are green, and the hardware pass is clean.

## 8. After launch

- [ ] Every GitHub release becomes a Steam build: run the steam-depots workflow, then the mac depot, then steamcmd, then set it live. Keep the version numbers identical.
- [ ] Post release notes as a Steam **event** (that is where players read them). Keep them short and warm; credit supporters by name only if they agreed.
- [ ] Before selling the "pets' sounds as a little album" in the Supporter Pack, check every clip in `resources/sounds/CREDITS.md`:
  - each licence must allow commercial sale (no NonCommercial terms);
  - the ElevenLabs plan the generated takes came from must permit selling its output.

  Leave out any clip that fails either check.
- [ ] Supporter Pack DLC: a separate DLC App ID with a content-only depot. It is "Free with optional Supporter Pack (cosmetic only, honour-based mirror of the in-app supporter set)". **Never** add exclusive pets or features.
- [ ] Reply to early reviews, especially Windows bug reports, within a day. First-week reviews stay at the top.
