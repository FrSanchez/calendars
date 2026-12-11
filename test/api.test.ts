import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import sharp from 'sharp';
import { PDFDocument } from 'pdf-lib';

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'calendar-test-'));
process.env.DATA_DIR = dataDir;

let server: Server;
let base: string;
let closeBrowser: () => Promise<void>;

before(async () => {
  const { createApp } = await import('../src/app.ts');
  ({ closeBrowser } = await import('../src/renderPdf.ts'));
  server = createApp().listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
});

after(async () => {
  server.close();
  await closeBrowser();
  fs.rmSync(dataDir, { recursive: true, force: true });
});

const json = (method: string, url: string, body?: unknown) =>
  fetch(base + url, { method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });

async function photo(w: number, h: number, format: 'jpeg' | 'png' = 'jpeg') {
  const img = sharp({ create: { width: w, height: h, channels: 3, background: { r: 40, g: 120, b: 90 } } });
  return format === 'jpeg' ? img.jpeg().toBuffer() : img.png().toBuffer();
}

function form(buf: Buffer, name: string, type: string) {
  const f = new FormData();
  f.append('image', new Blob([new Uint8Array(buf)], { type }), name);
  return f;
}

test('formats and holiday sets are listed', async () => {
  const formats = await (await json('GET', '/formats')).json();
  assert.ok(formats.some((f: any) => f.id === 'classic'));
  const sets = await (await json('GET', '/holiday-sets')).json();
  assert.deepEqual(sets.map((s: any) => s.id), ['us-federal', 'catholic-obligation']);
});

test('calendar lifecycle: create, update, list, delete', async () => {
  const created = await json('POST', '/calendars', { name: 'Family', year: 2027 });
  assert.equal(created.status, 201);
  const cal = await created.json();
  assert.equal(cal.year, 2027);
  assert.equal(cal.formatId, 'classic');
  assert.deepEqual(cal.holidays, ['us-federal']);
  assert.equal(cal.margin, 'standard');

  const patched = await (await json('PATCH', `/calendars/${cal.id}`, { year: 2028, margin: 'none', holidays: ['us-federal', 'catholic-obligation'], formatId: 'modern' })).json();
  assert.equal(patched.year, 2028);
  assert.equal(patched.margin, 'none');
  assert.equal(patched.formatId, 'modern');

  const list = await (await json('GET', '/calendars')).json();
  assert.ok(list.some((c: any) => c.id === cal.id && c.imageCount === 0));

  assert.equal((await json('DELETE', `/calendars/${cal.id}`)).status, 204);
  assert.equal((await json('GET', `/calendars/${cal.id}`)).status, 404);
});

test('validation errors are clear JSON', async () => {
  const bad = await json('POST', '/calendars', { year: 1800 });
  assert.equal(bad.status, 400);
  assert.equal((await bad.json()).error.code, 'bad_request');
  assert.equal((await json('POST', '/calendars', { nope: 1 })).status, 400);
  assert.equal((await json('POST', '/calendars', { formatId: 'missing' })).status, 400);
  assert.equal((await json('GET', '/calendars/../../etc/passwd')).status, 404);
  assert.equal((await json('GET', '/calendars/not-a-uuid')).status, 404);
});

test('pictures: upload, downscale, replace, reject bad types, remove', async () => {
  const cal = await (await json('POST', '/calendars', {})).json();
  const big = await photo(6000, 4000);
  const up = await fetch(`${base}/calendars/${cal.id}/images/3`, { method: 'PUT', body: form(big, 'big.jpg', 'image/jpeg') });
  assert.equal(up.status, 200);
  const after = await up.json();
  assert.equal(after.images['3'].width, 3300); // 6000x4000 fits 3300x2550 by width
  assert.equal(after.images['3'].height, 2200);

  const small = await photo(800, 600, 'png');
  const small2 = await (await fetch(`${base}/calendars/${cal.id}/images/3`, { method: 'PUT', body: form(small, 'small.png', 'image/png') })).json();
  assert.equal(small2.images['3'].width, 800); // never enlarged
  const files = fs.readdirSync(path.join(dataDir, 'calendars', cal.id, 'images')).filter((f) => f.startsWith('3.'));
  assert.equal(files.length, 1, 'replacing a picture leaves a single file for that month');

  const notImage = await fetch(`${base}/calendars/${cal.id}/images/4`, { method: 'PUT', body: form(Buffer.from('hello'), 'x.jpg', 'image/jpeg') });
  assert.equal(notImage.status, 400);
  const gif = await sharp({ create: { width: 10, height: 10, channels: 3, background: '#fff' } }).gif().toBuffer();
  assert.equal((await fetch(`${base}/calendars/${cal.id}/images/4`, { method: 'PUT', body: form(gif, 'x.gif', 'image/gif') })).status, 400);
  assert.equal((await fetch(`${base}/calendars/${cal.id}/images/13`, { method: 'PUT', body: form(small, 's.png', 'image/png') })).status, 400);

  const thumb = await fetch(`${base}/calendars/${cal.id}/images/3?w=200`);
  assert.equal(thumb.headers.get('content-type'), 'image/jpeg');

  const removed = await (await json('DELETE', `/calendars/${cal.id}/images/3`)).json();
  assert.equal(removed.images['3'], null);
});

