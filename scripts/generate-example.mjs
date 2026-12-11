#!/usr/bin/env node
// Example of a separate program building a calendar through the REST API only.
// Usage: node scripts/generate-example.mjs [--url http://localhost:3000] [--year 2027] [--format modern]
//                                          [--images ./photos] [--holidays us-federal,catholic-obligation]
//                                          [--margin none] [--out calendar.pdf]
// Photos in --images are used for January, February, ... in file-name order. Without --images, placeholders are drawn.
import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';

const args = Object.fromEntries(process.argv.slice(2).reduce((acc, a, i, all) => (a.startsWith('--') ? [...acc, [a.slice(2), all[i + 1]]] : acc), []));
const base = (args.url ?? 'http://localhost:3000') + '/api';
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

async function call(method, url, body) {
  const res = await fetch(base + url, { method, headers: body ? { 'content-type': 'application/json' } : {}, body: body && JSON.stringify(body) });
  if (!res.ok) throw new Error(`${method} ${url} -> ${res.status} ${await res.text()}`);
  return res;
}

const settings = { name: args.name ?? 'Example calendar' };
if (args.year) settings.year = Number(args.year);
if (args.format) settings.formatId = args.format;
if (args.holidays !== undefined) settings.holidays = args.holidays ? args.holidays.split(',') : [];
if (args.margin) settings.margin = args.margin;
const cal = await (await call('POST', '/calendars', settings)).json();
console.log(`Created calendar ${cal.id} for ${cal.year}`);

let files = [];
if (args.images) {
  files = fs.readdirSync(args.images).filter((f) => /\.(jpe?g|png)$/i.test(f)).sort().slice(0, 12).map((f) => path.join(args.images, f));
}
for (let m = 1; m <= 12; m++) {
  let data, name;
  if (files[m - 1]) {
    data = fs.readFileSync(files[m - 1]);
    name = path.basename(files[m - 1]);
  } else {
    const hue = (m - 1) * 30;
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="2400" height="1800"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="hsl(${hue},55%,62%)"/><stop offset="1" stop-color="hsl(${(hue + 60) % 360},60%,32%)"/></linearGradient></defs><rect width="2400" height="1800" fill="url(#g)"/><text x="1200" y="990" font-size="220" font-family="sans-serif" fill="white" text-anchor="middle">${MONTHS[m - 1]}</text></svg>`;
    data = await sharp(Buffer.from(svg)).jpeg().toBuffer();
    name = `placeholder-${m}.jpg`;
  }
  const form = new FormData();
  form.append('image', new Blob([data]), name);
  const res = await fetch(`${base}/calendars/${cal.id}/images/${m}`, { method: 'PUT', body: form });
  if (!res.ok) throw new Error(`upload ${m}: ${res.status} ${await res.text()}`);
}
console.log('Uploaded 12 pictures. Generating PDF...');
const pdf = Buffer.from(await (await call('POST', `/calendars/${cal.id}/generate`)).arrayBuffer());
const out = args.out ?? `calendar-${cal.year}.pdf`;
fs.writeFileSync(out, pdf);
console.log(`Wrote ${out} (${(pdf.length / 1024 / 1024).toFixed(1)} MB)`);
