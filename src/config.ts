import fs from 'node:fs';
import path from 'node:path';

const here = import.meta.dirname ?? process.cwd();
const parent = path.resolve(here, '..');
const ROOT = fs.existsSync(path.join(here, 'formats'))
  ? here
  : fs.existsSync(path.join(parent, 'formats'))
    ? parent
    : path.dirname(parent);
export const FORMATS_DIR = path.join(ROOT, 'formats');
export const FONTS_DIR = path.join(ROOT, 'fonts');
export const PUBLIC_DIR = path.join(ROOT, 'public');
export const PORT = Number(process.env.PORT ?? 3000);
/** Optional path to a Chromium binary (otherwise Playwright's own install is used). */
export const CHROMIUM_PATH = process.env.CHROMIUM_PATH || undefined;

export { PAGE_WIDTH_IN, PAGE_HEIGHT_IN, STANDARD_MARGIN_IN, PRINT_DPI, MAX_UPLOAD_BYTES, MIN_YEAR, MAX_YEAR } from '../public/shared/config.js';
