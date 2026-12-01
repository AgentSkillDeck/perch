#!/usr/bin/env bash
# Publish the DRAFT release for a tag, after checking every expected asset is attached.
#
#   scripts/release/publish.sh <tag> [--force] [--dry-run]
#
# Refuses between 07:00 and 19:00 local time unless --force (the user does not want daytime publish times
# visible on GitHub). Prereleases stay prereleases.
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

FORCE=0; DRY=0; VER_ARG=""
while [ $# -gt 0 ]; do
  case "$1" in
    --force) FORCE=1 ;;
    --dry-run) DRY=1 ;;
    -h|--help) sed -n '2,8p' "$0"; exit 0 ;;
    -*) die "unknown option $1" ;;
    *) VER_ARG="$1" ;;
  esac; shift
done
[ -n "$VER_ARG" ] || die "usage: publish.sh <tag> [--force]"
parse_version "$VER_ARG"

h=$((10#$(date +%H)))
if [ "$h" -ge 7 ] && [ "$h" -lt 19 ] && [ "$FORCE" = 0 ]; then
  die "it is $(date +%H:%M) local; publishing is only allowed 19:00-07:00 (use --force to override)"
fi

info="$(gh release view "$TAG" -R "$REPO" --json isDraft,isPrerelease,assets)"
[ "$(jq -r .isDraft <<<"$info")" = true ] || die "$TAG is not a draft (already published?)"
names="$(jq -r '.assets[].name' <<<"$info")"
has() { grep -qxF "$1" <<<"$names"; }

missing=()
need() { has "$1" || missing+=("$1"); }
# macOS: universal, or both single-arch builds.
if has "Perch-$VERSION-mac-universal.dmg"; then need "Perch-$VERSION-mac-universal.zip"
else need "Perch-$VERSION-mac-arm64.dmg"; need "Perch-$VERSION-mac-x64.dmg"; need "Perch-$VERSION-mac-arm64.zip"; need "Perch-$VERSION-mac-x64.zip"; fi
need "Perch-$VERSION-win-x64.exe"
need "Perch-$VERSION-linux-x86_64.AppImage"
need "Perch-$VERSION-linux-amd64.deb"
need "SHA256SUMS"
if [ ${#missing[@]} -gt 0 ]; then printf 'missing asset: %s\n' "${missing[@]}" >&2; die "release $TAG is incomplete"; fi

# Optional arm64 builds: warn only.
for f in "Perch-$VERSION-win-arm64.exe" "Perch-$VERSION-linux-arm64.AppImage" "Perch-$VERSION-linux-arm64.deb"; do
  has "$f" || echo "note: optional asset not attached: $f" >&2
done
# Every asset (except the sums file) must be listed in SHA256SUMS.
work="$(mktemp -d)"; trap 'rm -rf "$work"' EXIT
gh release download "$TAG" -R "$REPO" -p SHA256SUMS -D "$work"
while IFS= read -r n; do
  [ "$n" = SHA256SUMS ] && continue
  grep -qF "  $n" "$work/SHA256SUMS" || die "$n is not listed in SHA256SUMS (rerun the sums merge)"
done <<<"$names"

if [ "$DRY" = 1 ]; then note "all assets present for $TAG (dry run, not publishing)"; exit 0; fi
note "publishing $TAG"
gh release edit "$TAG" -R "$REPO" --draft=false
gh release view "$TAG" -R "$REPO" --json url,isPrerelease,publishedAt --jq '.url, ("prerelease: " + (.isPrerelease|tostring)), .publishedAt'
