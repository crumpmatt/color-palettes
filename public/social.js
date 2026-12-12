// Accounts, hearts and bookmarks on the client: the API wrapper, the sign-in dialog, guest bookmarks in
// localStorage (imported on sign-in, as in print-favorites), and the heart/bookmark buttons and cards.
import { textOn } from './color.js';

const GUEST_KEY = 'palettes.saves.v1';
const PENDING_KEY = 'palettes.pending.v1';
const GUEST_MAX = 250;

let me = null; // {user, google, turnstile}
let meLoaded = null;
const listeners = new Set();

// ---------- API ----------

export const ERRORS = {
  sign_in: 'Sign in first.',
  limit: 'You have reached the limit for this.',
  rate_limited: 'Too many tries. Wait a minute and try again.',
  code_wrong: 'That code is not right. Check the email and try again.',
  code_expired: 'That code has expired. Send a new one.',
  email: 'That email address does not look right.',
  email_off: 'Email sign-in is not set up yet.',
  handle: 'Use 3 to 24 letters, numbers or underscores.',
  handle_blocked: 'That name is not available.',
  handle_taken: 'Someone already has that name.',
  handle_needed: 'Pick a public name first.',
  title: 'Give it a title of up to 60 characters.',
  title_blocked: 'Try a different title.',
  already_published: 'Someone already published this palette.',
  account_changed: 'You signed in as someone else in another tab. Reload the page.',
  turnstile: 'The robot check failed. Try again.',
  not_found: 'Nothing here yet.',
  hidden: 'This palette is hidden while it is reviewed.',
};
export const errorText = code => ERRORS[code] || 'Something went wrong. Try again.';

export async function api(method, path, body) {
  const headers = {};
  if (me?.user) headers['x-account'] = String(me.user.id);
  const init = { method, headers, credentials: 'same-origin' };
  if (body !== undefined) {
    headers['content-type'] = 'application/json';
    init.body = JSON.stringify(body);
  }
  let res;
  try {
    res = await fetch(path, init);
  } catch {
    return { ok: false, status: 0, data: { error: 'network' } };
  }
  const data = await res.json().catch(() => ({}));
  if (data.error === 'sign_in' && me?.user) setMe({ ...me, user: null });
  return { ok: res.ok, status: res.status, data };
}

// ---------- who is signed in ----------

function setMe(next) {
  me = next;
  for (const fn of listeners) fn(me);
}

export function onAccount(fn) {
  listeners.add(fn);
  if (me) fn(me);
  return () => listeners.delete(fn);
}

export function loadMe() {
  meLoaded ??= api('GET', '/api/me').then(async ({ data }) => {
    setMe(data.user !== undefined ? data : { user: null });
    if (me.user) await afterSignIn();
    return me;
  });
  return meLoaded;
}

export const currentUser = () => me?.user || null;

// ---------- guest bookmarks ----------

export function guestSaves() {
  try {
    const list = JSON.parse(localStorage.getItem(GUEST_KEY) || '[]');
    return Array.isArray(list) ? list.filter(s => typeof s === 'string') : [];
  } catch {
    return [];
  }
}

function setGuestSaves(list) {
  try {
    if (list.length) localStorage.setItem(GUEST_KEY, JSON.stringify(list.slice(0, GUEST_MAX)));
    else localStorage.removeItem(GUEST_KEY);
  } catch {}
}

async function afterSignIn() {
  // Lock so two open tabs don't import the same guest list twice.
  const run = async () => {
    const list = guestSaves();
    if (list.length) {
      const { ok } = await api('POST', '/api/saves/import', { colors: list });
      if (ok) setGuestSaves(guestSaves().filter(c => !list.includes(c)));
    }
    const pending = sessionStorage.getItem(PENDING_KEY);
    if (pending) {
      sessionStorage.removeItem(PENDING_KEY);
      const { colors, action } = JSON.parse(pending);
      if (action === 'like') await api('PUT', `/api/likes/${colors}`);
    }
  };
  // Some embedded or sandboxed pages refuse the Locks API; run without it there.
  let locked = false;
  if (navigator.locks) {
    try { await navigator.locks.request('palettes-import', async () => { locked = true; await run(); }); } catch {}
  }
  if (!locked) await run();
}

// ---------- toast ----------

