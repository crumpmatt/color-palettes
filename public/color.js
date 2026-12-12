// Color math and palette generation. No DOM here, so it runs in Node tests too.

export const CANDY = [
  // Candy palette fills from mattcrump.com (styles/theme.css): Strawberry, Tangerine, Lemon,
  // Sour Apple, Spearmint, Blue Raspberry, Grape, Bubblegum.
  'ff9592', 'feba7e', 'f9e77b', '9ee6a0', '67e2da', '95d7fe', 'bcb2ff', 'febde5',
];

export const MIN_COLORS = 2;
export const MAX_COLORS = 10;

const clamp = (value, low, high) => Math.min(high, Math.max(low, value));

export function normalizeHex(value) {
  let hex = String(value).trim().replace(/^#/, '').toLowerCase();
  if (/^[0-9a-f]{3}$/.test(hex)) hex = hex.split('').map(c => c + c).join('');
  return /^[0-9a-f]{6}$/.test(hex) ? hex : null;
}

export function hexToRgb(hex) {
  const n = parseInt(hex, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255].map(v => v / 255);
}

export function rgbToHex(rgb) {
  return rgb.map(v => Math.round(clamp(v, 0, 1) * 255).toString(16).padStart(2, '0')).join('');
}

const toLinear = c => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const fromLinear = c => (c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055);

// OKLab, from Björn Ottosson's reference matrices.
export function rgbToOklch(rgb) {
  const [r, g, b] = rgb.map(toLinear);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const L = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s;
  const A = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const B = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  const C = Math.hypot(A, B);
  let H = (Math.atan2(B, A) * 180) / Math.PI;
  if (H < 0) H += 360;
  return { l: L, c: C, h: H };
}

function oklchToLinear({ l: L, c: C, h: H }) {
  const rad = (H * Math.PI) / 180;
  const A = C * Math.cos(rad);
  const B = C * Math.sin(rad);
  const l = (L + 0.3963377774 * A + 0.2158037573 * B) ** 3;
  const m = (L - 0.1055613458 * A - 0.0638541728 * B) ** 3;
  const s = (L - 0.0894841775 * A - 1.291485548 * B) ** 3;
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ];
}

const inGamut = linear => linear.every(v => v >= -1e-4 && v <= 1 + 1e-4);

// Keeps lightness and hue, lowering chroma until the color fits in sRGB.
export function oklchToRgb(color) {
  let linear = oklchToLinear(color);
  if (!inGamut(linear)) {
    let low = 0;
    let high = color.c;
    for (let i = 0; i < 24; i += 1) {
      const mid = (low + high) / 2;
      if (inGamut(oklchToLinear({ ...color, c: mid }))) low = mid;
      else high = mid;
    }
    linear = oklchToLinear({ ...color, c: low });
  }
  return linear.map(v => fromLinear(clamp(v, 0, 1)));
}

export const hexToOklch = hex => rgbToOklch(hexToRgb(hex));
export const oklchToHex = color => rgbToHex(oklchToRgb(color));

function luminance(hex) {
  const [r, g, b] = hexToRgb(hex).map(toLinear);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrast(a, b) {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
}

// Ink (#221924) or white, whichever reads better on the swatch.
export const textOn = hex => (contrast(hex, '221924') >= contrast(hex, 'ffffff') ? '221924' : 'ffffff');

// URL form: /ff9592-feba7e-f9e77b. Returns null when the path is not a palette.
export function parsePalette(text) {
  const parts = String(text || '').replace(/^[/#]+/, '').replace(/\/+$/, '').split('-');
  if (parts.length < MIN_COLORS || parts.length > MAX_COLORS) return null;
  const colors = parts.map(normalizeHex);
  return colors.every(Boolean) ? colors : null;
}

export const formatPalette = colors => colors.join('-');

// Hue offsets for each harmony, applied around a base hue.
const SCHEMES = {
  analogous: [0, 25, -25, 50, -50, 75, -75, 100, -100, 125],
  complementary: [0, 180, 20, 200, -20, 160, 40, 220, -40, 140],
  triadic: [0, 120, 240, 20, 140, 260, -20, 100, 220, 40],
  split: [0, 150, 210, 20, 170, 230, -20, 190, 130, 40],
  tetradic: [0, 90, 180, 270, 30, 120, 210, 300, 60, 240],
  monochrome: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  candy: [0, 36, 72, 108, 144, 180, 216, 252, 288, 324],
};

// Lightness and chroma ranges. Pastel is weighted up to match the candy look.
const MOODS = [
  { name: 'pastel', weight: 4, l: [0.82, 0.94], c: [0.06, 0.13] },
  { name: 'bright', weight: 2, l: [0.62, 0.82], c: [0.12, 0.2] },
  { name: 'spread', weight: 3, l: [0.3, 0.94], c: [0.04, 0.16] },
  { name: 'muted', weight: 1, l: [0.45, 0.85], c: [0.02, 0.07] },
];

function pickWeighted(items, random) {
  let roll = random() * items.reduce((sum, item) => sum + item.weight, 0);
  for (const item of items) {
    roll -= item.weight;
    if (roll <= 0) return item;
  }
  return items[items.length - 1];
}

const between = ([low, high], random) => low + (high - low) * random();

// Replaces every unlocked slot. Locked colors set the base hue, so new colors fit around them.
export function generate(colors, locked, random = Math.random) {
  const anchors = colors.filter((_, i) => locked[i]).map(hexToOklch).filter(c => c.c > 0.02);
  const baseHue = anchors.length ? anchors[0].h : random() * 360;
  const schemeNames = Object.keys(SCHEMES);
  const offsets = SCHEMES[schemeNames[Math.floor(random() * schemeNames.length)]];
  const mood = pickWeighted(MOODS, random);
  const open = colors.map((_, i) => i).filter(i => !locked[i]);
  // Shuffled offsets, so the first slot is not always the base hue.
  const order = offsets.slice(0, Math.max(open.length, 1)).sort(() => random() - 0.5);
  return colors.map((hex, i) => {
    if (locked[i]) return hex;
    const slot = open.indexOf(i);
    const hue = (baseHue + order[slot % order.length] + (random() - 0.5) * 24 + 360) % 360;
    const l = mood.name === 'spread'
      ? mood.l[0] + ((mood.l[1] - mood.l[0]) * (slot + random() * 0.6)) / Math.max(open.length, 1)
      : between(mood.l, random);
    return oklchToHex({ l, c: between(mood.c, random), h: hue });
  });
}

// A fresh random color for a newly added slot, near the palette's neighbors.
export function addColor(colors, index, random = Math.random) {
  const next = [...colors];
  next.splice(index, 0, colors[0] || CANDY[0]);
  const locked = next.map((_, i) => i !== index);
  return generate(next, locked, random);
}
