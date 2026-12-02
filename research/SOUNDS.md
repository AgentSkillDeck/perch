# Perch sounds: sourcing, licences, gaps, trigger mapping

Files live in `resources/sounds/<species>/<clip>.ogg` (Opus, mono, 64 kbps) and `.m4a` (AAC, mono, 44.1 kHz, 64 kbps). `resources/sounds/manifest.json` is the index (durationMs measured from the encoded Ogg). `CREDITS.md` has the per-file licence table. `preview.html` plays everything, grouped by species.

Nothing was auditioned by me. Clip boundaries were picked from energy envelopes, so the owner's ear is the final check, especially on the items marked candidate or approximate below.

## Licences

All sources are CC0 or public domain (Wikimedia Commons, OpenGameArt) with one exception: `penguin/chirp` is CC BY 3.0 (Benchill) and needs the attribution in `CREDITS.md`. If you want zero attribution, drop that clip (penguin keeps two squawks). CC BY-SA, CC BY-NC, Pixabay and generated audio were excluded. BigSoundBank was not usable (its site blocks automated requests). Freesound was not used (login needed); a few Commons files are mirrors of Freesound CC0 uploads.

## Processing

ffmpeg: slice, 90 Hz high-pass (higher for hiss and wheel), optional fixed `afftdn` denoise on noisy sources, silence trim relative to each clip's peak, static gain to about -16 LUFS (measured on the clip padded with silence so short clips measure, with limiter at -1 dBFS and at most 9 dB of limiting), 10 ms fades on one-shots, none on loops. Loops use a cosine crossfade so the seam is continuous. Deviation from the brief: Opus is encoded at 48 kHz (libopus does not accept 44.1 kHz); M4A is 44.1 kHz. Very short transients (dog barks, thumps) come out 1 to 2 dB under target because the limiter caps them. Sizes are all under 30 KB.

## Clips found

| Species | Clips | Sources |
|---|---|---|
| cat | meow1, meow2, meow3, purr (3.4 s loop), chirp, hiss | Siamese and young cat meows (CC0), Kerzoven recordings (CC0), PD cat coo, CC0 hiss |
| dog | bark1, bark2, bark3, whine, happy_grunt | OpenGameArt dog pack (CC0), Frieda grunt (CC0) |
| duck | quack1, quack2, quack3, panic_series | Real ducks snatching (CC0), cut from one flock take |
| penguin | squawk1, squawk2, chirp | Bidone via OpenGameArt (CC0); chirp CC BY 3.0 |
| frog | croak1, croak2, croak3, ribbit, grunt | Edible frog field take (PD), tree frog (PD), pig frog (NPS, PD) |
| dragon | squeak_roar1, squeak_roar2, sneeze_puff, growl | Tiger roar + squeak toy, cat hiss, dog growl, all pitched up |
| slime | squelch1, squelch2, bloop | rubberduck slime (CC0), EZduzziteh bloop (CC0) |
| bunny | snuffle1, snuffle2, thump1, thump2, tooth_purr (2.4 s loop) | see caveats |
| hamster | squeak1-3, chitter, wheel (1.9 s loop) | see caveats |
| treats | crunch1, crunch2, slurp | apple bite, cucumber, wet impact |

## Gaps and caveats

