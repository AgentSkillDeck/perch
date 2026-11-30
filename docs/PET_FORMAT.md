# Pet pack format (format 1)

A pet is a folder with two files:

```
my-pet/
  pet.json
  sheet.png        (or sheet.webp; transparent background)
```

Zip the folder and it still works (`Import pet…` accepts a folder or a `.zip`; the zip may have a single top-level folder).

## pet.json

```json
{
  "format": 1,
  "id": "pixel-cat",
  "name": "Pixel Cat",
  "author": "you",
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

| Key | Required | Meaning |
|---|---|---|
| `format` | yes | Always `1`. |
| `id` | yes | Lowercase letters, digits, `-`, `_` (1–64 chars). Must not collide with a built-in pet (`cat`, `slime`, `duck`). This is also the folder name Perch uses. |
| `name` | yes | Shown in the menu. |
| `author` | no | Shown in Settings. |
| `sheet` | yes | File name of the sprite sheet, in the same folder. `.png` or `.webp`. No paths. |
| `frameWidth`, `frameHeight` | yes | Size of one cell in pixels (8–1024). |
| `scale` | no | Display multiplier, default `1`. A 32 px pet with `scale: 2` is drawn 64 px tall at the Normal size setting. |
| `animations` | yes | One entry per animation. `idle` and `walk` are required. |
| `animations.*.row` | yes | Which row of the sheet (0 = top). |
| `animations.*.frames` | yes | How many cells of that row to play, left to right. |
| `animations.*.fps` | yes | Playback speed (0.5–60). |
| `animations.*.loop` | no | Default `true`. |
| `quips` | no | What the speech-bubble trick can say. Users can override these in Settings. |

Rules:

- **The sheet is a grid.** Row `r`, column `c` is the rectangle at `x = c × frameWidth`, `y = r × frameHeight`. A row can use fewer columns than the sheet has; unused cells stay transparent.
- **Draw the pet facing right.** Perch mirrors it when walking left.
- **Feet at the bottom.** The pet's feet point is the bottom-centre of the cell, so leave as little empty space below the feet as you can (1–2 px). Empty space above is fine.
- **Missing animations fall back:** `run` → `walk` → `idle`; everything else → `idle`. The names Perch uses are `idle`, `walk`, `run`, `sit`, `sleep`, `drag`, `fall`, `happy`. Extra names are allowed and ignored.
- **Hit-testing is per pixel**: transparent pixels are click-through, so a sheet with a lot of padding is fine.
- Limits: sheet ≤ 16 MB; only `.json`, `.png`, `.webp` files are copied on import.

On import Perch validates `pet.json`, checks that every row and frame count fits on the sheet (for PNG; WebP dimensions are not checked), and copies the pack into the user pets folder (`Open pets folder` in the menu). Errors are shown in a dialog with the exact key that is wrong.

## Make your own pet in five minutes

1. Copy `examples/my-first-pet/` somewhere. It is the smallest valid pack: 32×32 cells, two rows.
2. Open `sheet.png` in any pixel editor (Aseprite, Piskel, Pixelorama, even Preview/Paint). The grid is 4 columns × 2 rows: row 0 is `idle` (2 frames), row 1 is `walk` (4 frames).
3. Draw over the ghost. Keep the background transparent, face right, feet near the bottom.
4. Edit `pet.json`: change `id` (unique, lowercase) and `name`, add a few `quips`.
5. In Perch: **Import pet…**, pick the folder. It becomes the selected pet straight away.

Want a `sleep` or `happy` row? Add a row to the sheet, add the entry under `animations`, re-import (importing again with the same `id` replaces the old one).

Built-in pets are produced by `scripts/gen-pets.ts` (`npm run gen:pets`). It writes exactly this format and is a decent reference for the row layout.
