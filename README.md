# Palette Social

A simpler palette generator. Press space for a new palette, lock the colors you like, and share the link.

## Pages

- `/` is the home page (`public/index.html`, `home.css`, `home.js`): a live palette you can shuffle with space, and three ways in: generate, from a photo, gradients.
- `/generate` is the generator (`public/generate.html`, `app.js`).
- `/search?hex=ff9592,95d7fe` finds published palettes by color: up to 3 hex colors, closest first in OKLab, the matching swatch marked (`public/search.html`, `search-page.js`, `search.css`). Until the D1 database is live it searches a built-in sample set and says so.
- `/ff9592-feba7e-f9e77b` opens the generator with those colors.
- `/gradient` is the gradient maker (in progress).

## What the generator does

- **Space** generates new colors for every unlocked swatch (a **Generate** button stands in on phones).
- **Lock** keeps a swatch; locked colors also set the base hue, so new colors fit around them.
- **The palette is the URL**: `/ff9592-feba7e-f9e77b` opens that palette. Links from anywhere work, no account needed.
- 2 to 10 colors (5 to start): hover between swatches to add one, or remove one with ×.
- Click a hex to copy it; the pencil opens a color picker.
- **Z** undo, **Shift+Z** redo, **C** copy all hex codes.
- **Save image** makes a 1080×1350 share card (the phone share sheet on touch devices, a PNG download elsewhere).
- **Gradient** opens the palette in the gradient and ombre maker.

## Gradient and ombre maker (`/gradient`)

- Linear, radial and conic gradients from any palette: `/gradient?c=ff9592-f9e77b-bcb2ff`. Every setting is in the URL, so links share the exact gradient.
- **Blend**: Smooth (OKLab, no muddy middle), Vivid (OKLCH, keeps saturation) or Classic (sRGB, what plain CSS does).
- **Ombre**: pick 2 to 10 shades. Show them as flat bands, copy each hex, or open them in the generator as a palette.
- Drag stops along the bar, click the bar to add one, drag a stop off the bar (or press Delete) to remove it. Drag on the preview to move a radial or conic center.
- **Grain** adds film grain. **Copy CSS** gives a background that renders the same in every current browser (OKLab and OKLCH blends are written out as extra stops). **Save image** renders a Desktop, Phone or Square PNG with a faint dither so it doesn't band.
- Space for new colors, R to reverse.

## How it is built

Plain HTML, CSS and ES modules in `public/`, with no build step.

- `public/color.js`: OKLCH color math, gamut mapping, URL parsing and the generator. No DOM, so it is tested in Node.
- `public/app.js`: the generator page (state, undo, keyboard, URL).
- `public/home.js`: the home page. Its photo card uses `extract.js` when it is there and opens the generator otherwise.
- `src/worker.js`: runs only when no file matches, and serves the generator for palette paths (404 otherwise).
- `public/share.js`: the share card, adapted from the birth-chart card on mattcrump.com (`assets/birth-chart.js`).
- `public/gradient.js`: gradient and ombre math (mixing, stops, CSS, URL settings). No DOM, tested in Node.
- `public/gradient.html`, `gradient-app.js`, `gradient.css`: the maker page.
- `public/palette-search.js`: search by color: OKLab distance, the grid cells used to narrow rows, ranking. No DOM, shared by the page and the Worker, tested in Node.
- `src/search.js`: `GET /api/search?hex=…&cursor=…` on D1. It reads only `palette_colors` rows in grid cells near the first color, then ranks candidates on every color (ties within 0.01 by hearts). `paletteColorStatements()` indexes a palette; call it wherever a `palettes` row is created.
- `migrations/0100_palette_colors.sql`: one row per palette color (OKLab plus grid cell). Numbered 0100 so it sorts after the core migrations.
- `public/styles.css`: tokens from the mattcrump.com theme (`styles/theme.css`): ink, muted, line and the candy fills. The default palette is five of the candy flavors.

## Run and deploy

```sh
npm install
npm test          # color math and generator tests (Node 20+)
npm run dev       # wrangler dev at http://localhost:8787
npm run deploy    # Cloudflare Workers static assets
```

`wrangler.jsonc` serves `public/` first; a request with no matching file goes to `src/worker.js`, which serves `generate.html` for palette paths. Static files like `gradient.html` are served at `/gradient` without the Worker.
