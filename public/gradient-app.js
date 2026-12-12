import { CANDY, formatPalette, generate, normalizeHex, textOn } from './color.js';
import {
  MAX_SHADES, backgroundCss, formatSettings, linearEnds, normalizePositions, ombre,
  parseSettings, radialRadius, sample, stops,
} from './gradient.js';

const DEFAULT_COLORS = [CANDY[0], CANDY[2], CANDY[6]];

const $ = selector => document.querySelector(selector);
const preview = $('[data-preview]');
const track = $('[data-track]');
const stopsEl = $('[data-stops]');
const centerHandle = $('[data-center]');
const picker = $('[data-stop-picker]');
const ombreEl = $('[data-ombre]');
const cssEl = $('[data-css]');
const toastEl = $('[data-toast]');

const parsed = parseSettings(location.search, normalizeHex);
const state = {
  ...parsed,
  colors: parsed.colors || DEFAULT_COLORS,
};
state.positions = normalizePositions(state.positions, state.colors.length);

const settings = () => ({ ...state, bands: state.bands ? state.shades : 0 });

function declarations() {
  return Object.entries(backgroundCss(settings())).map(([key, value]) => `${key}: ${value};`).join('\n');
}

function render() {
  const s = settings();
  const css = backgroundCss(s);
  preview.style.cssText = '';
  for (const [key, value] of Object.entries(css)) preview.style.setProperty(key, value);

  // The stop bar always shows the plain left-to-right gradient, so the handles line up with it.
  track.style.background = `linear-gradient(90deg, ${stops({ ...s, bands: s.bands })
    .map(({ hex, at }) => `#${hex} ${at}%`).join(', ')})`;
  renderHandles();

  centerHandle.hidden = state.type === 'linear';
  centerHandle.style.left = `${state.x}%`;
  centerHandle.style.top = `${state.y}%`;
  $('[data-angle-field]').hidden = state.type === 'radial';

  for (const name of ['type', 'space']) {
    document.querySelector(`input[name="${name}"][value="${state[name]}"]`).checked = true;
  }
  document.querySelector(`input[name="style"][value="${state.bands ? 'bands' : 'smooth'}"]`).checked = true;
  for (const key of ['angle', 'shades', 'grain']) {
    $(`[data-setting="${key}"]`).value = state[key];
  }
  $('[data-out="angle"]').textContent = `${state.angle}°`;
  $('[data-out="shades"]').textContent = state.shades;
  $('[data-out="grain"]').textContent = state.grain ? `${state.grain}%` : 'Off';

  const shades = ombre(state.colors, state.positions, state.shades, state.space);
  ombreEl.replaceChildren(...shades.map(hex => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'ombre-swatch';
    button.dataset.hex = hex;
    button.style.background = `#${hex}`;
    button.style.color = `#${textOn(hex)}`;
    button.textContent = hex;
    button.title = `Copy #${hex}`;
    return button;
  }));
  $('[data-ombre-link]').href = `/${formatPalette(shades)}`;
  $('[data-palette-link]').href = `/${formatPalette(state.colors)}`;

  cssEl.textContent = declarations();
  document.querySelector('meta[name="theme-color"]').content = `#${state.colors[0]}`;
  const url = `${location.pathname}?${formatSettings(state)}`;
  if (`${location.pathname}${location.search}` !== url) history.replaceState(null, '', url);
}

function renderHandles() {
  const handles = [...stopsEl.querySelectorAll('.stop-handle')];
  while (handles.length > state.colors.length) handles.pop().remove();
  while (handles.length < state.colors.length) {
    const handle = document.createElement('button');
    handle.type = 'button';
    handle.className = 'stop-handle';
    stopsEl.append(handle);
    handles.push(handle);
  }
  handles.forEach((handle, i) => {
    const hex = state.colors[i];
    handle.dataset.index = i;
    handle.style.left = `${state.positions[i]}%`;
    handle.style.setProperty('--stop', `#${hex}`);
    handle.setAttribute('aria-label',
      `Color ${i + 1}, #${hex} at ${Math.round(state.positions[i])}%. Enter to change, arrows to move, Delete to remove`);
    handle.title = `#${hex}: click to change, drag to move, drag off the bar to remove`;
  });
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
    const field = document.createElement('textarea');
    field.value = value;
    field.style.cssText = 'position:fixed;opacity:0;pointer-events:none';
    document.body.append(field);
    field.select();
    const copied = document.execCommand?.('copy');
    field.remove();
    if (!copied) return toast(value);
  }
  toast(message);
}

// Stops: keep colors and positions together and sorted by position.
function setStops(pairs) {
  pairs.sort((a, b) => a.at - b.at);
  state.colors = pairs.map(p => p.hex);
  state.positions = pairs.map(p => Math.round(p.at * 10) / 10);
  render();
}
const pairs = () => state.colors.map((hex, i) => ({ hex, at: state.positions[i] }));

