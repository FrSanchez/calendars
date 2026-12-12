import { MIN_YEAR, MAX_YEAR } from './config.js';
/** Weeks of a month. Each week has 7 entries: the day of month, or null for padding. */
export function monthGrid(year, month, weekStart, minRows = 0) {
  const first = new Date(Date.UTC(year, month - 1, 1)).getUTCDay(); // 0 = Sunday
  const offset = (first - weekStart + 7) % 7;
  const days = daysInMonth(year, month);
  const weeks = [];
  let day = 1 - offset;
  while (day <= days || (minRows && weeks.length < minRows)) {
    const week = [];
    for (let i = 0; i < 7; i++, day++)
      week.push(day >= 1 && day <= days ? day : null);
    weeks.push(week);
  }
  return weeks;
}
export function daysInMonth(year, month) {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}
/** 0 = Sunday */
export function weekdayOf(year, month, day) {
  return new Date(Date.UTC(year, month - 1, day)).getUTCDay();
}
export function isoDate(year, month, day) {
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}
/** Current year, except in December when the next year is the useful default. */
export function defaultYear(now = new Date()) {
  const y = now.getFullYear();
  const year = now.getMonth() === 11 ? y + 1 : y;
  return Math.min(Math.max(year, MIN_YEAR), MAX_YEAR);
}
