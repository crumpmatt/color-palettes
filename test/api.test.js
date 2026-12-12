import assert from 'node:assert/strict';
import { test } from 'node:test';
import { handleApi } from '../src/api.js';
import { trendScores, updateTrending } from '../src/trending.js';
import { huesMask, shopFamily, shopUrl } from '../public/families.js';
import { makeD1 } from './d1.js';

const ORIGIN = 'http://localhost:8787';

function setup() {
  const env = { DB: makeD1(), SHOW_CODES: '1', AUTH_SECRET: 'test' };
  const call = async (method, path, { body, cookie, headers = {} } = {}) => {
    const init = { method, headers: { ...headers } };
    if (method !== 'GET') init.headers.origin ??= ORIGIN;
    if (cookie) init.headers.cookie = cookie;
    if (body !== undefined) {
      init.headers['content-type'] = 'application/json';
      init.body = JSON.stringify(body);
    }
    const res = await handleApi(new Request(ORIGIN + path, init), env, {});
    return { status: res.status, data: await res.json(), res };
  };
  const signIn = async (email, handle) => {
    const sent = await call('POST', '/api/auth/email', { body: { email } });
    assert.equal(sent.status, 200);
    const ok = await call('POST', '/api/auth/email/verify', { body: { email, code: sent.data.devCode } });
    assert.equal(ok.status, 200);
    const cookie = ok.res.headers.get('set-cookie').split(';')[0];
    if (handle) assert.equal((await call('PUT', '/api/me/handle', { body: { handle }, cookie })).status, 200);
    return { cookie, id: ok.data.user.id };
  };
  return { env, call, signIn };
}

const A = 'ff9592-feba7e-f9e77b';
const B = '95d7fe-bcb2ff';
const C = '000000-ffffff';

test('sign-in by email code sets a session; wrong codes burn it after 5 tries', async () => {
  const { call, signIn } = setup();
  assert.deepEqual((await call('GET', '/api/me')).data.user, null);
  const { cookie } = await signIn('Ann@Example.com');
  const me = await call('GET', '/api/me', { cookie });
  assert.equal(me.data.user.email, 'ann@example.com');
  assert.equal(me.data.user.handle, null);

  const sent = await call('POST', '/api/auth/email', { body: { email: 'bob@example.com' } });
  for (let i = 0; i < 4; i++) {
    const bad = await call('POST', '/api/auth/email/verify', { body: { email: 'bob@example.com', code: '000000' === sent.data.devCode ? '111111' : '000000' } });
    assert.equal(bad.data.error, i === 4 ? 'code_expired' : 'code_wrong');
  }
  const fifth = await call('POST', '/api/auth/email/verify', { body: { email: 'bob@example.com', code: 'xxxxxx' } });
  assert.equal(fifth.data.error, 'code_expired');
  const late = await call('POST', '/api/auth/email/verify', { body: { email: 'bob@example.com', code: sent.data.devCode } });
  assert.equal(late.data.error, 'code_expired');

  await call('POST', '/api/auth/logout', { cookie });
  assert.equal((await call('GET', '/api/me', { cookie })).data.user, null);
});

test('at most 5 code emails per address per hour', async () => {
  const { call } = setup();
  for (let i = 0; i < 5; i++) assert.equal((await call('POST', '/api/auth/email', { body: { email: 'c@example.com' } })).status, 200);
  assert.equal((await call('POST', '/api/auth/email', { body: { email: 'c@example.com' } })).data.error, 'rate_limited');
});

test('codes are not shown off localhost, and email must be configured', async () => {
  const { env } = setup();
  const res = await handleApi(new Request('https://palettes.example/api/auth/email', {
    method: 'POST', headers: { origin: 'https://palettes.example', 'content-type': 'application/json' },
    body: JSON.stringify({ email: 'd@example.com' }),
  }), { ...env, SHOW_CODES: undefined }, {});
  assert.equal((await res.json()).error, 'email_off');
});

