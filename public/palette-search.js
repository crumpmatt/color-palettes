// Search palettes by color. Distances are Euclidean in OKLab (ΔE OK), where 0.02 is about the
// smallest difference people notice. No DOM here, so the Worker, the page and the tests share it.
import { hexToOklch, normalizeHex, parsePalette } from './color.js';

export const MAX_QUERY_COLORS = 3;
// How far a palette color may be from a searched color and still count as a match.
export const RADIUS = 0.12;

export function hexToOklab(hex) {
  const { l, c, h } = hexToOklch(hex);
  const rad = (h * Math.PI) / 180;
  return { l, a: c * Math.cos(rad), b: c * Math.sin(rad) };
}

export const deltaE = (p, q) => Math.hypot(p.l - q.l, p.a - q.a, p.b - q.b);

// A coarse OKLab grid so the database only reads rows near the searched color.
// sRGB spans L 0..1 and a, b about -0.24..0.28, so 11 x 11 x 11 bins.
const STEP = { l: 0.1, a: 0.05, b: 0.05 };
const MIN = { l: 0, a: -0.25, b: -0.25 };
const BINS = 11;
const bin = (value, axis) => Math.min(BINS - 1, Math.max(0, Math.floor((value - MIN[axis]) / STEP[axis])));

export const cellOf = lab => (bin(lab.l, 'l') << 8) | (bin(lab.a, 'a') << 4) | bin(lab.b, 'b');

// Every cell that holds a point within `radius` of `lab`.
export function cellsNear(lab, radius = RADIUS) {
  const range = axis => {
    const out = [];
    for (let i = bin(lab[axis] - radius, axis); i <= bin(lab[axis] + radius, axis); i += 1) out.push(i);
    return out;
  };
  const cells = [];
  for (const l of range('l')) for (const a of range('a')) for (const b of range('b')) cells.push((l << 8) | (a << 4) | b);
  return cells;
}

// Rows for the palette_colors table (migrations/0100_palette_colors.sql), one per color.
export function paletteColorRows(colors) {
  return colors.map((hex, pos) => {
    const lab = hexToOklab(hex);
    return { pos, l: lab.l, a: lab.a, b: lab.b, cell: cellOf(lab) };
  });
}

// "ff9592,#8FD3FF fff" -> ['ff9592', '8fd3ff', 'ffffff']. Bad entries and repeats are dropped.
export function parseQuery(text) {
  const out = [];
  for (const part of String(text || '').split(/[\s,;+-]+/)) {
    const hex = normalizeHex(part);
    if (hex && !out.includes(hex)) out.push(hex);
    if (out.length === MAX_QUERY_COLORS) break;
  }
  return out;
}

// How well a palette matches: for each searched color, its nearest palette color.
// Returns null when any searched color has nothing within `radius`.
export function scorePalette(queryLabs, colors, radius = RADIUS) {
  const labs = colors.map(hexToOklab);
  const matches = [];
  for (const q of queryLabs) {
    let best = { index: -1, distance: Infinity };
    labs.forEach((lab, index) => {
      const distance = deltaE(q, lab);
      if (distance < best.distance) best = { index, distance };
    });
    if (best.distance > radius) return null;
    matches.push(best);
  }
  // Root mean square, so one poor match costs more than several good ones gain.
  const score = Math.sqrt(matches.reduce((sum, m) => sum + m.distance ** 2, 0) / matches.length);
  return { score, matches };
}

// Ranks palettes (the /api/palettes card shape: {colors: 'ff9592-feba7e', likes, ...}) against the searched hex colors.
// Equally close palettes (to 0.01) are ordered by hearts, so loved palettes surface first.
export function rankPalettes(query, palettes, radius = RADIUS) {
  const queryLabs = query.map(hexToOklab);
  const results = [];
  for (const palette of palettes) {
    const list = parsePalette(palette.colors);
    if (!list) continue;
    const scored = scorePalette(queryLabs, list, radius);
    if (scored) results.push({ ...palette, ...scored });
  }
  return results.sort((x, y) =>
    Math.round(x.score * 100) - Math.round(y.score * 100)
    || (y.likes || 0) - (x.likes || 0)
    || x.score - y.score
    || (x.colors < y.colors ? -1 : 1));
}

export function closeness(distance) {
  if (distance < 0.01) return 'Exact';
  if (distance < 0.04) return 'Very close';
  if (distance < 0.08) return 'Close';
  return 'Near';
}
