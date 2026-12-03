# Streaming with Perch

Perch can put your pet on stream. **Streamer mode** opens a small window called **Perch for OBS** that shows your
pet on chroma green, or on a transparent background. Add that window to OBS or Streamlabs as a Window Capture. If
you like, viewers can also give the pet a treat from **Twitch chat**.

Both are off by default. Find them in the Den ▸ **Streaming**.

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
2. Turn on **Chat commands**. If kid-safe mode is on (it is by default), Perch asks a grown-up to confirm first.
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
- Only the four commands do anything. Every other chat message is dropped. Chat text never reaches the pet's lines, a speech bubble or the AI brain.
- Nothing about you or your pet is sent to Twitch.

Turn off **Chat commands** and the connection closes.

## Troubleshooting

- **OBS shows a black or frozen window.**
  - Make sure the Perch for OBS window isn't minimised.
  - On macOS, check OBS has Screen Recording permission.
- **The window isn't in OBS's list.** Click **Show window** in the Den ▸ Streaming, then reopen the source's properties.
- **The pet is missing from the window.** Perch may be paused. Use Resume in the menu bar.
- **Status stays on Reconnecting.**
  - Check your internet connection and the channel name.
  - A firewall must allow `irc-ws.chat.twitch.tv` on port 443.
- **Only one pet shows in the window.** That's expected for now. The Perch for OBS window shows your first pet.

## Known limits

- The stream window shows the household's first pet only.
- Effects that fly across your whole desktop (confetti, fireworks) are cut off at the window's edges.
- Treats and balls land roughly where they would on your desktop.
