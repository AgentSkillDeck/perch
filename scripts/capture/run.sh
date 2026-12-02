#!/bin/sh
# Regenerates the gallery in docs/screenshots. Writes only there and to /tmp/perch-capture.
#   scripts/capture/run.sh                 everything
#   scripts/capture/run.sh moves penguin   one group (optionally filtered)
# Never touches OS settings: 2x comes from a window 2x bigger + page zoom, dark mode from config.darkTheme / nativeTheme.themeSource
# (this process only, the same switch PERCH_THEME drives).
set -e
cd "$(dirname "$0")/../.."
npx tsx scripts/capture/data.ts
npx vite build --outDir "${PERCH_CAPTURE_TMP:-/tmp/perch-capture}/renderer" --emptyOutDir --logLevel warn
if [ $# -gt 0 ]; then exec npx electron scripts/capture/shoot.cjs "$@"; fi
# one Electron process per group: re-opening windows inside one long process is flaky
for g in portraits colours strips contact moves walks tricks relief feeding chat agents settings; do npx electron scripts/capture/shoot.cjs $g; done
HERO_REUSE= npx electron scripts/capture/shoot.cjs hero
