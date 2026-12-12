import express from 'express';
import { FONTS_DIR, PUBLIC_DIR } from './config.js';
import { apiRouter } from './api.js';
import { loadFormats } from './formats.js';

export function createApiApp(): express.Express {
  loadFormats(); // fail fast on invalid format files
  const app = express();
  app.disable('x-powered-by');
  app.use('/api', apiRouter());
  return app;
}

export function createApp(): express.Express {
  const app = createApiApp();
  app.use('/fonts', express.static(FONTS_DIR, { maxAge: '7d' }));
  app.use(express.static(PUBLIC_DIR));
  return app;
}