let toastEl;
let toastTimer;
export function toast(message, action) {
  if (!toastEl) {
    toastEl = document.createElement('p');
    toastEl.className = 'social-toast';
    toastEl.setAttribute('role', 'status');
    toastEl.setAttribute('aria-live', 'polite');
    document.body.append(toastEl);
  }
  toastEl.replaceChildren(message);
  if (action) {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = action.label;
    button.addEventListener('click', () => { toastEl.removeAttribute('data-show'); action.run(); });
    toastEl.append(button);
  }
  toastEl.setAttribute('data-show', '');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toastEl.removeAttribute('data-show'), action ? 5000 : 2200);
}

// ---------- sign-in dialog ----------

let dialog;
let signInDone;

function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (key === 'class') node.className = value;
    else if (key.startsWith('on')) node.addEventListener(key.slice(2), value);
    else if (value === true) node.setAttribute(key, '');
    else if (value !== false && value != null) node.setAttribute(key, value);
  }
  node.append(...children.filter(c => c != null));
  return node;
}

function step(title, lede, ...body) {
  dialog.replaceChildren(
    el('button', { type: 'button', class: 'dialog-close', 'aria-label': 'Close', onclick: () => dialog.close() }, '×'),
    el('h2', {}, title),
    lede ? el('p', { class: 'dialog-lede' }, lede) : null,
    ...body.filter(Boolean),
  );
  dialog.querySelector('input')?.focus();
}

function errorLine() {
  return el('p', { class: 'dialog-error', role: 'alert' });
}

function emailStep(reason) {
  const error = errorLine();
  const input = el('input', { type: 'email', name: 'email', autocomplete: 'email', required: true, placeholder: 'you@example.com' });
  const form = el('form', { class: 'dialog-form', onsubmit: async event => {
    event.preventDefault();
    const button = form.querySelector('button');
    button.disabled = true;
    const { ok, data } = await api('POST', '/api/auth/email', { email: input.value });
    button.disabled = false;
    if (!ok) { error.textContent = errorText(data.error); return; }
    codeStep(input.value.trim(), data.devCode);
  } },
  el('label', {}, 'Email', input),
  el('button', { class: 'button button-ink', type: 'submit' }, 'Email me a code'),
  error);
  const google = me?.google
    ? el('a', { class: 'button button-google', href: `/api/auth/google?return=${encodeURIComponent(location.pathname + location.search)}` }, 'Continue with Google')
    : null;
  step('Sign in', reason || 'No password needed. We email you a 6-digit code.', google, google ? el('p', { class: 'dialog-or' }, 'or') : null, form);
}

function codeStep(email, devCode) {
  const error = errorLine();
  const input = el('input', { name: 'code', inputmode: 'numeric', autocomplete: 'one-time-code', maxlength: '6', pattern: '[0-9]{6}', required: true, placeholder: '123456' });
  if (devCode) input.value = devCode;
  const form = el('form', { class: 'dialog-form', onsubmit: async event => {
    event.preventDefault();
    const { ok, data } = await api('POST', '/api/auth/email/verify', { email, code: input.value });
    if (!ok) { error.textContent = errorText(data.error); return; }
    setMe(data);
    await afterSignIn();
    setMe({ ...(await api('GET', '/api/me')).data });
    if (!me.user.handle && signInDone?.needHandle) handleStep();
    else finish();
  } },
  el('label', {}, 'Code', input),
  el('button', { class: 'button button-ink', type: 'submit' }, 'Sign in'),
  devCode ? el('p', { class: 'dialog-note' }, 'Local run: the code is filled in for you instead of emailed.') : null,
  el('button', { type: 'button', class: 'link-button', onclick: () => emailStep() }, 'Use a different email'),
  error);
  step('Check your email', `We sent a code to ${email}. It works for 10 minutes.`, form);
}

export function handleStep() {
  openDialog();
  const error = errorLine();
  const input = el('input', { name: 'handle', autocomplete: 'username', required: true, maxlength: '24', placeholder: 'sunny_days' });
  const form = el('form', { class: 'dialog-form', onsubmit: async event => {
    event.preventDefault();
    const { ok, data } = await api('PUT', '/api/me/handle', { handle: input.value });
    if (!ok) { error.textContent = errorText(data.error); return; }
    setMe(data);
    finish();
  } },
  el('label', {}, 'Public name', input),
  el('button', { class: 'button button-ink', type: 'submit' }, 'Save name'),
  error);
  step('Pick a public name', 'It shows on palettes you publish. Letters, numbers and underscores.', form);
}

