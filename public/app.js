import {
  CANDY, MAX_COLORS, MIN_COLORS, addColor, formatPalette, generate, normalizeHex, parsePalette, textOn,
} from './color.js';
import { saveCard } from './share.js';

const DEFAULT = [CANDY[0], CANDY[2], CANDY[4], CANDY[6], CANDY[7]];

const paletteEl = document.querySelector('[data-palette]');
const template = document.querySelector('[data-swatch-template]');
const toastEl = document.querySelector('[data-toast]');
const undoButton = document.querySelector('[data-action="undo"]');
const redoButton = document.querySelector('[data-action="redo"]');
const gradientLink = document.querySelector('[data-gradient-link]');

// Locks are per visitor and stay out of the URL; the URL carries only the colors.
let colors = parsePalette(location.pathname) || parsePalette(location.hash) || DEFAULT;
let locked = colors.map(() => false);
const past = [];
const future = [];

function commit(nextColors, nextLocked = locked) {
  past.push({ colors, locked });
  if (past.length > 100) past.shift();
  future.length = 0;
  colors = nextColors;
  locked = nextLocked;
  render();
}

function travel(from, to) {
  if (!from.length) return;
  to.push({ colors, locked });
  ({ colors, locked } = from.pop());
  render();
}

function render() {
  paletteEl.dataset.count = colors.length;
  while (paletteEl.children.length > colors.length) paletteEl.lastElementChild.remove();
  while (paletteEl.children.length < colors.length) {
    paletteEl.append(template.content.firstElementChild.cloneNode(true));
  }
  colors.forEach((hex, i) => {
    const swatch = paletteEl.children[i];
    swatch.style.setProperty('--swatch', `#${hex}`);
    swatch.style.setProperty('--on-swatch', `#${textOn(hex)}`);
    swatch.toggleAttribute('data-locked', locked[i]);
    swatch.querySelector('.hex').textContent = hex;
    swatch.querySelector('[data-picker]').value = `#${hex}`;
    const lock = swatch.querySelector('[data-action="lock"]');
    lock.setAttribute('aria-pressed', String(locked[i]));
    lock.setAttribute('aria-label', locked[i] ? `Unlock #${hex}` : `Lock #${hex}`);
  });
  undoButton.disabled = !past.length;
  redoButton.disabled = !future.length;
  const path = `/${formatPalette(colors)}`;
  gradientLink.href = `/gradient?c=${formatPalette(colors)}`;
  if (location.pathname !== path) history.replaceState(null, '', path);
  document.querySelector('meta[name="theme-color"]').content = `#${colors[0]}`;
}

let toastTimer;
function toast(message) {
  toastEl.textContent = message;
  toastEl.setAttribute('data-show', '');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toastEl.removeAttribute('data-show'), 1800);
}

async function copy(value, message) {
  try {
    await navigator.clipboard.writeText(value);
  } catch {
    // Older browsers and in-app webviews: fall back to a temporary selection.
    const field = document.createElement('textarea');
    field.value = value;
    field.setAttribute('readonly', '');
    field.style.cssText = 'position:fixed;opacity:0;pointer-events:none';
    document.body.append(field);
    field.select();
    const copied = document.execCommand?.('copy');
    field.remove();
    if (!copied) return toast(value);
  }
  toast(message);
}

const shareUrl = () => `${location.origin}/${formatPalette(colors)}`;
const indexOf = element => [...paletteEl.children].indexOf(element.closest('[data-swatch]'));

const actions = {
  generate: () => {
    if (locked.every(Boolean)) return toast('Everything is locked');
    commit(generate(colors, locked));
  },
  undo: () => travel(past, future),
  redo: () => travel(future, past),
  'copy-hex': () => copy(colors.map(hex => `#${hex}`).join(' '), 'Hex codes copied'),
  'copy-link': () => copy(shareUrl(), 'Link copied'),
  save: async button => {
    button.disabled = true;
    try {
      const result = await saveCard(colors, { url: shareUrl().replace(/^https?:\/\//, '') });
      if (result === 'saved') toast('Image saved');
    } catch {
      toast('Could not save the image');
    } finally {
      button.disabled = false;
    }
  },
  copy: button => copy(`#${colors[indexOf(button)]}`, `#${colors[indexOf(button)]} copied`),
  lock: button => {
    const i = indexOf(button);
    commit(colors, locked.map((value, j) => (j === i ? !value : value)));
  },
  remove: button => {
    if (colors.length <= MIN_COLORS) return;
    const i = indexOf(button);
    commit(colors.filter((_, j) => j !== i), locked.filter((_, j) => j !== i));
  },
  add: button => {
    if (colors.length >= MAX_COLORS) return;
    const i = indexOf(button) + 1;
    const nextLocked = [...locked];
    nextLocked.splice(i, 0, false);
    commit(addColor(colors, i), nextLocked);
  },
};

document.addEventListener('click', event => {
  const button = event.target.closest('[data-action]');
  if (button && actions[button.dataset.action]) actions[button.dataset.action](button);
});

paletteEl.addEventListener('change', event => {
  if (!event.target.matches('[data-picker]')) return;
  const hex = normalizeHex(event.target.value);
  const i = indexOf(event.target);
  if (hex && hex !== colors[i]) commit(colors.map((value, j) => (j === i ? hex : value)));
});

// Space generates unless a keyboard user has tabbed to a button, which space then presses.
// (:focus-visible can't tell us: Chrome turns it on at the first key press.)
let tabbed = false;
document.addEventListener('pointerdown', () => { tabbed = false; }, true);

document.addEventListener('keydown', event => {
  if (event.key === 'Tab') tabbed = true;
  if (event.metaKey || event.ctrlKey || event.altKey) return;
  if (event.target.closest('input, textarea, [contenteditable]')) return;
  if (event.code === 'Space') {
    if (tabbed && event.target.closest('button, label')) return;
    event.preventDefault();
    document.activeElement?.blur?.();
    actions.generate();
  } else if (event.key === 'z') {
    actions.undo();
  } else if (event.key === 'Z') {
    actions.redo();
  } else if (event.key === 'c') {
    actions['copy-hex']();
  }
});

render();
