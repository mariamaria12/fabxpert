import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Period } from './period';
import { formatDayRange, periodDayRange, periodFromDayRange, shiftPeriod } from './periodRange';

// Wednesday, in a week and next to a month that both cross into 2027.
const NOW = new Date(2026, 11, 30, 12);
const label = (period: Period, now = NOW) => formatDayRange(periodDayRange(period, now), now);
const custom = (from: string, to: string): Period => ({ kind: 'custom', from, to });

test('each preset shows its own days', () => {
  assert.equal(label({ kind: 'today' }), '30 dec. 2026');
  assert.equal(label({ kind: 'yesterday' }), '29 dec. 2026');
  assert.equal(label({ kind: 'week' }), '28 dec. – 3 ian.');
  assert.equal(label({ kind: 'month' }), 'Decembrie 2026');
});

test('a range outside this year names its years', () => {
  assert.equal(label(custom('2026-12-07', '2026-12-13')), '7–13 dec.');
  assert.equal(label(custom('2025-12-08', '2025-12-14')), '8–14 dec. 2025');
  assert.equal(label(custom('2025-12-29', '2026-01-04')), '29 dec. 2025 – 4 ian. 2026');
  assert.equal(label(custom('2026-05-04', '2026-05-10')), '4–10 mai');
});

test('days move one at a time and land back on the presets', () => {
  assert.deepEqual(shiftPeriod({ kind: 'today' }, -1, NOW), { kind: 'yesterday' });
  assert.deepEqual(shiftPeriod({ kind: 'yesterday' }, 1, NOW), { kind: 'today' });
  assert.deepEqual(shiftPeriod({ kind: 'yesterday' }, -1, NOW), custom('2026-12-28', '2026-12-28'));
  assert.deepEqual(
    shiftPeriod(custom('2026-12-31', '2026-12-31'), 1, NOW),
    custom('2027-01-01', '2027-01-01'),
  );
});

test('weeks stay Monday to Sunday across the new year and back', () => {
  const next = shiftPeriod({ kind: 'week' }, 1, NOW);
  assert.deepEqual(next, custom('2027-01-04', '2027-01-10'));
  assert.deepEqual(shiftPeriod(next, -1, NOW), { kind: 'week' });
});

test('months keep their own length, including February', () => {
  const january = shiftPeriod({ kind: 'month' }, 1, NOW);
  assert.deepEqual(january, custom('2027-01-01', '2027-01-31'));
  const february = shiftPeriod(january, 1, NOW);
  assert.deepEqual(february, custom('2027-02-01', '2027-02-28'));
  assert.deepEqual(shiftPeriod(february, 1, NOW), custom('2027-03-01', '2027-03-31'));
  assert.deepEqual(shiftPeriod(january, -1, NOW), { kind: 'month' });
});

test('a custom range moves by its length, a quarter by three months', () => {
  assert.deepEqual(
    shiftPeriod(custom('2026-12-01', '2026-12-10'), -1, NOW),
    custom('2026-11-21', '2026-11-30'),
  );
  assert.deepEqual(
    shiftPeriod(custom('2026-10-01', '2026-12-31'), -1, NOW),
    custom('2026-07-01', '2026-09-30'),
  );
  // The clock goes back on 25 October 2026.
  assert.deepEqual(
    shiftPeriod(custom('2026-10-19', '2026-10-25'), 1, NOW),
    custom('2026-10-26', '2026-11-01'),
  );
});

test('days picked by hand that match a preset are that preset', () => {
  assert.deepEqual(periodFromDayRange({ from: '2026-12-28', to: '2027-01-03' }, NOW), {
    kind: 'week',
  });
  assert.equal(periodFromDayRange({ from: '2026-12-28', to: '2027-01-02' }, NOW).kind, 'custom');
});
