# Pet pack format (format 1)

A pet is a folder with a `pet.json` and either a 3D model or a sprite sheet. Zip the folder and it still works (`Import pet…` accepts a folder or a `.zip`; the zip may have a single top-level folder).

There are three `type`s:

| `type` | What you provide | Notes |
|---|---|---|
| `gltf` | `pet.json` + a `.glb`/`.gltf` (+ `.bin`/textures) | The main format for custom pets. Rigged + animated models, played with an AnimationMixer, crossfaded between states. |
| `sprite` | `pet.json` + one PNG/WebP sheet | The original 2D format. Still supported, drawn on a flat canvas. |
| `procedural` | `pet.json` only | Built-in Three.js rigs (`cat`, `slime`, `dog`, `dragon`, `duck`, `penguin`, `frog`). Useful to make a variant with your own name and quips. |

## 3D pet (`type: "gltf"`)

```
my-pet/
  pet.json
  pet.glb            (or pet.gltf + pet.bin + textures)
```

```json
{
  "format": 1,
  "id": "robo-cat",
  "name": "Robo Cat",
  "author": "you",
  "type": "gltf",
  "model": "pet.glb",
  "scale": 1,
  "width": 110,
  "height": 110,
  "rotation": { "x": 0, "y": 0, "z": 0 },
  "offset":   { "x": 0, "y": 0, "z": 0 },
  "clips": {
    "idle":  "Idle",
    "walk":  "Walk",
    "run":   "Run",
    "sit":   "Sit",
    "sleep": "Sleep",
    "drag":  "Hang",
    "fall":  "Fall",
    "happy": "Jump"
  },
  "quips": ["beep", "I have real bones"]
}
```

| Key | Required | Meaning |
|---|---|---|
| `format` | yes | Always `1`. |
| `id` | yes | Lowercase letters, digits, `-`, `_` (1–64 chars). Must not collide with a built-in pet. |
| `name` | yes | Shown in the menu. |
| `type` | yes | `gltf`. |
| `model` | yes | File name of the model in the same folder, `.glb` or `.gltf`. No paths. |
| `clips` | yes | Perch state → animation clip name inside the file. `idle` and `walk` are required. Fallbacks: `run` → `walk`; `dizzy`, `faint`, `squish`, `breathe` → `happy`; everything else → `idle`. |
| `width`, `height` | no | On-screen box in DIP at the Normal size setting (default 96×96). The model is scaled to about 62% of the box height so hops and flips have headroom. |
| `scale` | no | Multiplier on the box (default 1). |
| `rotation` | no | Degrees applied to the model so it faces +Z (towards the camera) at rest. Perch turns it ±45° towards the walking direction. |
| `offset` | no | Model-space nudge (units: model height = 1). |
| `quips` | no | Lines for the speech bubble. |
| `voice` | no | One of Perch's built-in sounds, played on a tap, a double tap, a throw and a squish release: `jingle`, `chime`, `boing`, `pop`, `squeak`, `quack`, `woof`, `croak`, `snuffle`, `purr`, `thump`. Packs can't carry audio files; this picks a sound Perch already has. Also works for sprite packs. |

Perch normalises the model: it is centred on x/z, its lowest point is put on the floor, and it is scaled to 1 unit tall. States that have no clip simply play the fallback; the squish, flip, spin and faint motions are applied to the whole model, so even a model with only `Idle` and `Walk` gets the full set of interactions.

### Extras inside the model

A few names inside the `.glb` mean something to Perch. They are optional, live in the model itself (so they survive import as they are), and an older Perch simply ignores them.

| Name | What it is | What Perch does |
|---|---|---|
| `perch_hat` | An empty node (Blender: an Empty) on top of the head | Wardrobe hats sit here and follow the head. Size: 1 is the size a hat is on Mochi the cat; scale the node to fit your pet's head (Comet the reindeer uses 0.62). |
| `perch_face`, `perch_neck` | Empty nodes between the eyes and at the collar | Glasses and neck items, the same way. Leave one out and those items don't show. |
| a material named `glow…` (`glow`, `glow_nose`, `glow-lamp`) | Give it an emissive colour | At night (19:00 to 06:59) or in dark mode the glow is 2.4 times brighter, with a soft halo around the mesh. Keep the emissive gentle in the model; that is how it looks by day. |

A pet without a `perch_hat` node stays bare: there is no safe place to guess for a hat on a model Perch did not make.

### Where to get free rigged models

- **Quaternius** (quaternius.com): CC0 low-poly animal and character packs, already animated, exported as glTF. The easiest source.
- **Kenney** (kenney.nl): CC0 character kits; some need animating in Blender.
- **Sketchfab**: filter by "Downloadable", "Animated", licence CC-BY or CC0; download as glTF. Check the licence and credit the author in `author`.
- **Mixamo** (mixamo.com, free with an Adobe account): upload any humanoid mesh, auto-rig, pick animations such as Idle, Walking, Running, Sitting, Sleeping, Jumping. Export as FBX, then convert in Blender (below).
- **Poly Pizza** (poly.pizza): CC-BY low-poly models; some animated.

