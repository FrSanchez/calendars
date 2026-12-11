import fs from 'node:fs';
import path from 'node:path';
import { FORMATS_DIR } from './config.js';
import type { CalendarFormat } from './types.js';

const POSITIONS = ['top-left', 'top-center', 'top-right', 'center', 'bottom-left', 'bottom-center', 'bottom-right'];

/** Returns a list of problems; empty means valid. */
export function validateFormat(f: any): string[] {
  const errs: string[] = [];
  const num = (v: unknown) => typeof v === 'number' && Number.isFinite(v) && v >= 0;
  if (!f || typeof f !== 'object') return ['not an object'];
  if (typeof f.id !== 'string' || !/^[a-z0-9-]+$/.test(f.id)) errs.push('id must be lowercase letters, digits, dashes');
  if (typeof f.name !== 'string' || !f.name) errs.push('name is required');
  if (!['en', 'es'].includes(f.language)) errs.push('language must be en or es');
  if (![0, 1].includes(f.weekStart)) errs.push('weekStart must be 0 or 1');
  if (typeof f.font?.family !== 'string') errs.push('font.family is required');
  for (const k of ['cover', 'title', 'year', 'weekday', 'dayNumber', 'holiday']) {
    if (!num(f.fontSizesPt?.[k])) errs.push(`fontSizesPt.${k} must be a number`);
  }
  if (!num(f.grid?.titleHeightIn)) errs.push('grid.titleHeightIn must be a number');
  if (!num(f.grid?.weekdayRowHeightIn)) errs.push('grid.weekdayRowHeightIn must be a number');
  if (f.grid?.rowHeightIn !== 'fill' && !num(f.grid?.rowHeightIn)) errs.push('grid.rowHeightIn must be "fill" or a number');
  if (!Array.isArray(f.grid?.columnWidths) || f.grid.columnWidths.length !== 7 || !f.grid.columnWidths.every((n: unknown) => typeof n === 'number' && n > 0)) {
    errs.push('grid.columnWidths must be 7 positive numbers');
  }
  if (!['auto', 6].includes(f.grid?.rows)) errs.push('grid.rows must be "auto" or 6');
  if (!num(f.grid?.lineWidthPt)) errs.push('grid.lineWidthPt must be a number');
  if (!POSITIONS.includes(f.dayNumberPosition)) errs.push(`dayNumberPosition must be one of ${POSITIONS.join(', ')}`);
  for (const k of ['ink', 'line', 'muted', 'weekend', 'holiday', 'obligation']) {
    if (typeof f.colors?.[k] !== 'string') errs.push(`colors.${k} is required`);
  }
  if (!Array.isArray(f.defaultHolidays)) errs.push('defaultHolidays must be an array');
  return errs;
}

let cache: Map<string, CalendarFormat> | null = null;

export function loadFormats(): Map<string, CalendarFormat> {
  if (cache) return cache;
  const map = new Map<string, CalendarFormat>();
  for (const file of fs.readdirSync(FORMATS_DIR).filter((f) => f.endsWith('.json')).sort()) {
    const parsed = JSON.parse(fs.readFileSync(path.join(FORMATS_DIR, file), 'utf8'));
    const errs = validateFormat(parsed);
    if (errs.length) throw new Error(`Invalid format ${file}: ${errs.join('; ')}`);
    map.set(parsed.id, parsed as CalendarFormat);
  }
  if (map.size === 0) throw new Error('No calendar formats found in /formats');
  cache = map;
  return map;
}

export function getFormat(id: string): CalendarFormat | undefined {
  return loadFormats().get(id);
}

export function defaultFormatId(): string {
  return loadFormats().has('classic') ? 'classic' : [...loadFormats().keys()][0]!;
}
