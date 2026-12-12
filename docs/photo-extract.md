# Palette from a photo

A dependency-free ES module that turns a photo into a palette, entirely in the browser.

- **`extractPalette(pixels, { count, mode })`**: N colors, biggest share first. `mode: "accents"` (default) keeps adding the color most unlike those already picked, so small details like a black beak make it in; `mode: "dominant"` picks by coverage. K-means++ in OKLab on a 240px copy (about 30–120 ms), seeded so the same photo always gives the same palette. Near-duplicate shades are merged so one sky doesn't take three slots.
- **`classify(pixels)` / `proposeTags(shares)`**: color-family tags (pink, red, orange, yellow, green, blue, purple, black, white, rainbow), a port of `scripts/colors/classify.py` from mattcrump.com-2. Same thresholds, float32 math, and checked to give the same label as the Python for all 16.7M RGB colors.
- **`extractFromImage(fileOrImgOrUrl)`**: both in one call, for the UI.

## Try it

```sh
npm run dev        # wrangler, serves public/
open http://localhost:8787/photo.html
node --test test/*.test.js   # no install needed
```

## Layout

- `public/extract.js`: the module
- `public/photo.html`: drop, paste or pick a photo; slider for 3–8 colors; accents or most-coverage toggle; click a swatch to copy its hex
- `test/`: unit tests plus a parity fixture generated from classify.py (`test/parity.py`, `test/exhaustive-labels.py`)
