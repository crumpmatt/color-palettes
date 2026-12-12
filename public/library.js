import {
  api, currentUser, el, errorText, feed, guestSaves, handleStep, loadMe, mountAccount, onAccount, paletteCard, signIn, signOut, toast,
} from './social.js';

const grid = document.querySelector('[data-grid]');
const more = document.querySelector('[data-more]');
const tabs = document.querySelectorAll('[data-tab]');
const box = document.querySelector('[data-account-box]');
const lede = document.querySelector('[data-lede]');
let tab = ['saves', 'likes', 'published'].includes(location.hash.slice(1)) ? location.hash.slice(1) : 'saves';

const signInPrompt = text => el('div', { class: 'empty' }, text, ' ',
  el('button', { type: 'button', class: 'button button-ink', onclick: () => signIn() }, 'Sign in'));

const reload = feed(grid, more, {
  path: cursor => {
    const q = cursor ? `?cursor=${cursor}` : '';
    if (tab === 'published') return `/api/users/${currentUser().handle}/palettes${q}`;
    return `/api/me/${tab}${q}`;
  },
  empty: () => el('div', { class: 'empty' }, {
    saves: 'No bookmarks yet. Tap the bookmark on any palette to keep it here.',
    likes: 'No hearts yet. ',
    published: 'Nothing published yet. Open a palette and publish it from its page.',
  }[tab], tab === 'likes' ? el('a', { href: '/explore' }, 'Find some in Explore.') : ''),
  card: item => paletteCard(item, tab === 'saves' ? { onRemove: undoable } : {}),
});

/** Removing a bookmark offers undo, which puts it back at its old place (savedAt). */
function undoable(card, item) {
  card.hidden = true;
  toast('Bookmark removed', {
    label: 'Undo',
    run: async () => {
      const { ok, data } = await api('PUT', `/api/saves/${item.colors}`, { savedAt: item.at });
      if (!ok) { toast(errorText(data.error)); return; }
      card.querySelector('.bookmark').update(true);
      card.hidden = false;
    },
  });
}

function showGuest() {
  more.hidden = true;
  if (tab !== 'saves') {
    grid.replaceChildren(signInPrompt(tab === 'likes' ? 'Hearts are public, so they need an account.' : 'Sign in to publish palettes.'));
    return;
  }
  const list = guestSaves();
  if (!list.length) {
    grid.replaceChildren(signInPrompt('No bookmarks on this device yet. Signed in, they follow you everywhere.'));
    return;
  }
  grid.replaceChildren(...list.map(colors => paletteCard({ colors, likes: 0 })));
}

function update() {
  tabs.forEach(t => t.setAttribute('aria-selected', String(t.dataset.tab === tab)));
  history.replaceState(null, '', tab === 'saves' ? '/library' : `/library#${tab}`);
  const user = currentUser();
  box.hidden = !user;
  if (!user) {
    lede.textContent = 'Bookmarks you make without signing in stay on this device. Sign in to keep them everywhere.';
    showGuest();
    return;
  }
  lede.textContent = 'Bookmarks are private. Hearts are public.';
  document.querySelector('[data-who]').textContent = `Signed in as ${user.handle ? `@${user.handle}` : user.email || 'you'}`;
  if (tab === 'published' && !user.handle) {
    more.hidden = true;
    grid.replaceChildren(el('div', { class: 'empty' }, 'Pick a public name to publish palettes. ',
      el('button', { type: 'button', class: 'button button-ink', onclick: () => handleStep() }, 'Pick a name')));
    return;
  }
  reload();
}

tabs.forEach(t => t.addEventListener('click', () => { tab = t.dataset.tab; update(); }));
document.querySelector('[data-handle]').addEventListener('click', () => handleStep());
document.querySelector('[data-signout]').addEventListener('click', () => signOut());
document.querySelector('[data-delete]').addEventListener('click', async () => {
  if (!confirm('Delete your account? Your bookmarks and hearts are removed. Palettes you published stay up without your name.')) return;
  const { ok, data } = await api('DELETE', '/api/me');
  if (!ok) { toast(errorText(data.error)); return; }
  location.reload();
});

mountAccount(document.querySelector('[data-account]'));
let lastUser;
onAccount(({ user }) => {
  const id = user ? `${user.id}:${user.handle}` : '';
  if (id !== lastUser) { lastUser = id; update(); }
});
loadMe();
