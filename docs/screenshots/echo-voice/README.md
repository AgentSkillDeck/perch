# Echo's voice: pick by ear

Each file has the same three phrases in a row: "good morning", "time for a cuppa", "hello Echo" (macOS `say`, Karen).
The `-daniel` files are the same with a deeper voice. Each WAV has a spectrogram PNG next to it.

| File | What it is |
|---|---|
| `0-source-speech.wav` | What Echo heard |
| `A-v0.1.9-baseline.wav` | v0.1.9: your voice +9 semitones, chopped, with chirps between, band-pass and an 11 Hz warble |
| `B-whistler.wav` | New, birdiness 0.9: nearly all whistle following your tune; the words are a ghost |
| `C-lyrebird-default.wav` | New, birdiness 0.75 (**current default**): a bird first, the words under it |
| `D-parrot.wav` | New, birdiness 0.5: more parrot, the words clearer, still whistled |

How many of the 7 words Whisper (the app's own speech model) hears in each, Karen / Daniel
(`npx tsx scripts/echo-voice/intelligibility.ts`). A rough guide: a person who knows the phrase hears more.

| Source | A v0.1.9 | B 0.9 | C 0.75 | D 0.5 |
|---|---|---|---|---|
| 6 / 6 | 3 / 4 | 2 / 2 | 3 / 3 | 4 / 4 |

B, C and D are one engine (src/shared/lyrebird/birdsong.ts) at different `lyreBirdiness` values, so any of them, or
anything between, is one number in settings. Laxman's pick decides the default.

How to re-render: scripts/echo-voice/README.md.
