# The pet gallery

Den › Gallery lists pets made by the Perch community. The list is one JSON file in a public GitHub repo:

- Repo: https://github.com/AgentSkillDeck/perch-gallery
- Index: https://raw.githubusercontent.com/AgentSkillDeck/perch-gallery/main/index.json

How Perch uses it:

- **Opt-in.** Nothing is fetched at startup. Perch downloads the index only when someone clicks **Browse pets**, and a pet only when someone clicks **Install**. There are no accounts, no telemetry and no tracking.
- **Kid-safe mode.** While it is on, only entries with `"kidSafe": true` are listed, and a hidden pet can't be installed by id either. The Den shows how many are hidden. Browsing and installing don't ask for a grown-up; turning kid-safe mode off still does.
- **Checked before install.** Perch downloads the zip, then checks it is exactly `size` bytes and matches `sha256`. Only then does it go through the normal **Import pet…** validator (docs/PET_FORMAT.md). The zip's `pet.json` `id` must match the entry's `id`.
- **Data only.** Perch copies only `.json`, `.png`, `.webp`, `.jpg`, `.glb`, `.gltf` and `.bin` files from a pack. Nothing in a pack or in the index is ever run.
- **Hosts.** Every request, redirects included, must go to `raw.githubusercontent.com`, `github.com`, `objects.githubusercontent.com` or `release-assets.githubusercontent.com` over https. Anything else is blocked.
- If the index is missing (HTTP 404), the Den says "Gallery coming soon".

## Share your pet

1. **Make a pack** that imports cleanly with **Import pet…** in the Den (docs/PET_FORMAT.md). Give it an `id` nobody has used yet, and put your name in `author`.
2. **Zip it.** Put `pet.json` and its files at the top of the zip, or inside a single folder. Keep it small: the gallery limit is 32 MB, and most 2D pets are well under 1 MB.
3. **Make a preview.** A PNG, GIF, WebP or JPEG, at most 2 MB. Square works best (256×256 is plenty).
4. **Fork the gallery repo** and add:

   ```
   packs/<id>/<id>.zip
   packs/<id>/preview.png        (or .gif / .webp / .jpg)
   ```

5. **Add an entry** to `index.json` (schema below). Get the checksum and size:

   ```sh
   shasum -a 256 packs/<id>/<id>.zip     # macOS / Linux  (Windows: certutil -hashfile <file> SHA256)
   wc -c < packs/<id>/<id>.zip           # size in bytes
   ```

6. **Open a pull request.** Say where the art came from and that you have the right to share it under the licence you chose.

A maintainer checks every pull request by hand. They import the pack, look at every frame, confirm the licence, and decide whether it is `kidSafe`. Pets are credited to their makers in the Den.

### What is accepted

- Original art, or art under a licence that allows sharing (CC0, CC-BY, CC-BY-SA and the like). Name the licence in `licence`.
- No characters you don't own or have permission for. No adult, hateful or scary-for-kids content in packs marked `kidSafe`.
- Packs are data only. A zip that holds anything else (scripts, executables) is rejected, even though Perch would ignore those files.
- **Takedowns.** If a pet uses your work without permission, open an issue on the gallery repo. It will be removed.

## Index schema (format 1)

```json
{
  "format": 1,
  "packs": [
    {
      "id": "pixel-fox",
      "name": "Pixel Fox",
      "author": "Your Name",
      "authorUrl": "https://github.com/your-name",
      "licence": "CC-BY-4.0",
      "description": "A small orange fox who naps a lot.",
      "type": "sprite",
      "kidSafe": true,
      "preview": "https://raw.githubusercontent.com/AgentSkillDeck/perch-gallery/main/packs/pixel-fox/preview.png",
      "download": "https://raw.githubusercontent.com/AgentSkillDeck/perch-gallery/main/packs/pixel-fox/pixel-fox.zip",
      "sha256": "3f0c…64 hex characters…",
      "size": 48213
    }
  ]
}
```

| Key | Required | Rule |
|---|---|---|
| `format` | yes | `1`. An index with a different number makes the Den ask the user to update Perch. |
| `packs` | yes | Array. Only the first 500 entries are read. The whole file must be under 1 MB. |
| `id` | yes | The pack's `pet.json` id: lowercase letters, digits, `-`, `_`, 1–64 characters. It must not be a built-in pet's id. The downloaded pack must have this same id. |
| `name` | yes | Shown on the card (max 64 characters). |
| `author` | yes | Who made it (max 64 characters). |
| `authorUrl` | no | An `https://github.com/…` link, opened in the browser when someone clicks the author. |
| `licence` | yes | SPDX id or short name, e.g. `CC0-1.0`, `CC-BY-4.0`. `license` is accepted too. |
| `description` | no | One line (max 200 characters). |
| `type` | no | `sprite` (default) or `gltf`. |
| `kidSafe` | no | `true` lists the pet in kid-safe mode. Missing means `false`. Only maintainers set it. |
| `preview` | yes | https URL on an allowed host. It must be a real PNG, GIF, WebP or JPEG (checked by its first bytes), max 2 MB. |
| `download` | yes | https URL of a `.zip` on an allowed host. |
| `sha256` | yes | 64 hex characters: the SHA-256 of the zip. |
| `size` | yes | The zip's exact size in bytes, at most 32 MB. |

A bad entry is skipped, not the whole list. Perch logs why each one was skipped. Unknown keys are ignored, so new optional fields can be added later without a new `format`.

The parser and its tests are `src/shared/pet-gallery.ts` and `tests/pet-gallery.test.ts`. The tests also parse the draft repo's `design/gallery-repo/index.json`.

## Testing against a local index (developers)

In a dev build (`npm run dev`), `PERCH_GALLERY_INDEX=http://127.0.0.1:<port>/index.json` points the Den at a local server. Loopback http is allowed only in an unpackaged build. A packaged Perch always uses the URL above.

## Shimeji import

Shimeji-ee characters aren't gallery packs, but they come in through the same door. Use Den › Pet › **Import Shimeji…** and pick a character's folder or `.zip`, the one with `shime1.png` … `shime46.png` (and optionally `conf/actions.xml`). Perch turns it into a normal 2D pack:

| Perch | Shimeji action | Standard frames |
|---|---|---|
| idle | Stand | 1 |
| walk | Walk | 1, 2, 1, 3 |
| run | Run / Dash | 1, 2, 1, 3 (faster) |
| sit | Sit | 11 |
| sleep | Sprawl | 21 |
| drag | Pinched | 5, 6, 5, 7 |
| fall | Falling | 4 |
| happy | Jumping | 22, 1 |

If the set has an `actions.xml`, its poses for those actions win. Perch reads only the `Image` and `Duration` of each pose, and never evaluates Shimeji conditions or scripts. Frames are mirrored to face right and placed bottom-centre in their cells. Only import art you are allowed to use.
