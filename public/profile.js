import { el, feed, mountAccount } from './social.js';

const handle = decodeURIComponent(location.pathname.split('/')[2] || '').toLowerCase();
document.querySelector('[data-title]').textContent = `@${handle}`;
document.title = `@${handle} · Palette Social`;
const lede = document.querySelector('[data-lede]');

const reload = feed(document.querySelector('[data-grid]'), document.querySelector('[data-more]'), {
  path: cursor => `/api/users/${encodeURIComponent(handle)}/palettes${cursor ? `?cursor=${cursor}` : ''}`,
  empty: () => el('p', { class: 'empty' }, `@${handle} hasn't published any palettes yet.`),
});

mountAccount(document.querySelector('[data-account]'));
lede.textContent = 'Palettes they published.';
reload();