function removeStop(i) {
  if (state.colors.length <= 2) return toast('A gradient needs two colors');
  setStops(pairs().filter((_, j) => j !== i));
}

function addStopAt(at) {
  if (state.colors.length >= MAX_SHADES) return toast(`Up to ${MAX_SHADES} colors`);
  const hex = sample(state.colors, state.positions, at / 100, state.space);
  setStops([...pairs(), { hex, at }]);
}

let editing = -1;
function editStop(i) {
  editing = i;
  const handle = stopsEl.querySelector(`.stop-handle[data-index="${i}"]`);
  const box = handle.getBoundingClientRect();
  // The native picker opens next to its input, so move the input under the handle first.
  picker.style.left = `${box.left}px`;
  picker.style.top = `${box.bottom}px`;
  picker.value = `#${state.colors[i]}`;
  picker.showPicker ? picker.showPicker() : picker.click();
}
picker.addEventListener('input', () => {
  const hex = normalizeHex(picker.value);
  if (hex && editing >= 0) {
    state.colors[editing] = hex;
    render();
  }
});

const percentOnBar = clientX => {
  const box = stopsEl.getBoundingClientRect();
  return Math.min(100, Math.max(0, ((clientX - box.left) / box.width) * 100));
};

stopsEl.addEventListener('pointerdown', event => {
  const handle = event.target.closest('.stop-handle');
  if (!handle) {
    addStopAt(percentOnBar(event.clientX));
    return;
  }
  event.preventDefault();
  handle.focus();
  const i = Number(handle.dataset.index);
  const start = { x: event.clientX, y: event.clientY };
  let moved = false;
  let leaving = false;
  handle.setPointerCapture(event.pointerId);
  const onMove = e => {
    if (!moved && Math.hypot(e.clientX - start.x, e.clientY - start.y) < 4) return;
    moved = true;
    leaving = state.colors.length > 2 && Math.abs(e.clientY - start.y) > 48;
    handle.toggleAttribute('data-leaving', leaving);
    // A handle stops at its neighbors, so the colors keep their order.
    const lo = i > 0 ? state.positions[i - 1] : 0;
    const hi = i < state.colors.length - 1 ? state.positions[i + 1] : 100;
    state.positions[i] = Math.min(hi, Math.max(lo, Math.round(percentOnBar(e.clientX) * 10) / 10));
    render();
  };
  const onUp = () => {
    handle.removeEventListener('pointermove', onMove);
    handle.removeEventListener('pointerup', onUp);
    handle.removeEventListener('pointercancel', onUp);
    handle.removeAttribute('data-leaving');
    if (!moved) return editStop(i);
    if (leaving) return removeStop(i);
    setStops(pairs());
  };
  handle.addEventListener('pointermove', onMove);
  handle.addEventListener('pointerup', onUp);
  handle.addEventListener('pointercancel', onUp);
});

stopsEl.addEventListener('keydown', event => {
  const handle = event.target.closest('.stop-handle');
  if (!handle) return;
  const i = Number(handle.dataset.index);
  if (event.key === 'Enter') {
    event.preventDefault();
    editStop(i);
  } else if (event.key === 'Delete' || event.key === 'Backspace') {
    event.preventDefault();
    removeStop(i);
  } else if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
    event.preventDefault();
    const step = (event.shiftKey ? 10 : 1) * (event.key === 'ArrowLeft' ? -1 : 1);
    const lo = i > 0 ? state.positions[i - 1] : 0;
    const hi = i < state.colors.length - 1 ? state.positions[i + 1] : 100;
    state.positions[i] = Math.min(hi, Math.max(lo, state.positions[i] + step));
    render();
    stopsEl.querySelector(`.stop-handle[data-index="${i}"]`).focus();
  }
});

// Radial and conic: drag anywhere on the preview to move the center.
preview.addEventListener('pointerdown', event => {
  if (state.type === 'linear') return;
  event.preventDefault();
  preview.setPointerCapture(event.pointerId);
  const place = e => {
    const box = preview.getBoundingClientRect();
    state.x = Math.round(Math.min(100, Math.max(0, ((e.clientX - box.left) / box.width) * 100)));
    state.y = Math.round(Math.min(100, Math.max(0, ((e.clientY - box.top) / box.height) * 100)));
    render();
  };
  place(event);
  const stop = () => {
    preview.removeEventListener('pointermove', place);
    preview.removeEventListener('pointerup', stop);
  };
  preview.addEventListener('pointermove', place);
  preview.addEventListener('pointerup', stop);
});
centerHandle.addEventListener('keydown', event => {
  const moves = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
  if (!moves[event.key]) return;
  event.preventDefault();
  const [dx, dy] = moves[event.key].map(v => v * (event.shiftKey ? 10 : 2));
  state.x = Math.min(100, Math.max(0, state.x + dx));
  state.y = Math.min(100, Math.max(0, state.y + dy));
  render();
});

