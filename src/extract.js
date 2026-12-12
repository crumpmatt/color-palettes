// Extract a palette from a photo, in the browser, with no dependencies.
//
// Two things come out of one pass over the pixels:
//   1. palette: the N most representative colors (k-means in OKLab, so clusters match what eyes see).
//   2. tags: the color-family names (pink, red, ..., black, white, rainbow) the photo covers,
//      ported from scripts/colors/classify.py in mattcrump.com-2 so tags stay consistent with the shop.
//
// The pure functions (classify, proposeTags, extractPalette) take an RGBA Uint8ClampedArray, so they
// run in Node tests too. loadPixels() is the only part that needs a DOM.

export const COLORS = ['pink', 'red', 'orange', 'yellow', 'green', 'blue', 'purple', 'black', 'white'];
export const HUES = ['pink', 'red', 'orange', 'yellow', 'green', 'blue', 'purple'];

// Same thresholds as classify.py. White and black are often a wall or a sky, so they need more of
// the frame; a hue counts once it's a noticeable part of the picture.
const HUE_SHARE = 0.08;
const WHITE_SHARE = 0.22;
const BLACK_SHARE = 0.15;
const MAX_HUES = 4;
const RAINBOW_HUES = 5;
const RAINBOW_SHARE = 0.04;

// ---------- loading ----------

/**
 * Draw an image (File, Blob, HTMLImageElement, ImageBitmap or URL) at most maxSize px on its long
 * side and return its RGBA pixels. 240px matches classify.py and keeps k-means instant.
 */
export async function loadPixels(source, maxSize = 240) {
  let bitmap;
  if (typeof source === 'string') {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.src = source;
    await img.decode();
    bitmap = img;
  } else if (source instanceof Blob) {
    bitmap = await createImageBitmap(source);
  } else {
    bitmap = source;
  }
  const w0 = bitmap.naturalWidth || bitmap.width;
  const h0 = bitmap.naturalHeight || bitmap.height;
  const scale = Math.min(1, maxSize / Math.max(w0, h0));
  const w = Math.max(1, Math.round(w0 * scale));
  const h = Math.max(1, Math.round(h0 * scale));
  const canvas = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(w, h) : Object.assign(document.createElement('canvas'), { width: w, height: h });
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(bitmap, 0, 0, w, h);
  return ctx.getImageData(0, 0, w, h).data;
}

/** One call for the UI: pixels in, palette + tags out. */
export async function extractFromImage(source, options = {}) {
  const pixels = await loadPixels(source, options.maxSize);
  const shares = classify(pixels);
  return { palette: extractPalette(pixels, options), tags: proposeTags(shares), shares };
}

// ---------- color-family tags (port of classify.py) ----------

// Float32 math on purpose: classify.py runs in numpy float32, and a few pixels sit exactly on a hue
// boundary (12°, 40°) where float64 rounds the other way. Math.fround keeps tags identical to the shop's.
const f = Math.fround;
function hsv(r, g, b) {
  r = f(f(r) / 255); g = f(f(g) / 255); b = f(f(b) / 255);
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = f(mx - mn);
  const s = mx > 0 ? f(d / Math.max(mx, f(1e-6))) : 0;
  let h = 0;
  const safe = Math.max(d, f(1e-6));
  // Same precedence as the numpy np.where chain: blue wins ties, then green, then red.
  if (mx === b) h = f(f(f(r - g) / safe) + 4);
  else if (mx === g) h = f(f(f(b - r) / safe) + 2);
  else { h = f(f(g - b) / safe); h = f(((h % 6) + 6) % 6); } // Python % is never negative
  return [f(h * 60), s, mx];
}

/** The family name of one pixel, or '' for dull/mid-grey pixels nobody filters by. */
export function familyOf(r, g, b) {
  const [h, s, v] = hsv(r, g, b);
  if (v < f(0.2)) return 'black';
  if (s < f(0.14)) return v > f(0.82) ? 'white' : '';
  if (f(s * v) <= f(0.12)) return ''; // concrete, asphalt, shadow
  const isRed = h >= f(345) || h < f(12);
  if (isRed) return s < f(0.5) && v > f(0.75) ? 'pink' : 'red';
  if (h < f(40)) return h >= f(30) && s < f(0.45) && v > f(0.85) ? 'yellow' : 'orange'; // pale cream reads yellow
  if (h < f(68)) return 'yellow';
  if (h < f(165)) return 'green';
  if (h < f(258)) return 'blue';
  if (h < f(290)) return 'purple';
  return 'pink';
}

