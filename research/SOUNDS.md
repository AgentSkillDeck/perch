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

## Touch sounds (2026-12-03)

Every species now plays a recorded clip for every touch: tap, double tap (always a different clip from the tap), squish while held, squish release, petting (a loop for all ten), bonk1 to bonk5 (five different clips, startled → annoyed → offended → dizzy → a faint flop sigh), throwAir (on the throw release) and throwLand (when the thrown pet lands). No touch reaction falls back to the synth voice any more. The mapping lives in `REACTION_SFX`, `CLIP_FOR` and `PETTING_LOOP` (src/shared/sound-map.ts); `tests/sound-map.test.ts` checks every species × touch resolves to a manifest clip, the double tap differs from the tap and the bonk ladder has five distinct sounds.

| Species | squish / release | petting loop | bonk 1 → 5 | throwAir / land |
|---|---|---|---|---|
| cat | mrrp / meow | purr | mrrp, complain, hiss, dizzy meow, sigh | mrrp / thump |
| dog | grumble / happy grunt | pant | yelp, grumble, whine, sneeze, sigh | yelp / thump |
| dragon | smoke puff / snort | purr-rumble (real purr, pitched down) | sneeze puff, growl, hiss, dizzy roar, smoky sigh | roar / flap |
| duck | rubber squeak toy / squeak-out | contented quack chatter | quack, quack-quack, panic, dizzy quack, deflated quack | quack / flap |
| penguin | indignant squawk / chirp | soft chirrup coo | squawk, squawk, bray, dizzy squawk, low sigh | squawk / flap |
| frog | blrrp / croak | common toad trill | grunt, ribbit, big croak, dizzy croak, deflating blrrp | eep / splat |
| slime | squelch / schlup | jelly wobble | squelch, splort, blorp, dizzy bloop, deflate | rising "wheee" bloops / splat |
| bunny | grunt / snuffle | tooth purr | honk, foot thump, grunt, dizzy snuffle, sigh | honk / thump |
| hamster | squeak / chitter | bruxing chitter | squeak, chitter, squeal, dizzy squeak, sigh | squeak / thump |
| guinea pig | wheek / bubble | bubbling purr | wheek, teeth chatter, rumble, dizzy wheek, sigh | wheek / thump |

