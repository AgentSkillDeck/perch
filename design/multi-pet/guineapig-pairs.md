# Guinea pig (Nugget) in multi-pet: pair specials and banter

Handoff for the multi-pet agent. This file adds the tenth species, `guineapig`, to the household design in `design/multi-pet/SPEC.md` and `social.json`. **Wired in (2026-12-03).** Sections 1-4 are in `social.json`, `lines/` and the generated `social-generated.ts`, with these changes:
- `popcornBinkyParty` runs on `copycat` (performer = guinea pig, mimic = bunny), not `duetDance`, which is Phase 2. The guinea pig popcorns (`hop`) and the bunny copies it. The bunny rig has no separate binky anim; its `hop` is the binky.
- `notTheSame` runs on `stareContest` and its banter comes from the special exchange. `herdTrain` stays Phase 2.
- Each pair file has 8 or more exchanges, because `check-lines` requires a minimum of 8 and every context. The 6 exchanges here were kept, with small fixes where the validator flagged them.
- `freezeBuddies` is unchanged: specials are pairs, and it is Phase 2.
- The `penguinBow` reply is `hop`, in `BOW_REPLY`, `joint.ts`.
- Attention: the ladder invite is a popcorn, then a wheek (`hop` then `reach`, sound `call`). The fetch style is `bat`. There are 57 play lines in `design/attention/lines/guineapig.json`.

Every banter turn below was run through `filterOutput` in kid and adult mode, with the speaker's own Bible `bannedMatch`. Each turn uses an action from the speaker's own species `actions` list, a valid mood and 12 words or fewer. Pair file names follow SPEC.md §4: the two ids in alphabetical order, so `bunny-guineapig`, `cat-guineapig`, `dog-guineapig` and `guineapig-hamster` (there `a` is the guinea pig).

## 1. Species entries for `social.json`

**`greetStyles.guineapig`**

```json
{ "anim": "reach", "then": "sniff", "recipe": "Stretches up and wheeks at the new arrival (is it carrying food?), then a careful nose-to-nose sniff and a small chut." }
```

**`defaultNames.guineapig`**: the first entry is the species default name.

```json
["Nugget", "Sprout", "Bean"]
```

**Reactions to the generic specials.** These are additions to existing `beats` text, not new ids:

- `penguinBow`: the guinea pig answers a bow with a tiny popcorn.
- `freezeBuddies`: this one fits the guinea pig as well as the bunny and hamster. Add `guineapig` to its species list if the director allows three-way specials: guinea pigs freeze when startled.

## 2. Pair specials (`specials[]`)

Three specials. Each one names a joint behaviour from `social.json` `behaviours` as its `base`, and the anims are the guinea pig rig's own (see `src/renderer/overlay/pets/guineapig.ts`):

- `hop` = popcorn
- `reach` = wheek
- `melt` = flop
- `shiver` = hide in the hideout
- `offended` = teeth chatter
- `dance` = rumblestrut

```json
[
  {
    "id": "popcornBinkyParty",
    "phase": 1,
    "species": ["bunny", "guineapig"],
    "base": "duetDance",
    "chance": 0.8,
    "roles": { "guineapig": "leader", "bunny": "follower" },
    "beats": [
      "best friends: the guinea pig popcorns (anim hop) once, the bunny answers with a binky (anim hop) 0.4 s later",
      "they alternate 3 times, each jump a little higher, landing side by side",
      "end: both flop (anim melt) touching shoulders; banter (special: popcornBinkyParty)",
      "reduced motion: no jumps, both loaf side by side with a nose twitch each"
    ],
    "banter": "special"
  },
  {
    "id": "notTheSame",
    "phase": 1,
    "species": ["guineapig", "hamster"],
    "base": "stareContest",
    "chance": 0.7,
    "roles": { "hamster": "challenger", "guineapig": "defender" },
    "beats": [
      "they sit side by side facing the user, the long guinea pig next to the round hamster: the size gag is the point",
      "hamster stuffs its cheeks (anim gulp, cheekFill +1); guinea pig answers with a loud wheek (anim reach)",
      "hamster freezes (anim stare); the guinea pig freezes too, longer, then chews a hay strand (anim gulp) as if nothing happened",
      "banter (special: notTheSame); always ends friendly: the hamster loafs against the guinea pig's side"
    ],
    "banter": "special"
  },
  {
    "id": "herdTrain",
    "phase": 2,
    "species": ["guineapig", "*"],
    "base": "followLeader",
    "chance": 0.6,
    "roles": { "guineapig": "follower" },
    "beats": [
      "herd animal: the guinea pig falls in nose-to-rump behind whoever is walking and trots after it, chutting (sound chirp: a short purr burst until a chut clip exists)",
      "when the leader stops, the guinea pig bumps into it (squash), freezes, then a small popcorn",
      "with two guinea pigs (or a guinea pig and a bunny) the train is two long, both chutting"
    ],
    "banter": "play"
  }
]
```

