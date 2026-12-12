import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  CANDY, addColor, formatPalette, generate, hexToOklch, normalizeHex, oklchToHex, parsePalette, textOn,
} from '../public/color.js';

// Small seeded generator so tests are repeatable.
const seeded = (seed = 1) => () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;

test('hex round-trips through OKLCH', () => {
  for (const hex of [...CANDY, '000000', 'ffffff', '221924', '0a7bff']) {
    assert.equal(oklchToHex(hexToOklch(hex)), hex);
  }
});

test('out-of-gamut colors are pulled into sRGB', () => {
  assert.match(oklchToHex({ l: 0.7, c: 0.4, h: 145 }), /^[0-9a-f]{6}$/);
});

test('parsePalette reads paths and hashes and rejects junk', () => {
  assert.deepEqual(parsePalette('/FF9592-feba7e-fff'), ['ff9592', 'feba7e', 'ffffff']);
  assert.deepEqual(parsePalette('#ff9592-feba7e'), ['ff9592', 'feba7e']);
  assert.equal(parsePalette('/'), null);
  assert.equal(parsePalette('/ff9592'), null);
  assert.equal(parsePalette('/ff9592-nothex'), null);
  assert.equal(parsePalette('/' + Array(11).fill('ffffff').join('-')), null);
  assert.equal(parsePalette('/' + Array(10).fill('ffffff').join('-')).length, 10);
  assert.equal(formatPalette(['ff9592', 'feba7e']), 'ff9592-feba7e');
  assert.equal(normalizeHex('#ABC'), 'aabbcc');
});

test('generate keeps locked colors and replaces the rest', () => {
  const colors = CANDY.slice(0, 5);
  const locked = [true, false, true, false, false];
  const random = seeded(7);
  for (let run = 0; run < 50; run += 1) {
    const next = generate(colors, locked, random);
    assert.equal(next.length, 5);
    assert.equal(next[0], colors[0]);
    assert.equal(next[2], colors[2]);
    next.forEach(hex => assert.match(hex, /^[0-9a-f]{6}$/));
  }
});

test('addColor inserts one new color and keeps the others', () => {
  const next = addColor(['ff9592', 'f9e77b'], 1, seeded(3));
  assert.equal(next.length, 3);
  assert.equal(next[0], 'ff9592');
  assert.equal(next[2], 'f9e77b');
});

test('text color picks the more readable of ink and white', () => {
  assert.equal(textOn('f9e77b'), '221924');
  assert.equal(textOn('1d1725'), 'ffffff');
});

test('generate fills a 10-color palette', () => {
  const next = generate(Array(10).fill('ffffff'), Array(10).fill(false), seeded(5));
  assert.equal(next.length, 10);
  next.forEach(hex => assert.match(hex, /^[0-9a-f]{6}$/));
});