test('picture placement: defaults, fit and pan, validation, reset on replace, rendered sizes', async () => {
  const cal = await (await json('POST', '/calendars', {})).json();
  const up = await (await fetch(`${base}/calendars/${cal.id}/images/1`, { method: 'PUT', body: form(await photo(2000, 3000), 't.jpg', 'image/jpeg') })).json();
  assert.deepEqual([up.images['1'].fit, up.images['1'].panX, up.images['1'].panY], ['contain', 0.5, 0.5]);

  const styleOf = async () => {
    const html = await (await fetch(`${base}/calendars/${cal.id}/preview.html`)).text();
    const m = /<img[^>]*style="left:([\d.-]+)in;top:([\d.-]+)in;width:([\d.-]+)in;height:([\d.-]+)in"/.exec(html)!;
    return m.slice(1).map(Number);
  };
  let [x, y, w, h] = await styleOf(); // contain: whole tall picture, borders left and right
  assert.ok(Math.abs(h - 8) < 0.001 && Math.abs(y) < 0.001 && x > 2 && w < 6);

  const patched = await (await json('PATCH', `/calendars/${cal.id}/images/1`, { fit: 'width', panY: 0 })).json();
  assert.equal(patched.images['1'].fit, 'width');
  [x, y, w, h] = await styleOf(); // width: page wide, 15.75 in tall, top part shown
  assert.ok(Math.abs(w - 10.5) < 0.001 && Math.abs(h - 15.75) < 0.001 && Math.abs(y) < 0.001);
  await json('PATCH', `/calendars/${cal.id}/images/1`, { panY: 1 });
  [x, y, w, h] = await styleOf(); // bottom part shown
  assert.ok(Math.abs(y - (8 - 15.75)) < 0.001);

  await json('PATCH', `/calendars/${cal.id}`, { margin: 'none' });
  [x, y, w, h] = await styleOf(); // no margin: page is 11 x 8.5
  assert.ok(Math.abs(w - 11) < 0.001 && Math.abs(h - 16.5) < 0.001);

  assert.equal((await json('PATCH', `/calendars/${cal.id}/images/1`, { fit: 'stretch' })).status, 400);
  assert.equal((await json('PATCH', `/calendars/${cal.id}/images/1`, { panX: 2 })).status, 400);
  assert.equal((await json('PATCH', `/calendars/${cal.id}/images/1`, {})).status, 400);
  assert.equal((await json('PATCH', `/calendars/${cal.id}/images/5`, { fit: 'width' })).status, 404); // no picture there

  const again = await (await fetch(`${base}/calendars/${cal.id}/images/1`, { method: 'PUT', body: form(await photo(3000, 2000), 'w.jpg', 'image/jpeg') })).json();
  assert.deepEqual([again.images['1'].fit, again.images['1'].panY], ['contain', 0.5]); // a new picture starts fresh
});

test('GENERATE produces a 26-page 11x8.5 in PDF', { timeout: 120_000 }, async () => {
  const cal = await (await json('POST', '/calendars', { name: 'Test', year: 2027, holidays: ['us-federal', 'catholic-obligation'] })).json();
  for (const [m, w, h] of [[1, 4000, 3000], [2, 3000, 4500]] as const) {
    await fetch(`${base}/calendars/${cal.id}/images/${m}`, { method: 'PUT', body: form(await photo(w, h), `p${m}.jpg`, 'image/jpeg') });
  }
  for (const formatId of ['classic', 'modern']) {
    await json('PATCH', `/calendars/${cal.id}`, { formatId });
    const res = await json('POST', `/calendars/${cal.id}/generate`);
    assert.equal(res.status, 200, await res.clone().text());
    assert.equal(res.headers.get('content-type'), 'application/pdf');
    const pdf = await PDFDocument.load(new Uint8Array(await res.arrayBuffer()));
    assert.equal(pdf.getPageCount(), 26); // cover + 12 x (picture, month) + blank
    const { width, height } = pdf.getPage(0).getSize();
    assert.ok(Math.abs(width - 792) < 1 && Math.abs(height - 612) < 1, `page is ${width}x${height} pt`);
  }
  assert.ok(fs.existsSync(path.join(dataDir, 'calendars', cal.id, 'build', 'calendar.html')));
});
