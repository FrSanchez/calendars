import { MAX_UPLOAD_BYTES, PAGE_HEIGHT_IN, PAGE_WIDTH_IN, PRINT_DPI } from './shared/config.js';

export async function readPhoto(file) {
  if (file.size > MAX_UPLOAD_BYTES) throw new Error('That picture is larger than 25 MiB.');
  const header = new Uint8Array(await file.slice(0, 8).arrayBuffer());
  const png = [137, 80, 78, 71, 13, 10, 26, 10].every((byte, i) => header[i] === byte);
  const jpeg = header[0] === 255 && header[1] === 216 && header[2] === 255;
  if (!png && !jpeg) throw new Error('Only JPEG and PNG pictures are supported.');
  const type = png ? 'image/png' : 'image/jpeg';
  const original = file.type === type ? file : new File([file], file.name, { type });
  const bitmap = await createImageBitmap(original).catch(() => {
    throw new Error('The picture could not be opened. Choose a readable JPEG or PNG.');
  });
  try {
    // Match the print renderer's EXIF-oriented dimensions and 300 DPI bounds.
    const scale = Math.min(1, PAGE_WIDTH_IN * PRINT_DPI / bitmap.width, PAGE_HEIGHT_IN * PRINT_DPI / bitmap.height);
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));
    const previewScale = Math.min(1, 1400 / Math.max(width, height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(width * previewScale));
    canvas.height = Math.max(1, Math.round(height * previewScale));
    canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const preview = await new Promise((resolve) => canvas.toBlob(resolve, png ? 'image/png' : 'image/jpeg', 0.86));
    if (!preview) throw new Error('The picture preview could not be created.');
    return { original, preview, originalName: file.name, width, height, fit: 'contain', panX: 0.5, panY: 0.5 };
  } finally {
    bitmap.close();
  }
}
