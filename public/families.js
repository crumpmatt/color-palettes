// The store's 9 color families (scripts/colors/classify.py), shared by the Worker and the pages.
// A palette's `hues` is a bitmask: bit i is set when any of its colors falls in FAMILIES[i].
import { COLORS as FAMILIES, HUES, familyOf } from './extract.js';

export { FAMILIES };

const rgb = hex => [0, 2, 4].map(i => parseInt(hex.slice(i, i + 2), 16));

export const familyOfHex = hex => familyOf(...rgb(hex));

export function huesMask(colors) {
  let mask = 0;
  for (const hex of colors) {
    const i = FAMILIES.indexOf(familyOfHex(hex));
    if (i >= 0) mask |= 1 << i;
  }
  return mask;
}

export function maskFromNames(names) {
  let mask = 0;
  for (const name of names) {
    const i = FAMILIES.indexOf(name);
    if (i < 0) return null;
    mask |= 1 << i;
  }
  return mask;
}

export const namesFromMask = mask => FAMILIES.filter((_, i) => mask & (1 << i));

/**
 * The one family a "Shop prints in these colors" link filters by. The store treats two color tags as
 * "either", so only the strongest one narrows the results: the hue most of the colors share (first in
 * palette order on a tie); black or white only when the palette has no hue at all.
 */
export function shopFamily(colors) {
  const counts = new Map();
  for (const hex of colors) {
    const name = familyOfHex(hex);
    if (name) counts.set(name, (counts.get(name) || 0) + 1);
  }
  let best = null;
  for (const [name, count] of counts) {
    const rank = (HUES.includes(name) ? 100 : 0) + count;
    if (!best || rank > best.rank) best = { name, rank };
  }
  return best?.name || null;
}

export function shopUrl(colors) {
  const family = shopFamily(colors);
  const url = new URL('https://mattcrump.com/collections/all');
  if (family) url.searchParams.set('filter.p.tag', family);
  url.searchParams.set('utm_source', 'palette-social');
  url.searchParams.set('utm_medium', 'referral');
  url.searchParams.set('utm_campaign', 'palette-page');
  url.searchParams.set('utm_content', colors.join('-'));
  return url.href;
}
