// JSON API under /api: palettes, hearts (public likes), bookmarks (private saves), publishing and Explore.
// Kept free of Workers-only APIs apart from the optional edge cache, so tests run it in Node on SQLite.
import { FAMILIES, maskFromNames } from '../public/families.js';
import {
  clearCookie, currentUser, googleCallback, googleEnabled, googleStart, logout, requestCode, sessionCookie, verifyCode,
} from './auth.js';
import { card, checkColors, checkHandle, checkTitle, ensurePalette, ensurePalettes, findPalette } from './db.js';
import {
  ApiError, PRIVATE, SHARED, decodeCursor, encodeCursor, errorResponse, json, now, rateLimit, readJson,
} from './http.js';

const PAGE = 48;
const MAX_SAVES = 1000;
const MAX_PUBLISHED = 500;
const MAX_IMPORT = 250;
const REPORTS_TO_HIDE = 3;

const LIST_FROM = 'FROM palettes p LEFT JOIN users u ON u.id = p.published_by';
const LIST_COLUMNS = 'p.id, p.colors, p.title, p.published_at, p.hidden_at, p.like_count, p.trend_score, u.handle';

// Keyset pagination per sort: [sort column, cursor values from a row].
const SORTS = {
  new: { order: 'p.published_at DESC, p.id DESC', key: 'p.published_at', values: r => [r.published_at, r.id] },
  top: { order: 'p.like_count DESC, p.id DESC', key: 'p.like_count', values: r => [r.like_count, r.id] },
  trending: { order: 'p.trend_score DESC, p.id DESC', key: 'p.trend_score', values: r => [r.trend_score, r.id] },
};

function page(rows, values) {
  const more = rows.length > PAGE;
  const items = rows.slice(0, PAGE);
  return { items: items.map(card), cursor: more ? encodeCursor(values(items[items.length - 1])) : null };
}

async function listPalettes(env, url) {
  const sort = SORTS[url.searchParams.get('sort') || 'new'];
  if (!sort) throw new ApiError(400, 'sort');
  const where = ['p.published_at IS NOT NULL', 'p.hidden_at IS NULL'];
  const binds = [];
  const hue = url.searchParams.get('hue');
  if (hue) {
    const mask = maskFromNames(hue.split(','));
    if (!mask) throw new ApiError(400, 'hue');
    where.push('p.hues & ? = ?'); // more than one family means "has all of these"
    binds.push(mask, mask);
  }
  const cursor = decodeCursor(url.searchParams.get('cursor'), 2);
  if (cursor) {
    where.push(`(${sort.key} < ? OR (${sort.key} = ? AND p.id < ?))`);
    binds.push(cursor[0], cursor[0], cursor[1]);
  }
  const { results } = await env.DB.prepare(
    `SELECT ${LIST_COLUMNS} ${LIST_FROM} WHERE ${where.join(' AND ')} ORDER BY ${sort.order} LIMIT ${PAGE + 1}`)
    .bind(...binds).all();
  return page(results, sort.values);
}

async function userPalettes(env, url, handle) {
  const maker = await env.DB.prepare('SELECT id, handle FROM users WHERE handle = ? AND banned_at IS NULL')
    .bind(String(handle).toLowerCase()).first();
  if (!maker) throw new ApiError(404, 'not_found');
  const cursor = decodeCursor(url.searchParams.get('cursor'), 2);
  const { results } = await env.DB.prepare(
    `SELECT ${LIST_COLUMNS} ${LIST_FROM} WHERE p.published_by = ? AND p.hidden_at IS NULL
     ${cursor ? 'AND (p.published_at < ? OR (p.published_at = ? AND p.id < ?))' : ''}
     ORDER BY p.published_at DESC, p.id DESC LIMIT ${PAGE + 1}`)
    .bind(maker.id, ...(cursor ? [cursor[0], cursor[0], cursor[1]] : [])).all();
  return { handle: maker.handle, ...page(results, SORTS.new.values) };
}

