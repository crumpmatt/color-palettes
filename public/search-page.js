import { CANDY, formatPalette, generate, normalizeHex, textOn } from './color.js';
import { MAX_QUERY_COLORS, closeness, parseQuery, rankPalettes } from './palette-search.js';

const PAGE_SIZE = 48;
const TRY = [...CANDY, '9caf88', 'e2725b', '1f2a44', 'f4e1c1', '6b4f3a'];

const chipsEl = document.querySelector('[data-chips]');
const chipTemplate = document.querySelector('[data-chip-template]');
const cardTemplate = document.querySelector('[data-card-template]');
const resultsEl = document.querySelector('[data-results]');
const statusEl = document.querySelector('[data-status]');
const moreButton = document.querySelector('[data-action="more"]');
const addButton = document.querySelector('[data-action="add-color"]');

// Chips may hold half-typed text; only valid hex colors are searched.
let drafts = parseQuery(new URLSearchParams(location.search).get('hex'));
if (!drafts.length) drafts = ['ff9592'];
let shown = [];
let cursor = null;
let sample = null; // Local sample palettes, used until the search API is live.
let searchId = 0;
let timer;

const query = () => [...new Set(drafts.map(normalizeHex).filter(Boolean))];

function renderChips() {
  while (chipsEl.children.length > drafts.length) chipsEl.lastElementChild.remove();
  while (chipsEl.children.length < drafts.length) chipsEl.append(chipTemplate.content.firstElementChild.cloneNode(true));
  drafts.forEach((text, i) => {
    const chip = chipsEl.children[i];
    const hex = normalizeHex(text);
    chip.dataset.index = i;
    chip.toggleAttribute('data-invalid', !hex && text !== '');
    if (hex) chip.style.setProperty('--chip', `#${hex}`);
    chip.querySelector('[data-chip-picker]').value = `#${hex || 'ffffff'}`;
    const input = chip.querySelector('[data-chip-hex]');
    if (document.activeElement !== input) input.value = text.replace(/^#/, '');
    chip.querySelector('[data-action="remove-color"]').hidden = drafts.length === 1;
  });
  addButton.hidden = drafts.length >= MAX_QUERY_COLORS;
}

function setDrafts(next, { now = false } = {}) {
  drafts = next;
  renderChips();
  clearTimeout(timer);
  timer = setTimeout(search, now ? 0 : 180);
}

// A seeded generator, so the sample set is the same on every visit.
function seeded(seed) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function samplePalettes() {
  if (sample) return sample;
  const random = seeded(2026);
  const seen = new Set();
  sample = [];
  while (sample.length < 1500) {
    const size = 3 + Math.floor(random() * 4);
    const colors = formatPalette(generate(Array(size).fill('ffffff'), Array(size).fill(false), random));
    if (seen.has(colors)) continue;
    seen.add(colors);
    sample.push({ colors, title: null, handle: null, likes: Math.floor(random() ** 3 * 120) });
  }
  return sample;
}

async function fetchPage(q, from) {
  const params = new URLSearchParams({ hex: q.join(',') });
  if (from) params.set('cursor', from);
  try {
    const response = await fetch(`/api/search?${params}`, { headers: { accept: 'application/json' } });
    const type = response.headers.get('content-type') || '';
    if (response.ok && type.includes('json')) return { ...(await response.json()), live: true };
  } catch { /* offline or no API: fall through to the sample */ }
  const ranked = rankPalettes(q, samplePalettes());
  const start = Number(from || 0);
  return {
    items: ranked.slice(start, start + PAGE_SIZE).map(p => ({ ...p, distance: p.score })),
    cursor: start + PAGE_SIZE < ranked.length ? String(start + PAGE_SIZE) : null,
    total: ranked.length,
    live: false,
  };
}

async function search({ append = false } = {}) {
  const q = query();
  const url = q.length ? `${location.pathname}?hex=${q.join(',')}` : location.pathname;
  try {
    if (location.pathname + location.search !== url) history.replaceState(null, '', url);
  } catch { /* Sandboxed previews refuse URL changes. */ }
  document.querySelector('meta[name="theme-color"]').content = q.length ? `#${q[0]}` : '#ffffff';
  if (!q.length) {
    resultsEl.replaceChildren();
    moreButton.hidden = true;
    statusEl.textContent = 'Type a hex color, like ff9592.';
    return;
  }
  const id = ++searchId;
  moreButton.disabled = true;
  const page = await fetchPage(q, append ? cursor : null);
  if (id !== searchId) return; // A newer search started while this one loaded.
  shown = append ? [...shown, ...page.items] : page.items;
  cursor = page.cursor;
  if (!append) resultsEl.replaceChildren();
  resultsEl.append(...page.items.map(item => card(item, q)));
  moreButton.hidden = !cursor;
  moreButton.disabled = false;
  const what = q.length === 1 ? `#${q[0]}` : q.map(h => `#${h}`).join(', ');
  const count = page.total ?? shown.length;
  statusEl.textContent = count
    ? `${count.toLocaleString()} palette${count === 1 ? '' : 's'} near ${what}${page.live ? '' : ' (sample palettes until Explore is live)'}`
    : `No palettes near ${what} yet${q.length > 1 ? '. Try fewer colors.' : '.'}`;
}

function card(item, q) {
  const li = cardTemplate.content.firstElementChild.cloneNode(true);
  const colors = item.colors.split('-');
  const matched = new Map(item.matches.map((m, i) => [m.index, q[i]]));
  li.querySelector('[data-card-link]').href = `/${item.colors}`;
  li.querySelector('[data-card-link]').setAttribute('aria-label', `${item.title || 'Palette'}: ${colors.map(h => `#${h}`).join(', ')}`);
  li.querySelector('[data-card-colors]').append(...colors.map((hex, i) => {
    const stripe = document.createElement('span');
    stripe.style.background = `#${hex}`;
    stripe.style.color = `#${textOn(hex)}`;
    if (matched.has(i)) {
      stripe.dataset.match = '';
      stripe.title = `#${hex}, nearest to #${matched.get(i)}`;
    }
    return stripe;
  }));
  li.querySelector('[data-card-title]').textContent = item.title || colors.join(' ');
  li.querySelector('[data-card-match]').textContent = closeness(item.distance);
  li.querySelector('[data-card-likes]').textContent = item.likes ? `♥ ${item.likes}` : '';
  return li;
}

chipsEl.addEventListener('input', event => {
  const chip = event.target.closest('[data-chip]');
  if (!chip) return;
  const i = Number(chip.dataset.index);
  const next = [...drafts];
  if (event.target.matches('[data-chip-picker]')) next[i] = event.target.value.slice(1);
  else next[i] = event.target.value.trim().replace(/^#/, '').toLowerCase();
  setDrafts(next);
});

// Pasting "#ff9592, #8fd3ff" or a palette link fills several chips at once.
chipsEl.addEventListener('paste', event => {
  const pasted = parseQuery(event.clipboardData.getData('text').replace(/^.*\//, ''));
  if (pasted.length < 2) return;
  event.preventDefault();
  setDrafts(pasted, { now: true });
});

chipsEl.addEventListener('click', event => {
  const remove = event.target.closest('[data-action="remove-color"]');
  if (!remove) return;
  const i = Number(remove.closest('[data-chip]').dataset.index);
  setDrafts(drafts.filter((_, j) => j !== i), { now: true });
});

addButton.addEventListener('click', () => {
  setDrafts([...drafts, ''], { now: true });
  chipsEl.lastElementChild.querySelector('[data-chip-hex]').focus();
});

document.querySelector('[data-query-form]').addEventListener('submit', event => {
  event.preventDefault();
  setDrafts(drafts, { now: true });
});

chipsEl.addEventListener('focusout', event => {
  if (event.target.matches('[data-chip-hex]')) renderChips();
});

moreButton.addEventListener('click', () => search({ append: true }));

const tryEl = document.querySelector('[data-try]');
tryEl.append(...TRY.map(hex => {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'try-dot';
  button.style.background = `#${hex}`;
  button.title = `#${hex}`;
  button.setAttribute('aria-label', `Search #${hex}`);
  button.addEventListener('click', () => setDrafts([hex], { now: true }));
  return button;
}));

renderChips();
search();
