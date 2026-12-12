# Icons — the Kept mark

Two stacked browser tabs, the amber dot held in the front one: a tab let go is kept,
not lost. The back tab is faint and only its top and right edge show.

- `kept-mark.svg` — the regular mark (48px and up, store icon).
- `kept-mark-small.svg` — heavier strokes and a larger dot so the back tab survives at
  16px; used for `icon16.png` and the new-tab favicon link.

`icon16.png` / `icon48.png` / `icon128.png` (toolbar action + extension + notification)
are rendered from them, amber on transparent. The masthead + popup render the same mark
as inline themed SVG (`currentColor` → amber in light/dark, lavender in star). The live
new-tab favicon is painted from the same geometry by `lib/markscene.js`.

To regenerate the PNGs after editing an SVG:

```sh
cd extension/icons
rsvg-convert -w 16 -h 16 kept-mark-small.svg -o icon16.png
rsvg-convert -w 48 -h 48 kept-mark.svg -o icon48.png
rsvg-convert -w 128 -h 128 kept-mark.svg -o icon128.png
# store icon: 96px artwork centred on a 128px transparent canvas
rsvg-convert -w 96 -h 96 kept-mark.svg -o /tmp/m96.png
magick /tmp/m96.png -background none -gravity center -extent 128x128 ../../docs/store/assets/store-icon-128.png
```
