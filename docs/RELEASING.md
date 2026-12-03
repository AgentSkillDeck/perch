# Releasing Perch

The first release is `v0.1.0-beta.1` (a pre-release). `package.json` stays at `0.1.0`; the release scripts and the
workflow stamp the tag's version into the build with `-c.extraMetadata.version=<version>`, so the app, the file
names and the tag agree.

How it splits:

| Platform | Where it is built | Signed |
|---|---|---|
| macOS arm64 + x64 (dmg + zip each; `--universal` for one universal pair) | This Mac, `scripts/release/mac.sh` | Developer ID + notarized + stapled |
| Windows x64 (+ arm64) NSIS | GitHub Actions, `release.yml` | No (SmartScreen warns) |
| Linux x64 (+ arm64) AppImage, deb | GitHub Actions, `release.yml` | No |

Every release is a **draft** until `scripts/release/publish.sh` publishes it in the evening. Nothing here publishes
on its own. Release assets are named `Perch-<version>-<os>-<arch>.<ext>`, plus the auto-update feeds (`latest*.yml`)
and blockmaps that electron-updater reads:

```
Perch-0.1.0-beta.1-mac-arm64.dmg          Perch-0.1.0-beta.1-mac-arm64.zip        Perch-0.1.0-beta.1-mac-arm64.zip.blockmap
Perch-0.1.0-beta.1-mac-x64.dmg            Perch-0.1.0-beta.1-mac-x64.zip          Perch-0.1.0-beta.1-mac-x64.zip.blockmap
latest-mac.yml                            (lists both zips; written by mac.sh after stapling)
Perch-0.1.0-beta.1-win-x64.exe            Perch-0.1.0-beta.1-win-x64.exe.blockmap latest.yml
Perch-0.1.0-beta.1-win-arm64.exe          Perch-0.1.0-beta.1-win-arm64.exe.blockmap               (optional)
Perch-0.1.0-beta.1-linux-x86_64.AppImage  Perch-0.1.0-beta.1-linux-amd64.deb      latest-linux.yml
Perch-0.1.0-beta.1-linux-arm64.AppImage   Perch-0.1.0-beta.1-linux-arm64.deb      latest-linux-arm64.yml  (optional)
SHA256SUMS
```

With `mac.sh --universal` the mac files become `Perch-<v>-mac-universal.{dmg,zip,zip.blockmap}`. The list lives
in `required_assets` / `optional_assets` in `scripts/release/lib.sh` (pinned by `tests/release-assets.test.ts`). The
AppImage carries its blockmap inside the file, and the deb has none.

## Required config changes (for Fable to apply; the release scripts do not depend on them)

The scripts and the workflow pass every setting they need on the command line (`-c.mac.hardenedRuntime=true`,
`-c.artifactName=...`, `-c.extraMetadata.version=...`), so nothing here blocks a release. These changes make plain
`npm run dist` agree with the release builds.

`electron-builder.yml`:

```diff
 mac:
   category: public.app-category.entertainment
   target:
     - target: dmg
       arch: [arm64, x64]
+    - target: zip
+      arch: [arm64, x64]
   icon: assets/brand/icon.icns
-  hardenedRuntime: false
+  hardenedRuntime: true
   gatekeeperAssess: false
@@
 win:
   target:
     - target: nsis
-      arch: [x64]
+      arch: [x64, arm64]
   icon: assets/brand/icon.ico
+
+# One naming scheme for every platform; the release scripts and publish.sh expect it.
+artifactName: "Perch-${version}-${os}-${arch}.${ext}"
```

All of these are applied now. Since the auto-update work, `publish:` is the GitHub provider
(`AgentSkillDeck/perch`, `releaseType: draft`) instead of `null`. It only writes `app-update.yml` into the app and
`latest*.yml` next to the installers; every build still passes `--publish never`, so electron-builder never uploads.

Notes on these:

- `hardenedRuntime: true` is mandatory for notarization. With the current `false`, Apple rejects the build; the
  script overrides it on the command line.
- With `arch: [x64, arm64]` electron-builder also writes a combined `Perch-<v>-win.exe`. The workflow builds one
  arch per job so that file never appears. Do not upload it if you build by hand.
