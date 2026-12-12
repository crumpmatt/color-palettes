// Static files in public/ are served first. Only requests with no matching file reach this Worker.
// A palette link like /ff9592-feba7e-f9e77b opens the generator with those colors; GET /api/search is search by color (src/search.js); anything else is a 404.
import { parsePalette } from '../public/color.js';
import { handleSearch } from './search.js';

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === '/api/search' && request.method === 'GET') return handleSearch(request, env);
    if (parsePalette(url.pathname)) {
      return env.ASSETS.fetch(new URL('/generate', url));
    }
    return new Response('Not found', { status: 404, headers: { 'content-type': 'text/plain; charset=utf-8' } });
  },
};
