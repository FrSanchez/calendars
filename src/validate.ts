import { MAX_YEAR, MIN_YEAR } from './config.js';
import { badRequest } from './errors.js';
import { getFormat } from './formats.js';
import { HOLIDAY_SET_IDS } from './holidays.js';
import type { Settings } from './storage.js';

/** Validates the editable settings of a calendar. Unknown fields are rejected so typos do not pass silently. */
export function parseSettings(body: unknown): Partial<Settings> {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw badRequest('Body must be a JSON object.');
  const b = body as Record<string, unknown>;
  const allowed = ['name', 'year', 'formatId', 'holidays', 'margin'];
  const unknown = Object.keys(b).filter((k) => !allowed.includes(k));
  if (unknown.length) throw badRequest(`Unknown field(s): ${unknown.join(', ')}. Allowed: ${allowed.join(', ')}.`);

  const out: Partial<Settings> = {};
  if ('name' in b) {
    if (typeof b.name !== 'string' || !b.name.trim() || b.name.length > 100) throw badRequest('name must be 1 to 100 characters.');
    out.name = b.name.trim();
  }
  if ('year' in b) {
    if (!Number.isInteger(b.year) || (b.year as number) < MIN_YEAR || (b.year as number) > MAX_YEAR) throw badRequest(`year must be an integer from ${MIN_YEAR} to ${MAX_YEAR}.`);
    out.year = b.year as number;
  }
  if ('formatId' in b) {
    if (typeof b.formatId !== 'string' || !getFormat(b.formatId)) throw badRequest('formatId is not a known format. See GET /api/formats.');
    out.formatId = b.formatId;
  }
  if ('holidays' in b) {
    if (!Array.isArray(b.holidays) || !b.holidays.every((h) => typeof h === 'string' && HOLIDAY_SET_IDS.includes(h))) {
      throw badRequest(`holidays must be an array with any of: ${HOLIDAY_SET_IDS.join(', ')}.`);
    }
    out.holidays = [...new Set(b.holidays as string[])];
  }
  if ('margin' in b) {
    if (b.margin !== 'standard' && b.margin !== 'none') throw badRequest('margin must be "standard" or "none".');
    out.margin = b.margin;
  }
  return out;
}

export function parseMonth(value: string): number {
  const m = Number(value);
  if (!Number.isInteger(m) || m < 1 || m > 12) throw badRequest('month must be an integer from 1 to 12.');
  return m;
}
