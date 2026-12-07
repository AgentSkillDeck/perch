# Streaming with Perch

Perch can put your pet on stream. **Streamer mode** opens a small window called **Perch for OBS** that shows your
pet on chroma green, or on a transparent background. Add that window to OBS or Streamlabs as a Window Capture. If
you like, viewers can also give the pet a treat from **Twitch chat**, or send their own little
[guest pet](#guest-pets-perch) to visit.

All of it is off by default. Find it in the Den ▸ **Streaming**.

![The Streaming pane in the Den](screenshots/streaming/den-streaming-light.png)

![The Perch for OBS window on chroma green](screenshots/streaming/stream-window-green.png)

## Streamer mode

Turn on **Streamer mode** in the Den ▸ Streaming. The "Perch for OBS" window opens.

- The pet in the window is the same pet as on your desktop. It walks, naps, does tricks and says its lines at the same moment.
- The window has no sound, because OBS already captures your desktop audio. Perch's sounds still play on your computer as usual.
- You can resize the window. The pet keeps its size, so a bigger window gives it more room to walk. To make the pet bigger on stream, scale the source in OBS or change Size in the Den.
- Closing the window turns streamer mode off.
- While streamer mode is on, a **Streamer mode is on** pill shows in the Den's sidebar.

### What streamer mode changes

Streaming means the camera and mic are on for hours, so these features step aside while streamer mode is on:

- **Shy mode is off.** The pet normally hides when the camera is on or a screen share is likely. While streaming it stays put. The Den shows this next to "Shy in meetings" in Privacy & btw.
- **The pet no longer treats your mic as a meeting.** It keeps its usual energy instead of going quiet for the whole stream.
- **Quiet hours are paused.** A late-night stream gets a pet that is awake, sounds and all. Manual Quiet (Ctrl+Alt+Q) still works.
- **No privacy bubbles on stream.** The "Zoom turned your camera on" alerts and the red recording dot are hidden. So are the "by the way" asides, which can name apps and project folders.

Turn streamer mode off and everything works as before.

### Green or transparent

| Background | Best for | How |
|---|---|---|
| **Green** (default) | Everyone. Works with every capture method. | Add a **Chroma Key** filter to the source (steps below). |
| **Transparent** | Setups that keep a window's transparency. | No filter needed. The window has no title bar: drag it from anywhere. |

If the transparent window shows up black or grey in OBS, your capture method does not keep transparency. Switch to Green.

If your pet is green (a green dragon or a slime, say), the chroma key will cut holes in it. Pick another colour in the Den ▸ Pet, or use Transparent.

## OBS Studio setup

### macOS

1. In Perch, turn on Den ▸ Streaming ▸ **Streamer mode**.
2. In OBS, click **+** under Sources and choose **macOS Screen Capture**. Older OBS versions call it **Window Capture**.
3. Set **Method** to **Window Capture**. Then pick **Perch for OBS** under Window (it is listed under the app Perch).
4. Click OK. If OBS asks for Screen Recording permission, allow it in System Settings ▸ Privacy & Security ▸ Screen & System Audio Recording. Then restart OBS.
5. For the green background, add the Chroma Key filter (below).

### Windows

1. In Perch, turn on Den ▸ Streaming ▸ **Streamer mode**.
2. In OBS, click **+** under Sources and choose **Window Capture**.
3. Set **Window** to **[Perch.exe]: Perch for OBS**, and **Capture Method** to **Windows 10 (1903 and up)**.
4. Click OK and add the Chroma Key filter (below).
5. **Don't minimise the Perch for OBS window.** Windows stops drawing minimised windows, so the capture freezes. It's fine behind other windows.

### Linux

Use **Window Capture (Xcomposite)** on X11, or **Screen Capture (PipeWire)** and pick the Perch for OBS window on Wayland. Then add the Chroma Key filter.

### The Chroma Key filter

1. Right-click the Perch source and choose **Filters**.
2. Under **Effect Filters**, click **+** and choose **Chroma Key**.
3. Leave **Key Color Type** on **Green**. Perch uses pure green (#00FF00).
4. If a thin green edge remains around the pet, raise **Similarity** a little (to about 420), or raise **Smoothness**.
   On a Mac with a wide-colour display the captured green can be slightly off pure #00FF00. If the background doesn't
   fully disappear, set **Key Color Type** to **Custom** and pick the colour from the preview.
5. Close the window, then move and scale the source in your scene.

To crop to just the pet, hold **Alt** (Option on a Mac) and drag the edges of the source.

## Streamlabs Desktop

1. Turn on streamer mode in Perch.
2. In Streamlabs, click **+** in Sources and choose **Window Capture**. Pick **Perch for OBS**.
3. Right-click the source, choose **Filters**, click **+**, and add **Chroma Key** with the colour set to green.

## Twitch chat commands

Viewers can type these in your Twitch chat:

| Command | What the pet does |
|---|---|
| `!treat` | Gets its favourite treat |
| `!pet` | Gets pets: hearts float up |
| `!trick` | Does a random trick |
| `!dance` | Dances |

When it can, the pet credits the viewer in a bubble: "A treat from @name!". A name with a rude word in it is left out, but the pet still does the action.

### Turning it on

1. Den ▸ Streaming ▸ Twitch chat: type your channel name in **Channel**. You can also paste the link to your channel. Press Enter.
2. Turn on **Chat commands**. If kid-safe mode is on, Perch asks a grown-up to confirm first.
3. **Status** shows **Connected to #yourname** once Perch is reading the chat. If the connection drops, it shows **Reconnecting…** and keeps trying quietly in the background. You don't need to do anything.

### Limits

- At most one action every **5 seconds** across the whole chat.
- Each viewer gets one action every **30 seconds**.
- **Moderators only** restricts the commands to you and your moderators.
- Commands wait while Perch is paused or in Quiet. Turning off Dance in Tricks & Tap also turns off `!dance`.

### What it connects to

- One WebSocket to Twitch's chat server (`irc-ws.chat.twitch.tv`), opened by Perch's main process.
- Perch logs in **anonymously**, as a read-only guest (a `justinfan` name). No Twitch account, no password and no token.
- Perch **never writes** to your chat.
- Only the four commands (and `!perch`, if you turn guest pets on) do anything. Every other chat message is dropped. Chat text never reaches the pet's lines, a speech bubble or the AI brain.
- Nothing about you or your pet is sent to Twitch.

Turn off **Chat commands** and the connection closes.

## Guest pets (`!perch`)

Turn on **Guest pets** and a viewer who types `!perch` gets their own small pet in the Perch for OBS window. It drops
in with their name over its head, stays for about a minute, then waves and pops away.

![Five guest pets in the Perch for OBS window](screenshots/streaming/guests-green.png)

### Turning it on

1. Turn on **Streamer mode** and **Chat commands** (above). Guests only ever appear in the Perch for OBS window, so
   they need both.
2. Den ▸ Streaming ▸ Twitch chat: turn on **Guest pets**.

![Guest pets in the Den's Streaming pane](screenshots/streaming/den-guests.png)

### What viewers get

- **The same pet every time.** The pet and its colour are worked out from the viewer's name, so a regular always
  turns up as the same one. It is one of Perch's built-in pets, not yours.
- **Never green on green.** On the green background a guest never gets a green coat (a green frog, say), because the
  Chroma Key would cut holes in it. On Transparent every colour is used.
- **A party hat for subscribers.** Twitch already marks subscribers in the chat Perch reads, so this needs no login.
- **Their name on a label.** A name with a rude word in it gets a guest with no label.

### Limits

| Limit | Default |
|---|---|
| Guests in the window at once | 5 |
| How long a guest stays | 1 minute |
| How often one viewer can send a guest | Once every 2 minutes, and never two at once |

A request over a limit is dropped without a word: nothing is ever written to your chat. The numbers are constants at
the top of `src/shared/stream/guests.ts`.

### Keeping it friendly

- **From chat:** you and your moderators can type `!perch off` to send every guest away and stop new ones, and
  `!perch on` to let them back. `!perch off` lasts until `!perch on`, until you turn **Guest pets** off and on in
  the Den or change the channel, or until Perch restarts.
- **From the Den:** **Clear guests** sends everyone in the window away now. Their two minutes still count, so the same
  viewers can't pile straight back in.
- **Moderators only** applies to `!perch` too.
- Guests stay away while Perch is paused or in Quiet, and leave when either starts.
- Guests make no sound, never leave the Perch for OBS window, and can't be clicked: they never get between you and
  your own pets.

### What a guest is made of

A guest is the viewer's name, whether they are a subscriber, and nothing else. Both come from the chat line itself,
over the connection described above. Perch doesn't look anyone up, doesn't download avatars, and opens no other
connection. The name is cut to 25 characters, stripped of control and text-direction characters, and shown as plain
text.

## Troubleshooting

- **OBS shows a black or frozen window.**
  - Make sure the Perch for OBS window isn't minimised.
  - On macOS, check OBS has Screen Recording permission.
- **The window isn't in OBS's list.** Click **Show window** in the Den ▸ Streaming, then reopen the source's properties.
- **The pet is missing from the window.** Perch may be paused. Use Resume in the menu bar.
- **Status stays on Reconnecting.**
  - Check your internet connection and the channel name.
  - A firewall must allow `irc-ws.chat.twitch.tv` on port 443.
- **Only one of my pets shows in the window.** That's expected for now. The Perch for OBS window shows your first pet (and any guest pets).
- **Nobody arrives on `!perch`.** Check, in order:
  - Streamer mode, Chat commands and Guest pets are all on, and Status says Connected.
  - Perch isn't paused or in Quiet.
  - A moderator hasn't typed `!perch off` (the Den says so under **Guests on stream**).
  - The window isn't already full, and that viewer hasn't sent a guest in the last two minutes.

## Known limits

- The stream window shows the household's first pet only, plus up to five guest pets.
- Guest pets stand where they land. They don't walk, talk or react to your pet.
- Effects that fly across your whole desktop (confetti, fireworks) are cut off at the window's edges.
- Treats and balls land roughly where they would on your desktop.
