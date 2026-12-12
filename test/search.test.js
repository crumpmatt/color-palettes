import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import {
  RADIUS, cellOf, cellsNear, deltaE, hexToOklab, paletteColorRows, parseQuery, rankPalettes, scorePalette,
} from '../public/palette-search.js';
import { handleSearch, paletteColorStatements } from '../src/search.js';

test('parseQuery keeps up to 3 unique valid hex colors', () => {
  assert.deepEqual(parseQuery('#FF9592, 8fd3ff fff nope ff9592 000 111'), ['ff9592', '8fd3ff', 'ffffff']);
  assert.deepEqual(parseQuery('ff9592-8fd3ff'), ['ff9592', '8fd3ff']);
  assert.deepEqual(parseQuery(''), []);
});

test('OKLab distance: white to black is about 1, near colors are small', () => {
  assert.ok(Math.abs(deltaE(hexToOklab('ffffff'), hexToOklab('000000')) - 1) < 1e-3);
  assert.ok(deltaE(hexToOklab('ff9592'), hexToOklab('ff9693')) < 0.01);
  assert.ok(deltaE(hexToOklab('ff9592'), hexToOklab('95d7fe')) > RADIUS);
});

test('cellsNear covers every point within the radius', () => {
  // Random colors and random nearby points: the nearby point's cell must be in the list.
  let seed = 7;
  const random = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (let i = 0; i < 2000; i += 1) {
    const hex = Math.floor(random() * 0xffffff).toString(16).padStart(6, '0');
    const lab = hexToOklab(hex);
    const r = RADIUS * random() / Math.sqrt(3);
    const near = { l: lab.l + r * (random() * 2 - 1), a: lab.a + r * (random() * 2 - 1), b: lab.b + r * (random() * 2 - 1) };
    assert.ok(cellsNear(lab).includes(cellOf(near)), `${hex} misses a neighbor`);
  }
});

test('every sRGB corner lands inside the grid', () => {
  for (const hex of ['000000', 'ffffff', 'ff0000', '00ff00', '0000ff', 'ffff00', '00ffff', 'ff00ff']) {
    const lab = hexToOklab(hex);
    assert.ok(lab.a > -0.25 && lab.a < 0.3 && lab.b > -0.35 && lab.b < 0.3, hex);
    assert.equal(paletteColorRows([hex])[0].cell, cellOf(lab));
  }
});

test('scorePalette needs a near color for every searched color', () => {
  const q = ['ff9592', '95d7fe'].map(hexToOklab);
  const hit = scorePalette(q, ['ff9693', 'f9e77b', '95d8ff']);
  assert.deepEqual(hit.matches.map(m => m.index), [0, 2]);
  assert.ok(hit.score < 0.01);
  assert.equal(scorePalette(q, ['ff9693', 'f9e77b']), null);
});

test('rankPalettes: closest first, hearts break near ties', () => {
  const ranked = rankPalettes(['ff9592'], [
    { colors: '222222-ff8a87', likes: 0 },
    { colors: 'ff9592-ffffff', likes: 1 },
    { colors: 'ff9593-000000', likes: 9 },
    { colors: '0000ff-00ff00', likes: 99 },
  ]);
  assert.deepEqual(ranked.map(p => p.colors), ['ff9593-000000', 'ff9592-ffffff', '222222-ff8a87']);
});

// A D1-shaped wrapper over node:sqlite, enough for prepare().bind().all() and run().
function fakeD1(db) {
  return {
    prepare(sql) {
      const statement = db.prepare(sql);
      let args = [];
      return {
        bind(...values) { args = values; return this; },
        async all() { return { results: statement.all(...args) }; },
        async run() { return statement.run(...args); },
      };
    },
  };
}

function seedDb(palettes) {
  const db = new DatabaseSync(':memory:');
  db.exec(`
    CREATE TABLE users (id INTEGER PRIMARY KEY, handle TEXT);
    CREATE TABLE palettes (id INTEGER PRIMARY KEY, colors TEXT UNIQUE, title TEXT, published_by INTEGER,
      published_at INTEGER, like_count INTEGER DEFAULT 0, hidden_at INTEGER);
    INSERT INTO users VALUES (1, 'matt');`);
  db.exec(readFileSync(new URL('../migrations/0100_palette_colors.sql', import.meta.url), 'utf8'));
  const d1 = fakeD1(db);
  return Promise.all(palettes.map(async (p, i) => {
    db.prepare('INSERT INTO palettes (id, colors, title, published_by, published_at, like_count, hidden_at) VALUES (?, ?, ?, 1, ?, ?, ?)')
      .run(i + 1, p.colors, p.title || null, p.published === false ? null : 1000 + i, p.likes || 0, p.hidden ? 1 : null);
    for (const s of paletteColorStatements(d1, i + 1, p.colors.split('-'))) await s.run();
  })).then(() => d1);
}

const search = async (DB, qs) => (await handleSearch(new Request(`https://x.test/api/search?${qs}`), { DB })).json();

test('GET /api/search ranks published palettes from D1', async () => {
  const DB = await seedDb([
    { colors: 'ff9592-feba7e-f9e77b', title: 'Candy', likes: 3 },
    { colors: '95d7fe-bcb2ff', likes: 50 },
    { colors: 'ff9a96-95d7fe', likes: 1 },
    { colors: 'ff9592-111111', published: false },
    { colors: 'ff9592-222222', hidden: true },
  ]);
  const one = await search(DB, 'hex=%23FF9592');
  assert.deepEqual(one.query, ['ff9592']);
  assert.deepEqual(one.items.map(i => i.colors), ['ff9592-feba7e-f9e77b', 'ff9a96-95d7fe']);
  assert.equal(one.items[0].handle, 'matt');
  assert.equal(one.items[0].title, 'Candy');
  assert.deepEqual(one.items[0].matches, [{ index: 0, distance: 0 }]);

  const two = await search(DB, 'hex=ff9592,95d7fe');
  assert.deepEqual(two.items.map(i => i.colors), ['ff9a96-95d7fe']);
  assert.deepEqual(two.items[0].matches.map(m => m.index), [0, 1]);
});

test('GET /api/search pages with a cursor and rejects bad input', async () => {
  const palettes = Array.from({ length: 60 }, (_, i) => ({ colors: `ff95${(0x80 + i).toString(16)}-000000`, likes: i }));
  const DB = await seedDb(palettes);
  const first = await search(DB, 'hex=ff9592');
  assert.equal(first.items.length, 48);
  assert.equal(first.cursor, '48');
  const second = await search(DB, 'hex=ff9592&cursor=48');
  assert.equal(second.items.length, 12);
  assert.equal(second.cursor, null);

  const bad = await handleSearch(new Request('https://x.test/api/search?hex=zzz'), { DB });
  assert.equal(bad.status, 400);
  const noDb = await handleSearch(new Request('https://x.test/api/search?hex=fff'), {});
  assert.equal(noDb.status, 503);
});
