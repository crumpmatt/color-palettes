// Gradient and ombre math. No DOM here, so it runs in Node tests too.
import { hexToRgb, hexToOklch, oklchToHex, rgbToHex, rgbToOklch } from './color.js';

export const TYPES = ['linear', 'radial', 'conic'];
// oklab: smooth, no muddy grey middle. oklch: keeps chroma up, so mixes stay vivid. srgb: what plain CSS does.
export const SPACES = ['oklab', 'oklch', 'srgb'];
export const MIN_SHADES = 2;
export const MAX_SHADES = 10;

const clamp = (value, low, high) => Math.min(high, Math.max(low, value));
const lerp = (a, b, t) => a + (b - a) * t;

const toLab = ({ l, c, h }) => {
  const rad = (h * Math.PI) / 180;
  return { l, a: c * Math.cos(rad), b: c * Math.sin(rad) };
};
const fromLab = ({ l, a, b }) => {
  let h = (Math.atan2(b, a) * 180) / Math.PI;
  if (h < 0) h += 360;
  return { l, c: Math.hypot(a, b), h };
};

// Mixes two hex colors, t from 0 (a) to 1 (b).
export function mix(a, b, t, space = 'oklab') {
  if (t <= 0) return a;
  if (t >= 1) return b;
  if (space === 'srgb') {
    const [x, y] = [hexToRgb(a), hexToRgb(b)];
    return rgbToHex(x.map((v, i) => lerp(v, y[i], t)));
  }
  const [x, y] = [hexToOklch(a), hexToOklch(b)];
  if (space === 'oklch') {
    // A grey has no real hue, so it borrows the other color's; otherwise take the shorter way round.
    const greyX = x.c < 0.02;
    const greyY = y.c < 0.02;
    const hx = greyX && !greyY ? y.h : x.h;
    const hy = greyY && !greyX ? x.h : y.h;
    let dh = hy - hx;
    if (dh > 180) dh -= 360;
    if (dh < -180) dh += 360;
    return oklchToHex({ l: lerp(x.l, y.l, t), c: lerp(x.c, y.c, t), h: (hx + dh * t + 360) % 360 });
  }
  const [p, q] = [toLab(x), toLab(y)];
  return oklchToHex(fromLab({ l: lerp(p.l, q.l, t), a: lerp(p.a, q.a, t), b: lerp(p.b, q.b, t) }));
}

// Stop positions in percent. Missing or broken positions fall back to even spacing.
export function evenPositions(count) {
  return Array.from({ length: count }, (_, i) => (count === 1 ? 0 : Math.round((i / (count - 1)) * 1000) / 10));
}

export function normalizePositions(positions, count) {
  if (!Array.isArray(positions) || positions.length !== count || positions.some(p => !Number.isFinite(p))) {
    return evenPositions(count);
  }
  let floor = 0;
  return positions.map(p => (floor = Math.max(floor, clamp(p, 0, 100))));
}

// The gradient's color at t (0 to 1).
export function sample(colors, positions, t, space = 'oklab') {
  const pos = normalizePositions(positions, colors.length);
  const x = clamp(t, 0, 1) * 100;
  if (x <= pos[0]) return colors[0];
  for (let i = 1; i < colors.length; i += 1) {
    if (x <= pos[i]) {
      const span = pos[i] - pos[i - 1];
      return mix(colors[i - 1], colors[i], span ? (x - pos[i - 1]) / span : 1, space);
    }
  }
  return colors[colors.length - 1];
}

// An ombre: `count` shades taken evenly along the gradient, ends included.
export function ombre(colors, positions, count, space = 'oklab') {
  const n = clamp(Math.round(count), MIN_SHADES, MAX_SHADES);
  return Array.from({ length: n }, (_, i) => sample(colors, positions, i / (n - 1), space));
}

// The stops to draw. Smooth gradients in OKLab/OKLCH get extra stops between each pair, since
// browsers and canvas blend in sRGB between stops; close stops make that difference invisible.
// Bands: hard stops, one flat band per ombre shade.
// loop: conic gradients blend the last color back into the first, so there is no seam at the top.
export function stops({ colors, positions, space = 'oklab', bands = 0, perSegment = 8, loop = false }) {
  if (bands >= MIN_SHADES) {
    const shades = ombre(colors, positions, bands, space);
    return shades.flatMap((hex, i) => [
      { hex, at: (i / shades.length) * 100 },
      { hex, at: ((i + 1) / shades.length) * 100 },
    ]);
  }
  let pos = normalizePositions(positions, colors.length);
  if (loop) {
    // The closing segment gets the same share as an average segment.
    const scale = (colors.length - 1) / colors.length;
    pos = [...pos.map(p => p * scale), 100];
    colors = [...colors, colors[0]];
  }
  const out = [{ hex: colors[0], at: pos[0] }];
  for (let i = 1; i < colors.length; i += 1) {
    const steps = space === 'srgb' || pos[i] === pos[i - 1] ? 1 : perSegment;
    for (let s = 1; s <= steps; s += 1) {
      out.push({ hex: mix(colors[i - 1], colors[i], s / steps, space), at: lerp(pos[i - 1], pos[i], s / steps) });
    }
  }
  return out;
}

