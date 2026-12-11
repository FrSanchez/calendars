import sharp from 'sharp';
import { PAGE_HEIGHT_IN, PAGE_WIDTH_IN, PRINT_DPI } from './config.js';
import { badRequest } from './errors.js';

export interface ProcessedImage {
  data: Buffer;
  ext: 'jpg' | 'png';
  width: number;
  height: number;
}

/**
 * Validates a JPEG/PNG upload (by content, not by file name), applies EXIF rotation and
 * downscales it so it never exceeds a full page at PRINT_DPI. Never enlarges.
 */
export async function processImage(input: Buffer): Promise<ProcessedImage> {
  let meta: sharp.Metadata;
  try {
    meta = await sharp(input).metadata();
  } catch {
    throw badRequest('The file is not a readable image. Use JPEG or PNG.');
  }
  if (meta.format !== 'jpeg' && meta.format !== 'png') throw badRequest('Only JPEG and PNG images are supported.');

  const maxW = Math.round(PAGE_WIDTH_IN * PRINT_DPI);
  const maxH = Math.round(PAGE_HEIGHT_IN * PRINT_DPI);
  const pipeline = sharp(input).rotate().resize(maxW, maxH, { fit: 'inside', withoutEnlargement: true });
  const hasAlpha = meta.format === 'png' && Boolean(meta.hasAlpha);
  const { data, info } = hasAlpha
    ? await pipeline.png({ compressionLevel: 9 }).toBuffer({ resolveWithObject: true })
    : await pipeline.flatten({ background: '#ffffff' }).jpeg({ quality: 90, chromaSubsampling: '4:4:4' }).toBuffer({ resolveWithObject: true });
  return { data, ext: hasAlpha ? 'png' : 'jpg', width: info.width, height: info.height };
}

/** Small preview for the web UI. */
export async function thumbnail(file: string, width: number): Promise<Buffer> {
  return sharp(file).resize({ width, withoutEnlargement: true }).jpeg({ quality: 80 }).toBuffer();
}
