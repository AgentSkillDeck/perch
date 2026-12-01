#!/usr/bin/env bash
# Build, sign, notarize, staple, verify and upload the macOS release of Perch. Run on the maintainer's Mac.
#
#   scripts/release/mac.sh <version|tag> [--profile NAME] [--universal] [--no-upload] [--skip-tests] [--allow-untagged]
#
# Default is two single-arch builds: Perch-VERSION-mac-arm64.{dmg,zip} and Perch-VERSION-mac-x64.{dmg,zip}
# (about half the size of a universal build each). --universal builds one Perch-VERSION-mac-universal.* instead.
#
# Flow: electron-builder builds a signed (hardened runtime, existing entitlements) Perch.app. The app is
# notarized and stapled FIRST, then the dmg and zip are made from the stapled app, so both ship with a ticket.
# The dmg is then signed, notarized and stapled as well. After every arch is done, latest-mac.yml (auto-update
# feed, listing every zip) and the zip blockmaps are generated from the final zips, so their sha512 matches the
# uploaded bytes. The draft release must not be published from here.
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

IDENTITY="${PERCH_SIGN_IDENTITY:-Developer ID Application: Laxman Khatri (S99G3X6RPM)}"
PROFILE="${NOTARY_PROFILE:-}"
SPLIT=1; UPLOAD=1; TESTS=1; UNTAGGED=0; VER_ARG=""
while [ $# -gt 0 ]; do
  case "$1" in
    --profile) PROFILE="${2:?}"; shift ;;
    --split) SPLIT=1 ;;  # the default; kept so old command lines still work
    --universal) SPLIT=0 ;;
    --no-upload) UPLOAD=0 ;;
    --skip-tests) TESTS=0 ;;
    --allow-untagged) UNTAGGED=1 ;;
    -h|--help) sed -n '2,14p' "$0"; exit 0 ;;
    -*) die "unknown option $1" ;;
    *) VER_ARG="$1" ;;
  esac; shift
done
[ -n "$VER_ARG" ] || die "usage: mac.sh <version|tag> [options]"
parse_version "$VER_ARG"
[ "$(uname -s)" = Darwin ] || die "macOS only"
cd "$ROOT"

# --- Preflight ---------------------------------------------------------------------------------------------
ids="$(security find-identity -v -p codesigning)"; grep -qF "$IDENTITY" <<<"$ids" || die "signing identity not in keychain: $IDENTITY"
if [ -z "$PROFILE" ]; then
  for p in perch-notary jobcairn-notary keepwatch-notary; do
    if out="$(xcrun notarytool history --keychain-profile "$p" 2>&1)"; then PROFILE="$p"; break; fi
    case "$out" in
      *agreement*) echo "profile $p exists but Apple rejected it: a required agreement is missing or expired." >&2
                   echo "  Accept the new terms at https://developer.apple.com/account and appstoreconnect.apple.com, then retry." >&2 ;;
      *"No Keychain password item"*) : ;;
      *) echo "profile $p failed: $(echo "$out" | head -1)" >&2 ;;
    esac
  done
fi
[ -n "$PROFILE" ] || die "no working notarytool profile. Create one: xcrun notarytool store-credentials perch-notary --apple-id YOU --team-id S99G3X6RPM"
xcrun notarytool history --keychain-profile "$PROFILE" >/dev/null 2>&1 || die "notarytool profile '$PROFILE' does not work"
note "identity: $IDENTITY"; note "notary profile: $PROFILE"

if [ "$UNTAGGED" = 0 ]; then
  git rev-parse -q --verify "refs/tags/$TAG" >/dev/null || die "tag $TAG does not exist locally (run scripts/release/tag.sh $VERSION), or pass --allow-untagged"
  [ "$(git rev-parse "$TAG^{commit}")" = "$(git rev-parse HEAD)" ] || die "HEAD is not at $TAG; check out the tag first"
fi
[ -z "$(git status --porcelain)" ] || die "working tree is dirty"
if [ "$UPLOAD" = 1 ]; then gh auth status >/dev/null 2>&1 || die "gh is not logged in"; fi

if [ "$TESTS" = 1 ]; then npm run typecheck && npm test; fi
npm run build

# --- Build, notarize, package -----------------------------------------------------------------------------
OUT="$ROOT/dist/release/$VERSION/mac"; rm -rf "$OUT"; mkdir -p "$OUT"
if [ "$SPLIT" = 1 ]; then ARCHES=(arm64 x64); else ARCHES=(universal); fi
ASSETS=(); ZIPS=()

