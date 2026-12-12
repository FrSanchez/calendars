import { test } from 'node:test';
import assert from 'node:assert/strict';
import { placePicture } from '../public/shared/layout.js';

const near = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-9, `${a} != ${b}`);
const BOX = [10.5, 8] as const; // page minus 0.25 in margins

test('contain: tall picture fits the height with borders left and right', () => {
  const p = placePicture({ width: 2000, height: 3000, fit: 'contain', panX: 0.5, panY: 0.5 }, ...BOX);
  near(p.h, 8); near(p.w, 8 * (2 / 3)); near(p.y, 0); near(p.x, (10.5 - p.w) / 2);
});

test('contain: wide picture fits the width with borders top and bottom', () => {
  const p = placePicture({ width: 3000, height: 1200, fit: 'contain', panX: 0.5, panY: 0.5 }, ...BOX);
  near(p.w, 10.5); near(p.h, 4.2); near(p.x, 0); near(p.y, (8 - 4.2) / 2);
});

test('width: a tall picture is cropped and panY picks the part', () => {
  const img = { width: 2000, height: 3000, fit: 'width' as const, panX: 0.5 };
  const top = placePicture({ ...img, panY: 0 }, ...BOX);
  near(top.w, 10.5); near(top.h, 15.75); near(top.y, 0);
  near(placePicture({ ...img, panY: 1 }, ...BOX).y, 8 - 15.75);
  near(placePicture({ ...img, panY: 0.5 }, ...BOX).y, (8 - 15.75) / 2);
});

test('height: a wide picture is cropped and panX picks the part', () => {
  const img = { width: 3000, height: 1200, fit: 'height' as const, panY: 0.5 };
  const p = placePicture({ ...img, panX: 1 }, ...BOX);
  near(p.h, 8); near(p.w, 20); near(p.x, 10.5 - 20);
});

test('height on a tall picture leaves borders left and right, and pan has no effect', () => {
  const a = placePicture({ width: 2000, height: 3000, fit: 'height', panX: 0, panY: 0 }, ...BOX);
  const b = placePicture({ width: 2000, height: 3000, fit: 'height', panX: 1, panY: 1 }, ...BOX);
  assert.deepEqual(a, b);
  near(a.x, (10.5 - a.w) / 2);
});

test('aspect ratio is always preserved and out-of-range pan is clamped', () => {
  for (const fit of ['contain', 'width', 'height'] as const) {
    const p = placePicture({ width: 1234, height: 987, fit, panX: 7, panY: -3 }, ...BOX);
    near(p.w / p.h, 1234 / 987);
  }
});
