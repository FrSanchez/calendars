import { addDraft, getDraft } from './drafts.js';
import { readPhoto } from './photos.js';
import { MAX_YEAR, MIN_YEAR } from './shared/config.js';
import { HOLIDAY_SET_IDS } from './shared/holidays.js';
import { clamp01, IMAGE_FITS } from './shared/layout.js';

const draftPath = /(?:^|\/)([0-9a-f-]{36})\/calendar\.json$/;

export async function importDrafts(selection, formats) {
  const files = new Map([...selection].map((file) => [file.webkitRelativePath, file]));
  let imported = 0, skipped = 0;
  for (const [filePath, file] of files) {
    const match = draftPath.exec(filePath);
    if (!match) continue;
    try {
      const id = match[1];
      if (await getDraft(id)) {
        skipped++;
        continue;
      }
      const { name, year, formatId, holidays, margin, updatedAt, images } = JSON.parse(await file.text());
      if (typeof name !== 'string' || !name.trim() || name.length > 100 ||
          !Number.isInteger(year) || year < MIN_YEAR || year > MAX_YEAR ||
          !formats.some((format) => format.id === formatId)) throw new Error('Invalid calendar settings.');
      const draft = {
        id, name, year, formatId, margin: margin === 'none' ? 'none' : 'standard',
        holidays: Array.isArray(holidays) ? holidays.filter((set) => HOLIDAY_SET_IDS.includes(set)) : [],
        updatedAt: Number.isFinite(Date.parse(updatedAt)) ? new Date(updatedAt).toISOString() : new Date().toISOString(),
        images: {},
      };
      for (let month = 1; month <= 12; month++) {
        const saved = images?.[month];
        if (!saved) continue;
        if (typeof saved.file !== 'string' || !/^\d+\.(jpg|png)$/.test(saved.file)) throw new Error('Invalid photo filename.');
        const original = files.get(filePath.replace(/calendar\.json$/, `images/${saved.file}`));
        if (!original) throw new Error('A saved photo is missing.');
        const photo = await readPhoto(original);
        draft.images[month] = {
          ...photo, originalName: typeof saved.originalName === 'string' ? saved.originalName : photo.originalName,
          fit: IMAGE_FITS.includes(saved.fit) ? saved.fit : photo.fit,
          panX: clamp01(saved.panX), panY: clamp01(saved.panY),
        };
      }
      await addDraft(draft);
      imported++;
    } catch {
      skipped++;
    }
  }
  return { imported, skipped };
}