- `package.json`: `"homepage": "https://github.com/JKL404/perch"` should point at
  `https://github.com/AgentSkillDeck/perch`. Optional: add `"desktopName": "perch.desktop"` (electron-builder warns
  about it for Linux window association; pair it with `linux.syncDesktopName: true`).
- Bump `package.json` `version` to the base version before tagging a later release (`0.2.0-beta.1` needs `0.2.0`).
  `tag.sh` checks that the tag's base version equals `package.json`.

## One-time setup

1. **Notarytool profile.** On 2026-12-01 the keychain had `jobcairn-notary`, but Apple answered
   `HTTP 403: A required agreement is missing or has expired`. Sign in at https://developer.apple.com/account and
   https://appstoreconnect.apple.com as the Account Holder and accept the updated agreements. `keepwatch-notary`
   does not exist. To create a Perch-specific one:
   `xcrun notarytool store-credentials perch-notary --apple-id <id> --team-id S99G3X6RPM` (or an API key profile).
   `mac.sh` tries `perch-notary`, `jobcairn-notary`, `keepwatch-notary` in that order (override: `--profile NAME`
   or `NOTARY_PROFILE`), using `xcrun notarytool history` as a read-only probe.
2. **Signing identity** `Developer ID Application: Laxman Khatri (S99G3X6RPM)` is in the login keychain (override with
   `PERCH_SIGN_IDENTITY`).
3. `gh auth status` must be logged in with write access to AgentSkillDeck/perch. `jq` is required by `publish.sh`.
4. Repo settings: Actions enabled; the default `GITHUB_TOKEN` can be read-only, because the release job asks for
   `contents: write` itself.

## Checklist

### 1. Prepare

- [ ] CI is green on `main` (the existing `ci` workflow: macOS, Windows, Ubuntu).
- [ ] `package.json` version equals the base of the release version (`0.1.0` for `0.1.0-beta.1`).
- [ ] Release notes exist at `docs/release-notes/v<version>.md` and are committed. They are used as the body of the
      draft. Check the asset names in the install steps.
- [ ] The notes start from `docs/release-notes/_TEMPLATE.md` and end with its one-line Ko-fi footer
      (`Perch is free. If it made your days nicer: ☕ …`). `tests/support.test.ts` fails without it. Never edit
      notes that are already published.
- [ ] `resources/helplines.json` review status is honest in the notes (the "untested" list).

### 2. Commit times (do this before any push)

Commits and tags pushed to GitHub must not show daytime times. Redate the commits to the evening first, using the
pattern in `~/.claude/projects/-Users-laxmankhatri/memory/perch-redate.sh.txt` (maps 12:00-24:00 onto
19:00-23:48, author and committer dates, via `git filter-branch --env-filter`). Do it in a fresh clone or when no
agent is committing. `tag.sh --push` refuses while any commit in history has a 07:00-19:00 author or committer
time. Redate before tagging, because redating rewrites the commits a tag points to.

### 3. Tag

```sh
scripts/release/tag.sh 0.1.0-beta.1          # runs typecheck + tests, makes the annotated tag, no push
git show v0.1.0-beta.1 --no-patch            # check "Date:" on the tag is in the evening
```

The tagger date is "now" between 19:00 and 07:00, otherwise today at 20:17, never earlier than HEAD's commit time
(`--date ISO8601` to choose another). It refuses on a dirty tree, failing tests, an existing tag, or a version
mismatch with `package.json`.

### 4. Push the tag (starts the Windows and Linux build)

```sh
git push origin v0.1.0-beta.1                # or: scripts/release/tag.sh 0.1.0-beta.1 --push
```

`release.yml` then runs typecheck + tests, builds win-x64, win-arm64, linux-x64 and linux-arm64, creates the draft
(`--draft --prerelease` for versions with a `-suffix`, with `docs/release-notes/<tag>.md` as the body), uploads the
installers and writes `SHA256SUMS`. The arm64 jobs are `continue-on-error`: if one fails the release still gets the
x64 files, and `publish.sh` only warns. Re-run for an existing tag from Actions > release > Run workflow with the tag.

### 5. Build macOS locally

