# Palette Social

A simpler palette generator. Press space for a new palette, lock the colors you like, and share the link.

## Pages

- `/` is the home page (`public/index.html`, `home.css`, `home.js`): a live palette you can shuffle with space, and three ways in: generate, from a photo, gradients.
- `/generate` is the generator (`public/generate.html`, `app.js`).
- `/ff9592-feba7e-f9e77b` opens the generator with those colors.
- `/gradient` is the gradient maker.
- `/explore` lists published palettes: New, Top (most hearts) and Trending, filtered by color family.
- `/p/ff9592-feba7e-f9e77b` is that palette's page: heart, bookmark, publish with a title, report, and a "Shop prints in these colors" link.
- `/library` is your bookmarks, hearts and published palettes, plus sign out and delete account.
- `/u/<handle>` lists the palettes someone published.

## Hearts, bookmarks and accounts

Follows the design doc "Palette site: accounts, saves and likes on Workers + D1".

- **Heart** is a public like and adds 1 to the palette's count. It needs an account; a guest's tap opens sign-in and the heart is applied right after.
- **Bookmark** is a private save. Guests keep up to 250 on the device (`localStorage` key `palettes.saves.v1`); signing in imports them into the account and clears the local copy.
- **Sign-in** has no passwords: a 6-digit code by email (10 minutes, 5 tries, 5 emails per address per hour), or Google when `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` are set. Either way the Worker sets one `__Host-session` cookie (90 days, renewed on use).
- **Publishing** needs a public name (`[a-z0-9_]{3,24}`). The first publisher of a color combination gets the credit; titles are up to 60 characters.
- **Moderation**: 3 reports from different accounts hide a palette. Caps: 1,000 bookmarks and 500 published palettes per account.
- **Trending** is rewritten every 15 minutes by a Cron Trigger: hearts from the last 7 days, each worth `0.5^(age_hours / 48)`.
- Color filters use the store's 9 families (`familyOf()` in `extract.js`, a port of `classify.py`), stored as a bitmask in `palettes.hues`. The shop link filters by the palette's strongest family, since the store reads two tags as "either".

The API lives in `src/api.js` (routes), `src/auth.js` (codes, sessions, Google), `src/db.js` (palette rows and checks), `src/trending.js` and `src/http.js`. The schema is `migrations/0001_init.sql`. Pages share `public/social.js` (API wrapper, sign-in dialog, heart and bookmark buttons, cards) and `public/social.css`.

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
- `src/worker.js`: runs only when no file matches: `/api/*`, palette pages (`/p/...`), profiles (`/u/...`) and the generator for palette paths (404 otherwise). It also runs the trending cron.
- `public/share.js`: the share card, adapted from the birth-chart card on mattcrump.com (`assets/birth-chart.js`).
- `public/gradient.js`: gradient and ombre math (mixing, stops, CSS, URL settings). No DOM, tested in Node.
- `public/gradient.html`, `gradient-app.js`, `gradient.css`: the maker page.
- `public/styles.css`: tokens from the mattcrump.com theme (`styles/theme.css`): ink, muted, line and the candy fills. The default palette is five of the candy flavors.

## Run and deploy

```sh
npm install
npm test          # color math, generator and API tests (Node 22.5+, for node:sqlite)
cp .dev.vars.example .dev.vars
npm run db:local  # create the local D1 database from migrations/
npm run dev       # wrangler dev at http://localhost:8787
```

Locally there is no email: with `SHOW_CODES=1` in `.dev.vars`, the sign-in dialog fills the code in for you (only on localhost, and only when no email binding is set). Run the trending job by hand with
`curl -X POST "http://localhost:8787/cdn-cgi/local/explorer/api/local/scheduled?worker=color-palettes" -H 'content-type: application/json' -d '{"cron":"*/15 * * * *"}'`.

Going live needs, in order: the domain; `npx wrangler d1 create color-palettes` and its id in `wrangler.jsonc`; `npm run db:remote`; a verified sending domain for Cloudflare Email Service, then the `send_email` binding and `EMAIL_FROM` in `wrangler.jsonc` (Workers Paid); a Turnstile widget (`TURNSTILE_SITE_KEY` var, `TURNSTILE_SECRET` secret); `AUTH_SECRET` as a secret; and, for Google, an OAuth client whose redirect URI is `https://<domain>/api/auth/google/callback`. Then `npm run deploy`.

`wrangler.jsonc` serves `public/` first; a request with no matching file goes to `src/worker.js`. Static files like `gradient.html` are served at `/gradient` without the Worker.