Toys: the fetch ball bounces where it lands (`toys/bounce`) and a pounce on the laser dot lands with `land/thump2` (`TOY_CLIPS`, played from the household's game step).

Playback rules: one-shots from one pet are at least 120 ms apart (`MIN_SFX_GAP_MS`), so rapid taps never machine-gun clips; sounds respect the Sounds switch, the volume, Quiet mode and quiet hours as before. With two or more pets, every sound goes through the household voice lane: vocalisations take turns, while body sounds (landings, toys, treats, the duck's squeak toy, a bunny's foot thump) go as sfx and may overlap (`clipVoiceKind`).

Sources: free recordings first (Squeak toy sounds and the rubberduck slime pack on OpenGameArt, CC0; Jump landing by macro and Jump landing sound by qubodup, CC0; Maullido de gata hembra, CC0; Purring cat by Mysid, PD; Erdkröte Paarungsruf by Rabe19, PD; Rabbit oinks and squeaks by kessir, CC0). Rejected: `Duck in Vezo.ogg` (a person saying "duck" in Vezo, not a duck), the rabbit squeak in that take (too quiet against the room noise), `Ducks landing in water.ogg` (water splash, too quiet), `Large wings flap` (built from a chop sound). The rest are ElevenLabs takes (17 prompts × 4 takes, about 1,160 credits), picked by measurement (loudest integrated loudness with no clipped samples, the lowest noise floor, one burst of the right length; `hamster_squeal_4` was the loudest but clipped, so take 2 was kept). Every take is in `_candidates/elevenlabs/index.html` for auditioning.

**Derived clips, confirm by ear:** the dizzy bonk4 clips (each species' own call slowed about 0.85x with a slow vibrato), `dog/woofwoof` and `duck/quackquack` (two calls joined), `dog/yelp` and `frog/eep` (pitched up), `dragon/hiss`, `frog/croak_big`, `slime/deflate`, `penguin/sigh` (pitched down), `slime/wheee` (three rising bloops), `dragon/purr` (a real cat purr pitched down 0.72x). Loudness: `land/thump1`, `land/splat2`, `slime/schlup`, `bunny/honk` and `toys/bounce` land 2 to 6 dB under -16 LUFS because the limiter caps transients at 9 dB, the same as the existing barks and thumps.

## Species sounds 2 (2026-12-06)

Every pet got sounds for the things it does on its own, not just for touches. Research, sources and the full per-pet plan: `~/.orca/bots/senioraiengineer/research/pet-sounds-behaviours.md` (summarised in the PR).

- **59 new clips** (49 sound ids, the busy ones in two takes) for ten pets, built by `scripts/sounds/make-pack.mjs` with `scripts/sounds/dsp.mjs`. That is `node scripts/sounds/make-pack.mjs`, about 20 s, seeded so it rebuilds the same sounds. 48 are synthesised in our own code (CC0); 11 are re-cut from clips above whose sources are CC0 or public domain. None come from ElevenLabs, and no credits were spent. The script writes each clip's manifest entry and the generated "Species sounds 2" table in `CREDITS.md`.
- **The kangaroo stays synth-only:** four new live voices in `sfx.ts` (`roo-lick`, `roo-alarm`, `roo-hop`, `roo-snuffle`).
- **Quieter than touches:** behaviour sounds are mastered to −19 LUFS, and textures (chewing, digging, rustling, sliding, dabbling, embers) to −22 LUFS. Touch sounds stay at −16 LUFS. All are limited to −1.4 dBFS and are 0.19–1.5 s long.
- **Variation:** each new clip has a `jitter` in its manifest entry (± cents, plus up to N ms of start delay). `ClipPlayer` draws from it on every one-shot (`src/shared/sound-jitter.ts`). Older clips get a gentle ±30 cents with no delay. Loops and the lyrebird's copies are never jittered.
- **Where they play:**
  - `BEHAVIOUR_SFX`, for 46 new behaviours and 25 older ones (most were silent or played a generic sound);
  - `WELCOME_SFX`, the hello when you come back;
  - `ANSWER_SFX`, Play together's call and answer.
- **Not auditioned by ear.** The synth calls are the most likely to want a tweak: cat trill and chatter, dog aroo, frog pouch croak, guinea pig chirrup. Each is one recipe in `make-pack.mjs`.

## The cockatoo (2026-12-06)

Sunny the cockatoo is synth-only, like the kangaroo and the lyrebird: ten live voices in `src/renderer/voice/cocky-voices.ts` (`cocky-contact`, `cocky-chatter`, `cocky-whistle`, `cocky-squawk`, `cocky-hello`, `cocky-hiss`, `cocky-grind`, `cocky-click`, `cocky-flap`, `cocky-screech`). Research and sources: `~/.orca/bots/senioraiengineer/research/cockatoo-behaviour.md`.

- **The screech is rare and soft:** only the `screech` behaviour plays it (a 90-minute cooldown, rare weight), never a touch, a greeting or the generic call. It is low-passed at 3.6 kHz, under 0.6 s, and its peak (0.2) is below every other cockatoo call (tests/cockatoo.test.ts checks both).
- **Raspy, not pure:** the calls are sawtooth notes through a band-pass formant, chopped by a 70–110 Hz square LFO (the rasp), with noise in the pitch for the chaotic, broadband quality of a cockatoo's syrinx.
- **The parrot voice** (`src/shared/cockatoo/parrot-voice.ts`) is pure DSP on the user's recording: +5 semitones (WSOLA, timing kept), a high-pass at 380 Hz, a nasal peak at 1.35 kHz, a 2.9 kHz pinch, soft saturation, a 95 Hz rasp and a little breath, mixed with some of the dry shifted voice so the words stay clear. `npx tsx scripts/parrot-voice-check.ts` runs `say` phrases through it and the app's own Whisper: 18 of 19 words recognised.
