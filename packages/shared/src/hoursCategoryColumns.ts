/** A category as the overtime and accounting tables name it. */
export type HoursCategoryColumnSource = {
  id: string;
  name: string;
  fillsDailyNorm: boolean;
};

/** A person's month on one category. */
export type HoursCategoryTotals = {
  categoryId: string;
  /** Filled the daily norm: already part of the normal hours. */
  inNormMinutes: number;
  /** Outside the norm: in neither the normal hours nor the overtime. */
  outsideNormMinutes: number;
};

export type HoursCategoryColumn = {
  key: string;
  header: string;
  minutes: (totals: readonly HoursCategoryTotals[]) => number;
};

/**
 * The columns the categories take, the same on screen and in the document. A
 * category that fills the norm has two, inside and past it, because only the
 * second is outside the normal hours; any other has one.
 */
export function hoursCategoryColumns(
  categories: readonly HoursCategoryColumnSource[],
): HoursCategoryColumn[] {
  const read =
    (categoryId: string, part: 'inNormMinutes' | 'outsideNormMinutes') =>
    (totals: readonly HoursCategoryTotals[]) =>
      totals.find((entry) => entry.categoryId === categoryId)?.[part] ?? 0;

  return categories.flatMap(({ id, name, fillsDailyNorm }) => {
    const outside = {
      key: `category-${id}-outside`,
      header: fillsDailyNorm ? `${name} peste normă` : name,
      minutes: read(id, 'outsideNormMinutes'),
    };
    return fillsDailyNorm
      ? [
          {
            key: `category-${id}-in`,
            header: `${name} în normă`,
            minutes: read(id, 'inNormMinutes'),
          },
          outside,
        ]
      : [outside];
  });
}
