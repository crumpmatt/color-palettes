# Palette Social

A simpler palette generator. Press space for a new palette, lock the colors you like, and share the link.

## Pages

- `/` is the home page (`public/index.html`, `home.css`, `home.js`): a live palette you can shuffle with space, and three ways in: generate, from a photo, gradients.
- `/generate` is the generator (`public/generate.html`, `app.js`).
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

## How it is built

Plain HTML, CSS and ES modules in `public/`, with no build step.

- `public/color.js`: OKLCH color math, gamut mapping, URL parsing and the generator. No DOM, so it is tested in Node.
- `public/app.js`: the generator page (state, undo, keyboard, URL).
- `public/home.js`: the home page. Its photo card uses `extract.js` when it is there and opens the generator otherwise.
- `src/worker.js`: runs only when no file matches, and serves the generator for palette paths (404 otherwise).
- `public/share.js`: the share card, adapted from the birth-chart card on mattcrump.com (`assets/birth-chart.js`).
- `public/styles.css`: tokens from the mattcrump.com theme (`styles/theme.css`): ink, muted, line and the candy fills. The default palette is five of the candy flavors.

## Run and deploy

```sh
npm install
npm test          # color math and generator tests (Node 20+)
npm run dev       # wrangler dev at http://localhost:8787
npm run deploy    # Cloudflare Workers static assets
```

`wrangler.jsonc` serves `public/` first; a request with no matching file goes to `src/worker.js`, which serves `generate.html` for palette paths. Static files like `gradient.html` are served at `/gradient` without the Worker.