/** Share of the (opaque) pixels that falls in each color family. */
export function classify(pixels) {
  const counts = Object.fromEntries(COLORS.map((n) => [n, 0]));
  let total = 0;
  for (let i = 0; i < pixels.length; i += 4) {
    if (pixels[i + 3] < 128) continue; // ignore transparent pixels (PNG cut-outs)
    total++;
    const name = familyOf(pixels[i], pixels[i + 1], pixels[i + 2]);
    if (name) counts[name]++;
  }
  return Object.fromEntries(COLORS.map((n) => [n, total ? counts[n] / total : 0]));
}

/** The tags a photo earns from its shares, strongest hue first. Same rules as classify.py. */
export function proposeTags(shares) {
  let hues = HUES.filter((n) => shares[n] >= HUE_SHARE).sort((a, b) => shares[b] - shares[a]).slice(0, MAX_HUES);
  if (!hues.length) {
    const best = HUES.reduce((a, b) => (shares[b] > shares[a] ? b : a));
    if (shares[best] >= 0.03) hues = [best];
  }
  const tags = [...hues];
  if (HUES.filter((n) => shares[n] >= RAINBOW_SHARE).length >= RAINBOW_HUES) tags.push('rainbow');
  if (shares.white >= WHITE_SHARE) tags.push('white');
  if (shares.black >= BLACK_SHARE) tags.push('black');
  return tags;
}

// ---------- palette (k-means in OKLab) ----------

