#!/usr/bin/env bash
# Daily GitHub metrics snapshot for the Perch repo (maintainer tool, not part of the app).
#
# Appends one JSON line per run with: date, stars/forks/watchers, release asset download counts,
# and the 14-day traffic (views, clones, top referrers, top paths). GitHub only keeps traffic for
# 14 days, so run this once a day. On macOS a user LaunchAgent is best, because launchd runs a
# missed slot when the Mac wakes (cron just skips it): scripts/metrics/install-launchagent.sh
# copies this script to ~/.perch-metrics/ and schedules it daily at 09:15 local time.
#
# Usage: scripts/metrics/snapshot.sh [output.jsonl]
#   PERCH_METRICS_FILE  output file (default ~/.perch-metrics/metrics.jsonl; must be outside the repo)
#   PERCH_METRICS_REPO  repo to read (default AgentSkillDeck/perch)
# Needs `gh` (logged in with push access to the repo, which the traffic API requires) and `jq`.
# The data stays on this computer. Never commit it.
set -euo pipefail
# launchd and cron start with a bare PATH; gh and jq usually live in Homebrew.
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"

repo="${PERCH_METRICS_REPO:-AgentSkillDeck/perch}"
out="${1:-${PERCH_METRICS_FILE:-$HOME/.perch-metrics/metrics.jsonl}}"

for tool in gh jq; do
  command -v "$tool" >/dev/null || { echo "snapshot: needs $tool" >&2; exit 1; }
done

# Refuse to write inside the git checkout so metrics never end up in a commit.
script_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
repo_root="$(git -C "$script_dir" rev-parse --show-toplevel 2>/dev/null || true)"
out_dir="$(dirname "$out")"
mkdir -p "$out_dir"
out_abs="$(cd "$out_dir" && pwd -P)/$(basename "$out")"
if [[ -n "$repo_root" ]]; then
  root_abs="$(cd "$repo_root" && pwd -P)"
  case "$out_abs/" in
    "$root_abs"/*) echo "snapshot: $out_abs is inside the repo; pick a path outside it" >&2; exit 1 ;;
  esac
fi

api() { gh api -H "Accept: application/vnd.github+json" "$@"; }

repo_json="$(api "repos/$repo" --jq '{stars: .stargazers_count, forks: .forks_count, watchers: .subscribers_count}')"
releases_json="$(api --paginate "repos/$repo/releases?per_page=100" \
  --jq '.[] | {tag: .tag_name, published_at, assets: [.assets[] | {name, downloads: .download_count}], downloads: ([.assets[].download_count] | add // 0)}' \
  | jq -s -c '.')"
views_json="$(api "repos/$repo/traffic/views")"
clones_json="$(api "repos/$repo/traffic/clones")"
referrers_json="$(api "repos/$repo/traffic/popular/referrers")"
paths_json="$(api "repos/$repo/traffic/popular/paths")"

line="$(jq -n -c \
  --arg date "$(date +%Y-%m-%d)" \
  --arg taken_at "$(date -u +%Y-%m-%dT%H:%M:%SZ)" \
  --arg repo "$repo" \
  --argjson r "$repo_json" \
  --argjson releases "$releases_json" \
  --argjson views "$views_json" \
  --argjson clones "$clones_json" \
  --argjson referrers "$referrers_json" \
  --argjson paths "$paths_json" \
  '{date: $date, taken_at: $taken_at, repo: $repo,
    stars: $r.stars, forks: $r.forks, watchers: $r.watchers,
    releases: $releases,
    views: $views, clones: $clones, referrers: $referrers, paths: $paths}')"

printf '%s\n' "$line" >> "$out_abs"
echo "snapshot: saved $(date +%Y-%m-%d) to $out_abs"
