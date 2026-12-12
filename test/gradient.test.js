import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hexToOklch, normalizeHex } from '../public/color.js';
import {
  backgroundCss, evenPositions, formatSettings, gradientCss, linearEnds, mix, normalizePositions, ombre,
  parseSettings, radialRadius, sample, stops,
} from '../public/gradient.js';

test('mix returns the ends at 0 and 1 in every space', () => {
  for (const space of ['oklab', 'oklch', 'srgb']) {
    assert.equal(mix('ff9592', '67e2da', 0, space), 'ff9592');
    assert.equal(mix('ff9592', '67e2da', 1, space), '67e2da');
  }
});

test('srgb mixing matches plain CSS: black to white is 808080', () => {
  assert.equal(mix('000000', 'ffffff', 0.5, 'srgb'), '808080');
});

test('oklab keeps the middle of blue to yellow brighter than srgb does', () => {
  const lab = hexToOklch(mix('0000ff', 'ffff00', 0.5, 'oklab'));
  const rgb = hexToOklch(mix('0000ff', 'ffff00', 0.5, 'srgb'));
  assert.ok(lab.l > rgb.l, `${lab.l} > ${rgb.l}`);
});

test('oklch keeps chroma through the middle where oklab goes grey', () => {
  const lch = hexToOklch(mix('ff0000', '00ffff', 0.5, 'oklch'));
  const lab = hexToOklch(mix('ff0000', '00ffff', 0.5, 'oklab'));
  assert.ok(lch.c > 0.1, `vivid chroma ${lch.c}`);
  assert.ok(lch.c > lab.c * 2, `oklab middle is much greyer: ${lab.c}`);
});

test('oklch from grey borrows the other hue instead of sweeping round the wheel', () => {
  const mid = hexToOklch(mix('ffffff', 'ff0000', 0.5, 'oklch'));
  const red = hexToOklch('ff0000');
  assert.ok(Math.abs(mid.h - red.h) < 3, `${mid.h} near ${red.h}`);
});

test('positions: even by default, sorted and clamped otherwise', () => {
  assert.deepEqual(evenPositions(3), [0, 50, 100]);
  assert.deepEqual(normalizePositions(null, 4), [0, 33.3, 66.7, 100]);
  assert.deepEqual(normalizePositions([10, 5, 120], 3), [10, 10, 100]);
  assert.deepEqual(normalizePositions([0, 50], 3), [0, 50, 100]);
});

test('sample follows stop positions', () => {
  const colors = ['000000', 'ffffff'];
  assert.equal(sample(colors, [20, 80], 0.1, 'srgb'), '000000');
  assert.equal(sample(colors, [20, 80], 0.5, 'srgb'), '808080');
  assert.equal(sample(colors, [20, 80], 0.9, 'srgb'), 'ffffff');
});

test('ombre gives the requested count, ends included', () => {
  const shades = ombre(['ff9592', 'bcb2ff'], null, 7);
  assert.equal(shades.length, 7);
  assert.equal(shades[0], 'ff9592');
  assert.equal(shades[6], 'bcb2ff');
  assert.equal(ombre(['000000', 'ffffff'], null, 50).length, 10);
});

test('smooth stops add in-between colors except in srgb', () => {
  assert.equal(stops({ colors: ['ff9592', 'bcb2ff'], space: 'srgb' }).length, 2);
  const list = stops({ colors: ['ff9592', 'bcb2ff', '67e2da'], space: 'oklab', perSegment: 4 });
  assert.equal(list.length, 9);
  assert.equal(list[4].hex, 'bcb2ff');
  assert.equal(list[4].at, 50);
});

test('bands are hard stops, one per shade', () => {
  const list = stops({ colors: ['000000', 'ffffff'], space: 'srgb', bands: 4 });
  assert.equal(list.length, 8);
  assert.deepEqual(list.slice(0, 3).map(s => s.at), [0, 25, 25]);
  assert.equal(list[1].hex, list[0].hex);
});

test('conic gradients loop back to the first color', () => {
  const list = stops({ colors: ['000000', 'ffffff'], space: 'srgb', loop: true });
  assert.deepEqual(list.map(s => [s.hex, s.at]), [['000000', 0], ['ffffff', 50], ['000000', 100]]);
});

test('gradientCss writes each shape', () => {
  const base = { colors: ['ff9592', 'bcb2ff'], space: 'srgb' };
  assert.equal(gradientCss({ ...base, angle: 45 }), 'linear-gradient(45deg, #ff9592 0%, #bcb2ff 100%)');
  assert.equal(gradientCss({ ...base, type: 'radial', x: 30, y: 70 }),
    'radial-gradient(circle at 30% 70%, #ff9592 0%, #bcb2ff 100%)');
  assert.match(gradientCss({ ...base, type: 'conic', angle: 90 }), /^conic-gradient\(from 90deg at 50% 50%, /);
});

test('grain adds an overlay noise layer to the CSS', () => {
  const plain = backgroundCss({ colors: ['ff9592', 'bcb2ff'], grain: 0 });
  assert.deepEqual(Object.keys(plain), ['background']);
  const grainy = backgroundCss({ colors: ['ff9592', 'bcb2ff'], grain: 40 });
  assert.match(grainy.background, /^url\("data:image\/svg\+xml,.*feTurbulence.*"\), linear-gradient/);
  assert.equal(grainy['background-blend-mode'], 'overlay, normal');
});

test('linearEnds matches CSS: 90deg runs left to right across the box', () => {
  assert.deepEqual(linearEnds(90, 200, 100).map(v => Math.round(v) + 0), [0, 50, 200, 50]);
  assert.deepEqual(linearEnds(180, 200, 100).map(v => Math.round(v) + 0), [100, 0, 100, 100]);
  assert.equal(radialRadius(0, 0, 3, 4), 5);
});

test('settings round-trip through the URL and junk falls back to defaults', () => {
  const settings = {
    colors: ['ff9592', 'f9e77b', 'bcb2ff'], positions: [0, 30, 100], type: 'conic', angle: 45,
    x: 20, y: 80, space: 'oklch', bands: 1, shades: 5, grain: 25,
  };
  const back = parseSettings(formatSettings(settings), normalizeHex);
  assert.deepEqual(back, settings);
  assert.equal(formatSettings({ ...settings, positions: [0, 50, 100], type: 'linear', angle: 90, x: 50, y: 50,
    space: 'oklab', bands: 0, shades: 7, grain: 0 }), 'c=ff9592-f9e77b-bcb2ff');
  const junk = parseSettings('?c=zzz&t=wavy&a=999&n=40', normalizeHex);
  assert.equal(junk.colors, null);
  assert.equal(junk.type, 'linear');
  assert.equal(junk.angle, 360);
  assert.equal(junk.shades, 10);
});
