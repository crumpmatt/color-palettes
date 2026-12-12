import { formatPalette, parsePalette } from './color.js';
import { shopUrl } from './families.js';
import {
  api, bookmarkButton, currentUser, errorText, heartButton, mountAccount, onAccount, signIn, swatchStrip, toast,
} from './social.js';

const colors = parsePalette(location.pathname.slice(3));
const key = formatPalette(colors);
const hexList = colors.map(h => `#${h}`).join(' ');

const hero = document.querySelector('[data-hero]');
const title = document.querySelector('[data-title]');
const byline = document.querySelector('[data-byline]');
const actions = document.querySelector('[data-actions]');
const publishForm = document.querySelector('[data-publish]');
const reportButton = document.querySelector('[data-report]');

// Swatches are buttons that copy their hex.
const strip = swatchStrip(key, 'palette-hero');
for (const chip of strip.children) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'chip';
  button.style.cssText = chip.style.cssText;
  button.dataset.hex = chip.dataset.hex;
  button.setAttribute('aria-label', `Copy #${chip.dataset.hex}`);
  button.addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(`#${button.dataset.hex}`); toast(`Copied #${button.dataset.hex}`); } catch {}
  });
  hero.append(button);
}
document.querySelector('meta[name="theme-color"]').content = `#${colors[0]}`;
document.querySelector('[data-open]').href = `/${key}`;
const shop = document.querySelector('[data-shop]');
shop.href = shopUrl(colors);

const heart = heartButton(key);
const bookmark = bookmarkButton(key);
actions.prepend(heart, bookmark);

let palette = { colors: key, title: null, handle: null, likes: 0, publishedAt: null };

function render() {
  const published = palette.publishedAt != null;
  title.textContent = palette.title || hexList;
  document.title = `${palette.title || hexList} · Palette Social`;
  byline.replaceChildren();
  if (published && palette.handle) {
    const link = document.createElement('a');
    link.href = `/u/${palette.handle}`;
    link.textContent = `@${palette.handle}`;
    byline.append('Published by ', link);
  } else if (published) {
    byline.append('Published palette');
  } else {
    byline.append('Not published yet. Anyone with this link can see it.');
  }
  // Only published palettes are for search engines (the Worker also sends X-Robots-Tag).
  if (published) document.querySelector('[data-robots]')?.remove();
  heart.update({ likes: palette.likes });
  publishForm.hidden = published;
  reportButton.hidden = !published;
}

async function loadMine() {
  if (!currentUser()) return;
  const { data } = await api('GET', `/api/me/palettes/${key}`);
  heart.update({ liked: data.liked });
  bookmark.update(data.saved);
}

publishForm.addEventListener('submit', async event => {
  event.preventDefault();
  const user = await signIn({ reason: 'Sign in to publish. No password needed.', needHandle: true });
  if (!user?.handle) return;
  const { ok, data } = await api('PUT', `/api/palettes/${key}/publish`, { title: publishForm.title.value });
  if (data.palette) palette = data.palette;
  render();
  toast(ok ? 'Published to Explore' : errorText(data.error));
});

reportButton.addEventListener('click', async () => {
  const user = await signIn({ reason: 'Sign in to report a palette.' });
  if (!user) return;
  if (!confirm('Report this palette for review? It is hidden after several reports.')) return;
  const { ok, data } = await api('POST', `/api/palettes/${key}/report`);
  toast(ok ? 'Thanks. We will take a look.' : errorText(data.error));
});

mountAccount(document.querySelector('[data-account]'));
onAccount(() => loadMine());
api('GET', `/api/palettes/${key}`).then(({ ok, data }) => {
  if (ok) palette = data;
  render();
});
render();