/** Bookmarks or likes of one person, newest first. */
async function myList(env, url, user, table) {
  const at = table === 'saves' ? 'saved_at' : 'liked_at';
  const cursor = decodeCursor(url.searchParams.get('cursor'), 2);
  const { results } = await env.DB.prepare(
    `SELECT ${LIST_COLUMNS}, x.${at} AS at FROM ${table} x JOIN palettes p ON p.id = x.palette_id
     LEFT JOIN users u ON u.id = p.published_by
     WHERE x.user_id = ? ${cursor ? `AND (x.${at} < ? OR (x.${at} = ? AND p.id < ?))` : ''}
     ORDER BY x.${at} DESC, p.id DESC LIMIT ${PAGE + 1}`)
    .bind(user.id, ...(cursor ? [cursor[0], cursor[0], cursor[1]] : [])).all();
  const result = page(results, r => [r.at, r.id]);
  result.items.forEach((item, i) => { item.at = results[i].at; });
  return result;
}

async function getPalette(env, colors) {
  const row = await env.DB.prepare(`SELECT ${LIST_COLUMNS} ${LIST_FROM} WHERE p.colors = ?`).bind(colors).first();
  return row ? card(row) : { colors, title: null, handle: null, likes: 0, publishedAt: null };
}

async function likeCount(env, id) {
  const row = await env.DB.prepare('SELECT like_count FROM palettes WHERE id = ?').bind(id).first();
  return row?.like_count ?? 0;
}

async function setLike(env, user, colors, liked) {
  await rateLimit(env.RL_WRITES, `u:${user.id}`);
  if (liked) {
    const id = await ensurePalette(env.DB, colors);
    // The like and its count change together; a repeat PUT inserts nothing and adds 0.
    await env.DB.batch([
      env.DB.prepare('INSERT OR IGNORE INTO likes (user_id, palette_id, liked_at) VALUES (?, ?, ?)').bind(user.id, id, now()),
      env.DB.prepare('UPDATE palettes SET like_count = like_count + changes() WHERE id = ?').bind(id),
    ]);
    return { liked: true, likes: await likeCount(env, id) };
  }
  const row = await findPalette(env.DB, colors);
  if (!row) return { liked: false, likes: 0 };
  await env.DB.batch([
    env.DB.prepare('DELETE FROM likes WHERE user_id = ? AND palette_id = ?').bind(user.id, row.id),
    env.DB.prepare('UPDATE palettes SET like_count = like_count - changes() WHERE id = ?').bind(row.id),
  ]);
  return { liked: false, likes: await likeCount(env, row.id) };
}

async function saveCount(env, user) {
  const row = await env.DB.prepare('SELECT COUNT(*) AS n FROM saves WHERE user_id = ?').bind(user.id).first();
  return row.n;
}

async function setSave(env, user, colors, saved, savedAt) {
  await rateLimit(env.RL_WRITES, `u:${user.id}`);
  if (saved) {
    const id = await ensurePalette(env.DB, colors);
    const exists = await env.DB.prepare('SELECT 1 FROM saves WHERE user_id = ? AND palette_id = ?').bind(user.id, id).first();
    if (exists && savedAt == null) return { saved: true }; // a repeat PUT keeps its place
    if (!exists && (await saveCount(env, user)) >= MAX_SAVES) throw new ApiError(409, 'limit', { max: MAX_SAVES });
    // Undo re-sends the old savedAt so the palette goes back to its old place in the library.
    const at = Number.isInteger(savedAt) && savedAt > 0 && savedAt <= now() ? savedAt : now();
    await env.DB.prepare(
      'INSERT INTO saves (user_id, palette_id, saved_at) VALUES (?, ?, ?) ON CONFLICT DO UPDATE SET saved_at = excluded.saved_at')
      .bind(user.id, id, at).run();
    return { saved: true };
  }
  const row = await findPalette(env.DB, colors);
  if (row) await env.DB.prepare('DELETE FROM saves WHERE user_id = ? AND palette_id = ?').bind(user.id, row.id).run();
  return { saved: false };
}

