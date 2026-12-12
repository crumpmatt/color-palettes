// Sign-in without passwords: a 6-digit code by email, or Google. Both end with one session cookie.
import { ApiError, getCookie, now, randomToken, rateLimit, readJson, sha256 } from './http.js';

export const COOKIE = '__Host-session';
const SESSION_DAYS = 90;
const CODE_MINUTES = 10;
const MAX_ATTEMPTS = 5;
const SENDS_PER_HOUR = 5;
const EMAIL_RE = /^[^\s@]{1,64}@[^\s@]{1,255}\.[a-z]{2,}$/i;

export const isLocal = url => ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);

// ---------- sessions ----------

export async function currentUser(request, env) {
  const token = getCookie(request, COOKIE);
  if (!token) return null;
  const hash = await sha256(token);
  const row = await env.DB.prepare(
    `SELECT u.*, s.expires_at AS session_expires FROM sessions s JOIN users u ON u.id = s.user_id
     WHERE s.token_hash = ? AND s.expires_at > ?`).bind(hash, now()).first();
  if (!row || row.banned_at) return null;
  // Renew on use, at most once a day, so an active person stays signed in.
  const renewAt = now() + SESSION_DAYS * 86400;
  if (renewAt - row.session_expires > 86400) {
    await env.DB.prepare('UPDATE sessions SET expires_at = ? WHERE token_hash = ?').bind(renewAt, hash).run();
    row.renewCookie = token;
  }
  row.tokenHash = hash;
  return row;
}

export const sessionCookie = token =>
  `${COOKIE}=${token}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${SESSION_DAYS * 86400}`;
export const clearCookie = () => `${COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`;

async function startSession(env, userId) {
  const token = randomToken();
  await env.DB.batch([
    env.DB.prepare('DELETE FROM sessions WHERE user_id = ? AND expires_at <= ?').bind(userId, now()),
    env.DB.prepare('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)')
      .bind(await sha256(token), userId, now() + SESSION_DAYS * 86400),
  ]);
  return token;
}

export async function logout(env, user) {
  if (user) await env.DB.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(user.tokenHash).run();
}

// ---------- email codes ----------

const codeHash = (env, email, code) => sha256(`${email}:${code}:${env.AUTH_SECRET || ''}`);

function makeCode() {
  // Rejection sampling keeps every 6-digit code equally likely.
  const buf = new Uint32Array(1);
  do crypto.getRandomValues(buf); while (buf[0] >= 4_294_000_000);
  return String(buf[0] % 1_000_000).padStart(6, '0');
}

export function checkEmail(value) {
  const email = String(value || '').trim().toLowerCase();
  if (email.length > 254 || !EMAIL_RE.test(email)) throw new ApiError(400, 'email');
  return email;
}

async function verifyTurnstile(env, token, ip) {
  if (!env.TURNSTILE_SECRET) return; // not configured (local runs and tests)
  const body = new FormData();
  body.set('secret', env.TURNSTILE_SECRET);
  body.set('response', String(token || ''));
  if (ip) body.set('remoteip', ip);
  const res = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', { method: 'POST', body });
  const data = await res.json().catch(() => ({}));
  if (!data.success) throw new ApiError(403, 'turnstile');
}

async function sendCode(env, email, code) {
  const subject = `${code} is your Palette Social sign-in code`;
  const text = `Your sign-in code is ${code}\n\nIt works for ${CODE_MINUTES} minutes. If you didn't ask for it, ignore this email.`;
  if (env.EMAIL && env.EMAIL_FROM) {
    // Cloudflare Email Service (send_email binding). Swap in Resend here if the beta misbehaves.
    await env.EMAIL.send({ to: email, from: env.EMAIL_FROM, subject, text });
    return;
  }
  if (env.SHOW_CODES !== '1') throw new ApiError(503, 'email_off');
  console.log(`[dev] sign-in code for ${email}: ${code}`);
}

export async function requestCode(request, env) {
  const url = new URL(request.url);
  const body = await readJson(request);
  const email = checkEmail(body.email);
  const ip = request.headers.get('cf-connecting-ip');
  await rateLimit(env.RL_AUTH, `ip:${ip || 'local'}`);
  await verifyTurnstile(env, body.turnstile, ip);

  const t = now();
  const prior = await env.DB.prepare('SELECT window_at, sends FROM login_codes WHERE email = ?').bind(email).first();
  const sameHour = prior && t - prior.window_at < 3600;
  if (sameHour && prior.sends >= SENDS_PER_HOUR) throw new ApiError(429, 'rate_limited');

  const code = makeCode();
  await env.DB.prepare(
    `INSERT INTO login_codes (email, code_hash, expires_at, attempts, window_at, sends) VALUES (?, ?, ?, 0, ?, 1)
     ON CONFLICT (email) DO UPDATE SET code_hash = excluded.code_hash, expires_at = excluded.expires_at, attempts = 0,
       window_at = ?, sends = ?`)
    .bind(email, await codeHash(env, email, code), t + CODE_MINUTES * 60, t,
      sameHour ? prior.window_at : t, sameHour ? prior.sends + 1 : 1).run();
  await sendCode(env, email, code);
  // Local runs with no email binding hand the code back so the page can be tried without a mailbox.
  return { sent: true, ...(env.SHOW_CODES === '1' && isLocal(url) && !env.EMAIL ? { devCode: code } : {}) };
}