- **dog sneeze and dog pant loop:** not found as real dog recordings under CC0 or PD. Not shipped. The only CC0 sneezes found are human. Option: the dragon `sneeze_puff` is a cat hiss, and could be reused for a dog sneeze if you accept it.
- **dog barks:** the pack does not say the breed. Short and mid-pitched, but check they read as corgi, not big dog.
- **duck:** only one real duck take is CC0, so quacks 1 to 3 and the panic series are cut from the same recording (a few ducks). They sound related.
- **frog:** croaks come from a field recording with other frogs behind them, so denoised but not studio clean. OpenGameArt "Frog Croaks" and "Ribbit" packs (EZduzziteh, CC0) were skipped: their origin (recorded or made) is not stated and they are extremely quiet.
- **cat chirp:** cut from a long purring/cooing take, unverified as a trill.
- **bunny:** snuffles are cut from a 39 s rabbit take of oinks and squeaks (candidates). Thumps are generic hard-surface thuds pitched down, not a real rabbit foot. `tooth_purr` is real rabbit chewing standing in for bruxing (no CC0 bruxing found).
- **hamster:** no CC0 or PD hamster found. Squeaks and chitter are real rat squeaks pitched up and sequenced; the wheel is a spinning-wheel whirr with no squeak. All are stand-ins.
- **guinea pig:** real recordings, all public domain ({{PD-self}}, Wikimedia Commons user The undertow, 2006-2007, 11 kHz). Roles follow the captions on Wikipedia's Guinea pig article: `Guinea Pig Feeding Wheek` → `wheek1-3` (tap, call, greet, a dropped treat), `Guinea Pig Happy` (the bubbling purr made when petted) → the `purr` petting loop and the short `bubble1-2` bursts (popcorn, squish release, recover, the chut-walk), `Guinea Pig Angry` (rattling teeth) → `chatter` (bonk2, refused treat), `Guinea Pig Keep Away` (rumble) → `rumble` (bonk3, rumblestrut). Processing: whole take filtered once (high-pass, `afftdn`), cut in the silences, pass 1 = loudnorm measurement on the clip padded with 1 s of silence, pass 2 = one static gain to -16 LUFS capped at 9 dB of limiting, `alimiter level=false` at -1 dBFS, 10 ms fades on one-shots, cosine-crossfaded seam (in silence) on the loop. `chatter` lands 2.6 dB under target (the 9 dB cap). Rejected: `Cavia porcellus mumbling.ogg` and the two Valderifs takes (CC BY-SA), `Guinea Pig Defense Sound.ogg` (CC BY 3.0, not needed). **Missing: a chut.** No CC0 or PD chutting recording exists on Commons or OpenGameArt; happy moments play a purr burst instead. ElevenLabs prompt: "guinea pig chutting while strolling: soft, rhythmic, short 'chut chut chut' clucks, contented, close mic, dry room, no background, 1.5 seconds". Save as `guineapig/chut1`, `chut2`, add them to `CLIP_FOR.guineapig.chut` and point `chirp` and the happy reactions at `chut`.
- **treats:** `slurp` is a wet impact, not a real lap; there is no real cat-lapping recording. crunches are real food.
- **dragon:** built from a real tiger, cat and dog, not a lizard (no lizard hiss found as CC0).
- **slime:** non-animal, partly real slime.
- **Freesound CC0 preview MP3s:** not used.

## Suggested trigger mapping

Existing code calls `ctx.sound('<id>')`; ids like `quack`, `woof`, `sneeze`, `fire`, `bonk` already exist, so map these ids to the clips below.

- cat: `meow1..3` on morning hello and on 1 in 4 taps (rotate); `purr` loop while petting; `chirp` on spotting a bird or happy greeting; `hiss` at the bonk faint; `treats/slurp` on milk.
- dog (corgi): `bark1..3` on `playBow` and `woof`; `whine` when left alone or after scolding; `happy_grunt` on treat or pet; sneeze and pant are gaps.
- duck: `quack1..3` on tap and `quack`; `panic_series` on `panicRun`.
- penguin: `squawk1/2` on waddle or flap and greeting; `chirp` on tap.
- frog: `croak1..3` on `croakPuff` and tap; `ribbit` on hop; `grunt` on idle variety.
- dragon: `squeak_roar1/2` on `squeakRoar`; `sneeze_puff` on `sneeze` and `fire` puff; `growl` when annoyed or on bonk.
- slime: `squelch1/2` on squish and move; `bloop` on tap.
- bunny: `snuffle1/2` on idle sniff; `thump1/2` on alert or annoyed; `tooth_purr` loop while petted.
- hamster: `squeak1..3` on tap; `chitter` on excited; `wheel` loop while running in the wheel.
- treats: `crunch1/2` on eating; `slurp` on drinking.
