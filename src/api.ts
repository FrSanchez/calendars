import path from 'node:path';
import fs from 'node:fs/promises';
import express, { Router } from 'express';
import multer from 'multer';
import { MAX_UPLOAD_BYTES, MAX_YEAR, MIN_YEAR, PAGE_HEIGHT_IN, PAGE_WIDTH_IN, STANDARD_MARGIN_IN } from './config.js';
import { ApiError, badRequest, notFound } from './errors.js';
import { getFormat, loadFormats } from './formats.js';
import { HOLIDAY_SETS } from './holidays.js';
import { thumbnail } from './images.js';
import { generatePdf } from './renderPdf.js';
import { renderCalendarHtml } from './renderHtml.js';
import * as store from './storage.js';
import { parseMonth, parsePlacement, parseSettings } from './validate.js';
import { defaultYear } from './calendarMath.js';

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_UPLOAD_BYTES, files: 1 } });

export function apiRouter(): Router {
  const r = Router();
  r.use(express.json({ limit: '100kb' }));

  r.get('/health', (_req, res) => void res.json({ status: 'ok' }));

  r.get('/defaults', (_req, res) => void res.json({ year: defaultYear(), minYear: MIN_YEAR, maxYear: MAX_YEAR, maxUploadBytes: MAX_UPLOAD_BYTES, pageWidthIn: PAGE_WIDTH_IN, pageHeightIn: PAGE_HEIGHT_IN, standardMarginIn: STANDARD_MARGIN_IN }));

  r.get('/formats', (_req, res) => void res.json([...loadFormats().values()]));
  r.get('/formats/:id', (req, res) => {
    const f = getFormat(req.params.id);
    if (!f) throw notFound('Format');
    res.json(f);
  });
  r.get('/holiday-sets', (_req, res) => void res.json(HOLIDAY_SETS));

  r.get('/calendars', async (_req, res) => void res.json(await store.listCalendars()));
  r.post('/calendars', async (req, res) => {
    const cal = await store.createCalendar(req.body === undefined ? {} : parseSettings(req.body));
    res.status(201).location(`/api/calendars/${cal.id}`).json(cal);
  });
  r.get('/calendars/:id', async (req, res) => void res.json(await store.getCalendar(req.params.id)));
  r.patch('/calendars/:id', async (req, res) => void res.json(await store.updateCalendar(req.params.id, parseSettings(req.body))));
  r.delete('/calendars/:id', async (req, res) => {
    await store.deleteCalendar(req.params.id);
    res.status(204).end();
  });

  r.put('/calendars/:id/images/:month', upload.single('image'), async (req, res) => {
    const month = parseMonth(req.params.month);
    if (!req.file) throw badRequest('Send the picture as multipart/form-data in a field named "image".');
    res.json(await store.setImage(req.params.id, month, req.file.buffer, req.file.originalname));
  });
  r.get('/calendars/:id/images/:month', async (req, res) => {
    const month = parseMonth(req.params.month);
    const cal = await store.getCalendar(req.params.id);
    const img = cal.images[String(month)];
    if (!img) throw notFound('Image');
    const file = path.join(store.imagesDir(cal.id), img.file);
    res.set('Cache-Control', 'private, max-age=0, must-revalidate');
    const w = Number(req.query.w);
    if (Number.isFinite(w) && w >= 50 && w <= 3300) {
      res.type('jpeg').send(await thumbnail(file, Math.round(w)));
    } else {
      await fs.access(file);
      res.sendFile(file);
    }
  });
  r.patch('/calendars/:id/images/:month', async (req, res) => {
    res.json(await store.updateImage(req.params.id, parseMonth(req.params.month), parsePlacement(req.body)));
  });
  r.delete('/calendars/:id/images/:month', async (req, res) => void res.json(await store.removeImage(req.params.id, parseMonth(req.params.month))));

  /** The intermediate HTML, handy to preview in a browser or debug the layout. */
  r.get('/calendars/:id/preview.html', async (req, res) => {
    const cal = await store.getCalendar(req.params.id);
    const html = renderCalendarHtml(cal, getFormat(cal.formatId)!, {
      imageHref: (m) => `/api/calendars/${cal.id}/images/${m}?v=${encodeURIComponent(cal.updatedAt)}`,
      fontSrc: (file) => `/fonts/${file}`,
      preview: true,
    });
    res.type('html').send(html);
  });

  r.post('/calendars/:id/generate', async (req, res) => {
    const cal = await store.getCalendar(req.params.id);
    const pdf = await generatePdf(cal, getFormat(cal.formatId)!);
    const safe = cal.name.replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '') || 'calendar';
    res.set({ 'Content-Type': 'application/pdf', 'Content-Disposition': `attachment; filename="${safe}-${cal.year}.pdf"`, 'Content-Length': String(pdf.length) });
    res.send(pdf);
  });

  r.use((_req, _res, next) => next(notFound('Endpoint')));
  r.use((err: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    if (err instanceof multer.MulterError) {
      const tooBig = err.code === 'LIMIT_FILE_SIZE';
      err = new ApiError(tooBig ? 413 : 400, tooBig ? 'file_too_large' : 'bad_upload', tooBig ? `The picture is larger than ${MAX_UPLOAD_BYTES / 1024 / 1024} MB.` : err.message);
    } else if (err instanceof SyntaxError) {
      err = badRequest('Body is not valid JSON.');
    }
    if (err instanceof ApiError) return void res.status(err.status).json({ error: { code: err.code, message: err.message } });
    console.error(err);
    res.status(500).json({ error: { code: 'internal', message: err instanceof Error ? err.message : 'Unexpected error.' } });
  });
  return r;
}
