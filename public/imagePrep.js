import { PAGE_HEIGHT_IN, PAGE_WIDTH_IN, PRINT_DPI } from './shared/config.js';

const MAX_W = Math.round(PAGE_WIDTH_IN * PRINT_DPI);
const MAX_H = Math.round(PAGE_HEIGHT_IN * PRINT_DPI);

/**
 * Downscales a photo in the browser to at most 3300 x 2550 px (never enlarging),
 * applies EXIF orientation, flattens transparency onto white, and returns a JPEG Blob.
 */
export async function preparePhotoForUpload(blob) {
  let source;
  let width;
  let height;
  let cleanup = () => {};

  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(blob, { imageOrientation: 'from-image' });
      source = bitmap;
      width = bitmap.width;
      height = bitmap.height;
      cleanup = () => bitmap.close();
    } catch {
      // Fall back to HTMLImageElement below
    }
  }

  if (!source) {
    const url = URL.createObjectURL(blob);
    cleanup = () => URL.revokeObjectURL(url);
    const img = await new Promise((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Could not decode photo for upload.'));
      el.src = url;
    });
    source = img;
    width = img.naturalWidth;
    height = img.naturalHeight;
  }

  try {
    const scale = Math.min(1, MAX_W / width, MAX_H / height);
    const targetW = Math.max(1, Math.round(width * scale));
    const targetH = Math.max(1, Math.round(height * scale));

    const canvas = document.createElement('canvas');
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, targetW, targetH);
    ctx.drawImage(source, 0, 0, targetW, targetH);

    const jpeg = await new Promise((resolve, reject) => {
      canvas.toBlob(
        (out) => (out ? resolve(out) : reject(new Error('Could not encode JPEG for upload.'))),
        'image/jpeg',
        0.9,
      );
    });
    return jpeg;
  } finally {
    cleanup();
  }
}
