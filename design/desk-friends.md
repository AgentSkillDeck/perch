# Desk friends: pet cards and visits

Status: pet cards and visits are **built** (this branch). LAN visits are **designed, not built**: they're a follow-up, described in §5.

Background: research item #9 in `design/research/next-level-love-and-donate.md` ("Desk friends: pets visit each other, opt-in, local first"). Pet cards were the suggested first step. They need no network, and kid-safe mode may allow them.

## 1. What the user sees

- **Den › Pets › Share my pet card.** "Save card…" writes `<Name>.perchpet`. There's an optional "A line about them" (up to 80 characters), and a pet picker when there are two pets. In kid-safe mode a grown-up check comes first, because a saved card is meant to be shared.
- **Opening a card** works four ways: "Open…" in the Den, dropping the file anywhere on the Den, File › Open Pet Card… (⌘O, macOS menu bar while the Den is open), or double-clicking the file (`fileAssociations` in `electron-builder.yml`; `open-file` on macOS, the launch or second-instance argument on Windows and Linux).
- **The confirmation** reads "Biscuit would like to visit." It shows the card's portrait and bio, and the buttons are "Let them in" / "Not now".
- **The visit.** The guest walks in from the screen edge with more room, greets your first pet (the `greet` joint), and plays one joint behaviour: `followLeader` when walking around is on, `copycat` otherwise or with reduced motion. It then stays 2½–4½ minutes, says a goodbye line, waves and walks out by the nearer edge.
- **Den › Pets › Visiting now: Biscuit.** This row has a "Say goodbye" button, and the visitor leaves early with a wave.
- **Polite refusals** appear under the button, not as errors:
  - "Someone is visiting already…"
  - "Perch is paused…"
  - "Your pet is hiding for the camera…"
  - "Something is fullscreen…"
  - "That card is from a newer Perch…"
  - "That pet is a kind this Perch does not have yet."

## 2. The card format (`src/shared/friends/card.ts`)

A `.perchpet` is one UTF-8 JSON object:

```json
{
 "kind": "perch-pet-card",
 "version": 1,
 "species": "dog",
 "color": "cream" | { "custom": { "body": "#…", "belly": "#…", "markings": "#…", "eyes": "#…" } } | null,
 "name": "Biscuit",
 "bio": "Loves walks and squeaky toys.",
 "accessories": ["scarf"],
 "portrait": "<base64 PNG, no data: prefix>" | null
}
```

- **Only these fields.** There are no ids, positions, dates, paths, needs, memory, owner names or machine details. `buildCard` is the only writer and it takes only these inputs.
- **The portrait** is the pet as it looks now (its own colours). It's taken from Perch's own overlay window with `captureRegion`, which the Share feature also uses, never from the screen, at most 256 px. Every speech bubble, the emoji floaters and the season edge are hidden for that frame, so no chat text can end up in a card. If that can't run (paused, hiding, off-screen), the species' gallery portrait is used instead.
- **Accessories** are wardrobe ids. Export reads them from an optional `accessories(petId)` hook in `FriendsDeps`, which the wardrobe can wire in. Import keeps them, but the visitor doesn't draw them yet (§6).

**Import checks** (`parseCard`, every one unit-tested in `tests/friends/card.test.ts`):

| Check | Limit or rule | If it fails |
|---|---|---|
| File size | ≤ 400 KB, checked before `JSON.parse`: on disk via `stat` in main, and as `File.size` on drop | refused, `too-big` |
| Shape | must be a JSON object with `kind` = `perch-pet-card` and an integer `version` ≥ 1 | refused, `not-a-card` |
| Version | `version` > 1 | refused, `newer-version` |
| Species | must be a built-in species id (`getSpecies`) | refused, `unknown-species` |
| Unknown keys, `__proto__`, `constructor` | the card is rebuilt field by field, never spread | dropped by construction |
| Colour | `sanitizeColorChoice`, the same check as settings | dropped |
| Name | `sanitizePetName` (letters, digits, spaces, `'` and `-`; 24 characters), then the pet's line filter (`filterOutput`) | dropped, so the species' default name is used |
| Bio | NFKC; control, format and invisible characters removed; markup characters removed; one line, 80 characters; then `filterOutput`, which drops links, blocklisted words, and kid words in kid-safe mode | dropped |
| Accessories | ids matching `^[a-z0-9][a-z0-9_-]{0,31}$`, unique, at most 6 | dropped |
| Portrait | strict base64, ≤ 256 KB decoded, PNG signature and IHDR, each side ≤ 512 px; main also decodes it with `nativeImage` and ignores it if empty | dropped |

A dropped field doesn't refuse the card. The visit goes ahead without it.

## 3. The visit (`src/shared/friends/visit.ts`, `src/main/household.ts`)

**Lifecycle.** The phases run `arrive → greet → play → stay → wave → leave → gone`. The module is a pure state machine: main feeds it events (`arrived`, `jointEnded`, `jointFailed`, `sendHome`, `interrupt`, `tick`) and applies its actions (`walkIn`, `startJoint`, `hello`, `wave`, `walkOut`, `remove`).

| Phase | What happens | Deadline |
|---|---|---|
| arrive | walk in from the edge to beside the first pet | 25 s |
| greet | the `greet` joint; if it can't start, the guest waves and says hello by itself | 15 s (hello: 2 s) |
| play | `followLeader` or `copycat`; if it can't start, go straight to stay | 40 s |
| stay | ordinary companion behaviour | 2½–4½ min |
| wave | a goodbye line and a wave | 2.5 s |
| leave | walk out by the nearer edge | 25 s |

