// Palette rows and shared validation. A palette is identified by its colors string, so the same
// combination is one row however many people heart or bookmark it.
import { MAX_COLORS, MIN_COLORS } from '../public/color.js';
import { huesMask } from '../public/families.js';
import { ApiError } from './http.js';

const COLORS_RE = new RegExp(`^[0-9a-f]{6}(?:-[0-9a-f]{6}){${MIN_COLORS - 1},${MAX_COLORS - 1}}$`);

/** Strict check of a palette string from a path or body: lowercase 6-digit hex joined by '-'. */
export function checkColors(value) {
  const text = String(value || '').toLowerCase();
  if (!COLORS_RE.test(text)) throw new ApiError(400, 'colors');
  return text;
}

/** Creates any missing palette rows and returns Map(colors -> id). */
export async function ensurePalettes(db, list) {
  const unique = [...new Set(list)];
  if (!unique.length) return new Map();
  await db.batch(unique.map(colors =>
    db.prepare('INSERT OR IGNORE INTO palettes (colors, hues) VALUES (?, ?)').bind(colors, huesMask(colors.split('-')))));
  // Hex search (other thread) adds its palette_colors rows here once both branches are on main.
  const ids = new Map();
  for (let i = 0; i < unique.length; i += 90) {
    const chunk = unique.slice(i, i + 90);
    const { results } = await db.prepare(`SELECT id, colors FROM palettes WHERE colors IN (${chunk.map(() => '?').join(',')})`)
      .bind(...chunk).all();
    for (const row of results) ids.set(row.colors, row.id);
  }
  return ids;
}

export const ensurePalette = async (db, colors) => (await ensurePalettes(db, [colors])).get(colors);

export const findPalette = (db, colors) =>
  db.prepare('SELECT * FROM palettes WHERE colors = ?').bind(colors).first();

/** The public shape of a palette. Hidden or unpublished palettes show no title or maker. */
export function card(row) {
  const published = row.published_at != null && row.hidden_at == null;
  return {
    colors: row.colors,
    title: published ? row.title : null,
    handle: published ? row.handle ?? null : null,
    likes: row.like_count ?? 0,
    publishedAt: published ? row.published_at : null,
  };
}

export const HANDLE_RE = /^[a-z0-9_]{3,24}$/;

// Names that would read as the site speaking. Matt can extend BLOCKED_WORDS with words to refuse anywhere.
const RESERVED = new Set([
  'admin', 'administrator', 'api', 'about', 'explore', 'library', 'login', 'logout', 'me', 'mod', 'moderator',
  'new', 'official', 'palette', 'palettes', 'privacy', 'root', 'settings', 'shop', 'signin', 'signup', 'staff',
  'support', 'system', 'terms', 'top', 'trending', 'mattcrump',
]);
export const BLOCKED_WORDS = [];

const containsBlocked = text => {
  const flat = text.toLowerCase().replace(/[^a-z0-9]/g, '');
  return BLOCKED_WORDS.some(word => flat.includes(word));
};

export function checkHandle(value) {
  const handle = String(value || '').trim().toLowerCase();
  if (!HANDLE_RE.test(handle)) throw new ApiError(400, 'handle');
  if (RESERVED.has(handle) || containsBlocked(handle)) throw new ApiError(400, 'handle_blocked');
  return handle;
}

export function checkTitle(value) {
  const title = String(value ?? '').replace(/\s+/g, ' ').trim();
  if (!title || [...title].length > 60) throw new ApiError(400, 'title');
  // Plain text only: no control characters. Pages render it with textContent, never as HTML.
  if (/[\u0000-\u001f\u007f]/.test(title)) throw new ApiError(400, 'title');
  if (containsBlocked(title)) throw new ApiError(400, 'title_blocked');
  return title;
}