## 3. Seed pairs for `seedPairs`

Add `bunny-guineapig`, `guineapig-hamster`, `cat-guineapig` and `dog-guineapig`. These are the four files below: 6 exchanges each, the same as the other pair files.

## 4. Banter lines

Each block is a complete file in the format of the existing `design/multi-pet/lines/*.json`.

### `design/multi-pet/lines/bunny-guineapig.json`

```json
{
  "$comment": "Pair banter seed lines (bunny + guineapig), design/multi-pet/SPEC.md §4. 'by' is 'a' (bunny) or 'b' (guineapig). Kid-safe in both modes; {name} = speaker, {other} = listener. Ships as resources/lines/pairs/bunny-guineapig.json.",
  "a": "bunny",
  "b": "guineapig",
  "version": 1,
  "exchanges": [
    {
      "id": "bunny-guineapig-01",
      "context": "special",
      "special": "popcornBinkyParty",
      "turns": [
        {
          "by": "b",
          "say": "Popcorn! Popcorn! Your turn!",
          "action": "happy",
          "mood": "happy"
        },
        {
          "by": "a",
          "say": "Binky! With a twist!",
          "action": "happy",
          "mood": "happy"
        },
        {
          "by": "b",
          "say": "Best friends jump together.",
          "action": "hearts",
          "mood": "happy"
        }
      ]
    },
    {
      "id": "bunny-guineapig-02",
      "context": "greet",
      "special": null,
      "turns": [
        {
          "by": "b",
          "say": "Wheek! Big ears! Are you a cousin?",
          "action": "wave",
          "mood": "happy"
        },
        {
          "by": "a",
          "say": "Bunny. But I like your nose twitch.",
          "action": "sit",
          "mood": "gentle"
        }
      ]
    },
    {
      "id": "bunny-guineapig-03",
      "context": "rest",
      "special": null,
      "turns": [
        {
          "by": "a",
          "say": "Loaf next to me. Loaves are safe.",
          "action": "sit",
          "mood": "gentle"
        },
        {
          "by": "b",
          "say": "Two loaves. One bakery. Perfect.",
          "action": "sleep",
          "mood": "sleepy"
        }
      ]
    },
    {
      "id": "bunny-guineapig-04",
      "context": "treat",
      "special": null,
      "turns": [
        {
          "by": "b",
          "say": "You take the carrot. I want the lettuce.",
          "action": "think",
          "mood": "happy"
        },
        {
          "by": "a",
          "say": "Deal. Best trade all week.",
          "action": "happy",
          "mood": "proud"
        }
      ]
    },
    {
      "id": "bunny-guineapig-05",
      "context": "play",
      "special": null,
      "turns": [
        {
          "by": "a",
          "say": "You run so fast for no legs.",
          "action": "think",
          "mood": "silly"
        },
        {
          "by": "b",
          "say": "They're in there. Somewhere. Probably.",
          "action": "shake",
          "mood": "silly"
        }
      ]
    },
    {
      "id": "bunny-guineapig-06",
      "context": "idle",
      "special": null,
      "turns": [
        {
          "by": "b",
          "say": "Did you hear that rustle?",
          "action": "listen",
          "mood": "dramatic"
        },
        {
          "by": "a",
          "say": "Both ears say it was nothing.",
          "action": "listen",
          "mood": "calm"
        },
        {
          "by": "b",
          "say": "Okay. Freezing anyway. Together.",
          "action": "sit",
          "mood": "dramatic"
        }
      ]
    }
  ]
}
```

### `design/multi-pet/lines/guineapig-hamster.json`