- **Deadlines.** Every phase has one, so a walk or a joint that never finishes can't strand the guest.
- **Goodbye.** `sendHome` waves first. While still walking in, the guest just turns round.
- **Interruptions** (paused, the lead hiding for the camera or a screen share, a fullscreen app, quitting) remove the guest at once.

**A visitor is never a household pet.**

- **Settings.** It isn't in `settings.pets`, and `syncPets` skips it.
- **The cap.** It isn't in the popover avatar row or the cap (`Household.residents()`), and it's never picked for games or the attention ladder.
- **Joints.** The director's own joints are off while a visit runs. The visit starts its own joints between the guest and the lead (`jointBetween`), and they're ambient joints, so no budget token is spent.
- **Nothing is saved.**
  - The guest's controller gets a memory-only `BehaviourStore`.
  - `savePosition` ignores unknown ids.
  - When the visit ends, director pair memory involving the guest's id is pruned.

**The cap.** Visitors don't count toward `maxPets`. One visitor at a time. `canHost` also checks that the pets on screen plus one fit `MAX_PETS_NOW + 1` (3 today), and says "There's no room on the desk right now" otherwise. That can't happen with today's cap of 2. It's there for when the cap rises.

## 4. Kid-safe mode and privacy

- **Saving** a card: behind the grown-up check (it's for sharing).
- **Opening** a card: allowed. The research doc says kid-safe mode should allow pet cards. Names and bios pass the kid-safe filter, and the host always confirms first.
- **No network.** Pet cards are files: no server, no accounts, nothing sent.

## 5. Follow-up: LAN visits (designed, not built)

**Why it isn't in this branch.**

- It needs two machines to test properly, and this branch had none.
- An unsigned dev build triggers macOS's "accept incoming network connections?" prompt.
- A bug here would break Perch's "contacts nothing" promise.

The pet-card flow above is the safe first step. LAN visits reuse all of it.

**Settings** (new fields, defaults and sanitising in `src/shared/settings.ts`):

- `friends.lan: boolean`, default `false`.
- `friends.lanName: string`: the name others see, default the first pet's name (never the computer's or the user's name). Sanitised like a pet name.

**Den.**

- A "Visits on this network" toggle in Pets, off by default.
- In kid-safe mode, turning it on goes through the grown-up check: "Perch will let other computers on this network see that a Perch is here, and send visit requests. Is a grown-up turning this on?"
- While on, a "Nearby" list shows "Send Mochi to visit Biscuit's desk" per peer.

**Discovery: mDNS/DNS-SD.** The service type is `_perch._tcp.local`.

- Use a small pure-JS dependency (`bonjour-service` or `multicast-dns`, MIT, no native build), so there's nothing to rebuild per platform.
- Advertise only while the toggle is on and Perch isn't paused, hiding or in streamer mode.
- **TXT record:** `v=1`, `name=<lanName>` and a random `id`, regenerated at each launch so it can't be used to track a machine.
- **Fallback:** UDP broadcast on a fixed port (e.g. 47811), if mDNS is blocked.
- **Office networks** often filter multicast. Say so in the help text: "Some office networks block this."

**Transport.**

- One short-lived HTTP server bound to the LAN interface only (never `0.0.0.0` on a public interface), on an ephemeral port that the TXT record advertises.
- It's up only while the toggle is on.
- **Endpoints:**
  - `POST /visit`: body is a pet card, ≤ 400 KB, the same `parseCard`.
  - `GET /status/<requestId>`: `pending`, `accepted` or `declined`.
- No other routes, no file paths, no redirects.

**Flow.**

1. A picks "Send Mochi to visit Biscuit's desk". A builds Mochi's card (the same `buildCard`, so no personal data) and POSTs it.
2. B's Perch shows the same confirmation dialog as a file card, plus "from <lanName> on this network". Nothing happens without "Let them in".
3. On accept, B runs the visit exactly as for a file card.
4. A's Mochi can optionally walk off-screen for the visit and come back when B's visit ends; A polls `/status`. If A's Mochi stays home instead, the first version is simpler.

**Limits.**

- One pending request per peer.
- Ten requests per hour per peer id. A peer that's declined twice is muted for the session.
- A request expires after 60 s without an answer.
- A request that arrives while a dialog is open, the user is in fullscreen, or quiet hours / DND are on is declined silently with a `busy` status. No pop-ups during focus.

**Firewall.**

- macOS asks once about incoming connections. The toggle's help text says this before it happens.
- Windows Defender Firewall prompts for private networks. Don't ask for public networks.

**Tests to add:**

- the TXT record contents (no user or machine names)
- the request rate limiter
- the request state machine (pending → accepted, declined or expired)
- the server rejecting oversize bodies and unknown routes
- the toggle being off by default, and the grown-up gate in kid mode.

## 6. Other follow-ups

- **Accessories on visitors.** Draw a visitor's wardrobe items when the wardrobe lands (the ids already travel on the card).
- **Postcard frame.** A supporter's "postcard" frame for their card, cosmetic and honour-system (research item #9's donation link).
- **Second pet.** Let the visitor greet the second pet too, after the first.
- **Visitor-specific banter.** The pair banter (`design/multi-pet/lines`) is used as is. Visitor lines such as "Nice desk!" would make visits feel more distinct.
