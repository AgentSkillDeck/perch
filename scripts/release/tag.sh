#!/usr/bin/env bash
# Create an annotated release tag with an EVENING tagger date. Does not push unless --push is given.
#
#   scripts/release/tag.sh <version> [--push] [--date "YYYY-MM-DDTHH:MM:SS+1000"] [--skip-tests] [--force]
#
# Refuses if the tree is dirty, typecheck or tests fail, the version does not match package.json, the tag
# exists, or (with --push) any commit in history has an author or committer time between 07:00 and 19:00
# local time. Redate those commits first (see docs/RELEASING.md). --force overrides only the commit-time check.
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

PUSH=0; TESTS=1; FORCE=0; DATE=""; VER_ARG=""
while [ $# -gt 0 ]; do
  case "$1" in
    --push) PUSH=1 ;;
    --skip-tests) TESTS=0 ;;
    --force) FORCE=1 ;;
    --date) DATE="${2:?}"; shift ;;
    -h|--help) sed -n '2,9p' "$0"; exit 0 ;;
    -*) die "unknown option $1" ;;
    *) VER_ARG="$1" ;;
  esac; shift
done
[ -n "$VER_ARG" ] || die "usage: tag.sh <version> [--push]"
parse_version "$VER_ARG"
cd "$ROOT"

[ -z "$(git status --porcelain)" ] || die "working tree is dirty; commit or stash first"
git rev-parse -q --verify "refs/tags/$TAG" >/dev/null && die "tag $TAG already exists"
base="${VERSION%%-*}"
pkg="$(node -p "require('./package.json').version")"
[ "$base" = "$pkg" ] || die "package.json version is $pkg but the tag base is $base"

if [ "$TESTS" = 1 ]; then
  note "typecheck"; npm run typecheck
  note "tests"; npm test
fi

# Evening tagger date. 19:00 to 06:59 local: use now. Otherwise 20:17 today. Never before HEAD's commit time.
if [ -z "$DATE" ]; then
  h=$((10#$(date +%H)))
  if [ "$h" -ge 7 ] && [ "$h" -lt 19 ]; then DATE="$(date -v20H -v17M -v0S +%Y-%m-%dT%H:%M:%S%z)"; else DATE="$(date +%Y-%m-%dT%H:%M:%S%z)"; fi
fi
dh="${DATE:11:2}"; dh=$((10#$dh))
if [ "$dh" -ge 7 ] && [ "$dh" -lt 19 ] && [ "$FORCE" = 0 ]; then die "tag date $DATE is in daytime hours"; fi
head_ts="$(git log -1 --format=%ct HEAD)"
tag_ts="$(date -j -f "%Y-%m-%dT%H:%M:%S%z" "$DATE" +%s 2>/dev/null || date -d "$DATE" +%s)"
if [ "$tag_ts" -le "$head_ts" ]; then
  tag_ts=$((head_ts + 300)); DATE="$(date -r "$tag_ts" +%Y-%m-%dT%H:%M:%S%z)"
  note "tag date moved after HEAD: $DATE"
fi

# Commit times that would be visible after a push.
bad="$(git log --format='%H %ad %cd' --date=format:%H HEAD | awk '{ for (i=2;i<=3;i++) { h=$i+0; if (h>=7 && h<19) { print $1; break } } }' | wc -l | tr -d ' ')"
if [ "$bad" != 0 ]; then
  echo "warning: $bad commit(s) have a daytime author/committer time (07:00-19:00 local)." >&2
  if [ "$PUSH" = 1 ] && [ "$FORCE" = 0 ]; then die "refusing to push; redate first (docs/RELEASING.md) or use --force"; fi
fi

note "tagging $TAG at $(git rev-parse --short HEAD) dated $DATE"
GIT_COMMITTER_DATE="$DATE" git tag -a "$TAG" -m "Perch $VERSION"
git for-each-ref "refs/tags/$TAG" --format='tagger: %(taggerdate:iso8601)  object: %(*objectname:short)'

if [ "$PUSH" = 1 ]; then
  note "pushing $TAG"
  git push origin "$TAG"
else
  echo "Not pushed. Push with: git push origin $TAG   (or rerun with --push on a fresh tag)"
fi
