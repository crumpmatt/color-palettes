// Share card: a 1080x1350 PNG (Instagram portrait), adapted from the birth-chart card on mattcrump.com
// (assets/birth-chart.js drawCard / saveImage).
import { textOn } from './color.js';

const WIDTH = 1080;
const HEIGHT = 1350;
const INK = '#221924';
const UI_FONT = '"Space Grotesk", sans-serif';

export async function drawCard(colors, { wordmark = 'palette.social', url = '' } = {}) {
  const canvas = document.createElement('canvas');
  canvas.width = WIDTH;
  canvas.height = HEIGHT;
  const ctx = canvas.getContext('2d');
  await Promise.all([
    document.fonts?.load(`600 30px ${UI_FONT}`),
    document.fonts?.load(`400 24px ${UI_FONT}`),
  ].filter(Boolean)).catch(() => {});

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, WIDTH, HEIGHT);

  // Vertical stripes inside a rounded panel, hex codes along the bottom of each.
  const margin = 84;
  const top = 96;
  const panelHeight = 1000;
  const panelWidth = WIDTH - margin * 2;
  ctx.save();
  ctx.beginPath();
  if (ctx.roundRect) ctx.roundRect(margin, top, panelWidth, panelHeight, 24);
  else ctx.rect(margin, top, panelWidth, panelHeight);
  ctx.clip();
  const stripe = panelWidth / colors.length;
  colors.forEach((hex, i) => {
    const x = margin + stripe * i;
    ctx.fillStyle = `#${hex}`;
    // Overlap by a pixel so no hairline shows between stripes.
    ctx.fillRect(Math.floor(x), top, Math.ceil(stripe) + 1, panelHeight);
    ctx.save();
    ctx.translate(x + stripe / 2, top + panelHeight - 40);
    ctx.rotate(-Math.PI / 2);
    ctx.fillStyle = `#${textOn(hex)}`;
    ctx.font = `600 30px ${UI_FONT}`;
    if ('letterSpacing' in ctx) ctx.letterSpacing = '2px';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(hex.toUpperCase(), 0, 0);
    ctx.restore();
  });
  ctx.restore();

  ctx.fillStyle = INK;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
  if ('letterSpacing' in ctx) ctx.letterSpacing = '0px';
  ctx.font = `600 28px ${UI_FONT}`;
  ctx.fillText(colors.map(hex => `#${hex.toUpperCase()}`).join('  '), WIDTH / 2, top + panelHeight + 92, panelWidth);
  ctx.fillStyle = '#5d555f';
  ctx.font = `400 24px ${UI_FONT}`;
  ctx.fillText(url || wordmark, WIDTH / 2, HEIGHT - 64, panelWidth);
  return new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
}

// On phones, the share sheet; elsewhere, a download. Returns 'shared', 'saved' or 'cancelled'.
export async function saveCard(colors, options) {
  const blob = await drawCard(colors, options);
  const file = new File([blob], `palette-${colors.join('-')}.png`, { type: 'image/png' });
  const coarse = matchMedia('(pointer: coarse)').matches;
  if (coarse && navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title: 'My palette', url: options?.url });
      return 'shared';
    } catch (error) {
      if (error.name === 'AbortError') return 'cancelled';
      throw error;
    }
  }
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = file.name;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(link.href), 4000);
  return 'saved';
}
