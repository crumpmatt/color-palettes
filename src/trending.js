// Trending: hearts in the last 7 days, each worth 0.5^(age_hours / 48). Run by the 15-minute cron.
// Only palettes hearted in that window get a score; everything else falls back to 0.

const WINDOW = 7 * 86400;
const HALF_LIFE_HOURS = 48;

export function trendScores(likes, at) {
  const scores = new Map();
  for (const { palette_id: id, liked_at: t } of likes) {
    const ageHours = Math.max(0, at - t) / 3600;
    scores.set(id, (scores.get(id) || 0) + 0.5 ** (ageHours / HALF_LIFE_HOURS));
  }
  return scores;
}

export async function updateTrending(db, at = Math.floor(Date.now() / 1000)) {
  const { results } = await db.prepare('SELECT palette_id, liked_at FROM likes WHERE liked_at > ?').bind(at - WINDOW).all();
  const scores = trendScores(results, at);
  // One batch is one transaction, so readers never see the reset without the new scores.
  const statements = [db.prepare('UPDATE palettes SET trend_score = 0 WHERE trend_score > 0')];
  for (const [id, score] of scores) {
    statements.push(db.prepare('UPDATE palettes SET trend_score = ? WHERE id = ?').bind(Math.round(score * 1e6) / 1e6, id));
  }
  await db.batch(statements);
  return scores.size;
}
