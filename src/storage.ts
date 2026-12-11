import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { DATA_DIR } from './config.js';
import { defaultYear } from './calendarMath.js';
import { defaultFormatId, getFormat } from './formats.js';
import { notFound } from './errors.js';
import { processImage } from './images.js';
import { clamp01 } from './layout.js';
import type { Calendar, CalendarSummary, ImageFit, MarginMode } from './types.js';

const CALENDARS_DIR = () => path.join(DATA_DIR, 'calendars');
const ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export const calendarDir = (id: string) => path.join(CALENDARS_DIR(), id);
export const imagesDir = (id: string) => path.join(calendarDir(id), 'images');
export const buildDir = (id: string) => path.join(calendarDir(id), 'build');

export function assertId(id: string): void {
  if (!ID_RE.test(id)) throw notFound('Calendar');
}

async function writeJsonAtomic(file: string, value: unknown): Promise<void> {
  const tmp = `${file}.${process.pid}.tmp`;
  await fs.writeFile(tmp, JSON.stringify(value, null, 2));
  await fs.rename(tmp, file);
}

const emptyImages = (): Calendar['images'] => Object.fromEntries(Array.from({ length: 12 }, (_, i) => [String(i + 1), null]));

export async function getCalendar(id: string): Promise<Calendar> {
  assertId(id);
  try {
    const cal = JSON.parse(await fs.readFile(path.join(calendarDir(id), 'calendar.json'), 'utf8')) as Calendar;
    // Calendars saved before fit/pan existed get the defaults.
    for (const img of Object.values(cal.images)) {
      if (img) {
        img.fit ??= 'contain';
        img.panX = clamp01(img.panX ?? 0.5);
        img.panY = clamp01(img.panY ?? 0.5);
      }
    }
    return cal;
  } catch (e: any) {
    if (e.code === 'ENOENT') throw notFound('Calendar');
    throw e;
  }
}

async function save(cal: Calendar): Promise<Calendar> {
  cal.updatedAt = new Date().toISOString();
  await writeJsonAtomic(path.join(calendarDir(cal.id), 'calendar.json'), cal);
  return cal;
}

export async function listCalendars(): Promise<CalendarSummary[]> {
  await fs.mkdir(CALENDARS_DIR(), { recursive: true });
  const out: CalendarSummary[] = [];
  for (const id of await fs.readdir(CALENDARS_DIR())) {
    if (!ID_RE.test(id)) continue;
    try {
      const c = await getCalendar(id);
      out.push({ id: c.id, name: c.name, year: c.year, formatId: c.formatId, imageCount: Object.values(c.images).filter(Boolean).length, updatedAt: c.updatedAt });
    } catch {
      /* skip unreadable folders */
    }
  }
  return out.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export interface Settings {
  name: string;
  year: number;
  formatId: string;
  holidays: string[];
  margin: MarginMode;
}

export async function createCalendar(input: Partial<Settings>): Promise<Calendar> {
  const formatId = input.formatId ?? defaultFormatId();
  const format = getFormat(formatId)!;
  const year = input.year ?? defaultYear();
  const now = new Date().toISOString();
  const cal: Calendar = {
    id: crypto.randomUUID(),
    name: input.name ?? `My ${year} calendar`,
    year,
    formatId,
    holidays: input.holidays ?? [...format.defaultHolidays],
    margin: input.margin ?? 'standard',
    images: emptyImages(),
    createdAt: now,
    updatedAt: now,
  };
  await fs.mkdir(imagesDir(cal.id), { recursive: true });
  return save(cal);
}

export async function updateCalendar(id: string, patch: Partial<Settings>): Promise<Calendar> {
  const cal = await getCalendar(id);
  return save({ ...cal, ...patch });
}

export async function deleteCalendar(id: string): Promise<void> {
  await getCalendar(id);
  await fs.rm(calendarDir(id), { recursive: true, force: true });
}

export async function setImage(id: string, month: number, upload: Buffer, originalName: string): Promise<Calendar> {
  const cal = await getCalendar(id);
  const img = await processImage(upload);
  await fs.mkdir(imagesDir(id), { recursive: true });
  const file = `${month}.${img.ext}`;
  await removeImageFile(cal, month);
  await fs.writeFile(path.join(imagesDir(id), file), img.data);
  cal.images[String(month)] = { file, width: img.width, height: img.height, originalName: originalName.slice(0, 200), uploadedAt: new Date().toISOString(), fit: 'contain', panX: 0.5, panY: 0.5 };
  return save(cal);
}

export interface ImagePlacementPatch {
  fit?: ImageFit;
  panX?: number;
  panY?: number;
}

export async function updateImage(id: string, month: number, patch: ImagePlacementPatch): Promise<Calendar> {
  const cal = await getCalendar(id);
  const img = cal.images[String(month)];
  if (!img) throw notFound('Image');
  cal.images[String(month)] = { ...img, ...patch };
  return save(cal);
}

export async function removeImage(id: string, month: number): Promise<Calendar> {
  const cal = await getCalendar(id);
  await removeImageFile(cal, month);
  cal.images[String(month)] = null;
  return save(cal);
}

async function removeImageFile(cal: Calendar, month: number): Promise<void> {
  const current = cal.images[String(month)];
  if (current) await fs.rm(path.join(imagesDir(cal.id), current.file), { force: true });
}
