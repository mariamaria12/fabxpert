import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildLeaveCalendarMonths, groupLeaveDays, listDayKeys } from './leaveCalendar';

test('listDayKeys includes both ends and crosses months', () => {
  assert.deepEqual(listDayKeys('2026-12-30', '2027-01-02'), [
    '2026-12-30',
    '2026-12-31',
    '2027-01-01',
    '2027-01-02',
  ]);
});

test('groupLeaveDays joins days split only by a weekend', () => {
  // Fri 18 Dec + Mon 21 Dec 2026
  assert.deepEqual(groupLeaveDays(['2026-12-21', '2026-12-18']), [
    { startDate: '2026-12-18', endDate: '2026-12-21' },
  ]);
});

test('groupLeaveDays joins across Christmas and splits at a working gap', () => {
  // Wed 23, (Fri 25 + Sat 26 + Sun 27 off, Thu 24 is a working day)
  assert.deepEqual(groupLeaveDays(['2026-12-22', '2026-12-23', '2026-12-28']), [
    { startDate: '2026-12-22', endDate: '2026-12-23' },
    { startDate: '2026-12-28', endDate: '2026-12-28' },
  ]);
  assert.deepEqual(groupLeaveDays(['2026-12-24', '2026-12-28']), [
    { startDate: '2026-12-24', endDate: '2026-12-28' },
  ]);
});

test('groupLeaveDays never crosses a year or a blocked day', () => {
  assert.deepEqual(groupLeaveDays(['2026-12-31', '2027-01-05']), [
    { startDate: '2026-12-31', endDate: '2026-12-31' },
    { startDate: '2027-01-05', endDate: '2027-01-05' },
  ]);
  assert.deepEqual(groupLeaveDays(['2026-12-18', '2026-12-21'], new Set(['2026-12-19'])), [
    { startDate: '2026-12-18', endDate: '2026-12-18' },
    { startDate: '2026-12-21', endDate: '2026-12-21' },
  ]);
});

test('buildLeaveCalendarMonths lays out Monday-first weeks', () => {
  const [december, january] = buildLeaveCalendarMonths('2026-12-20', '2027-01-06');
  // 1 Dec 2026 is a Tuesday
  assert.deepEqual(december.weeks[0].slice(0, 2), [null, '2026-12-01']);
  // 1 Jan 2027 is a Friday
  assert.equal(january.weeks[0][4], '2027-01-01');
  assert.equal(january.weeks[0][3], null);
});