const toLinear = (c) => { c /= 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
const toGamma = (c) => 255 * (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055);

export function rgbToOklab(r, g, b) {
  r = toLinear(r); g = toLinear(g); b = toLinear(b);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}

export function oklabToRgb(L, A, B) {
  const l = (L + 0.3963377774 * A + 0.2158037573 * B) ** 3;
  const m = (L - 0.1055613458 * A - 0.0638541728 * B) ** 3;
  const s = (L - 0.0894841775 * A - 1.291485548 * B) ** 3;
  const clamp = (x) => Math.min(255, Math.max(0, Math.round(toGamma(x))));
  return [
    clamp(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s),
    clamp(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s),
    clamp(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s),
  ];
}

export const toHex = ([r, g, b]) => '#' + [r, g, b].map((c) => c.toString(16).padStart(2, '0')).join('');

// Small seeded RNG so the same photo always gives the same palette (shareable, testable).
function rng(seed) {
  return () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t ^= t + Math.imul(t ^ (t >>> 7), 61 | t); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

const dist2 = (p, i, c) => (p[i] - c[0]) ** 2 + (p[i + 1] - c[1]) ** 2 + (p[i + 2] - c[2]) ** 2;

/**
 * `count` colors from the photo, ordered by how much of it they cover. Returns [{ hex, rgb, share }].
 *
 * mode 'accents' (default): finds many small clusters, keeps the biggest, then keeps adding the
 *   color most unlike those already chosen (weighted a little by size), so a small black beak or a
 *   lavender corner makes it in. Best for a palette someone wants to use.
 * mode 'dominant': the colors that cover the most of the photo. Colors closer than `minDistance`
 *   (OKLab ΔE) are merged so a mostly-blue sky doesn't eat three slots.
 *
 * Either way, every pixel counts toward its nearest chosen color, so shares sum to 1.
 */
export function extractPalette(pixels, { count = 5, mode = 'accents', iterations = 12, minDistance = 0.06, minShare = 0.005, seed = 1 } = {}) {
  // Pack opaque pixels as OKLab into one Float32Array.
  const n = pixels.length / 4;
  const lab = new Float32Array(n * 3);
  let m = 0;
  for (let i = 0; i < pixels.length; i += 4) {
    if (pixels[i + 3] < 128) continue;
    const [L, A, B] = rgbToOklab(pixels[i], pixels[i + 1], pixels[i + 2]);
    lab[m * 3] = L; lab[m * 3 + 1] = A; lab[m * 3 + 2] = B;
    m++;
  }
  if (!m) return [];
  const random = rng(seed);

  // Dominant: a few spare clusters, merged down to `count`. Accents: plenty, so small details get their own.
  const k = Math.min(m, mode === 'accents' ? Math.max(16, count * 3) : count + 3);
  // k-means++ seeding: spreads the starting centers across the photo's color range.
  const centers = [];
  const first = Math.floor(random() * m) * 3;
  centers.push([lab[first], lab[first + 1], lab[first + 2]]);
  const best = new Float32Array(m).fill(Infinity);
  while (centers.length < k) {
    const c = centers[centers.length - 1];
    let sum = 0;
    for (let j = 0; j < m; j++) { const d = dist2(lab, j * 3, c); if (d < best[j]) best[j] = d; sum += best[j]; }
    if (sum === 0) break; // fewer distinct colors than k
    let r = random() * sum, j = 0;
    for (; j < m - 1; j++) { r -= best[j]; if (r <= 0) break; }
    centers.push([lab[j * 3], lab[j * 3 + 1], lab[j * 3 + 2]]);
  }

  const assign = new Uint8Array(m);
  let sizes = [];
  for (let it = 0; it < iterations; it++) {
    const sums = centers.map(() => [0, 0, 0]);
    sizes = centers.map(() => 0);
    let moved = 0;
    for (let j = 0; j < m; j++) {
      let bi = 0, bd = Infinity;
      for (let c = 0; c < centers.length; c++) { const d = dist2(lab, j * 3, centers[c]); if (d < bd) { bd = d; bi = c; } }
      if (assign[j] !== bi) moved++;
      assign[j] = bi;
      sums[bi][0] += lab[j * 3]; sums[bi][1] += lab[j * 3 + 1]; sums[bi][2] += lab[j * 3 + 2];
      sizes[bi]++;
    }
    centers.forEach((c, i) => { if (sizes[i]) { c[0] = sums[i][0] / sizes[i]; c[1] = sums[i][1] / sizes[i]; c[2] = sums[i][2] / sizes[i]; } });
    if (it > 0 && moved < m * 0.002) break;
  }

  // Biggest clusters first.
  const clusters = centers.map((c, i) => ({ c, size: sizes[i] })).filter((x) => x.size).sort((a, b) => b.size - a.size);
  const gap = (p, x) => Math.sqrt(dist2(p.c, 0, x.c));
  const picked = [];
  if (mode === 'accents') {
    // Farthest-point picking: biggest first, then whatever is most unlike the picks so far.
    // share ** 0.25 breaks ties toward bigger areas without letting size dominate; specks under
    // minShare (noise, JPEG fringes) are never picked.
    const pool = clusters.filter((x) => x.size / m >= minShare);
    picked.push({ ...pool.shift() });
    while (picked.length < count && pool.length) {
      let bi = 0, bs = -1;
      pool.forEach((x, i) => {
        const score = Math.min(...picked.map((p) => gap(p, x))) * (x.size / m) ** 0.25;
        if (score > bs) { bs = score; bi = i; }
      });
      picked.push({ ...pool.splice(bi, 1)[0] });
    }
    // Pixels count toward the nearest pick. Ranked by share, though each pick keeps its own center.
    picked.forEach((p) => { p.size = 0; });
    for (const x of clusters) picked.reduce((a, b) => (gap(b, x) < gap(a, x) ? b : a)).size += x.size;
    picked.sort((a, b) => b.size - a.size);
  } else {
    const leftover = [];
    for (const x of clusters) {
      const near = picked.find((p) => gap(p, x) < minDistance);
      if (near) near.size += x.size; // fold its pixels into the bigger neighbour's share
      else if (picked.length < count) picked.push({ ...x });
      else leftover.push(x);
    }
    // Clusters that didn't make the cut count toward their nearest picked color, so shares sum to 1.
    for (const x of leftover) picked.reduce((a, b) => (gap(b, x) < gap(a, x) ? b : a)).size += x.size;
  }
  return picked.map(({ c, size }) => {
    const rgb = oklabToRgb(c[0], c[1], c[2]);
    return { hex: toHex(rgb), rgb, share: size / m };
  });
}