With the tag checked out (the script refuses if HEAD is not the tag):

```sh
git checkout v0.1.0-beta.1
scripts/release/mac.sh 0.1.0-beta.1          # arm64 + x64 (default); --universal for one universal build, --no-upload to keep it local
```

It builds arm64 and x64 separately by default (a universal build is about 244 MB dmg / 225 MB zip, each single-arch
one about half). Per arch it builds with a zip target (so electron-builder writes `app-update.yml` into the app before
signing; the script stops if it is missing), signs with hardened runtime and `build/entitlements.mac.plist`, notarizes the app and staples it, makes the dmg
and zip from the stapled app, signs, notarizes and staples the dmg, verifies with `codesign --verify --deep --strict`,
`spctl -a -vv` and `stapler validate`. After the last arch it writes `latest-mac.yml` (both zips, sha512 and size of
the final stapled zips) and a `.blockmap` per zip with `scripts/release/update-info.mjs mac`. electron-builder's own
zip, blockmap and yml in the build folder are unstapled and never uploaded. It then uploads to the draft with `gh release upload --clobber`, and merges its
checksums into `SHA256SUMS`, keeping the lines the workflow wrote. Run it after the workflow has finished so the two
do not both rewrite `SHA256SUMS` at once. The script was not run end to end when it was written: the notary agreement
issue above blocked it. Do a first run before the real release (use `--allow-untagged --no-upload`).

### 6. Smoke test

- [ ] Download the dmg from the draft (the release page shows draft assets to you only) and open it on a clean user
      or another Mac. First launch shows no Gatekeeper warning.
- [ ] Windows and Linux installers install and start. If none of that hardware is at hand, the notes say so.

### 7. Publish (evening only)

```sh
scripts/release/publish.sh v0.1.0-beta.1 --dry-run   # checks assets only, any time
scripts/release/publish.sh v0.1.0-beta.1             # refuses 07:00-19:00 local unless --force
```

It checks every required asset exists (installers, blockmaps, `latest-mac.yml`, `latest.yml`, `latest-linux.yml`,
`SHA256SUMS`), that every asset is listed in `SHA256SUMS`, and that each `latest*.yml` is for this version and names
only attached files, then sets the draft to published. Publishing is what makes the update live: electron-updater
never sees drafts. The release stays a pre-release.

### 8. After

- [ ] Update the Homebrew cask (below) with the real sha256 once the release is public.
- [ ] Reset `package.json` / start the next version.

## What is not done in CI

- macOS (needs the local Developer ID certificate and notary credentials; no signing secrets exist in GitHub).
- Windows code signing, until the secrets exist. release.yml signs with Azure Trusted Signing or a .pfx as soon as
  they are set, and checks the signatures; [WINDOWS_SIGNING.md](WINDOWS_SIGNING.md) has the steps. Until then users
  click **More info**, then **Run anyway** in SmartScreen, and reputation takes time even after signing.
- Smoke tests: ci.yml launches the packaged Windows x64 and Linux x64 apps with `--smoke-test` on every push (start,
  load the overlay, quit 0). That is not a hardware test; see the real-hardware pass in WINDOWS_SIGNING.md.
- Auto-update feeds are uploaded but never published by CI: the workflow uploads `latest.yml` (the win-x64 and
  win-arm64 ymls merged by `scripts/release/update-info.mjs merge`), `latest-linux*.yml` and the exe blockmaps to
  the draft; mac.sh uploads `latest-mac.yml` and the zip blockmaps. Installed copies see the release once
  `publish.sh` publishes it.
- Linux arm64 and Windows arm64 are built by cross-compiling on x64 runners and have never been run.

## Homebrew cask draft (do not push)

For `AgentSkillDeck/homebrew-tap`, file `Casks/perch.rb`. Modelled on `Formula/keepwatch-cli.rb`
(same header comment style, version in the URL, sha256 filled at release time). A cask, not a formula, because
Perch is an `.app`. The repo is private, so `brew install` cannot download the asset until the repo or the release
is public; do not publish the cask before then.

