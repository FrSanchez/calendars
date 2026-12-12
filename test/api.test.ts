import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import sharp from 'sharp';
import { PDFDocument, PDFName } from 'pdf-lib';

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'calendar-test-'));
process.env.RENDER_TMP_DIR = scratch;
process.env.FRONTEND_ORIGIN = 'http://localhost:8080';

let server: Server;
let base: string;
let closeBrowser: () => Promise<void>;

before(async () => {
  const { createApiApp } = await import('../src/app.ts');
  ({ closeBrowser } = await import('../src/renderPdf.ts'));
  server = createApiApp().listen(0, '127.0.0.1');
  await new Promise<void>((resolve, reject) => server.once('listening', resolve).once('error', reject));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

after(async () => {
  server?.closeAllConnections();
  server?.close();
  await closeBrowser?.();
  fs.rmSync(scratch, { recursive: true, force: true });
});

function form(settings: unknown = {}) {
  const body = new FormData();
  body.set('settings', JSON.stringify(settings));
  return body;
}

const generate = (body: FormData) => fetch(base + '/api/generate', { method: 'POST', body });
const picture = async () => new Blob([new Uint8Array(await sharp({
  create: { width: 2000, height: 3000, channels: 3, background: '#247963' },
}).jpeg().toBuffer())], { type: 'image/jpeg' });

test('API-only app exposes the catalog to the configured frontend and removes draft routes', async () => {
  const response = await fetch(base + '/api/catalog', { headers: { Origin: 'http://localhost:8080' } });
  assert.equal(response.headers.get('access-control-allow-origin'), 'http://localhost:8080');
  const catalog = await response.json();
  assert.equal(catalog.defaultFormatId, 'classic');
  assert.deepEqual(catalog.formats.map((f: { id: string }) => f.id), ['classic', 'modern']);
  assert.equal((await fetch(base + '/api/calendars')).status, 404);
  assert.equal((await fetch(base + '/')).status, 404);
});

test('render requests reject invalid settings, placements, file slots and image contents and clean up', async () => {
  const malformed = form();
  malformed.set('settings', '{');
  const bogus = form();
  bogus.set('month1', new Blob(['bad image'], { type: 'image/jpeg' }), 'broken.jpg');
  const unexpected = form();
  unexpected.set('month13', await picture(), 'photo.jpg');
  const duplicate = form();
  duplicate.append('month1', await picture(), 'one.jpg');
  duplicate.append('month1', await picture(), 'two.jpg');
  for (const req of [malformed, bogus, unexpected, duplicate, form({ year: 1800 }), form({ formatId: 'unknown' }), form({ photos: { '2': { fit: 'width' } } })]) {
    const res = await generate(req);
    assert.equal(res.status, 400);
    assert.equal(typeof (await res.json()).error.message, 'string');
  }
  assert.deepEqual(fs.readdirSync(scratch), []);
});

test('both formats render independent 26-page PDFs with correct size, selected month and placement', { timeout: 120_000 }, async () => {
  for (const formatId of ['classic', 'modern']) {
    const body = form({ name: 'Año familiar', year: 2027, formatId, photos: { '3': { fit: 'width', panY: 1 } } });
    body.set('month3', await picture(), 'march.jpg');
    const res = await generate(body);
    assert.equal(res.status, 200, res.ok ? undefined : await res.text());
    assert.equal(res.headers.get('content-type'), 'application/pdf');
    assert.match(res.headers.get('content-disposition') ?? '', /2027\.pdf/);
    const pdf = await PDFDocument.load(new Uint8Array(await res.arrayBuffer()));
    assert.equal(pdf.getPageCount(), 26);
    assert.deepEqual(pdf.getPage(0).getSize(), { width: 792, height: 612 });
    assert.ok(pdf.getPage(5).node.Resources()?.has(PDFName.of('XObject')));
    assert.equal(pdf.getPage(1).node.Resources()?.has(PDFName.of('XObject')), false);
  }
  assert.deepEqual(fs.readdirSync(scratch), []);
});