test('hearts are idempotent and counted; bookmarks are private and counted nowhere', async () => {
  const { call, signIn } = setup();
  const ann = await signIn('ann@example.com');
  const bob = await signIn('bob@example.com');

  assert.equal((await call('PUT', `/api/likes/${A}`)).data.error, 'sign_in');
  assert.deepEqual((await call('PUT', `/api/likes/${A}`, { cookie: ann.cookie })).data, { liked: true, likes: 1 });
  assert.deepEqual((await call('PUT', `/api/likes/${A}`, { cookie: ann.cookie })).data, { liked: true, likes: 1 });
  assert.deepEqual((await call('PUT', `/api/likes/${A}`, { cookie: bob.cookie })).data, { liked: true, likes: 2 });
  assert.deepEqual((await call('DELETE', `/api/likes/${A}`, { cookie: bob.cookie })).data, { liked: false, likes: 1 });
  assert.deepEqual((await call('DELETE', `/api/likes/${A}`, { cookie: bob.cookie })).data, { liked: false, likes: 1 });

  await call('PUT', `/api/saves/${B}`, { cookie: bob.cookie });
  assert.equal((await call('GET', `/api/palettes/${B}`)).data.likes, 0);
  const state = await call('GET', `/api/me/palettes/${B}`, { cookie: bob.cookie });
  assert.deepEqual([state.data.liked, state.data.saved], [false, true]);
  assert.deepEqual((await call('GET', `/api/me/palettes/${B}`, { cookie: ann.cookie })).data.saved, false);
  assert.deepEqual((await call('GET', '/api/me/saves', { cookie: bob.cookie })).data.items.map(i => i.colors), [B]);
  assert.deepEqual((await call('GET', '/api/me/likes', { cookie: ann.cookie })).data.items.map(i => i.colors), [A]);
});

test('bad colors, missing origin and stale accounts are refused', async () => {
  const { call, signIn } = setup();
  const ann = await signIn('ann@example.com');
  assert.equal((await call('PUT', '/api/likes/FF9592', { cookie: ann.cookie })).data.error, 'colors');
  assert.equal((await call('PUT', '/api/likes/ff9592-zzzzzz', { cookie: ann.cookie })).data.error, 'colors');
  assert.equal((await call('PUT', `/api/likes/${A}`, { cookie: ann.cookie, headers: { origin: 'https://evil.example' } })).data.error, 'origin');
  assert.equal((await call('PUT', `/api/likes/${A}`, { cookie: ann.cookie, headers: { 'x-account': '999' } })).data.error, 'account_changed');
  assert.equal((await call('PUT', `/api/likes/${A}`, { cookie: ann.cookie, headers: { 'x-account': String(ann.id) } })).status, 200);
});

test('guest bookmarks import keeps order, skips repeats, and undo restores a place', async () => {
  const { call, signIn } = setup();
  const ann = await signIn('ann@example.com');
  await call('PUT', `/api/saves/${C}`, { cookie: ann.cookie });
  const imported = await call('POST', '/api/saves/import', { cookie: ann.cookie, body: { colors: [A, B, C, A] } });
  assert.deepEqual(imported.data, { imported: 2, skipped: 0 });
  const lib = (await call('GET', '/api/me/saves', { cookie: ann.cookie })).data.items;
  const order = lib.map(i => i.colors);
  assert.deepEqual([...order].sort(), [A, B, C].sort());
  assert.ok(order.indexOf(A) < order.indexOf(B), 'guest order kept: A was newer than B');
  const oldAt = lib.find(i => i.colors === B).at;
  await call('DELETE', `/api/saves/${B}`, { cookie: ann.cookie });
  await call('PUT', `/api/saves/${B}`, { cookie: ann.cookie, body: { savedAt: oldAt } });
  assert.equal((await call('GET', '/api/me/saves', { cookie: ann.cookie })).data.items.find(i => i.colors === B).at, oldAt);
  assert.equal((await call('POST', '/api/saves/import', { cookie: ann.cookie, body: { colors: ['nope'] } })).data.error, 'colors');
});