async function importSaves(env, user, body) {
  if (!Array.isArray(body.colors) || body.colors.length > MAX_IMPORT) throw new ApiError(400, 'body');
  const list = [...new Set(body.colors.map(checkColors))];
  if (list.length) {
    const ids = await ensurePalettes(env.DB, list);
    const { results } = await env.DB.prepare('SELECT palette_id FROM saves WHERE user_id = ?').bind(user.id).all();
    const have = new Set(results.map(r => r.palette_id));
    const fresh = list.filter(c => !have.has(ids.get(c)));
    const room = MAX_SAVES - have.size;
    // Guest saves are newest first; keep that order by stepping saved_at back one second per item.
    const t = now();
    const rows = fresh.slice(0, Math.max(0, room));
    if (rows.length) {
      await env.DB.batch(rows.map((colors, i) => env.DB.prepare(
        'INSERT OR IGNORE INTO saves (user_id, palette_id, saved_at) VALUES (?, ?, ?)').bind(user.id, ids.get(colors), t - i)));
    }
    if (rows.length < fresh.length) return { imported: rows.length, skipped: fresh.length - rows.length, error: 'limit' };
    return { imported: rows.length, skipped: 0 };
  }
  return { imported: 0, skipped: 0 };
}

async function publish(env, user, colors, body) {
  if (!user.handle) throw new ApiError(403, 'handle_needed');
  await rateLimit(env.RL_PUBLISH, `u:${user.id}`);
  const title = checkTitle(body.title);
  const id = await ensurePalette(env.DB, colors);
  const existing = await env.DB.prepare('SELECT published_by, hidden_at FROM palettes WHERE id = ?').bind(id).first();
  if (existing.hidden_at) throw new ApiError(403, 'hidden');
  const mine = await env.DB.prepare('SELECT COUNT(*) AS n FROM palettes WHERE published_by = ?').bind(user.id).first();
  if (mine.n >= MAX_PUBLISHED) throw new ApiError(409, 'limit', { max: MAX_PUBLISHED });
  // First publisher gets the credit; later calls by the same person can retitle it.
  const row = await env.DB.prepare(
    `UPDATE palettes SET title = ?, published_by = ?, published_at = COALESCE(published_at, ?)
     WHERE id = ? AND (published_at IS NULL OR published_by = ?) RETURNING id`)
    .bind(title, user.id, now(), id, user.id).first();
  const palette = await getPalette(env, colors);
  if (!row) throw new ApiError(409, 'already_published', { palette });
  return { palette };
}

async function report(env, user, colors) {
  await rateLimit(env.RL_WRITES, `u:${user.id}`);
  const row = await findPalette(env.DB, colors);
  if (!row || row.published_at == null) throw new ApiError(404, 'not_found');
  await env.DB.batch([
    env.DB.prepare('INSERT OR IGNORE INTO reports (palette_id, user_id, created_at) VALUES (?, ?, ?)').bind(row.id, user.id, now()),
    env.DB.prepare(`UPDATE palettes SET hidden_at = ? WHERE id = ? AND hidden_at IS NULL
      AND (SELECT COUNT(*) FROM reports WHERE palette_id = ?) >= ?`).bind(now(), row.id, row.id, REPORTS_TO_HIDE),
  ]);
  return { reported: true };
}

async function me(env, user) {
  const counts = await env.DB.prepare(
    `SELECT (SELECT COUNT(*) FROM saves WHERE user_id = ?1) AS saves, (SELECT COUNT(*) FROM likes WHERE user_id = ?1) AS likes,
       (SELECT COUNT(*) FROM palettes WHERE published_by = ?1) AS published`).bind(user.id).first();
  return { user: { id: user.id, handle: user.handle, email: user.email, counts }, ...signInOptions(env) };
}

const signInOptions = env => ({ google: googleEnabled(env), turnstile: env.TURNSTILE_SITE_KEY || null });