export async function verifyCode(request, env) {
  const body = await readJson(request);
  const email = checkEmail(body.email);
  const code = String(body.code || '').replace(/\D/g, '');
  await rateLimit(env.RL_AUTH, `ip:${request.headers.get('cf-connecting-ip') || 'local'}`);
  const row = await env.DB.prepare('SELECT * FROM login_codes WHERE email = ?').bind(email).first();
  if (!row || row.expires_at <= now() || row.attempts >= MAX_ATTEMPTS) throw new ApiError(400, 'code_expired');
  if (code.length !== 6 || (await codeHash(env, email, code)) !== row.code_hash) {
    await env.DB.prepare('UPDATE login_codes SET attempts = attempts + 1 WHERE email = ?').bind(email).run();
    throw new ApiError(400, row.attempts + 1 >= MAX_ATTEMPTS ? 'code_expired' : 'code_wrong');
  }
  // Burn the code but keep the hourly send count.
  await env.DB.prepare('UPDATE login_codes SET code_hash = \'\', expires_at = 0 WHERE email = ?').bind(email).run();

  let user = await env.DB.prepare('SELECT * FROM users WHERE email = ?').bind(email).first();
  if (!user) {
    user = await env.DB.prepare('INSERT INTO users (email, created_at) VALUES (?, ?) RETURNING *').bind(email, now()).first();
  }
  if (user.banned_at) throw new ApiError(403, 'banned');
  return { user, token: await startSession(env, user.id) };
}

// ---------- Google (OAuth code flow with PKCE) ----------

const GOOGLE_AUTH = 'https://accounts.google.com/o/oauth2/v2/auth';
const GOOGLE_TOKEN = 'https://oauth2.googleapis.com/token';

const b64url = bytes => btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const safeReturn = value => (typeof value === 'string' && /^\/(?!\/)[^\\]*$/.test(value) ? value : '/');

export const googleEnabled = env => Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET);

export async function googleStart(request, env) {
  if (!googleEnabled(env)) throw new ApiError(404, 'google_off');
  const url = new URL(request.url);
  const state = randomToken(24);
  const verifier = randomToken(48);
  const challenge = b64url(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)));
  await env.DB.batch([
    env.DB.prepare('DELETE FROM oauth_states WHERE expires_at <= ?').bind(now()),
    env.DB.prepare('INSERT INTO oauth_states (state, verifier, return_to, expires_at) VALUES (?, ?, ?, ?)')
      .bind(state, verifier, safeReturn(url.searchParams.get('return')), now() + 600),
  ]);
  const target = new URL(GOOGLE_AUTH);
  target.search = new URLSearchParams({
    client_id: env.GOOGLE_CLIENT_ID,
    redirect_uri: `${url.origin}/api/auth/google/callback`,
    response_type: 'code',
    scope: 'openid email',
    state,
    code_challenge: challenge,
    code_challenge_method: 'S256',
    prompt: 'select_account',
  });
  return Response.redirect(target.href, 302);
}

export async function googleCallback(request, env) {
  if (!googleEnabled(env)) throw new ApiError(404, 'google_off');
  const url = new URL(request.url);
  const state = url.searchParams.get('state') || '';
  const saved = await env.DB.prepare('DELETE FROM oauth_states WHERE state = ? RETURNING *').bind(state).first();
  if (!saved || saved.expires_at <= now() || !url.searchParams.get('code')) throw new ApiError(400, 'google_failed');

  const res = await fetch(GOOGLE_TOKEN, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      code: url.searchParams.get('code'),
      client_id: env.GOOGLE_CLIENT_ID,
      client_secret: env.GOOGLE_CLIENT_SECRET,
      redirect_uri: `${url.origin}/api/auth/google/callback`,
      grant_type: 'authorization_code',
      code_verifier: saved.verifier,
    }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.id_token) throw new ApiError(400, 'google_failed');
  // The ID token came straight from Google over TLS in exchange for our secret, so its claims can be read
  // without checking the signature (OpenID Connect Core 3.1.3.7).
  const claims = JSON.parse(atob(data.id_token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')));
  if (claims.aud !== env.GOOGLE_CLIENT_ID || !claims.sub) throw new ApiError(400, 'google_failed');
  const email = claims.email_verified ? String(claims.email).toLowerCase() : null;

  let user = await env.DB.prepare('SELECT * FROM users WHERE google_sub = ?').bind(claims.sub).first();
  if (!user && email) {
    user = await env.DB.prepare('UPDATE users SET google_sub = ? WHERE email = ? AND google_sub IS NULL RETURNING *')
      .bind(claims.sub, email).first();
  }
  if (!user) {
    // An email already tied to another Google account stays with that account.
    const taken = email && (await env.DB.prepare('SELECT 1 FROM users WHERE email = ?').bind(email).first());
    user = await env.DB.prepare('INSERT INTO users (email, google_sub, created_at) VALUES (?, ?, ?) RETURNING *')
      .bind(taken ? null : email, claims.sub, now()).first();
  }
  if (user.banned_at) throw new ApiError(403, 'banned');
  const token = await startSession(env, user.id);
  const back = new URL(saved.return_to, url.origin);
  back.searchParams.set('signed_in', '1');
  return new Response(null, { status: 302, headers: { location: back.pathname + back.search, 'set-cookie': sessionCookie(token) } });
}
