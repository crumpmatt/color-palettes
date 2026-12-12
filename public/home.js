import { CANDY, formatPalette, generate, textOn } from './color.js';

const START = [CANDY[0], CANDY[2], CANDY[4], CANDY[6], CANDY[7]];
const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;

const heroEl = document.querySelector('[data-hero-palette]');
const miniEl = document.querySelector('[data-mini-palette]');
const gradientEl = document.querySelector('[data-mini-gradient]');
const gradientCard = document.querySelector('.card-gradient');
const toastEl = document.querySelector('[data-toast]');

let colors = START;

function render() {
  heroEl.replaceChildren(...colors.map(hex => {
    const swatch = document.createElement('span');
    swatch.className = 'hero-swatch';
    swatch.style.setProperty('--swatch', `#${hex}`);
    swatch.style.setProperty('--on-swatch', `#${textOn(hex)}`);
    swatch.textContent = hex;
    return swatch;
  }));
  if (miniEl.children.length !== colors.length) {
    miniEl.replaceChildren(...colors.map(() => Object.assign(document.createElement('span'), { className: 'mini' })));
  }
  colors.forEach((hex, i) => miniEl.children[i].style.setProperty('--swatch', `#${hex}`));
  gradientEl.style.setProperty('--gradient', `linear-gradient(90deg, ${colors.map(hex => `#${hex}`).join(', ')})`);
  // Every way in starts from the palette on screen.
  const path = formatPalette(colors);
  document.querySelectorAll('[data-hero-link]').forEach(link => { link.href = `/${path}`; });
  gradientCard.href = `/gradient?c=${path}`;
}

function shuffle() {
  colors = generate(colors, colors.map(() => false));
  render();
}

let timer;
function autoplay() {
  clearInterval(timer);
  if (!calm) timer = setInterval(shuffle, 4000);
}

document.querySelector('[data-action="shuffle"]').addEventListener('click', () => { shuffle(); autoplay(); });
document.addEventListener('keydown', event => {
  if (event.code !== 'Space' || event.metaKey || event.ctrlKey || event.altKey) return;
  if (event.target.closest('input, textarea, button, a, label')) return;
  event.preventDefault();
  shuffle();
  autoplay();
});
// Pause the slideshow while someone is looking closely.
heroEl.addEventListener('pointerenter', () => clearInterval(timer));
heroEl.addEventListener('pointerleave', autoplay);

let toastTimer;
function toast(message) {
  toastEl.textContent = message;
  toastEl.setAttribute('data-show', '');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toastEl.removeAttribute('data-show'), 2200);
}

// From a photo: pick or drop a photo on the card, read its colors here, then open them in the generator.
// extract.js arrives with the photo feature; until then this falls back to the generator.
const photoCard = document.querySelector('[data-photo-card]');
const photoInput = document.querySelector('[data-photo-input]');
const photoStatus = document.querySelector('[data-photo-status]');

async function fromPhoto(file) {
  if (!file?.type.startsWith('image/')) return toast('That isn\'t an image');
  photoStatus.textContent = 'Reading your photo…';
  let extractFromImage;
  try {
    ({ extractFromImage } = await import('./extract.js'));
  } catch {
    location.href = '/generate';
    return;
  }
  try {
    const { palette } = await extractFromImage(file, { count: 5 });
    location.href = `/${formatPalette(palette.map(({ hex }) => hex.replace('#', '').toLowerCase()))}`;
  } catch {
    photoStatus.textContent = 'Choose a photo';
    toast('Could not read that photo');
  }
}

photoInput.addEventListener('change', () => {
  fromPhoto(photoInput.files[0]);
  photoInput.value = '';
});
const hasFiles = event => [...(event.dataTransfer?.types || [])].includes('Files');
photoCard.addEventListener('dragover', event => {
  if (!hasFiles(event)) return;
  event.preventDefault();
  photoCard.setAttribute('data-dropping', '');
});
photoCard.addEventListener('dragleave', () => photoCard.removeAttribute('data-dropping'));
photoCard.addEventListener('drop', event => {
  if (!hasFiles(event)) return;
  event.preventDefault();
  photoCard.removeAttribute('data-dropping');
  fromPhoto(event.dataTransfer.files[0]);
});
document.addEventListener('paste', event => {
  const file = [...(event.clipboardData?.files || [])].find(f => f.type.startsWith('image/'));
  if (file) { event.preventDefault(); fromPhoto(file); }
});

render();
autoplay();