test('publishing needs a handle; the first publisher keeps the credit', async () => {
  const { call, signIn } = setup();
  const ann = await signIn('ann@example.com');
  assert.equal((await call('PUT', `/api/palettes/${A}/publish`, { cookie: ann.cookie, body: { title: 'Sherbet' } })).data.error, 'handle_needed');
  assert.equal((await call('PUT', '/api/me/handle', { cookie: ann.cookie, body: { handle: 'admin' } })).data.error, 'handle_blocked');
  assert.equal((await call('PUT', '/api/me/handle', { cookie: ann.cookie, body: { handle: 'a b' } })).data.error, 'handle');
  await call('PUT', '/api/me/handle', { cookie: ann.cookie, body: { handle: 'ann' } });
  const bob = await signIn('bob@example.com');
  assert.equal((await call('PUT', '/api/me/handle', { cookie: bob.cookie, body: { handle: 'ANN' } })).data.error, 'handle_taken');
  await call('PUT', '/api/me/handle', { cookie: bob.cookie, body: { handle: 'bob' } });

  assert.equal((await call('PUT', `/api/palettes/${A}/publish`, { cookie: ann.cookie, body: { title: '' } })).data.error, 'title');
  const pub = await call('PUT', `/api/palettes/${A}/publish`, { cookie: ann.cookie, body: { title: '  Sherbet   stand ' } });
  assert.equal(pub.data.palette.title, 'Sherbet stand');
  assert.equal(pub.data.palette.handle, 'ann');
  const steal = await call('PUT', `/api/palettes/${A}/publish`, { cookie: bob.cookie, body: { title: 'Mine' } });
  assert.equal(steal.status, 409);
  assert.equal(steal.data.palette.handle, 'ann');
  assert.equal((await call('GET', `/api/palettes/${A}`)).data.title, 'Sherbet stand');
  const profile = await call('GET', '/api/users/ann/palettes');
  assert.deepEqual(profile.data.items.map(i => i.colors), [A]);
});

test('Explore lists new, top and trending, filters by color family, and pages with cursors', async () => {
  const { env, call, signIn } = setup();
  const ann = await signIn('ann@example.com', 'ann');
  const bob = await signIn('bob@example.com', 'bob');
  // 60 palettes published over time; bob hearts the blue ones.
  const all = [];
  for (let i = 0; i < 60; i++) {
    const blue = i % 3 === 0;
    const colors = `${blue ? '2060e0' : 'f0a030'}-${String(i).padStart(2, '0')}${String(i).padStart(2, '0')}${String(i).padStart(2, '0')}`;
    all.push(colors);
    await call('PUT', `/api/palettes/${colors}/publish`, { cookie: ann.cookie, body: { title: `P${i}` } });
    env.DB.raw.prepare('UPDATE palettes SET published_at = ? WHERE colors = ?').run(1_000_000 + i, colors);
    if (blue) await call('PUT', `/api/likes/${colors}`, { cookie: bob.cookie });
  }
  await call('PUT', `/api/likes/${all[30]}`, { cookie: ann.cookie }); // 30 is blue: now 2 hearts

  const first = await call('GET', '/api/palettes?sort=new');
  assert.equal(first.data.items.length, 48);
  assert.equal(first.data.items[0].colors, all[59]);
  const second = await call('GET', `/api/palettes?sort=new&cursor=${first.data.cursor}`);
  assert.equal(second.data.items.length, 12);
  assert.equal(second.data.cursor, null);
  assert.equal(new Set([...first.data.items, ...second.data.items].map(i => i.colors)).size, 60);

  const top = await call('GET', '/api/palettes?sort=top');
  assert.equal(top.data.items[0].colors, all[30]);
  assert.equal(top.data.items[0].likes, 2);

  const blue = await call('GET', '/api/palettes?hue=blue');
  assert.equal(blue.data.items.length, 20);
  assert.ok(blue.data.items.every(i => i.colors.startsWith('2060e0')));
  assert.equal((await call('GET', '/api/palettes?hue=blue,orange')).data.items.length, 0);
  assert.equal((await call('GET', '/api/palettes?hue=teal')).data.error, 'hue');

  assert.equal(await updateTrending(env.DB), 20);
  const trending = await call('GET', '/api/palettes?sort=trending');
  assert.equal(trending.data.items[0].colors, all[30]);
  assert.equal(trending.data.items.length, 48);

  // Unpublished palettes never show up, even with hearts.
  await call('PUT', `/api/likes/${B}`, { cookie: bob.cookie });
  assert.ok(!(await call('GET', '/api/palettes?sort=top')).data.items.some(i => i.colors === B));
});

