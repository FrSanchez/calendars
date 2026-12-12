import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import express, { Router } from 'express';
import multer from 'multer';
import { defaultYear } from '../public/shared/calendarMath.js';
import { MAX_UPLOAD_BYTES } from './config.js';
import { ApiError, badRequest, notFound } from './errors.js';
import { defaultFormatId, getFormat, loadFormats } from './formats.js';
import { processImage } from './images.js';
import { generatePdf } from './renderPdf.js';
import { parseRenderSettings } from './validate.js';
import type { Calendar } from './types.js';

const months = Array.from({ length: 12 }, (_, i) => i + 1);
const uploadFields = months.map((month) => ({ name: `month${month}`, maxCount: 1 }));
const renderDir = Symbol('renderDir');
type RenderRequest = express.Request & { [renderDir]: string };
const upload = multer({
  storage: multer.diskStorage({
    destination: (req, _file, done) => done(null, (req as RenderRequest)[renderDir]),
  }),
  limits: { fileSize: MAX_UPLOAD_BYTES + 1, files: 12, fields: 1, fieldSize: 16 * 1024, parts: 14 },
}).fields(uploadFields);

function readUpload(req: express.Request, res: express.Response): Promise<void> {
  if (!req.is('multipart/form-data')) throw badRequest('Send settings and photos as multipart/form-data.');
  return new Promise((resolve, reject) => {
    upload(req, res, (error: unknown) => {
      if (!error) return resolve();
      if (error instanceof multer.MulterError) {
        if (error.code === 'LIMIT_FILE_SIZE') return reject(new ApiError(413, 'file_too_large', 'Each photo must be 25 MiB or smaller.'));
        if (error.code === 'LIMIT_FIELD_VALUE') return reject(new ApiError(413, 'settings_too_large', 'Calendar settings are too large.'));
        return reject(badRequest('Send one settings field and up to one photo per month (month1 through month12).'));
      }
      if (error instanceof Error && /^(Multipart:|Unexpected end of (form|file)|Malformed part header)/.test(error.message)) {
        return reject(badRequest('The multipart request is incomplete or invalid.'));
      }
      reject(error);
    });
  });
}

export function apiRouter(): Router {
  const r = Router();
  const frontendOrigin = process.env.FRONTEND_ORIGIN;
  r.use((req, res, next) => {
    if (frontendOrigin) res.vary('Origin');
    if (frontendOrigin && req.get('Origin') === frontendOrigin) {
      res.set({
        'Access-Control-Allow-Origin': frontendOrigin,
        'Access-Control-Expose-Headers': 'Content-Disposition',
      });
      if (req.method === 'OPTIONS') {
        res.set('Access-Control-Allow-Methods', 'GET, POST, OPTIONS').status(204).end();
        return;
      }
    }
    next();
  });
  r.get('/health', (_req, res) => void res.json({ status: 'ok' }));
  r.get('/catalog', (_req, res) => void res.json({ formats: [...loadFormats().values()], defaultFormatId: defaultFormatId() }));

  r.post('/generate', async (req, res) => {
    const artifactsDir = process.env.RENDER_ARTIFACTS_DIR;
    const parent = artifactsDir ?? process.env.RENDER_TMP_DIR ?? os.tmpdir();
    if (artifactsDir) await fs.mkdir(parent, { recursive: true });
    const dir = await fs.mkdtemp(path.resolve(parent, 'calendar-'));
    let output: { pdf: Buffer; filename: string } | undefined;
    try {
      (req as RenderRequest)[renderDir] = dir;
      await readUpload(req, res);
      const { settings, placements } = parseRenderSettings(req.body);
      const files = req.files as Record<string, Express.Multer.File[]>;
      for (const month of Object.keys(placements)) {
        if (!files[`month${month}`]) throw badRequest(`Placement for month ${month} requires a photo.`);
      }

      const format = getFormat(settings.formatId ?? defaultFormatId())!;
      const year = settings.year ?? defaultYear();
      const cal: Calendar = {
        name: settings.name ?? `My ${year} calendar`,
        year,
        formatId: format.id,
        holidays: settings.holidays ?? [...format.defaultHolidays],
        margin: settings.margin ?? 'standard',
        images: {},
      };
      for (const month of months) {
        const upload = files[`month${month}`]?.[0];
        if (!upload) continue;
        if (upload.size > MAX_UPLOAD_BYTES) throw new ApiError(413, 'file_too_large', 'Each photo must be 25 MiB or smaller.');
        const img = await processImage(upload.path);
        const file = `month${month}.${img.ext}`;
        await fs.writeFile(path.join(dir, file), img.data);
        await fs.unlink(upload.path);
        cal.images[month] = { file, width: img.width, height: img.height, fit: 'contain', panX: 0.5, panY: 0.5, ...placements[month] };
      }

      const pdf = await generatePdf(cal, format, dir);
      const name = cal.name.replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '') || 'calendar';
      output = { pdf, filename: `${name}-${cal.year}.pdf` };
    } finally {
      if (!artifactsDir || !output) await fs.rm(dir, { recursive: true, force: true });
    }
    res.set('Cache-Control', 'no-store').attachment(output.filename).send(output.pdf);
  });

  r.use((_req, _res, next) => next(notFound('Endpoint')));
  r.use((err: unknown, _req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (res.headersSent) return next(err);
    if (err instanceof ApiError) return void res.status(err.status).json({ error: { code: err.code, message: err.message } });
    console.error(err);
    res.status(500).json({ error: { code: 'internal', message: 'The PDF could not be generated.' } });
  });
  return r;
}