document.querySelector('.controls').addEventListener('input', event => {
  const input = event.target;
  if (input.name === 'type' || input.name === 'space') state[input.name] = input.value;
  else if (input.name === 'style') state.bands = input.value === 'bands' ? 1 : 0;
  else if (input.dataset.setting) state[input.dataset.setting] = Number(input.value);
  render();
});

// The image: the same stops drawn on a canvas at full size, with grain (or a faint dither that hides banding).
function drawImage(width, height) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  const s = settings();
  const cx = (state.x / 100) * width;
  const cy = (state.y / 100) * height;
  let gradient;
  if (state.type === 'radial') {
    gradient = ctx.createRadialGradient(cx, cy, 0, cx, cy, radialRadius(cx, cy, width, height));
  } else if (state.type === 'conic' && ctx.createConicGradient) {
    gradient = ctx.createConicGradient(((state.angle - 90) * Math.PI) / 180, cx, cy);
  } else {
    gradient = ctx.createLinearGradient(...linearEnds(state.angle, width, height));
  }
  const list = stops({ ...s, loop: state.type === 'conic' });
  const first = list[0];
  const last = list[list.length - 1];
  // CSS repeats the end colors before the first stop and after the last; canvas needs them spelled out.
  if (first.at > 0) gradient.addColorStop(0, `#${first.hex}`);
  for (const { hex, at } of list) gradient.addColorStop(Math.min(1, Math.max(0, at / 100)), `#${hex}`);
  if (last.at < 100) gradient.addColorStop(1, `#${last.hex}`);
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, width, height);

  const amount = state.grain ? (state.grain / 100) * 0.4 : 0.02;
  const noise = ctx.createImageData(width, height);
  const data = noise.data;
  for (let p = 0; p < data.length; p += 4) {
    const v = ((Math.random() + Math.random()) / 2) * 255;
    data[p] = data[p + 1] = data[p + 2] = v;
    data[p + 3] = 255;
  }
  const layer = document.createElement('canvas');
  layer.width = width;
  layer.height = height;
  layer.getContext('2d').putImageData(noise, 0, 0);
  ctx.globalCompositeOperation = 'overlay';
  ctx.globalAlpha = amount;
  ctx.drawImage(layer, 0, 0);
  return new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
}

async function saveImage(button) {
  const [width, height] = $('[data-size]').value.split('x').map(Number);
  button.disabled = true;
  try {
    const blob = await drawImage(width, height);
    const file = new File([blob], `gradient-${state.colors.join('-')}.png`, { type: 'image/png' });
    if (matchMedia('(pointer: coarse)').matches && navigator.canShare?.({ files: [file] })) {
      try {
        await navigator.share({ files: [file], title: 'My gradient' });
      } catch (error) {
        if (error.name !== 'AbortError') throw error;
      }
      return;
    }
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = file.name;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(link.href), 4000);
    toast('Image saved');
  } catch {
    toast('Could not save the image');
  } finally {
    button.disabled = false;
  }
}

const actions = {
  'copy-css': () => copy(declarations(), 'CSS copied'),
  'copy-link': () => copy(location.href, 'Link copied'),
  save: saveImage,
  reverse: () => setStops(pairs().map(({ hex, at }) => ({ hex, at: 100 - at }))),
  generate: () => {
    state.colors = generate(state.colors, state.colors.map(() => false));
    render();
  },
};

document.addEventListener('click', event => {
  const swatch = event.target.closest('.ombre-swatch');
  if (swatch) return copy(`#${swatch.dataset.hex}`, `#${swatch.dataset.hex} copied`);
  const button = event.target.closest('[data-action]');
  if (button && actions[button.dataset.action]) actions[button.dataset.action](button);
});

// Space makes new colors unless a keyboard user has tabbed to a control, which space then presses.
let tabbed = false;
document.addEventListener('pointerdown', () => { tabbed = false; }, true);
document.addEventListener('keydown', event => {
  if (event.key === 'Tab') tabbed = true;
  if (event.metaKey || event.ctrlKey || event.altKey) return;
  if (event.target.closest('select, textarea, input[type="color"]')) return;
  const onControl = event.target.closest('input, button, a, label, [data-css]');
  if (event.code === 'Space') {
    if (tabbed && onControl) return;
    event.preventDefault();
    document.activeElement?.blur?.();
    actions.generate();
  } else if (event.key === 'r' && !event.target.closest('input')) {
    actions.reverse();
  }
});

render();
