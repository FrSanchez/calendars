import { test } from 'node:test';
import assert from 'node:assert/strict';
import { defaultYear, monthGrid } from '../public/shared/calendarMath.js';
import { easter, holidaysFor } from '../public/shared/holidays.js';
import { validateFormat, loadFormats } from '../src/formats.ts';

const names = (year: number, sets: string[], date: string) => (holidaysFor(year, sets, 'en').get(date) ?? []).map((h) => h.name);

test('default year: current year, but next year in December', () => {
  assert.equal(defaultYear(new Date(2026, 10, 30)), 2026);
  assert.equal(defaultYear(new Date(2026, 11, 1)), 2027);
  assert.equal(defaultYear(new Date(2026, 11, 31)), 2027);
  assert.equal(defaultYear(new Date(2027, 0, 1)), 2027);
});

test('month grid respects week start and padding', () => {
  // February 2026 starts on a Sunday and has 28 days
  const sun = monthGrid(2026, 2, 0);
  assert.equal(sun.length, 4);
  assert.deepEqual(sun[0], [1, 2, 3, 4, 5, 6, 7]);
  const mon = monthGrid(2026, 2, 1);
  assert.equal(mon.length, 5);
  assert.deepEqual(mon[0], [null, null, null, null, null, null, 1]);
  assert.equal(monthGrid(2026, 2, 0, 6).length, 6);
  // March 2026: starts Sunday, 31 days -> 5 rows; August 2026 starts Saturday -> 6 rows
  assert.equal(monthGrid(2026, 8, 0).length, 6);
});

test('every day of the year appears exactly once', () => {
  for (const ws of [0, 1] as const) {
    let total = 0;
    for (let m = 1; m <= 12; m++) total += monthGrid(2028, m, ws).flat().filter((d) => d !== null).length;
    assert.equal(total, 366);
  }
});

test('easter dates', () => {
  assert.deepEqual(easter(2024), { month: 3, day: 31 });
  assert.deepEqual(easter(2025), { month: 4, day: 20 });
  assert.deepEqual(easter(2026), { month: 4, day: 5 });
});

test('US federal holidays 2026', () => {
  const s = ['us-federal'];
  assert.deepEqual(names(2026, s, '2026-01-19'), ['Martin Luther King Jr. Day']);
  assert.deepEqual(names(2026, s, '2026-02-16'), ["Presidents' Day"]);
  assert.deepEqual(names(2026, s, '2026-05-25'), ['Memorial Day']);
  assert.deepEqual(names(2026, s, '2026-09-07'), ['Labor Day']);
  assert.deepEqual(names(2026, s, '2026-10-12'), ['Columbus Day']);
  assert.deepEqual(names(2026, s, '2026-11-26'), ['Thanksgiving']);
  assert.equal(holidaysFor(2026, s, 'en').size, 11);
  assert.equal(holidaysFor(2020, s, 'en').size, 10); // no Juneteenth yet
});

test('holy days of obligation', () => {
  const s = ['catholic-obligation'];
  assert.deepEqual(names(2026, s, '2026-05-14'), ['Ascension']); // Easter Apr 5 + 39 days
  assert.deepEqual(names(2026, s, '2026-12-08'), ['Immaculate Conception']);
  assert.deepEqual(names(2026, s, '2026-12-25'), ['Christmas']);
  assert.deepEqual(names(2027, s, '2027-01-01'), ['Mary, Mother of God']); // Friday
  assert.deepEqual(names(2026, s, '2026-08-15'), []); // Saturday: obligation lifted
  assert.deepEqual(names(2027, s, '2027-11-01'), []); // Monday: obligation lifted
  assert.deepEqual(names(2027, s, '2027-12-08'), ['Immaculate Conception']); // Wednesday
  assert.deepEqual(names(2021, s, '2021-12-08'), ['Immaculate Conception']);
  assert.deepEqual(names(2024, s, '2024-12-08'), []); // Sunday: no obligation
});

test('Christmas combines both sets without repeating the name', () => {
  const list = holidaysFor(2026, ['us-federal', 'catholic-obligation'], 'en').get('2026-12-25')!;
  assert.equal(list.length, 2);
  assert.equal(list.find((h) => h.kind === 'obligation')!.name, '');
});

test('bundled formats are valid and invalid ones are rejected', () => {
  assert.ok(loadFormats().size >= 2);
  assert.ok(validateFormat({ id: 'x' }).length > 0);
  const f = structuredClone(loadFormats().get('classic'));
  assert.deepEqual(validateFormat(f), []);
  f!.grid.columnWidths = [1, 1];
  assert.ok(validateFormat(f).some((e) => e.includes('columnWidths')));
});