async function setHandle(env, user, body) {
  const handle = checkHandle(body.handle);
  const taken = await env.DB.prepare('SELECT id FROM users WHERE handle = ? AND id != ?').bind(handle, user.id).first();
  if (taken) throw new ApiError(409, 'handle_taken');
  await env.DB.prepare('UPDATE users SET handle = ? WHERE id = ?').bind(handle, user.id).run();
  return me(env, { ...user, handle });
}

async function deleteAccount(env, user) {
  // Likes come off the counts; published palettes stay up without a maker, since others may have hearted them.
  await env.DB.batch([
    env.DB.prepare(`UPDATE palettes SET like_count = like_count - 1
      WHERE id IN (SELECT palette_id FROM likes WHERE user_id = ?)`).bind(user.id),
    env.DB.prepare('UPDATE palettes SET published_by = NULL WHERE published_by = ?').bind(user.id),
    env.DB.prepare('DELETE FROM users WHERE id = ?').bind(user.id),
  ]);
  return { deleted: true };
}

// ---------- routing ----------

const isWrite = method => !['GET', 'HEAD', 'OPTIONS'].includes(method);

/** Writes need a matching Origin header; with SameSite=Lax cookies that covers CSRF without tokens. */
function checkOrigin(request, url) {
  if (request.headers.get('origin') !== url.origin) throw new ApiError(403, 'origin');
}

function needUser(request, user) {
  if (!user) throw new ApiError(401, 'sign_in');
  // A stale tab that still thinks someone else is signed in must not write to this account.
  const claimed = request.headers.get('x-account');
  if (claimed && claimed !== String(user.id)) throw new ApiError(403, 'account_changed');
  return user;
}

