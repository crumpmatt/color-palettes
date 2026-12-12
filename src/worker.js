// Static files in public/ are served first. Only requests with no matching file reach this Worker:
// /api/* is the JSON API, /p/<colors> is a palette's page, and /<colors> opens the generator with those colors.
import { parsePalette } from '../public/color.js';
import { handleApi } from './api.js';
import { updateTrending } from './trending.js';

const notFound = () =>
  new Response('Not found', { status: 404, headers: { 'content-type': 'text/plain; charset=utf-8' } });

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (url.pathname.startsWith('/api/')) return handleApi(request, env, ctx);
    if (url.pathname.startsWith('/p/')) {
      const colors = parsePalette(url.pathname.slice(3));
      if (!colors) return notFound();
      const res = new Response((await env.ASSETS.fetch(new URL('/palette', url))).body, {
        headers: { 'content-type': 'text/html; charset=utf-8' },
      });
      // Any combination has a page, but only published ones are for search engines.
      const row = await env.DB.prepare('SELECT 1 FROM palettes WHERE colors = ? AND published_at IS NOT NULL AND hidden_at IS NULL')
        .bind(colors.join('-')).first();
      if (!row) res.headers.set('x-robots-tag', 'noindex');
      return res;
    }
    if (url.pathname.startsWith('/u/')) return env.ASSETS.fetch(new URL('/profile', url));
    if (parsePalette(url.pathname)) return env.ASSETS.fetch(new URL('/generate', url));
    return notFound();
  },

  async scheduled(event, env, ctx) {
    ctx.waitUntil(updateTrending(env.DB));
  },
};