function openDialog() {
  if (!dialog) {
    dialog = el('dialog', { class: 'social-dialog' });
    dialog.addEventListener('close', () => { signInDone?.resolve(currentUser()); signInDone = null; });
    document.body.append(dialog);
  }
  if (!dialog.open) dialog.showModal();
}

function finish() {
  const done = signInDone;
  signInDone = null;
  dialog.close();
  done?.resolve(currentUser());
}

/** Opens sign-in and resolves with the user (or null if closed). */
export function signIn({ reason, needHandle = false } = {}) {
  if (currentUser()) {
    if (needHandle && !currentUser().handle) {
      return new Promise(resolve => { signInDone = { resolve, needHandle }; handleStep(); });
    }
    return Promise.resolve(currentUser());
  }
  return new Promise(resolve => {
    signInDone = { resolve, needHandle };
    openDialog();
    emailStep(reason);
  });
}

export async function signOut() {
  await api('POST', '/api/auth/logout');
  setMe({ ...me, user: null });
}

// ---------- header account slot ----------

export function mountAccount(slot) {
  if (!slot) return;
  onAccount(({ user }) => {
    if (user) {
      slot.replaceChildren(el('a', { class: 'button account-link', href: '/library' }, user.handle ? `@${user.handle}` : 'Library'));
    } else {
      slot.replaceChildren(el('button', { type: 'button', class: 'button', onclick: () => signIn() }, 'Sign in'));
    }
  });
  loadMe();
}

// ---------- heart and bookmark ----------

const HEART = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 20s-7-4.4-9.3-8.6C1.2 8.4 3 5 6.3 5c2 0 3.3 1 4.2 2.3h3C14.4 6 15.7 5 17.7 5 21 5 22.8 8.4 21.3 11.4 19 15.6 12 20 12 20z"/></svg>';
const BOOKMARK = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 4h12v16l-6-4-6 4z"/></svg>';

/** A heart button with a count. Liking needs an account; a guest's tap opens sign-in and applies after. */
export function heartButton(colors, { likes = 0, liked = false } = {}) {
  const button = el('button', { type: 'button', class: 'heart', 'aria-pressed': String(liked) });
  const count = el('span', { class: 'count' });
  button.innerHTML = HEART;
  button.append(count);
  let state = { liked, likes };
  const paint = () => {
    button.setAttribute('aria-pressed', String(state.liked));
    button.setAttribute('aria-label', `${state.liked ? 'Remove heart' : 'Heart'} (${state.likes})`);
    button.title = state.liked ? 'Remove your heart' : 'Heart this palette';
    count.textContent = state.likes ? String(state.likes) : '';
  };
  paint();
  button.addEventListener('click', async event => {
    event.preventDefault();
    event.stopPropagation();
    if (!currentUser()) {
      sessionStorage.setItem(PENDING_KEY, JSON.stringify({ colors, action: 'like' }));
      const user = await signIn({ reason: 'Hearts are public, so they need an account. No password needed.' });
      if (!user) { sessionStorage.removeItem(PENDING_KEY); return; }
      const { data } = await api('GET', `/api/palettes/${colors}`);
      state = { liked: true, likes: data.likes ?? state.likes + 1 };
      paint();
      return;
    }
    const before = state;
    state = { liked: !state.liked, likes: Math.max(0, state.likes + (state.liked ? -1 : 1)) };
    paint();
    const { ok, data } = await api(state.liked ? 'PUT' : 'DELETE', `/api/likes/${colors}`);
    if (!ok) { state = before; paint(); toast(errorText(data.error)); return; }
    state = { liked: data.liked, likes: data.likes };
    paint();
  });
  button.update = next => { state = { ...state, ...next }; paint(); };
  return button;
}

