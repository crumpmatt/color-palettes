import { FAMILIES } from './families.js';
import { el, feed, mountAccount } from './social.js';

// The 9 store color families, with a representative swatch each.
const SWATCH = {
  pink: '#febde5', red: '#ff5a5f', orange: '#feba7e', yellow: '#f9e77b', green: '#9ee6a0',
  blue: '#95d7fe', purple: '#bcb2ff', black: '#221924', white: '#ffffff',
};

const params = new URLSearchParams(location.search);
let sort = ['new', 'top', 'trending'].includes(params.get('sort')) ? params.get('sort') : 'new';
let hues = (params.get('hue') || '').split(',').filter(h => FAMILIES.includes(h));

const grid = document.querySelector('[data-grid]');
const reload = feed(grid, document.querySelector('[data-more]'), {
  path: cursor => {
    const q = new URLSearchParams({ sort });
    if (hues.length) q.set('hue', hues.join(','));
    if (cursor) q.set('cursor', cursor);
    return `/api/palettes?${q}`;
  },
  empty: () => el('div', { class: 'empty' },
    hues.length ? 'No published palettes have all of these colors yet. ' : 'Nothing here yet. ',
    el('a', { href: '/generate' }, 'Make a palette'), ' and publish it from its page.'),
});

const tabs = document.querySelectorAll('[data-sort]');
const huesEl = document.querySelector('[data-hues]');
const clear = el('button', { type: 'button', class: 'hue-clear', onclick: () => { hues = []; update(); } }, 'Clear');

for (const name of FAMILIES) {
  const button = el('button', { type: 'button', class: 'hue', 'data-hue': name, title: name, 'aria-label': name });
  button.style.setProperty('--hue', SWATCH[name]);
  button.addEventListener('click', () => {
    hues = hues.includes(name) ? hues.filter(h => h !== name) : [...hues, name];
    update();
  });
  huesEl.append(button);
}
huesEl.append(clear);

tabs.forEach(tab => tab.addEventListener('click', () => { sort = tab.dataset.sort; update(); }));

function update() {
  tabs.forEach(tab => tab.setAttribute('aria-selected', String(tab.dataset.sort === sort)));
  huesEl.querySelectorAll('[data-hue]').forEach(b => b.setAttribute('aria-pressed', String(hues.includes(b.dataset.hue))));
  clear.hidden = !hues.length;
  const q = new URLSearchParams();
  if (sort !== 'new') q.set('sort', sort);
  if (hues.length) q.set('hue', hues.join(','));
  history.replaceState(null, '', `/explore${q.size ? `?${q}` : ''}`);
  reload();
}

mountAccount(document.querySelector('[data-account]'));
update();
