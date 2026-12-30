import { DAILY_WORK_MINUTES } from './overtime';

/** What a person logged in one day on the activities of one hours category. */
export type HoursCategoryMinutes = {
  categoryId: string;
  minutes: number;
  /** The category fills what work left open up to the norm. */
  fillsDailyNorm: boolean;
  /** Lower fills the norm first. */
  sortOrder: number;
};

/** One person's day: ordinary work, and the hours of each category. */
export type HoursCategoryDay = {
  /** Logged on activities with no category, in the workshop or on site. */
  workMinutes: number;
  categories: readonly HoursCategoryMinutes[];
  /** Approved leave covering the day; it takes its share of the norm before any category does. */
  leaveMinutes?: number;
  /** False on a weekend or a public holiday, which have no norm. Defaults to true. */
  isWorkingDay?: boolean;
};

export type HoursCategoryDaySplit = {
  /**
   * What the day counts for against the norm: the work, plus the category
   * hours that filled what the work left open. This is the day's
   * `loggedMinutes` for the overtime balance and for the weekend columns.
   */
  countedMinutes: number;
  /** One entry per category of the day, in the order they fill the norm. */
  categories: {
    categoryId: string;
    /** Inside the norm: already part of the day. */
    inNormMinutes: number;
    /** Outside the norm: counted apart, never part of the balance. */
    outsideNormMinutes: number;
  }[];
};

/**
 * Splits a day's category hours into what fills the norm and what stays
 * outside it.
 *
 * Work is compared with the norm on its own, so only work earns overtime. When
 * the work (and any leave) falls short, the categories that fill the norm take
 * the gap, in their order, and the day owes nothing. Whatever is left of them
 * is outside the norm: it never becomes overtime and is counted apart. A
 * category that does not fill the norm is outside it whole.
 *
 * A Saturday, a Sunday or a public holiday has no norm to fill, so all category
 * hours are outside it and only the work is counted as that day's hours.
 *
 * The order the pontaje were logged in does not matter: the day is added up
 * first.
 */
export function splitDayByHoursCategory(
  day: HoursCategoryDay,
  dailyWorkMinutes = DAILY_WORK_MINUTES,
): HoursCategoryDaySplit {
  const ordered = [...day.categories].sort((left, right) => left.sortOrder - right.sortOrder);
  let openMinutes =
    day.isWorkingDay === false
      ? 0
      : Math.max(0, dailyWorkMinutes - day.workMinutes - (day.leaveMinutes ?? 0));

  const categories = ordered.map((category) => {
    const inNormMinutes = category.fillsDailyNorm ? Math.min(category.minutes, openMinutes) : 0;
    openMinutes -= inNormMinutes;
    return {
      categoryId: category.categoryId,
      inNormMinutes,
      outsideNormMinutes: category.minutes - inNormMinutes,
    };
  });

  return {
    countedMinutes:
      day.workMinutes + categories.reduce((sum, category) => sum + category.inNormMinutes, 0),
    categories,
  };
}
