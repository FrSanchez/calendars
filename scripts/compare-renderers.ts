// Renders the same calendars with the Chromium renderer and the pdf-lib renderer, for a page-by-page visual comparison.
// Usage: CHROMIUM_PATH=... npx tsx scripts/compare-renderers.ts [outDir]
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { getFormat } from '../src/formats.js';
import { processImage } from '../src/images.js';
import { drawPdf } from '../src/pdf/drawPdf.js';
import { loadFontFromDisk } from '../src/pdf/nodeFonts.js';
import { closeBrowser, generatePdf } from '../src/renderPdf.js';
import type { Calendar, ImageFit } from '../src/types.js';

const out = path.resolve(process.argv[2] ?? 'compare-out');
await fs.mkdir(out, { recursive: true });

async function sample(w: number, h: number, label: string) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#e63946"/><stop offset=".5" stop-color="#2a9d8f"/><stop offset="1" stop-color="#264653"/></linearGradient></defs><rect width="100%" height="100%" fill="url(#g)"/><text x="${w / 2}" y="${h * 0.12}" font-size="${Math.min(w, h) / 8}" fill="#fff" text-anchor="middle" font-family="sans-serif">${label} TOP</text><text x="${w / 2}" y="${h * 0.55}" font-size="${Math.min(w, h) / 8}" fill="#fff" text-anchor="middle" font-family="sans-serif">MIDDLE</text><text x="${w / 2}" y="${h * 0.95}" font-size="${Math.min(w, h) / 8}" fill="#fff" text-anchor="middle" font-family="sans-serif">BOTTOM</text></svg>`;
  return sharp(Buffer.from(svg)).jpeg({ quality: 90 }).toBuffer();
}

const kinds = [
  { w: 2000, h: 3000, label: 'tall', fit: 'contain' as ImageFit, panX: 0.5, panY: 0.5 },
  { w: 3000, h: 1200, label: 'wide', fit: 'contain' as ImageFit, panX: 0.5, panY: 0.5 },
  { w: 2000, h: 3000, label: 'tallW', fit: 'width' as ImageFit, panX: 0.5, panY: 1 },
  { w: 3000, h: 1200, label: 'wideH', fit: 'height' as ImageFit, panX: 0, panY: 0.5 },
  { w: 2400, h: 1800, label: 'std', fit: 'contain' as ImageFit, panX: 0.5, panY: 0.5 },
];

const scenarios = [
  { id: 'classic-2027', formatId: 'classic', year: 2027, margin: 'standard' as const, holidays: ['us-federal', 'catholic-obligation'], name: 'Family Calendar' },
  { id: 'modern-2026', formatId: 'modern', year: 2026, margin: 'none' as const, holidays: ['us-federal', 'catholic-obligation'], name: 'A Rather Long Calendar Name That Will Need To Wrap Onto More Than One Line' },
];

for (const s of scenarios) {
  const format = getFormat(s.formatId)!;
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'cmp-'));
  const cal: Calendar = { name: s.name, year: s.year, formatId: s.formatId, holidays: s.holidays, margin: s.margin, images: {} };
  const photos: Record<string, { bytes: Uint8Array; fit: ImageFit; panX: number; panY: number }> = {};
  for (let m = 1; m <= 12; m++) {
    const k = kinds[(m - 1) % kinds.length]!;
    const img = await processImage(await sample(k.w, k.h, k.label));
    const file = `month${m}.${img.ext}`;
    await fs.writeFile(path.join(dir, file), img.data);
    cal.images[String(m)] = { file, width: img.width, height: img.height, fit: k.fit, panX: k.panX, panY: k.panY };
    photos[String(m)] = { bytes: img.data, fit: k.fit, panX: k.panX, panY: k.panY };
  }
  const t0 = performance.now();
  const lib = await drawPdf({ name: s.name, year: s.year, holidays: s.holidays, margin: s.margin, format, photos, loadFont: loadFontFromDisk });
  const t1 = performance.now();
  await fs.writeFile(path.join(out, `${s.id}-pdflib.pdf`), lib);
  console.log(`${s.id}: pdf-lib ${(t1 - t0).toFixed(0)} ms, ${(lib.length / 1024).toFixed(0)} KB`);
  const chromium = await generatePdf(cal, format, dir);
  await fs.writeFile(path.join(out, `${s.id}-chromium.pdf`), chromium);
  console.log(`${s.id}: chromium ${((performance.now() - t1) / 1000).toFixed(1)} s, ${(chromium.length / 1024).toFixed(0)} KB`);
  await fs.rm(dir, { recursive: true, force: true });
}
await closeBrowser();