/** A bookmark toggle. Guests keep bookmarks on this device; signed-in people keep them in their library. */
export function bookmarkButton(colors, { saved } = {}) {
  const button = el('button', { type: 'button', class: 'bookmark' });
  button.innerHTML = BOOKMARK;
  let state = saved ?? (!currentUser() && guestSaves().includes(colors));
  const paint = () => {
    button.setAttribute('aria-pressed', String(state));
    button.setAttribute('aria-label', state ? 'Remove bookmark' : 'Bookmark');
    button.title = state ? 'Remove from your library' : 'Bookmark (private)';
  };
  paint();
  button.addEventListener('click', async event => {
    event.preventDefault();
    event.stopPropagation();
    const next = !state;
    if (!currentUser()) {
      const list = guestSaves().filter(c => c !== colors);
      setGuestSaves(next ? [colors, ...list] : list);
      state = next;
      paint();
      toast(next ? 'Bookmarked on this device. Sign in to keep it everywhere.' : 'Bookmark removed');
      return;
    }
    state = next;
    paint();
    const { ok, data } = await api(next ? 'PUT' : 'DELETE', `/api/saves/${colors}`);
    if (!ok) { state = !next; paint(); toast(errorText(data.error)); return; }
    toast(next ? 'Bookmarked' : 'Bookmark removed');
  });
  button.update = next => { state = next; paint(); };
  return button;
}

// ---------- palette cards ----------

export function swatchStrip(colors, className = 'strip') {
  const strip = el('div', { class: className });
  for (const hex of colors.split('-')) {
    const chip = el('span', { class: 'chip' });
    chip.style.setProperty('--swatch', `#${hex}`);
    chip.style.setProperty('--on-swatch', `#${textOn(hex)}`);
    chip.dataset.hex = hex;
    strip.append(chip);
  }
  return strip;
}

export function paletteCard(item, { onRemove } = {}) {
  const link = el('a', { class: 'pcard-link', href: `/p/${item.colors}`, 'aria-label': item.title || item.colors.replace(/-/g, ' ') },
    swatchStrip(item.colors));
  const meta = el('div', { class: 'pcard-meta' },
    el('div', { class: 'pcard-text' },
      el('span', { class: 'pcard-title' }, item.title || item.colors.split('-').map(h => `#${h}`).join(' ')),
      item.handle ? el('a', { class: 'pcard-handle', href: `/u/${item.handle}` }, `@${item.handle}`) : null),
    el('div', { class: 'pcard-actions' }, heartButton(item.colors, { likes: item.likes }), bookmarkButton(item.colors, onRemove ? { saved: true } : {})));
  const card = el('article', { class: 'pcard', 'data-colors': item.colors }, link, meta);
  if (onRemove) card.querySelector('.bookmark').addEventListener('click', () => onRemove(card, item));
  return card;
}

/** Marks hearts and bookmarks the signed-in person already gave, for cards in a grid. */
export async function markMine(grid) {
  if (!currentUser()) return;
  const cards = [...grid.querySelectorAll('.pcard:not([data-marked])')];
  if (!cards.length) return;
  cards.forEach(card => { card.dataset.marked = ''; });
  const colors = cards.map(card => card.dataset.colors);
  const { ok, data } = await api('GET', `/api/me/marks?colors=${colors.join(',')}`);
  if (!ok) return;
  const liked = new Set(data.liked);
  const saved = new Set(data.saved);
  for (const card of cards) {
    card.querySelector('.heart').update({ liked: liked.has(card.dataset.colors) });
    card.querySelector('.bookmark').update(saved.has(card.dataset.colors));
  }
}

/**
 * A paged grid of palette cards. `path` returns the API path for a cursor; `empty` is shown with no items.
 * Returns reload(), which starts again from the first page.
 */
export function feed(grid, moreButton, { path, empty, card = item => paletteCard(item) }) {
  let cursor = null;
  let token = 0;
  async function load(first) {
    const mine = ++token;
    moreButton.hidden = true;
    if (first) { grid.replaceChildren(); grid.setAttribute('aria-busy', 'true'); }
    const { ok, data } = await api('GET', path(first ? null : cursor));
    if (mine !== token) return;
    grid.removeAttribute('aria-busy');
    if (!ok) { grid.replaceChildren(el('p', { class: 'empty' }, errorText(data.error))); return; }
    if (first && !data.items.length) { grid.replaceChildren(empty()); return; }
    grid.append(...data.items.map(card));
    cursor = data.cursor;
    moreButton.hidden = !cursor;
    markMine(grid);
  }
  moreButton.addEventListener('click', () => load(false));
  onAccount(() => markMine(grid));
  return () => load(true);
}

export { el };
