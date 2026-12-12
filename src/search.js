// GET /api/search?hex=ff9592[,8fd3ff,...]&cursor=48
// Published palettes that contain a color near every searched hex, closest first (ΔE in OKLab).
// Needs the palettes table (migrations/0001_init.sql) and palette_colors (migrations/0100_palette_colors.sql).
import {
  MAX_QUERY_COLORS, RADIUS, cellsNear, hexToOklab, paletteColorRows, parseQuery, rankPalettes,
} from '../public/palette-search.js';

export const PAGE_SIZE = 48;
// Palettes scored per search. Past this many near matches the tail is not worth paging through.
const MAX_CANDIDATES = 2000;

// Statements that index one palette for search. Add them to the batch that creates the palettes
// row (ensurePalettes in src/db.js), after the row's id is known.
export function paletteColorStatements(db, paletteId, colors) {
  return paletteColorRows(colors).map(row => db
    .prepare('INSERT OR IGNORE INTO palette_colors (palette_id, pos, l, a, b, cell) VALUES (?, ?, ?, ?, ?, ?)')
    .bind(paletteId, row.pos, row.l, row.a, row.b, row.cell));
}

const json = (body, status = 200, cache = 'public, max-age=60') => new Response(JSON.stringify(body), {
  status,
  headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': cache },
});

export async function handleSearch(request, env) {
  const url = new URL(request.url);
  const query = parseQuery(url.searchParams.get('hex'));
  if (!query.length) return json({ error: 'hex', message: `Give 1 to ${MAX_QUERY_COLORS} hex colors.` }, 400, 'no-store');
  if (!env.DB) return json({ error: 'unavailable' }, 503, 'no-store');
  const offset = Math.max(0, Number.parseInt(url.searchParams.get('cursor') || '0', 10) || 0);

  // Only the first color narrows rows in SQL; every color is checked when ranking.
  // Cells are integers computed here, so they go in the SQL as literals: D1 caps bound parameters at 100.
  const lab = hexToOklab(query[0]);
  const cells = cellsNear(lab).join(',');
  const { results } = await env.DB.prepare(`
    SELECT p.colors, p.title, u.handle, p.like_count AS likes, p.published_at AS publishedAt
    FROM palettes p LEFT JOIN users u ON u.id = p.published_by
    WHERE p.published_at IS NOT NULL AND p.hidden_at IS NULL AND p.id IN (
      SELECT palette_id FROM palette_colors
      WHERE cell IN (${cells})
        AND l BETWEEN ?1 AND ?2 AND a BETWEEN ?3 AND ?4 AND b BETWEEN ?5 AND ?6
    )
    ORDER BY p.like_count DESC
    LIMIT ${MAX_CANDIDATES}`)
    .bind(lab.l - RADIUS, lab.l + RADIUS, lab.a - RADIUS, lab.a + RADIUS, lab.b - RADIUS, lab.b + RADIUS)
    .all();

  const ranked = rankPalettes(query, results);
  const page = ranked.slice(offset, offset + PAGE_SIZE).map(({ colors, title, handle, likes, publishedAt, score, matches }) => ({
    colors, title, handle, likes, publishedAt,
    distance: Math.round(score * 1000) / 1000,
    // For each searched color, which palette color matched and how far it is.
    matches: matches.map(m => ({ index: m.index, distance: Math.round(m.distance * 1000) / 1000 })),
  }));
  const next = offset + PAGE_SIZE < ranked.length ? String(offset + PAGE_SIZE) : null;
  return json({ query, items: page, cursor: next, total: ranked.length });
}
