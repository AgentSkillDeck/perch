# Perch brand

All artwork here is original and made for Perch, an AgentSkillDeck project that sits next to Keepwatch.

The mark is a round, eared pet perched on a ledge, with its tail hanging off the end. The ears could belong to a cat or a baby dragon. The silhouette is drawn on a 64-unit grid using even numbers, so at 32 px every straight edge lands on a whole pixel. The 16 px and 24 px tray sizes have their own hand-snapped masters.

## Files

| File | What it is |
| --- | --- |
| `logo.svg` / `logo-dark.svg` | Mark plus wordmark, for light and dark backgrounds. These are self-contained because GitHub won't load linked files inside an SVG shown as an image. They are built like the Keepwatch logo: 300 px tall, the word set at x=300 on the y=188 baseline, 124/700 with -3 tracking, in the system sans stack. |
| `mark.svg` / `mark-dark.svg` | The colour mark on its own (an ink ledge for light backgrounds, a paper ledge for dark). |
| `mark-mono.svg` | A one-colour silhouette with real eye holes. Use it for stamps, favicons and template-style uses. |
| `icon.svg` | The app icon source (1024 canvas, macOS grid: an 824 tile at offset 100 with rx 186, the same as Keepwatch). |
| `icon-1024.png` | `icon.svg` rendered for macOS, with the tile drop shadow. |
| `icon.icns` | macOS icon set covering 16 to 1024 px. The 16 and 32 px slots use the flat small-size art. |
| `icon.ico` | Windows app icon, PNG-encoded, at 16, 24, 32, 48, 64 and 256 px. |
| `linux/NxN.png` | Linux app icons at 16, 32, 48, 64, 128, 256 and 512 px. |
| `tray/trayTemplate.png`, `tray/trayTemplate@2x.png` | macOS menu-bar template images at 16 and 32 px, pure black (#000000) plus alpha. |
| `tray/tray-linux.png` | Linux tray icon, 24 px white (for the usual dark panels). |
| `tray/tray-linux-22.png`, `tray/tray-linux-24.png` | Linux tray icons, white, at 22 and 24 px. |
| `tray/tray-linux-dark.png`, `tray/tray-linux-dark-22.png`, `tray/tray-linux-dark-24.png` | Linux tray icons, dark (#1A1D24), for light panels. |
| `tray/tray-win.ico` | Windows notification-area icon, white, for the dark taskbar that is the Windows 11 default. Sizes 16, 20, 24, 32 and 48 cover 100% to 200% DPI. |
| `tray/tray-win-dark.ico` | The same icon in dark, for the light taskbar. |
| `og-image.png` | 1200x630 social card with the icon, the lockup, the tagline and the pet line-up. |
| `source/directions.png` | The three directions explored, at 16, 24, 32 and 128 px: A, the pet on a ledge (chosen); B, a P monogram whose bowl is the head; C, a pet peeking over a window. |
| `source/` | `build.js` (the generator), the 16 and 24 px tray masters, and the small-size flat icon art. |

### Small sizes

The detailed shaded icon is used from 64 px up. The 16 to 48 px app icons use a flat version instead: a full-bleed tile, flat apricot and cream, and the pixel-snapped mark. A shrunken 1024 icon turns to mush below about 48 px.

## Colours

| Name | Hex | Use |
| --- | --- | --- |
| Apricot | `#FF9446` | The pet; the main brand colour |
| Apricot light | `#FFD3A1` | Fur highlight |
| Apricot deep | `#E2672B` | Fur shade, the tail in flat art |
| Blush | `#FF8296` | Cheeks, inner ears |
| Cream | `#FFF1DE` | Ledge (top face), ledge in flat icons |
| Cream deep | `#E9BE8E` | Ledge front face |
| Dusk 1 / 2 / 3 | `#4B3A8F` / `#2A1F61` / `#150F37` | App tile gradient, top-left to bottom-right |
| Spark | `#FFB224` | Glow and sparkles; the shared AgentSkillDeck spark |
| Perch suit | `#BE3455` | Perch's accent on light surfaces (site cards, links; 5.0:1 on `#F3F4F6`). Distinct from the UI suit `#2F3F68`, the audio suit `#C2410C` and Keepwatch teal `#0F766E` |
| Perch suit on dark | `#FF8FA6` | The same accent on dark surfaces |
| Ink | `#0B0F17` | Wordmark and ledge on light; house ink |
| Paper | `#F3F4F6` | Wordmark and ledge on dark; house card |

Wordmark type: `-apple-system, BlinkMacSystemFont, 'SF Pro Display', Inter, 'Segoe UI', Helvetica, Arial, sans-serif`, weight 700, tracking -3 at 124 px. This is the same stack as Keepwatch and the site. The text in the SVG is live, so it renders in the viewer's system sans.

## Usage

- Keep clear space around the mark equal to the ledge's height times two (12 units on the 64 grid).
- Don't recolour the pet, outline it, rotate the ledge or put the colour mark on busy photos. On busy backgrounds use `mark-mono.svg`.
- Minimum sizes: 16 px for the mark (use `source/mark-16.svg` art at that size), 96 px wide for the full logo.
- Use `logo.svg` on light backgrounds and `logo-dark.svg` on dark ones. Don't put the colour mark on the dusk tile; that combination is the app icon.

## Wiring it in (for whoever owns `build/` and `src/`)

These files are not copied anywhere; this folder is only the source. Suggested hookup:

- electron-builder:
  - `mac.icon: assets/brand/icon.icns`
  - `win.icon: assets/brand/icon.ico`
  - `linux.icon: assets/brand/linux` (a directory of `NxN.png`)
  - or copy `icon-1024.png` to `build/icon.png`.
- macOS tray: `nativeImage.createFromPath('.../trayTemplate.png')`. Keep the `@2x` file next to it and keep the `Template` suffix; Electron then marks it as a template, so it follows the light or dark menu bar.
- Windows tray: `tray-win.ico`. Switch to `tray-win-dark.ico` when `nativeTheme.shouldUseDarkColors` is false (light taskbar). Note that this flag reflects the app theme, not the taskbar, so it is only a reasonable default.
- Linux tray: `tray-linux.png` (white) by default; offer the dark set for light panels.

## Regenerating

```sh
node assets/brand/source/build.js
```

This needs `sharp` (already a dependency in `node_modules`), `iconutil` (macOS) for `icon.icns`, and Google Chrome for `og-image.png`, so the system fonts render properly. Edit the geometry and the palette at the top of `build.js`, not the outputs.
