import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { PDFDocument } from 'pdf-lib';
import { getFormat } from '../src/formats.js';
import { drawPdf, type PdfPhoto } from '../src/pdf/drawPdf.js';
import { loadFontFromDisk } from '../src/pdf/nodeFonts.js';
import type { CalendarFormat } from '../src/types.js';

const jpeg = (w: number, h: number) => sharp({ create: { width: w, height: h, channels: 3, background: { r: 40, g: 120, b: 90 } } }).jpeg().toBuffer();
const pngAlpha = (w: number, h: number) => sharp({ create: { width: w, height: h, channels: 4, background: { r: 200, g: 40, b: 40, alpha: 0.5 } } }).png().toBuffer();

async function render(over: Partial<Parameters<typeof drawPdf>[0]> & { format?: CalendarFormat } = {}) {
  const format = over.format ?? getFormat('classic')!;
  return drawPdf({ name: 'Test', year: 2026, holidays: ['us-federal', 'catholic-obligation'], margin: 'standard', photos: {}, loadFont: loadFontFromDisk, ...over, format });
}

const text = (pdf: Uint8Array) => {
  const file = path.join(os.tmpdir(), `drawpdf-${process.pid}-${Math.random().toString(36).slice(2)}.pdf`);
  fs.writeFileSync(file, pdf);
  try { return execFileSync('pdftotext', ['-layout', file, '-'], { encoding: 'utf8' }); } finally { fs.rmSync(file, { force: true }); }
};
const hasPdftotext = (() => { try { execFileSync('pdftotext', ['-v'], { stdio: 'ignore' }); return true; } catch { return false; } })();

test('26 pages of 11 x 8.5 in for every bundled format, with and without photos', async () => {
  const photos: Record<string, PdfPhoto> = {};
  for (let m = 1; m <= 12; m++) photos[String(m)] = { bytes: await jpeg(m % 2 ? 1600 : 900, m % 2 ? 900 : 1600) };
  for (const formatId of ['classic', 'modern']) {
    for (const withPhotos of [false, true]) {
      const pdf = await PDFDocument.load(await render({ format: getFormat(formatId)!, photos: withPhotos ? photos : {} }));
      assert.equal(pdf.getPageCount(), 26);
      for (const i of [0, 1, 2, 25]) {
        const { width, height } = pdf.getPage(i).getSize();
        assert.ok(Math.abs(width - 792) < 0.01 && Math.abs(height - 612) < 0.01, `page ${i + 1} is ${width}x${height}`);
      }
    }
  }
});

test('every fit mode, panning, PNG with transparency and no margin all render', async () => {
  const photos: Record<string, PdfPhoto> = {
    '1': { bytes: await jpeg(2000, 3000), fit: 'contain' },
    '2': { bytes: await jpeg(2000, 3000), fit: 'width', panY: 1 },
    '3': { bytes: await jpeg(3000, 1200), fit: 'height', panX: 0 },
    '4': { bytes: await pngAlpha(800, 600) },
  };
  const pdf = await PDFDocument.load(await render({ photos, margin: 'none' }));
  assert.equal(pdf.getPageCount(), 26);
});

test('text: month names, holidays and the obligation label are in the document', { skip: !hasPdftotext }, async () => {
  const t = text(await render());
  for (const s of ['January', 'December', 'Sunday', 'Thanksgiving', 'Holy Day of Obligation', 'Ascension', 'Test', 'Calendar']) {
    assert.ok(t.includes(s), `missing "${s}"`);
  }
  const only = text(await render({ holidays: [] }));
  assert.ok(!only.includes('Thanksgiving') && !only.includes('Obligation'));
});

test('Spanish format uses Spanish names and labels', { skip: !hasPdftotext }, async () => {
  const es: CalendarFormat = { ...getFormat('classic')!, language: 'es' };
  const t = text(await render({ format: es }));
  for (const s of ['Enero', 'Diciembre', 'Domingo', 'Día de precepto', 'Calendario']) assert.ok(t.includes(s), `missing "${s}"`);
});

test('a very long name wraps instead of failing, and rendering stays fast', async () => {
  const photos: Record<string, PdfPhoto> = {};
  for (let m = 1; m <= 12; m++) photos[String(m)] = { bytes: await jpeg(3300, 2200) };
  const t0 = performance.now();
  const bytes = await render({ name: 'A Rather Long Calendar Name That Will Need To Wrap Onto More Than One Line '.repeat(2), photos });
  const ms = performance.now() - t0;
  assert.equal((await PDFDocument.load(bytes)).getPageCount(), 26);
  assert.ok(ms < 8000, `took ${ms.toFixed(0)} ms`); // guards against an accidental CPU blow-up (Lambda has a time limit)
});

test('a format without bundled fonts falls back to standard PDF fonts', async () => {
  const bare: CalendarFormat = { ...getFormat('classic')!, font: { family: 'serif' } };
  assert.equal((await PDFDocument.load(await render({ format: bare }))).getPageCount(), 26);
});
