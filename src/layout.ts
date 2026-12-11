import type { ImageFit } from './types.js';

export type { ImageFit };
export const IMAGE_FITS: ImageFit[] = ['contain', 'width', 'height'];

export interface Placement {
  /** Size of the picture in the same unit as the box (inches). Aspect ratio is always preserved. */
  w: number;
  h: number;
  /** Offset of the picture's top-left corner from the box's top-left corner. Negative = cropped. */
  x: number;
  y: number;
}

/**
 * Where a picture sits inside a box (the page minus its margins).
 *  - contain: the whole picture is visible; borders on the sides that do not fill the box.
 *  - width:   the picture is as wide as the box; if it is taller it is cropped and panY chooses which part.
 *  - height:  the picture is as tall as the box; if it is wider it is cropped and panX chooses which part.
 * pan 0 shows the left/top edge, 1 the right/bottom edge, 0.5 the center. A picture smaller than the box on an
 * axis is always centered on that axis.
 */
export function placePicture(
  img: { width: number; height: number; fit: ImageFit; panX: number; panY: number },
  boxW: number,
  boxH: number,
): Placement {
  const scale =
    img.fit === 'width' ? boxW / img.width : img.fit === 'height' ? boxH / img.height : Math.min(boxW / img.width, boxH / img.height);
  const w = img.width * scale;
  const h = img.height * scale;
  const x = w <= boxW ? (boxW - w) / 2 : (boxW - w) * clamp01(img.panX);
  const y = h <= boxH ? (boxH - h) / 2 : (boxH - h) * clamp01(img.panY);
  return { w, h, x, y };
}

export const clamp01 = (n: number) => (Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : 0.5);