```json
{
  "$comment": "Pair banter seed lines (guineapig + hamster), design/multi-pet/SPEC.md §4. 'by' is 'a' (guineapig) or 'b' (hamster). Kid-safe in both modes; {name} = speaker, {other} = listener. Ships as resources/lines/pairs/guineapig-hamster.json.",
  "a": "guineapig",
  "b": "hamster",
  "version": 1,
  "exchanges": [
    {
      "id": "guineapig-hamster-01",
      "context": "special",
      "special": "notTheSame",
      "turns": [
        {
          "by": "b",
          "say": "Hello, big hamster.",
          "action": "wave",
          "mood": "calm"
        },
        {
          "by": "a",
          "say": "Guinea pig. We are not the same.",
          "action": "sit",
          "mood": "proud"
        },
        {
          "by": "b",
          "say": "Where do you keep your snacks?",
          "action": "think",
          "mood": "dramatic"
        },
        {
          "by": "a",
          "say": "In my tummy. Like a normal person.",
          "action": "happy",
          "mood": "silly"
        }
      ]
    },
    {
      "id": "guineapig-hamster-02",
      "context": "greet",
      "special": null,
      "turns": [
        {
          "by": "a",
          "say": "Wheek! A tiny round friend!",
          "action": "happy",
          "mood": "happy"
        },
        {
          "by": "b",
          "say": "EEP. Okay. Hi. You are very loud.",
          "action": "shake",
          "mood": "dramatic"
        }
      ]
    },
    {
      "id": "guineapig-hamster-03",
      "context": "treat",
      "special": null,
      "turns": [
        {
          "by": "b",
          "say": "Can I store your pepper? For later?",
          "action": "think",
          "mood": "dramatic"
        },
        {
          "by": "a",
          "say": "No. Pepper is for now. Always now.",
          "action": "shake",
          "mood": "proud"
        }
      ]
    },
    {
      "id": "guineapig-hamster-04",
      "context": "play",
      "special": null,
      "turns": [
        {
          "by": "b",
          "say": "Want a turn on my wheel?",
          "action": "happy",
          "mood": "proud"
        },
        {
          "by": "a",
          "say": "I popcorn instead. No wheel needed.",
          "action": "happy",
          "mood": "silly"
        }
      ]
    },
    {
      "id": "guineapig-hamster-05",
      "context": "rest",
      "special": null,
      "turns": [
        {
          "by": "a",
          "say": "Nap near me. I make a good wall.",
          "action": "sit",
          "mood": "gentle"
        },
        {
          "by": "b",
          "say": "Business closed. Napping by the wall.",
          "action": "sleep",
          "mood": "sleepy"
        }
      ]
    },
    {
      "id": "guineapig-hamster-06",
      "context": "contest",
      "special": null,
      "turns": [
        {
          "by": "b",
          "say": "Staring contest. I never blink.",
          "action": "sit",
          "mood": "proud"
        },
        {
          "by": "a",
          "say": "Me neither. I sleep with my eyes open.",
          "action": "sit",
          "mood": "proud"
        },
        {
          "by": "b",
          "say": "Okay. Okay okay. You win.",
          "action": "shake",
          "mood": "dramatic"
        }
      ]
    }
  ]
}
```

### `design/multi-pet/lines/cat-guineapig.json`

```json
{
  "$comment": "Pair banter seed lines (cat + guineapig), design/multi-pet/SPEC.md §4. 'by' is 'a' (cat) or 'b' (guineapig). Kid-safe in both modes; {name} = speaker, {other} = listener. Ships as resources/lines/pairs/cat-guineapig.json.",
  "a": "cat",
  "b": "guineapig",
  "version": 1,
  "exchanges": [
    {
      "id": "cat-guineapig-01",
      "context": "greet",
      "special": null,
      "turns": [
        {
          "by": "b",
          "say": "Eep! A cat! Freezing!",
          "action": "shake",
          "mood": "dramatic"
        },
        {
          "by": "a",
          "say": "Relax. I only stare at things I like.",
          "action": "sit",
          "mood": "calm"
        },
        {
          "by": "b",
          "say": "You like me? Wheek!",
          "action": "happy",
          "mood": "happy"
        }
      ]
    },
    {
      "id": "cat-guineapig-02",
      "context": "idle",
      "special": null,
      "turns": [
        {
          "by": "a",
          "say": "You wheek every time the fridge hums.",
          "action": "think",
          "mood": "calm"
        },
        {
          "by": "b",
          "say": "It might be lettuce. You never know.",
          "action": "listen",
          "mood": "silly"
        }
      ]
    },
    {
      "id": "cat-guineapig-03",
      "context": "rest",
      "special": null,
      "turns": [
        {
          "by": "a",
          "say": "You may share my warm spot. Briefly.",
          "action": "sit",
          "mood": "proud"
        },
        {
          "by": "b",
          "say": "So warm. I am melting into a flop.",
          "action": "sleep",
          "mood": "sleepy"
        }
      ]
    },
    {
      "id": "cat-guineapig-04",
      "context": "treat",
      "special": null,
      "turns": [
        {
          "by": "b",
          "say": "Want some cucumber?",
          "action": "happy",
          "mood": "gentle"
        },
        {
          "by": "a",
          "say": "I would rather nap on the keyboard.",
          "action": "sit",
          "mood": "proud"
        }
      ]
    },
    {
      "id": "cat-guineapig-05",
      "context": "contest",
      "special": null,
      "turns": [
        {
          "by": "a",
          "say": "Staring contest. Go.",
          "action": "sit",
          "mood": "proud"
        },
        {
          "by": "b",
          "say": "I froze first. Does that count?",
          "action": "think",
          "mood": "dramatic"
        },
        {
          "by": "a",
          "say": "Frozen counts. Very well played.",
          "action": "sit",
          "mood": "calm"
        }
      ]
    },
    {
      "id": "cat-guineapig-06",
      "context": "jealous",
      "special": null,
      "turns": [
        {
          "by": "a",
          "say": "Those were my pets.",
          "action": "sit",
          "mood": "proud"
        },
        {
          "by": "b",
          "say": "Herd rules. Pets are shared.",
          "action": "hearts",
          "mood": "gentle"
        }
      ]
    }
  ]
}
```

