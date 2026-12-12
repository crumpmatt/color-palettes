// Small HTTP helpers shared by the API modules. Error codes follow print-favorites:
// {error: "limit" | "sign_in" | "body" | "account_changed" | ...} with a matching status.

export class ApiError extends Error {
  constructor(status, code, extra = {}) {
    super(code);
    this.status = status;
    this.code = code;
    this.extra = extra;
  }
}

export const PRIVATE = 'private, no-store';
export const SHARED = 'public, max-age=60';

export function json(data, { status = 200, cache = PRIVATE, headers = {} } = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': cache, ...headers },
  });
}

export const errorResponse = err =>
  json({ error: err.code, ...err.extra }, { status: err.status, headers: err.status === 429 ? { 'retry-after': '60' } : {} });

const MAX_BODY = 8 * 1024;

/** Parses a JSON body: content-type must be JSON and the body at most 8 KB. */
export async function readJson(request) {
  const type = request.headers.get('content-type') || '';
  if (!type.toLowerCase().startsWith('application/json')) throw new ApiError(415, 'body');
  const length = Number(request.headers.get('content-length') || 0);
  if (length > MAX_BODY) throw new ApiError(413, 'body');
  const text = await request.text();
  if (text.length > MAX_BODY) throw new ApiError(413, 'body');
  if (!text) return {};
  try {
    const data = JSON.parse(text);
    if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error();
    return data;
  } catch {
    throw new ApiError(400, 'body');
  }
}

export function getCookie(request, name) {
  const header = request.headers.get('cookie') || '';
  for (const part of header.split(/;\s*/)) {
    const eq = part.indexOf('=');
    if (eq > 0 && part.slice(0, eq) === name) return decodeURIComponent(part.slice(eq + 1));
  }
  return null;
}

// Keyset cursors: the sort values of the last row on the page, as URL-safe base64 JSON.
export const encodeCursor = values =>
  btoa(JSON.stringify(values)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

export function decodeCursor(text, length) {
  if (!text) return null;
  try {
    const values = JSON.parse(atob(text.replace(/-/g, '+').replace(/_/g, '/')));
    if (Array.isArray(values) && values.length === length && values.every(v => typeof v === 'number')) return values;
  } catch {}
  throw new ApiError(400, 'cursor');
}

export const now = () => Math.floor(Date.now() / 1000);

const hex = bytes => [...new Uint8Array(bytes)].map(b => b.toString(16).padStart(2, '0')).join('');
export const sha256 = async text => hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)));

export function randomToken(bytes = 32) {
  const data = crypto.getRandomValues(new Uint8Array(bytes));
  return btoa(String.fromCharCode(...data)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** Optional Workers Rate Limiting binding; does nothing when the binding is not configured. */
export async function rateLimit(binding, key) {
  if (!binding) return;
  const { success } = await binding.limit({ key });
  if (!success) throw new ApiError(429, 'rate_limited');
}