async function route(request, env, url, ctx) {
  const path = url.pathname.replace(/\/+$/, '');
  const method = request.method;
  const parts = path.split('/').slice(2); // after "/api"
  if (isWrite(method)) checkOrigin(request, url);

  // Public, cacheable reads.
  if (method === 'GET' && path === '/api/palettes') return cached(request, ctx, () => listPalettes(env, url));
  if (method === 'GET' && parts[0] === 'palettes' && parts.length === 2) {
    const colors = checkColors(parts[1]);
    return cached(request, ctx, () => getPalette(env, colors));
  }
  if (method === 'GET' && parts[0] === 'users' && parts[2] === 'palettes' && parts.length === 3) {
    return cached(request, ctx, () => userPalettes(env, url, parts[1]));
  }
  if (method === 'GET' && path === '/api/families') return json({ families: FAMILIES }, { cache: SHARED });

  // Sign-in.
  if (method === 'POST' && path === '/api/auth/email') return json(await requestCode(request, env));
  if (method === 'POST' && path === '/api/auth/email/verify') {
    const { user, token } = await verifyCode(request, env);
    const body = await me(env, user);
    return json(body, { headers: { 'set-cookie': sessionCookie(token) } });
  }
  if (method === 'GET' && path === '/api/auth/google') return googleStart(request, env);
  if (method === 'GET' && path === '/api/auth/google/callback') return googleCallback(request, env);

  const user = await currentUser(request, env);
  const respond = (data, init) => {
    const res = json(data, init);
    if (user?.renewCookie) res.headers.append('set-cookie', sessionCookie(user.renewCookie));
    return res;
  };

  if (method === 'POST' && path === '/api/auth/logout') {
    await logout(env, user);
    return json({ user: null }, { headers: { 'set-cookie': clearCookie() } });
  }
  if (method === 'GET' && path === '/api/me') {
    return user ? respond(await me(env, user)) : json({ user: null, ...signInOptions(env) });
  }
  if (method === 'GET' && parts[0] === 'me' && parts[1] === 'palettes' && parts.length === 3) {
    const colors = checkColors(parts[2]);
    if (!user) return json({ liked: false, saved: false, signedIn: false });
    const row = await env.DB.prepare(
      `SELECT EXISTS(SELECT 1 FROM likes l WHERE l.user_id = ?1 AND l.palette_id = p.id) AS liked,
              EXISTS(SELECT 1 FROM saves s WHERE s.user_id = ?1 AND s.palette_id = p.id) AS saved,
              p.published_by = ?1 AS mine
       FROM palettes p WHERE p.colors = ?2`).bind(user.id, colors).first();
    return respond({ liked: !!row?.liked, saved: !!row?.saved, mine: !!row?.mine, signedIn: true });
  }
  if (method === 'GET' && path === '/api/me/marks') {
    // Which of up to 100 palettes (one Explore page) I hearted or bookmarked, in one request.
    const list = (url.searchParams.get('colors') || '').split(',').filter(Boolean);
    if (list.length > 100) throw new ApiError(400, 'colors');
    const colors = list.map(checkColors);
    if (!user || !colors.length) return json({ liked: [], saved: [] });
    const marks = { liked: [], saved: [] };
    for (const [table, key] of [['likes', 'liked'], ['saves', 'saved']]) {
      const { results } = await env.DB.prepare(
        `SELECT p.colors FROM ${table} x JOIN palettes p ON p.id = x.palette_id
         WHERE x.user_id = ? AND p.colors IN (${colors.map(() => '?').join(',')})`).bind(user.id, ...colors).all();
      marks[key] = results.map(r => r.colors);
    }
    return respond(marks);
  }
  if (method === 'GET' && path === '/api/me/saves') return respond(await myList(env, url, needUser(request, user), 'saves'));
  if (method === 'GET' && path === '/api/me/likes') return respond(await myList(env, url, needUser(request, user), 'likes'));
  if (method === 'PUT' && path === '/api/me/handle') return respond(await setHandle(env, needUser(request, user), await readJson(request)));
  if (method === 'DELETE' && path === '/api/me') {
    await deleteAccount(env, needUser(request, user));
    return json({ user: null }, { headers: { 'set-cookie': clearCookie() } });
  }

  if (parts[0] === 'likes' && parts.length === 2 && (method === 'PUT' || method === 'DELETE')) {
    return respond(await setLike(env, needUser(request, user), checkColors(parts[1]), method === 'PUT'));
  }
  if (path === '/api/saves/import' && method === 'POST') {
    return respond(await importSaves(env, needUser(request, user), await readJson(request)));
  }
  if (parts[0] === 'saves' && parts.length === 2 && (method === 'PUT' || method === 'DELETE')) {
    const u = needUser(request, user);
    const colors = checkColors(parts[1]);
    const body = method === 'PUT' && request.headers.get('content-type') ? await readJson(request) : {};
    return respond(await setSave(env, u, colors, method === 'PUT', body.savedAt));
  }
  if (parts[0] === 'palettes' && parts[2] === 'publish' && method === 'PUT') {
    return respond(await publish(env, needUser(request, user), checkColors(parts[1]), await readJson(request)));
  }
  if (parts[0] === 'palettes' && parts[2] === 'report' && method === 'POST') {
    return respond(await report(env, needUser(request, user), checkColors(parts[1])));
  }
  throw new ApiError(404, 'not_found');
}

/** Public lists are cached at the edge for 60 s, keyed by the full URL. No-op outside Workers. */
async function cached(request, ctx, load) {
  const cache = globalThis.caches?.default;
  const hit = cache && (await cache.match(request));
  if (hit) return hit;
  const res = json(await load(), { cache: SHARED });
  if (cache && ctx?.waitUntil) ctx.waitUntil(cache.put(request, res.clone()));
  return res;
}

export async function handleApi(request, env, ctx) {
  const url = new URL(request.url);
  try {
    return await route(request, env, url, ctx);
  } catch (err) {
    if (err instanceof ApiError) return errorResponse(err);
    console.error(err);
    return json({ error: 'server' }, { status: 500, cache: PRIVATE });
  }
}
