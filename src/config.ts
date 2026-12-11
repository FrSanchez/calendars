import path from 'node:path';

export const ROOT = path.resolve(import.meta.dirname, '..');
export const DATA_DIR = process.env.DATA_DIR ? path.resolve(process.env.DATA_DIR) : path.join(ROOT, 'data');
export const FORMATS_DIR = path.join(ROOT, 'formats');
export const FONTS_DIR = path.join(ROOT, 'fonts');
export const PUBLIC_DIR = path.join(ROOT, 'public');
export const PORT = Number(process.env.PORT ?? 3000);
/** Optional path to a Chromium binary (otherwise Playwright's own install is used). */
export const CHROMIUM_PATH = process.env.CHROMIUM_PATH || undefined;

export const PAGE_WIDTH_IN = 11;
export const PAGE_HEIGHT_IN = 8.5;
export const STANDARD_MARGIN_IN = 0.25;
export const PRINT_DPI = 300;
export const MAX_UPLOAD_BYTES = 25 * 1024 * 1024;
export const MIN_YEAR = 1900;
export const MAX_YEAR = 2200;