for arch in "${ARCHES[@]}"; do
  dir="$OUT/build-$arch"
  note "building $arch app"
  # CSC_NAME is the identity without the "Developer ID Application:" prefix. Notarization is done below
  # (not by electron-builder) so the ticket can be stapled before the dmg and zip are made.
  # Target zip, not dir: electron-builder writes Contents/Resources/app-update.yml (the updater's feed config) only
  # for a dmg or zip target, before signing. Its own zip, blockmap and latest-mac.yml in $dir are unstapled and are
  # never uploaded; ours are made below from the stapled app.
  CSC_NAME="${IDENTITY#Developer ID Application: }" CSC_IDENTITY_AUTO_DISCOVERY=false \
  npx electron-builder --mac zip "--$arch" --publish never \
    -c.directories.output="$dir" \
    -c.extraMetadata.version="$VERSION" \
    -c.mac.identity="${IDENTITY#Developer ID Application: }" \
    -c.mac.hardenedRuntime=true \
    -c.mac.gatekeeperAssess=false \
    -c.mac.notarize=false
  APP="$(find "$dir" -maxdepth 2 -name Perch.app -type d | head -1)"
  [ -n "$APP" ] || die "Perch.app not found in $dir"
  grep -q "^owner: AgentSkillDeck" "$APP/Contents/Resources/app-update.yml" 2>/dev/null \
    || die "app-update.yml missing or wrong in $APP (auto-update would not work); check publish: in electron-builder.yml"

  note "verifying signature ($arch)"
  codesign --verify --deep --strict --verbose=2 "$APP"
  codesign -dv --verbose=4 "$APP" 2>&1 | grep -E "flags=.*runtime" >/dev/null || die "hardened runtime flag missing on $APP"

  note "notarizing app ($arch)"
  ditto -c -k --keepParent "$APP" "$dir/notarize.zip"
  xcrun notarytool submit "$dir/notarize.zip" --keychain-profile "$PROFILE" --wait
  xcrun stapler staple "$APP"
  rm -f "$dir/notarize.zip"

  ZIP="$OUT/Perch-$VERSION-mac-$arch.zip"; DMG="$OUT/Perch-$VERSION-mac-$arch.dmg"
  ditto -c -k --keepParent "$APP" "$ZIP"

  note "making dmg ($arch)"
  stage="$(mktemp -d)"
  ditto "$APP" "$stage/Perch.app"; ln -s /Applications "$stage/Applications"
  hdiutil create -volname "Perch $VERSION" -srcfolder "$stage" -fs HFS+ -format UDZO -ov "$DMG"
  rm -rf "$stage"
  codesign --force --sign "$IDENTITY" --timestamp "$DMG"
  xcrun notarytool submit "$DMG" --keychain-profile "$PROFILE" --wait
  xcrun stapler staple "$DMG"

  note "verifying ($arch)"
  codesign --verify --deep --strict --verbose=2 "$APP"
  spctl -a -vv -t exec "$APP"
  xcrun stapler validate "$APP"
  spctl -a -vv -t open --context context:primary-signature "$DMG"
  xcrun stapler validate "$DMG"
  chk="$(mktemp -d)"; ditto -x -k "$ZIP" "$chk"
  spctl -a -vv -t exec "$chk/Perch.app"; codesign --verify --deep --strict "$chk/Perch.app"; rm -rf "$chk"
  ASSETS+=("$(basename "$DMG")" "$(basename "$ZIP")")
  ZIPS+=("$ZIP")
done

# --- Auto-update feed --------------------------------------------------------------------------------------
# Generated from the final (stapled) zips: one latest-mac.yml listing every zip, plus a .blockmap per zip.
note "latest-mac.yml"
node "$ROOT/scripts/release/update-info.mjs" mac --version "$VERSION" --out "$OUT" "${ZIPS[@]}"
[ -f "$OUT/latest-mac.yml" ] || die "latest-mac.yml was not written"
ASSETS+=(latest-mac.yml)
for z in "${ZIPS[@]}"; do ASSETS+=("$(basename "$z").blockmap"); done

# --- Checksums and upload ----------------------------------------------------------------------------------
note "checksums"
( cd "$OUT" && shasum -a 256 "${ASSETS[@]}" )

if [ "$UPLOAD" = 1 ]; then
  ensure_draft "$TAG"
  ( cd "$OUT" && gh release upload "$TAG" -R "$REPO" "${ASSETS[@]}" --clobber )
  merge_sums "$TAG" "$OUT" "${ASSETS[@]}"
  note "uploaded to the DRAFT $TAG. Publish in the evening with: scripts/release/publish.sh $TAG"
else
  note "skipped upload (--no-upload). Files are in $OUT"
fi
