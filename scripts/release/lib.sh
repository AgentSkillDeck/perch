# Shared helpers for the release scripts. Source it; do not run it.
REPO="${PERCH_REPO:-AgentSkillDeck/perch}"
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"

die() { echo "error: $*" >&2; exit 1; }
note() { echo "==> $*"; }

# v0.1.0-beta.1 or 0.1.0-beta.1 -> prints the tag and version via TAG / VERSION.
parse_version() {
  local raw="$1"
  VERSION="${raw#v}"
  TAG="v$VERSION"
  [[ "$VERSION" =~ ^[0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z.]+)?$ ]] || die "not a semver version: $raw"
}

# True when the version has a prerelease part (0.1.0-beta.1).
is_prerelease() { [[ "$1" == *-* ]]; }

# Create the draft release if it is missing. The tag must already exist on GitHub.
ensure_draft() {
  local tag="$1" version="${1#v}" notes="$ROOT/docs/release-notes/$1.md" args=()
  if gh release view "$tag" -R "$REPO" >/dev/null 2>&1; then return 0; fi
  is_prerelease "$version" && args+=(--prerelease)
  if [ -f "$notes" ]; then args+=(--notes-file "$notes"); else args+=(--notes "Draft. Fill in the notes before publishing."); fi
  note "creating draft release $tag"
  gh release create "$tag" -R "$REPO" --draft --verify-tag --title "Perch $version" "${args[@]}"
}

# Merge checksums for the files in DIR into the release's SHA256SUMS and upload it.
# Lines for files that are not in DIR (for example the other platform's) are kept.
# Usage: merge_sums TAG DIR file...
merge_sums() {
  local tag="$1" dir="$2"; shift 2
  local work; work="$(mktemp -d)"
  ( cd "$dir"
    : > "$work/new"
    for f in "$@"; do
      if command -v sha256sum >/dev/null 2>&1; then sha256sum "$f"; else shasum -a 256 "$f"; fi
    done | sed -E 's/^([0-9a-f]{64}) [ *]/\1  /' > "$work/new" )
  gh release download "$tag" -R "$REPO" -p SHA256SUMS -D "$work" --clobber >/dev/null 2>&1 || : > "$work/SHA256SUMS"
  # Keep old lines whose file name is not being replaced.
  awk 'NR==FNR { n[$2]=1; next } !($2 in n)' "$work/new" "$work/SHA256SUMS" > "$work/kept"
  cat "$work/kept" "$work/new" | LC_ALL=C sort -k2 > "$work/merged"
  mv "$work/merged" "$work/SHA256SUMS"
  gh release upload "$tag" -R "$REPO" "$work/SHA256SUMS" --clobber
  echo "--- SHA256SUMS ---"; cat "$work/SHA256SUMS"
  rm -rf "$work"
}

# Release asset names (one place; publish.sh checks them, tests/release-assets.test.ts pins them).
# Usage: required_assets VERSION split|universal    optional_assets VERSION
# Installers, the auto-update feeds (latest*.yml) and the blockmaps electron-updater uses for differential downloads.
# The AppImage embeds its blockmap, and the deb has none.
required_assets() {
  local v="$1" layout="${2:-split}"
  if [ "$layout" = universal ]; then
    echo "Perch-$v-mac-universal.dmg"; echo "Perch-$v-mac-universal.zip"; echo "Perch-$v-mac-universal.zip.blockmap"
  else
    local a; for a in arm64 x64; do
      echo "Perch-$v-mac-$a.dmg"; echo "Perch-$v-mac-$a.zip"; echo "Perch-$v-mac-$a.zip.blockmap"
    done
  fi
  echo "latest-mac.yml"
  echo "Perch-$v-win-x64.exe"; echo "Perch-$v-win-x64.exe.blockmap"; echo "latest.yml"
  echo "Perch-$v-linux-x86_64.AppImage"; echo "Perch-$v-linux-amd64.deb"; echo "latest-linux.yml"
  echo "SHA256SUMS"
}
optional_assets() {
  local v="$1"
  echo "Perch-$v-win-arm64.exe"; echo "Perch-$v-win-arm64.exe.blockmap"
  echo "Perch-$v-linux-arm64.AppImage"; echo "Perch-$v-linux-arm64.deb"; echo "latest-linux-arm64.yml"
}
