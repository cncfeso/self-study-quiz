// Rasterize the existing brand SVG at each native platform's target size.
import { loadImage, createCanvas } from '@napi-rs/canvas';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
const dir = process.argv[2];
if (!dir) throw new Error('Specify an empty output directory');
const svg = readFileSync(new URL('../public/mark.svg', import.meta.url), 'utf8');
mkdirSync(dir, { recursive: true });
for (const n of [16, 32, 48, 64, 72, 96, 128, 144, 192, 256, 512, 1024]) {
  const canvas = createCanvas(n, n);
  const ctx = canvas.getContext('2d');
  const markup = svg.replace('width="48" height="48"', 'width="' + n + '" height="' + n + '"');
  const img = await loadImage(Buffer.from(markup));
  ctx.drawImage(img, 0, 0, n, n);
  writeFileSync(join(dir, n + '.png'), canvas.toBuffer('image/png'));
}