```ruby
# frozen_string_literal: true

# Homebrew cask for the Perch desktop pet. It lives in the tap repo AgentSkillDeck/homebrew-tap
# as Casks/perch.rb.
cask "perch" do
  # Homebrew reads the version from here. Set it at release time; the release tag is v#{version}:
  # .../releases/download/vVERSION/Perch-VERSION-mac-arm64.dmg (and -x64.dmg)
  arch arm: "arm64", intel: "x64"
  version "0.1.0-beta.1"
  # FILL IN AT RELEASE TIME: shasum -a 256 Perch-<version>-mac-{arm64,x64}.dmg  (also in SHA256SUMS)
  sha256 arm:   "0000000000000000000000000000000000000000000000000000000000000000",
         intel: "0000000000000000000000000000000000000000000000000000000000000000"

  url "https://github.com/AgentSkillDeck/perch/releases/download/v#{version}/Perch-#{version}-mac-#{arch}.dmg"
  name "Perch"
  desc "Small animated 3D pet that lives on top of your desktop"
  homepage "https://github.com/AgentSkillDeck/perch"

  # One dmg per arch. Verify the minimum macOS from the built app's LSMinimumSystemVersion before publishing.
  depends_on macos: ">= :monterey"

  app "Perch.app"

  # Perch updates itself (electron-updater, GitHub Releases); brew should not fight it.
  auto_updates true

  zap trash: [
    "~/Library/Application Support/Perch",
    "~/Library/Preferences/dev.jkl404.perch.plist",
    "~/Library/Saved Application State/dev.jkl404.perch.savedState",
  ]

  caveats <<~EOS
    Perch lives in the menu bar; it has no Dock icon. Open Settings from the menu-bar icon.
    The microphone is used only if you enable voice commands.
  EOS
end
```

Pre-releases: Homebrew casks accept the `-beta.1` version string, but `brew install --cask perch` then installs
the beta. Move to `perch@beta` as a separate cask later if a stable channel is wanted.

## Auto-update

The app checks GitHub Releases with electron-updater (`src/main/updater.ts`, details and the IPC surface in
`docs/integration/autoupdate.md`). What a release must carry for it:

- `latest-mac.yml` + `Perch-<v>-mac-{arm64,x64}.zip` (+ `.blockmap`): Squirrel.Mac installs from the zip, so the yml
  must describe the stapled zip. mac.sh generates it after stapling; never upload electron-builder's own yml.
- `latest.yml` + `Perch-<v>-win-<arch>.exe` (+ `.blockmap`), `latest-linux.yml` / `latest-linux-arm64.yml` + AppImage.
- The release must be published (not a draft). Pre-releases are seen by the **Beta** channel only; **Stable** reads
  `releases/latest`, which skips pre-releases, so stable users see nothing until the first full release.
- `package.json` version must go up for every release, or nobody is offered it (`allowDowngrade` is false).

### Real end-to-end test (once v0.1.0-beta.1 and beta.2 exist)

1. Install the published **beta.1** dmg on a Mac (and the exe / AppImage where hardware exists). Launch it once.
2. Cut and publish **beta.2** as usual (tag, workflow, `mac.sh`, `publish.sh`).
3. In beta.1: Den ▸ About ▸ Check for updates (or wait 30 s after a relaunch). Expect "Downloading Perch 0.1.0-beta.2…",
   then "Perch 0.1.0-beta.2 is ready", the popover banner and the pet's one-time bubble.
4. Restart now. macOS relaunches into beta.2 (About shows it); `codesign -dv` still shows team S99G3X6RPM.
   Windows: the NSIS installer runs silently and Perch restarts. Linux AppImage: the file is replaced in place.
5. Also check "Later" + Quit installs on quit, and that a .deb install only offers Download.
6. Log lines start with `[perch updates]` (Console.app on macOS, or run the binary from a terminal).

## Failure notes

- `HTTP 403: A required agreement is missing or has expired` from notarytool: accept the agreements (setup step 1).
- Notarization `Invalid`: `xcrun notarytool log <submission-id> --keychain-profile <name>` lists the unsigned or
  non-hardened binary. Fuses are flipped by electron-builder before signing, so a failure there means a config change.
- `gh release create --verify-tag` fails with "tag not found": push the tag first.
- A release that is already public is never modified by the workflow (it exits with an error).
