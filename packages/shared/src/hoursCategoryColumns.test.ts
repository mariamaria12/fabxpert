import assert from 'node:assert/strict';
import { test } from 'node:test';
import { hoursCategoryColumns } from './hoursCategoryColumns';

test('a category that fills the norm has two columns, any other has one', () => {
  const columns = hoursCategoryColumns([
    { id: 'a', name: 'Tranzit șofer', fillsDailyNorm: true },
    { id: 'b', name: 'Gardă', fillsDailyNorm: false },
  ]);
  const totals = [
    { categoryId: 'a', inNormMinutes: 60, outsideNormMinutes: 120 },
    { categoryId: 'b', inNormMinutes: 0, outsideNormMinutes: 30 },
  ];

  assert.deepEqual(
    columns.map((column) => [column.header, column.minutes(totals)]),
    [
      ['Tranzit șofer în normă', 60],
      ['Tranzit șofer peste normă', 120],
      ['Gardă', 30],
    ],
  );
});

test('a person with no hours on a category reads zero', () => {
  const [column] = hoursCategoryColumns([{ id: 'a', name: 'Gardă', fillsDailyNorm: false }]);
  assert.equal(column.minutes([]), 0);
});
