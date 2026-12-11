import type { Holiday, Language } from './types.js';
import { daysInMonth, isoDate, weekdayOf } from './calendarMath.js';

export const HOLIDAY_SETS = [
  { id: 'us-federal', name: 'US federal holidays' },
  { id: 'catholic-obligation', name: 'Catholic holy days of obligation (US)' },
] as const;

export type HolidaySetId = (typeof HOLIDAY_SETS)[number]['id'];
export const HOLIDAY_SET_IDS: string[] = HOLIDAY_SETS.map((s) => s.id);

type Names = Record<Language, string>;

/** Day of month of the nth (1-based) given weekday (0 = Sunday) in a month. */
export function nthWeekday(year: number, month: number, weekday: number, n: number): number {
  const first = weekdayOf(year, month, 1);
  return 1 + ((weekday - first + 7) % 7) + (n - 1) * 7;
}

export function lastWeekday(year: number, month: number, weekday: number): number {
  const last = daysInMonth(year, month);
  return last - ((weekdayOf(year, month, last) - weekday + 7) % 7);
}

/** Gregorian Easter Sunday (anonymous / Meeus-Jones-Butcher algorithm). */
export function easter(year: number): { month: number; day: number } {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return { month, day };
}

function addDays(year: number, month: number, day: number, delta: number): { year: number; month: number; day: number } {
  const d = new Date(Date.UTC(year, month - 1, day + delta));
  return { year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, day: d.getUTCDate() };
}

interface Raw { month: number; day: number; names: Names }

function federal(year: number): Raw[] {
  const list: Raw[] = [
    { month: 1, day: 1, names: { en: "New Year's Day", es: 'Año Nuevo' } },
    { month: 2, day: nthWeekday(year, 2, 1, 3), names: { en: "Presidents' Day", es: 'Día de los Presidentes' } },
    { month: 5, day: lastWeekday(year, 5, 1), names: { en: 'Memorial Day', es: 'Día de los Caídos' } },
    { month: 7, day: 4, names: { en: 'Independence Day', es: 'Día de la Independencia' } },
    { month: 9, day: nthWeekday(year, 9, 1, 1), names: { en: 'Labor Day', es: 'Día del Trabajo' } },
    { month: 10, day: nthWeekday(year, 10, 1, 2), names: { en: 'Columbus Day', es: 'Día de la Raza' } },
    { month: 11, day: 11, names: { en: 'Veterans Day', es: 'Día de los Veteranos' } },
    { month: 11, day: nthWeekday(year, 11, 4, 4), names: { en: 'Thanksgiving', es: 'Día de Acción de Gracias' } },
    { month: 12, day: 25, names: { en: 'Christmas Day', es: 'Navidad' } },
  ];
  if (year >= 1986) list.push({ month: 1, day: nthWeekday(year, 1, 1, 3), names: { en: 'Martin Luther King Jr. Day', es: 'Día de Martin Luther King Jr.' } });
  if (year >= 2021) list.push({ month: 6, day: 19, names: { en: 'Juneteenth', es: 'Juneteenth' } });
  return list;
}

/**
 * Holy days of obligation as observed in most US dioceses.
 * Rules implemented: Jan 1, Aug 15 and Nov 1 are not obligatory when they fall on a Saturday or Monday;
 * Dec 8 is not obligatory when it falls on a Sunday; Ascension stays on Thursday.
 * Dioceses can differ (e.g. Ascension moved to Sunday), so this is a default, not a ruling.
 */
function obligations(year: number): Raw[] {
  const list: Raw[] = [];
  const notSatMon = (m: number, d: number) => ![6, 1].includes(weekdayOf(year, m, d));
  if (notSatMon(1, 1)) list.push({ month: 1, day: 1, names: { en: 'Mary, Mother of God', es: 'Santa María, Madre de Dios' } });
  const e = easter(year);
  const asc = addDays(year, e.month, e.day, 39);
  list.push({ month: asc.month, day: asc.day, names: { en: 'Ascension', es: 'Ascensión del Señor' } });
  if (notSatMon(8, 15)) list.push({ month: 8, day: 15, names: { en: 'Assumption of Mary', es: 'Asunción de María' } });
  if (notSatMon(11, 1)) list.push({ month: 11, day: 1, names: { en: 'All Saints', es: 'Todos los Santos' } });
  if (weekdayOf(year, 12, 8) !== 0) list.push({ month: 12, day: 8, names: { en: 'Immaculate Conception', es: 'Inmaculada Concepción' } });
  list.push({ month: 12, day: 25, names: { en: 'Christmas', es: 'Navidad' } });
  return list;
}

/** Holidays for a year, keyed by YYYY-MM-DD. Unknown set ids are ignored. */
export function holidaysFor(year: number, setIds: string[], lang: Language): Map<string, Holiday[]> {
  const out = new Map<string, Holiday[]>();
  const add = (raw: Raw, kind: Holiday['kind']) => {
    const date = isoDate(year, raw.month, raw.day);
    const entry: Holiday = { date, name: raw.names[lang], kind };
    out.set(date, [...(out.get(date) ?? []), entry]);
  };
  if (setIds.includes('us-federal')) federal(year).forEach((h) => add(h, 'federal'));
  if (setIds.includes('catholic-obligation')) obligations(year).forEach((h) => add(h, 'obligation'));
  // Avoid printing "Christmas Day" and "Christmas" in the same cell: the obligation keeps only its label.
  for (const list of out.values()) {
    if (list.length > 1 && list.some((h) => h.kind === 'federal')) {
      const fed = list.find((h) => h.kind === 'federal');
      for (const h of list) if (h.kind === 'obligation' && h.name === fed?.name.replace(' Day', '')) h.name = '';
    }
  }
  return out;
}
