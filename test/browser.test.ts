import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import express from 'express';
import sharp from 'sharp';
import { chromium } from 'playwright';
import { PDFDocument } from 'pdf-lib';
import { createApiApp } from '../src/app.ts';
import { FONTS_DIR, PUBLIC_DIR } from '../src/config.ts';
import { closeBrowser } from '../src/renderPdf.ts';

test('separate frontend keeps photos local until Generate and watermarks every month preview', { timeout: 120_000 }, async (t) => {
  const origin = async (app: express.Express) => {
    const server = app.listen(0, '127.0.0.1');
    t.after(() => { server.closeAllConnections(); server.close(); });
    await new Promise<void>((resolve, reject) => server.once('listening', resolve).once('error', reject));
    return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  };
  const frontend = express();
  const frontendOrigin = await origin(frontend);
  process.env.FRONTEND_ORIGIN = frontendOrigin;
  const apiOrigin = await origin(createApiApp());
  t.after(closeBrowser);
  const index = (await readFile(`${PUBLIC_DIR}/index.html`, 'utf8')).replace('content="./api"', `content="${apiOrigin}/api"`);
  frontend.get('/', (_req, res) => res.type('html').send(index));
  frontend.use('/fonts', express.static(FONTS_DIR));
  frontend.use(express.static(PUBLIC_DIR));

  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
  t.after(() => browser.close());
  const page = await browser.newPage();
  const requests: string[] = [];
  const errors: string[] = [];
  page.on('request', (req) => {
    if (req.url().startsWith(apiOrigin)) requests.push(`${req.method()} ${new URL(req.url()).pathname}`);
  });
  page.on('pageerror', (error) => errors.push(error.message));
  const legacyRoot = await mkdtemp(path.join(tmpdir(), 'calendar-legacy-test-'));
  t.after(() => rm(legacyRoot, { recursive: true, force: true }));
  const legacy = path.join(legacyRoot, 'f07df9e1-15dd-456d-a16f-cd68dbbe0f1d');
  await mkdir(path.join(legacy, 'images'), { recursive: true });
  await sharp({ create: { width: 80, height: 40, channels: 3, background: '#444' } }).jpeg().toFile(path.join(legacy, 'images', '4.jpg'));
  await writeFile(path.join(legacy, 'calendar.json'), JSON.stringify({
    name: 'Previous draft', year: 2027, formatId: 'classic', holidays: [], images: { '4': { file: '4.jpg' } },
  }));

  await page.goto(frontendOrigin);
  await page.getByRole('button', { name: 'New calendar' }).waitFor();
  await page.locator('input[webkitdirectory]').setInputFiles(legacyRoot);
  await page.getByRole('heading', { name: 'Previous draft' }).waitFor();
  assert.match(await page.locator('.card').innerText(), /1 of 12 photos/);
  await page.getByRole('button', { name: 'New calendar' }).click();
  await page.locator('#format').selectOption('modern');

  const buffer = await sharp({ create: { width: 300, height: 500, channels: 3, background: '#247963' } }).jpeg().toBuffer();
  const setPhoto = (month: number, name: string) => page.locator(`#tile-${month} input`).setInputFiles({ name, mimeType: 'image/jpeg', buffer });
  await setPhoto(1, 'first.jpg');
  await page.locator('#tile-1 .frame img').waitFor();
  await setPhoto(1, 'replacement.jpg');
  await page.getByAltText('January photo (replacement.jpg)').waitFor();
  await setPhoto(12, 'removed.jpg');
  await page.locator('#tile-12 .frame img').waitFor();
  await page.locator('#tile-12').getByRole('button', { name: 'Remove', exact: true }).click();
  await page.locator('#tile-12 .empty-slot').waitFor();

  await page.locator('#tile-1').getByRole('button', { name: 'Adjust', exact: true }).click();
  await page.getByRole('radio', { name: /Match page width/ }).check();
  await page.locator('#adjust .stage').press('ArrowDown');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await page.locator('#adjust').waitFor({ state: 'hidden' });

  // Reopen the draft with the API unavailable. Editing and preview still work.
  await page.route(`${apiOrigin}/api/catalog`, (route) => route.abort());
  await page.reload();
  await page.getByAltText('January photo (replacement.jpg)').waitFor();
  assert.equal(await page.locator('#format').inputValue(), 'modern');
  assert.equal(await page.locator('.tile').count(), 12);
  assert.deepEqual(requests, ['GET /api/catalog', 'GET /api/catalog']);
  await page.getByRole('button', { name: 'Preview pages' }).click();
  const preview = page.frameLocator('#preview iframe');
  await preview.locator('.month .watermark').first().waitFor();
  assert.equal(await preview.locator('.page').count(), 26);
  assert.deepEqual(await preview.locator('.month .watermark').allTextContents(), Array(12).fill('PREVIEW'));
  assert.equal(await preview.locator('.weekdays div').first().textContent(), 'Monday');
  const image = preview.locator('.picture img').first();
  await image.evaluate((img: HTMLImageElement) => img.decode());
  assert.match(await image.getAttribute('src') ?? '', /^blob:/);
  assert.match(await image.getAttribute('style') ?? '', /top:-[\d.]+in/);
  assert.deepEqual(requests, ['GET /api/catalog', 'GET /api/catalog']);
  await page.getByRole('button', { name: 'Close', exact: true }).click();

  const posted = page.waitForRequest(`${apiOrigin}/api/generate`);
  const response = page.waitForResponse(`${apiOrigin}/api/generate`);
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Generate', exact: true }).first().click();
  const request = await posted;
  const body = request.postDataBuffer()?.toString('latin1') ?? '';
  assert.match(body, /name="month1"; filename="replacement.jpg"/);
  assert.doesNotMatch(body, /name="month12"/);
  assert.match(body, /"formatId":"modern"/);
  assert.match(body, /"panY":0.55/);
  const pdf = await PDFDocument.load(await (await response).body());
  assert.equal(pdf.getPageCount(), 26);
  assert.match((await download).suggestedFilename(), /My-.*calendar-\d{4}\.pdf/);
  assert.deepEqual(requests, ['GET /api/catalog', 'GET /api/catalog', 'POST /api/generate']);
  assert.deepEqual(errors, []);
});
