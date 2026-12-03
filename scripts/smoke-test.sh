#!/usr/bin/env bash
# Launch a packaged Perch with --smoke-test and check that it started, loaded the overlay and quit with exit code 0.
# Used by .github/workflows/ci.yml (Windows, Linux) and the Steam depot workflow. src/main/smoke.ts has the app side.
#
#   scripts/smoke-test.sh <path to Perch executable> [extra Electron/Chromium args...]
#   SMOKE_SECONDS=5 (how long Perch stays up after the overlay loads), SMOKE_TIMEOUT=180 (hard limit for the run),
#   SMOKE_EXPECT_DISTRIBUTION=steam|direct (also check which build this is; the Steam build must say "steam")
set -uo pipefail
exe="${1:?usage: smoke-test.sh <executable> [args...]}"
shift
[ -f "$exe" ] || { echo "::error::no executable at $exe"; exit 1; }
seconds="${SMOKE_SECONDS:-5}"
limit="${SMOKE_TIMEOUT:-180}"
# relative on purpose: Perch inherits this cwd, and a native Windows exe should not get an MSYS /d/a/... path
result="smoke-result.json"
log="smoke.log"
rm -f "$result" "$log"

cmd=("$exe" "--smoke-test=$seconds" "$@")
if command -v timeout >/dev/null 2>&1; then cmd=(timeout "$limit" "${cmd[@]}"); fi
echo "running: ${cmd[*]}"
start=$(date +%s)
PERCH_SMOKE_RESULT="$result" "${cmd[@]}" >"$log" 2>&1
code=$?
echo "exit code $code after $(( $(date +%s) - start )) s"
echo "--- log (smoke lines and errors) ---"
grep -E '\[perch|rror|FATAL' "$log" | head -60 || true
echo "--- result ---"
cat "$result" 2>/dev/null || echo "(no result file)"

if [ "$code" -eq 124 ]; then echo "::error::Perch did not quit within ${limit} s"; exit 1; fi
if [ "$code" -ne 0 ]; then echo "::error::Perch exited with $code (src/shared/smoke.ts SMOKE_EXIT)"; tail -40 "$log"; exit 1; fi
grep -q '"ok":true' "$result" 2>/dev/null || { echo "::error::exit 0 but no ok result: the overlay never loaded?"; tail -40 "$log"; exit 1; }
if [ -n "${SMOKE_EXPECT_DISTRIBUTION:-}" ]; then
  grep -q "\"distribution\":\"$SMOKE_EXPECT_DISTRIBUTION\"" "$result" || { echo "::error::expected a $SMOKE_EXPECT_DISTRIBUTION build"; exit 1; }
fi
echo "smoke test passed"