const pct = value => `${Math.round(value * 10) / 10}%`;

export function cssStops(list) {
  return list.map(({ hex, at }) => `#${hex} ${pct(at)}`).join(', ');
}

// One CSS background value that every current browser renders the same way.
export function gradientCss(settings) {
  const { type = 'linear', angle = 90, x = 50, y = 50 } = settings;
  const list = cssStops(stops({ ...settings, loop: type === 'conic' }));
  if (type === 'radial') return `radial-gradient(circle at ${pct(x)} ${pct(y)}, ${list})`;
  if (type === 'conic') return `conic-gradient(from ${Math.round(angle)}deg at ${pct(x)} ${pct(y)}, ${list})`;
  return `linear-gradient(${Math.round(angle)}deg, ${list})`;
}

// Film grain: an SVG noise tile laid over the gradient with background-blend-mode: overlay.
// Mid grey leaves a color as it is under overlay, so grain adds texture without shifting the colors.
export function grainLayer(grain) {
  const alpha = Math.round(clamp(grain, 0, 100) * 0.9) / 100;
  const svg = `<svg xmlns='http://www.w3.org/2000/svg' width='240' height='240'><filter id='n'>`
    + `<feTurbulence type='fractalNoise' baseFrequency='.9' numOctaves='3' stitchTiles='stitch'/>`
    + `<feColorMatrix type='saturate' values='0'/></filter>`
    + `<rect width='100%' height='100%' filter='url(%23n)' opacity='${alpha}'/></svg>`;
  return `url("data:image/svg+xml,${svg.replace(/</g, '%3C').replace(/>/g, '%3E')}")`;
}

// The CSS declarations for the background, as the page shows and copies them.
export function backgroundCss(settings) {
  const gradient = gradientCss(settings);
  if (!settings.grain) return { background: gradient };
  return {
    background: `${grainLayer(settings.grain)}, ${gradient}`,
    'background-size': '240px 240px, 100% 100%',
    'background-blend-mode': 'overlay, normal',
  };
}

// Where a CSS linear gradient line starts and ends in a w x h box (for canvas).
export function linearEnds(angle, w, h) {
  const rad = (angle * Math.PI) / 180;
  const dx = Math.sin(rad);
  const dy = -Math.cos(rad);
  const half = (Math.abs(w * dx) + Math.abs(h * dy)) / 2;
  return [w / 2 - dx * half, h / 2 - dy * half, w / 2 + dx * half, h / 2 + dy * half];
}

// CSS "circle farthest-corner": the distance from the center to the farthest corner.
export function radialRadius(cx, cy, w, h) {
  return Math.max(Math.hypot(cx, cy), Math.hypot(w - cx, cy), Math.hypot(cx, h - cy), Math.hypot(w - cx, h - cy));
}

// URL form: ?c=ff9592-f9e77b&t=radial&a=90&m=oklab&b=7 ... Only values that differ from the default are written.
export const DEFAULTS = { type: 'linear', angle: 90, x: 50, y: 50, space: 'oklab', bands: 0, shades: 7, grain: 0 };

export function formatSettings(s) {
  const params = new URLSearchParams();
  params.set('c', s.colors.join('-'));
  const even = evenPositions(s.colors.length);
  if (s.positions && s.positions.some((p, i) => Math.abs(p - even[i]) > 0.05)) params.set('p', s.positions.join('-'));
  const keys = { type: 't', angle: 'a', x: 'x', y: 'y', space: 'm', bands: 'b', shades: 'n', grain: 'g' };
  for (const [key, short] of Object.entries(keys)) {
    if (s[key] !== DEFAULTS[key]) params.set(short, String(s[key]));
  }
  return params.toString();
}

export function parseSettings(search, normalizeHex) {
  const params = new URLSearchParams(search);
  const colors = (params.get('c') || '').split('-').map(normalizeHex).filter(Boolean).slice(0, MAX_SHADES);
  const number = (key, fallback, low, high) => {
    const value = Number(params.get(key));
    return params.has(key) && Number.isFinite(value) ? clamp(value, low, high) : fallback;
  };
  const type = TYPES.includes(params.get('t')) ? params.get('t') : DEFAULTS.type;
  const space = SPACES.includes(params.get('m')) ? params.get('m') : DEFAULTS.space;
  return {
    colors: colors.length >= 2 ? colors : null,
    positions: params.has('p') ? params.get('p').split('-').map(Number) : null,
    type,
    angle: Math.round(number('a', DEFAULTS.angle, 0, 360)),
    x: number('x', DEFAULTS.x, 0, 100),
    y: number('y', DEFAULTS.y, 0, 100),
    space,
    // b=1: show the ombre as flat bands, one per shade.
    bands: params.get('b') === '1' ? 1 : 0,
    shades: Math.round(number('n', DEFAULTS.shades, MIN_SHADES, MAX_SHADES)),
    grain: Math.round(number('g', DEFAULTS.grain, 0, 100)),
  };
}

// Lightness check used by the page to pick handle outlines.
export const lightness = hex => rgbToOklch(hexToRgb(hex)).l;
