# Brand assets

The Unqueue logo is a clearing queue that resolves into an exit. Three bars enter
from the left, the U-shaped bowl holds the wait, and one arrow leaves up and to the
right. It is drawn in the same security-print language as the UI: hard ink ground,
acid-lime signal, no gradients, no soft shadows.

<img src="../web/public/logo-mark.svg" alt="Unqueue mark" width="128" height="128">

## Files

| File | Use |
|---|---|
| [`web/public/logo-mark.svg`](../web/public/logo-mark.svg) | Square mark, 512 × 512 viewBox; favicon, app icon, social avatar, small placements |
| [`web/public/logo.svg`](../web/public/logo.svg) | Horizontal lockup for paper and other light backgrounds |
| [`web/public/logo-dark.svg`](../web/public/logo-dark.svg) | Horizontal lockup for forest and other dark backgrounds |
| [`web/public/favicon.svg`](../web/public/favicon.svg) | Browser favicon; same mark with a 64 px intrinsic size |

The light and dark lockups in the table are transparent SVG; place each on its
matching background. All four files are hand-authored with no embedded fonts, external
images or network requests. The mark is self-contained; the lockups use the local
brand stack (Big Shoulders Display, then Arial Narrow/Arial) and remain legible when
that font is not installed.

## Palette

| Token | Hex | Use |
|---|---|---|
| Ink | `#121713` | Mark ground, primary text, hard rules |
| Lime | `#c8f135` | U, queue bars, exit arrow, signal accent |
| Paper | `#f2ede1` | Light lockup background |
| Forest | `#0b1f18` | Dark lockup background |

The logo does not introduce a new colour. Use the existing CSS variables `--ink`,
`--lime`, `--paper` and `--forest`.

## Usage

- **Header:** `web/public/logo-mark.svg` at 38 px (34 px below 520 px). It replaces
  the former CSS-drawn U and keeps the same optical size.
- **Favicon:** `web/public/favicon.svg`; at 16 px the queue bars become texture and
  the U/arrow remain the recognizable silhouette.
- **Lockups:** use `logo.svg` on paper/light backgrounds and `logo-dark.svg` on
  forest/dark backgrounds. The mark inside the lockups keeps its own ink tile.
- **Clear space:** keep at least half the mark's width clear on every side. The
  lockup assets already include this spacing.
- **Minimum sizes:** square mark 24 px; horizontal lockup 240 px wide. Below those
  sizes use the mark alone.

## Don't

- Don't recolour the U/arrow outside the palette, add gradients, outlines, glows or
  drop shadows.
- Don't stretch, rotate or crop the mark; the U and arrow must stay square to the
  frame.
- Don't place the bare lime shapes on a light background without the ink tile; the
  contrast is part of the mark.
- Don't substitute another typeface in the lockups without checking the wordmark
  width and the tagline tracking.

The mark is used in the site header, favicon, lockups and documentation; the source
of truth is `web/public/logo-mark.svg`.