### `design/multi-pet/lines/dog-guineapig.json`

```json
{
  "$comment": "Pair banter seed lines (dog + guineapig), design/multi-pet/SPEC.md §4. 'by' is 'a' (dog) or 'b' (guineapig). Kid-safe in both modes; {name} = speaker, {other} = listener. Ships as resources/lines/pairs/dog-guineapig.json.",
  "a": "dog",
  "b": "guineapig",
  "version": 1,
  "exchanges": [
    {
      "id": "dog-guineapig-01",
      "context": "greet",
      "special": null,
      "turns": [
        {
          "by": "a",
          "say": "A friend! A small potato friend!",
          "action": "happy",
          "mood": "happy"
        },
        {
          "by": "b",
          "say": "Big friend! Please sniff gently.",
          "action": "shake",
          "mood": "dramatic"
        },
        {
          "by": "a",
          "say": "Gentle sniff. Gentlest sniff ever.",
          "action": "sit",
          "mood": "gentle"
        }
      ]
    },
    {
      "id": "dog-guineapig-02",
      "context": "play",
      "special": null,
      "turns": [
        {
          "by": "a",
          "say": "You did a jump! Can I do one?",
          "action": "happy",
          "mood": "happy"
        },
        {
          "by": "b",
          "say": "It is called popcorn. Bounce for joy.",
          "action": "happy",
          "mood": "proud"
        }
      ]
    },
    {
      "id": "dog-guineapig-03",
      "context": "treat",
      "special": null,
      "turns": [
        {
          "by": "b",
          "say": "Bell pepper? Too crunchy for you?",
          "action": "think",
          "mood": "happy"
        },
        {
          "by": "a",
          "say": "Nothing is too crunchy. But it is yours.",
          "action": "sit",
          "mood": "gentle"
        }
      ]
    },
    {
      "id": "dog-guineapig-04",
      "context": "rest",
      "special": null,
      "turns": [
        {
          "by": "a",
          "say": "I will guard your nap. Very serious job.",
          "action": "sit",
          "mood": "proud"
        },
        {
          "by": "b",
          "say": "Best guard. Flopping now.",
          "action": "sleep",
          "mood": "sleepy"
        }
      ]
    },
    {
      "id": "dog-guineapig-05",
      "context": "idle",
      "special": null,
      "turns": [
        {
          "by": "b",
          "say": "Wheek! Did you hear a bag?",
          "action": "listen",
          "mood": "happy"
        },
        {
          "by": "a",
          "say": "I always hear a bag. It is my gift.",
          "action": "listen",
          "mood": "proud"
        }
      ]
    },
    {
      "id": "dog-guineapig-06",
      "context": "jealous",
      "special": null,
      "turns": [
        {
          "by": "b",
          "say": "My turn for pets, please.",
          "action": "hearts",
          "mood": "gentle"
        },
        {
          "by": "a",
          "say": "Okay. You can have half the hand.",
          "action": "sit",
          "mood": "gentle"
        }
      ]
    }
  ]
}
```