Keep models small: under 10 MB and under ~20k triangles keeps the overlay cheap. Perch rejects files over 16 MB.

### Exporting from Blender

1. Import your model (File › Import › FBX/glTF). For Mixamo clips, import the character FBX first, then each animation FBX "with skin"; in the Dope Sheet › Action Editor rename the actions to short names (`Idle`, `Walk`, …) and push each one down as an NLA strip (the "Push Down" button) so they all export.
2. Select the armature and mesh. File › Export › glTF 2.0: format **glTF Binary (.glb)**, Include › **Selected Objects**, Animation › **Animation Mode: Actions** (or NLA Tracks), tick **Apply Transforms**, untick Lighting/Cameras.
3. Face the model towards +Z in Blender (front view, numpad 1, looking at its face). If it comes out facing the wrong way, set `"rotation": { "x": 0, "y": 180, "z": 0 }` in `pet.json` instead of re-exporting.
4. Put the `.glb` next to `pet.json`, copy the exact action names into `clips`, and **Import pet…**.

To see the clip names in a file you did not make, drop it on https://gltf-viewer.donmccurdy.com and open the Animation panel.

## 2D pet (`type: "sprite"`)

```
my-pet/
  pet.json
  sheet.png        (or sheet.webp; transparent background)
```

```json
{
  "format": 1,
  "id": "pixel-cat",
  "name": "Pixel Cat",
  "author": "you",
  "type": "sprite",
  "sheet": "sheet.png",
  "frameWidth": 64,
  "frameHeight": 64,
  "scale": 1,
  "animations": {
    "idle":  { "row": 0, "frames": 4, "fps": 6 },
    "walk":  { "row": 1, "frames": 6, "fps": 10 },
    "run":   { "row": 2, "frames": 6, "fps": 16 },
    "sit":   { "row": 3, "frames": 2, "fps": 3 },
    "sleep": { "row": 4, "frames": 2, "fps": 2 },
    "drag":  { "row": 5, "frames": 2, "fps": 8 },
    "fall":  { "row": 6, "frames": 2, "fps": 8 },
    "happy": { "row": 7, "frames": 4, "fps": 10 }
  },
  "quips": ["meow", "feed me"]
}
```

- `type` may be omitted for sprite packs (it is the default).
- **The sheet is a grid.** Row `r`, column `c` is the rectangle at `x = c × frameWidth`, `y = r × frameHeight`. A row can use fewer columns than the sheet has; unused cells stay transparent.
- **Draw the pet facing right.** Perch mirrors it when walking left. **Feet at the bottom** of the cell.
- `idle` and `walk` are required; missing animations fall back (`run` → `walk` → `idle`, everything else → `idle`).
- Hit-testing is per pixel: transparent pixels are click-through.
- On import, Perch checks that every row and frame count fits on the sheet (PNG only; WebP dimensions are not checked).

## Procedural pet (`type: "procedural"`)

```json
{ "format": 1, "id": "my-dragon", "name": "Sparky", "type": "procedural", "model": "dragon", "width": 120, "height": 120, "quips": ["rawr"] }
```

`model` must be one of the built-in rigs. Colours come from the tray's Pet › Colour menu.

## Shimeji-ee characters

**Import Shimeji…** (Den › Pet) converts a Shimeji-ee folder or `.zip` (`shime1.png` … `shime46.png`, optional `conf/actions.xml`) into a sprite pack like the one above. The frame mapping is in docs/GALLERY_INDEX.md.

## Sharing a pet

Den › Gallery lists community pets from a public GitHub repo. To submit yours, follow docs/GALLERY_INDEX.md.

## Limits and safety

- Only `.json`, `.png`, `.webp`, `.jpg`, `.glb`, `.gltf`, `.bin` files are copied on import; every file is capped at 16 MB.
- Files are served to the overlay through a private `perch-pet://` scheme; paths are resolved inside the pack folder only.
- Errors are shown in a dialog with the exact key that is wrong.

## Make your own 2D pet in five minutes

1. Copy `examples/my-first-pet/` somewhere. It is the smallest valid pack: 32×32 cells, two rows.
2. Open `sheet.png` in any pixel editor (Aseprite, Piskel, Pixelorama, even Preview/Paint). The grid is 4 columns × 2 rows: row 0 is `idle` (2 frames), row 1 is `walk` (4 frames).
3. Draw over the ghost. Keep the background transparent, face right, feet near the bottom.
4. Edit `pet.json`: change `id` and `name`, add a few `quips`.
5. In Perch: **Import pet…**, pick the folder. Importing again with the same `id` replaces the old one.

`examples/gltf-pet/` is the matching starter for a 3D pack (bring your own `.glb`). The built-in 2D pets are produced by `scripts/gen-pets.ts` (`npm run gen:pets`).