test('three reports hide a palette; deleting an account lowers counts and keeps its palettes', async () => {
  const { call, signIn } = setup();
  const ann = await signIn('ann@example.com', 'ann');
  await call('PUT', `/api/palettes/${A}/publish`, { cookie: ann.cookie, body: { title: 'Sherbet' } });
  const users = [];
  for (const name of ['b', 'c', 'd']) users.push(await signIn(`${name}@example.com`));
  await call('PUT', `/api/likes/${A}`, { cookie: users[0].cookie });
  await call('PUT', `/api/likes/${A}`, { cookie: users[1].cookie });
  assert.equal((await call('GET', `/api/palettes/${A}`)).data.likes, 2);

  await call('DELETE', '/api/me', { cookie: users[0].cookie });
  assert.equal((await call('GET', `/api/palettes/${A}`)).data.likes, 1);
  assert.equal((await call('GET', '/api/me', { cookie: users[0].cookie })).data.user, null);

  await call('DELETE', '/api/me', { cookie: ann.cookie });
  const orphan = await call('GET', `/api/palettes/${A}`);
  assert.equal(orphan.data.title, 'Sherbet');
  assert.equal(orphan.data.handle, null);

  for (const u of users.slice(1)) await call('POST', `/api/palettes/${A}/report`, { cookie: u.cookie });
  assert.equal((await call('GET', '/api/palettes')).data.items.length, 1);
  const more = await signIn('e@example.com');
  await call('POST', `/api/palettes/${A}/report`, { cookie: more.cookie });
  assert.equal((await call('GET', '/api/palettes')).data.items.length, 0);
  assert.equal((await call('GET', `/api/palettes/${A}`)).data.title, null);
});

test('trend score halves every 48 hours', () => {
  const at = 1_000_000;
  const scores = trendScores([
    { palette_id: 1, liked_at: at }, { palette_id: 2, liked_at: at - 48 * 3600 }, { palette_id: 2, liked_at: at - 96 * 3600 },
  ], at);
  assert.equal(scores.get(1), 1);
  assert.equal(scores.get(2), 0.75);
});

test('color families: hue bits and the shop link family', () => {
  assert.equal(huesMask(['2060e0']), 1 << 5);
  assert.equal(huesMask(['000000', 'ffffff']), (1 << 7) | (1 << 8));
  assert.equal(shopFamily(['2060e0', '000000', '3070f0']), 'blue');
  assert.equal(shopFamily(['000000', 'ffffff', '111111']), 'black');
  const url = new URL(shopUrl(['2060e0', 'ffffff']));
  assert.equal(url.searchParams.get('filter.p.tag'), 'blue');
  assert.equal(url.searchParams.get('utm_source'), 'palette-social');
});

test('marks: which palettes on a page I hearted or bookmarked', async () => {
  const { call, signIn } = setup();
  const ann = await signIn('ann@example.com');
  await call('PUT', `/api/likes/${A}`, { cookie: ann.cookie });
  await call('PUT', `/api/saves/${B}`, { cookie: ann.cookie });
  const marks = await call('GET', `/api/me/marks?colors=${A},${B},${C}`, { cookie: ann.cookie });
  assert.deepEqual(marks.data, { liked: [A], saved: [B] });
  assert.deepEqual((await call('GET', `/api/me/marks?colors=${A}`)).data, { liked: [], saved: [] });
});
