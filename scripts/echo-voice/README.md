# Echo's voice: the A/B renders

`docs/screenshots/echo-voice/` holds the same three test phrases ("good morning", "time for a cuppa", "hello Echo")
sung back by each candidate voice. Nothing used a microphone: the speech is macOS `say` (Karen, en-AU; the `-daniel`
files use Daniel, en-GB, as a deeper-voice check).

- New variants: `npx tsx scripts/echo-voice/render.ts` (and `--voice Daniel`). Deterministic (fixed seeds).
- The v0.1.9 baseline needs Web Audio, so it runs the old code in a hidden Electron window (no Perch app, no
  debugging port, its own temp profile):

  ```sh
  B=$(mktemp -d) && mkdir -p $B/src/shared/lyrebird $B/src/renderer/voice
  git show 3c3be3d:src/shared/lyrebird/accent.ts > $B/src/shared/lyrebird/accent.ts
  git show 3c3be3d:src/renderer/voice/mimic.ts > $B/src/renderer/voice/mimic.ts
  cp scripts/echo-voice/baseline-entry.ts $B/entry.ts && cp scripts/echo-voice/baseline-main.cjs $B/main.cjs
  npx esbuild $B/entry.ts --bundle --format=iife --outfile=$B/bundle.js
  ./node_modules/.bin/electron $B/main.cjs <dir of say WAVs> <out dir>   # writes <name>-v019.wav per input
  ```
