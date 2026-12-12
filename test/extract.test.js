import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { classify, proposeTags, extractPalette, familyOf, rgbToOklab, oklabToRgb, toHex } from '../public/extract.js';

const rgba = (rgbList) => Uint8ClampedArray.from(rgbList.flatMap(([r, g, b]) => [r, g, b, 255]));
const fill = (rgb, n) => Array.from({ length: n }, () => rgb);

test('classify matches classify.py on the shared fixture', () => {
  const cases = JSON.parse(readFileSync(new URL('./fixtures/classify-parity.json', import.meta.url)));
  for (const { pixels, shares, tags } of cases) {
    const px = [];
    for (let i = 0; i < pixels.length; i += 3) px.push([pixels[i], pixels[i + 1], pixels[i + 2]]);
    const got = classify(rgba(px));
    for (const k of Object.keys(shares)) assert.ok(Math.abs(got[k] - shares[k]) < 1e-9, `${k}: ${got[k]} vs ${shares[k]}`);
    assert.deepEqual(proposeTags(got), tags);
  }
});

test('familyOf names the shop swatches', () => {
  assert.equal(familyOf(0xff, 0x8b, 0x84), 'pink'); // light red reads pink
  assert.equal(familyOf(220, 30, 30), 'red');
  assert.equal(familyOf(0x8f, 0xd3, 0xff), 'blue');
  assert.equal(familyOf(0x9b, 0xe3, 0xa0), 'green');
  assert.equal(familyOf(255, 255, 255), 'white');
  assert.equal(familyOf(10, 10, 10), 'black');
  assert.equal(familyOf(128, 128, 128), '');
});

test('transparent pixels are ignored', () => {
  const px = Uint8ClampedArray.from([255, 0, 0, 255, 0, 0, 255, 0]);
  assert.equal(classify(px).red, 1);
  assert.equal(extractPalette(px).length, 1);
});

test('OKLab round-trips', () => {
  for (const c of [[0, 0, 0], [255, 255, 255], [255, 182, 225], [12, 200, 90]]) {
    assert.deepEqual(oklabToRgb(...rgbToOklab(...c)), c);
  }
});

test('palette finds the blocks of a flat image, biggest first', () => {
  const px = rgba([...fill([255, 182, 225], 500), ...fill([143, 211, 255], 300), ...fill([35, 26, 36], 200)]);
  const pal = extractPalette(px, { count: 5 });
  assert.deepEqual(pal.map((p) => p.hex), ['#ffb6e1', '#8fd3ff', '#231a24']);
  assert.deepEqual(pal.map((p) => +p.share.toFixed(2)), [0.5, 0.3, 0.2]);
});

test('near-duplicate shades merge, shares sum to 1, result is deterministic', () => {
  const px = [];
  for (let i = 0; i < 400; i++) px.push([140 + (i % 6), 210, 255]); // one sky, tiny variation
  for (let i = 0; i < 300; i++) px.push([255, 120 + (i % 80), 40]);  // oranges spread out
  for (let i = 0; i < 300; i++) px.push([(i * 37) % 256, (i * 91) % 256, (i * 53) % 256]); // noise
  const a = extractPalette(rgba(px), { count: 5, mode: 'dominant' });
  const b = extractPalette(rgba(px), { count: 5, mode: 'dominant' });
  assert.deepEqual(a, b);
  assert.equal(a.length, 5);
  assert.ok(Math.abs(a.reduce((s, p) => s + p.share, 0) - 1) < 1e-9);
  const skies = a.filter((p) => p.rgb[2] > 240 && p.rgb[1] > 200 && p.rgb[0] < 160);
  assert.equal(skies.length, 1, JSON.stringify(a));
});

test('accents mode keeps a small distinct detail that dominant mode drops', () => {
  const px = [
    ...Array.from({ length: 600 }, (_, i) => [249 - (i % 30), 172 - (i % 30), 163]), // coral, shaded
    ...fill([251, 199, 195], 300), // light pink
    ...fill([151, 232, 234], 90), // teal
    ...fill([20, 18, 22], 10), // a 1% black beak
  ];
  const isBlack = (p) => p.rgb.every((c) => c < 40);
  const dominant = extractPalette(rgba(px), { count: 3, mode: 'dominant' });
  const accents = extractPalette(rgba(px), { count: 3 });
  assert.ok(!dominant.some(isBlack), JSON.stringify(dominant));
  assert.ok(accents.some(isBlack), JSON.stringify(accents));
  assert.ok(accents.some((p) => p.rgb[2] > 200 && p.rgb[0] < 180), 'teal kept');
  assert.ok(Math.abs(accents.reduce((s, p) => s + p.share, 0) - 1) < 1e-9);
  assert.deepEqual(accents, extractPalette(rgba(px), { count: 3 }));
});

test('accents mode ignores specks under minShare', () => {
  const px = rgba([...fill([255, 182, 225], 999), [0, 0, 255]]);
  assert.ok(!extractPalette(px, { count: 5 }).some((p) => p.hex === '#0000ff'));
});

test('toHex pads', () => assert.equal(toHex([0, 10, 255]), '#000aff'));
