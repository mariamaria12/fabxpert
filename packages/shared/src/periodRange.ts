import type { Period } from './period';
import {
  formatRomanianDayMonth,
  formatRomanianDayMonthRange,
  formatRomanianMonthName,
  getCalendarMonthRange,
  getIsoWeekRange,
} from './periodDisplay';
import { parseWorkDateString, todayWorkDate, workDateToDayKey } from './workDate';

/** Inclusive days, as `YYYY-MM-DD`. */
export type DayRange = { from: string; to: string };

const PRESETS = ['today', 'yesterday', 'week', 'month'] as const;

function addDays(date: Date, days: number): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + days);
}

function toDayRange(range: { from: Date; to: Date }): DayRange {
  return { from: workDateToDayKey(range.from), to: workDateToDayKey(range.to) };
}

function isMonthEnd(date: Date): boolean {
  return addDays(date, 1).getDate() === 1;
}

/** How many whole calendar months the range covers; 0 when it is not made of whole months. */
function wholeMonths(from: Date, to: Date): number {
  if (from.getDate() !== 1 || !isMonthEnd(to)) {
    return 0;
  }
  return (to.getFullYear() - from.getFullYear()) * 12 + to.getMonth() - from.getMonth() + 1;
}

/** The days a period covers today. A custom one not filled in yet stays as it is. */
export function periodDayRange(period: Period, now = new Date()): DayRange {
  const today = todayWorkDate(now);
  switch (period.kind) {
    case 'custom':
      return { from: period.from, to: period.to };
    case 'week':
      return toDayRange(getIsoWeekRange(today));
    case 'month':
      return toDayRange(getCalendarMonthRange(today));
    default: {
      const day = period.kind === 'today' ? today : addDays(today, -1);
      return toDayRange({ from: day, to: day });
    }
  }
}

/** The preset covering exactly these days, or a custom period. */
export function periodFromDayRange(range: DayRange, now = new Date()): Period {
  const preset = PRESETS.find((kind) => {
    const days = periodDayRange({ kind }, now);
    return days.from === range.from && days.to === range.to;
  });
  return preset ? { kind: preset } : { kind: 'custom', from: range.from, to: range.to };
}

/**
 * The period right before or after, of the same kind: whole months move by
 * months, anything else by its own number of days.
 */
export function shiftPeriod(period: Period, direction: 1 | -1, now = new Date()): Period {
  const range = periodDayRange(period, now);
  const from = parseWorkDateString(range.from);
  const to = parseWorkDateString(range.to);
  const months = wholeMonths(from, to) * direction;

  if (months !== 0) {
    return periodFromDayRange(
      toDayRange({
        from: new Date(from.getFullYear(), from.getMonth() + months, 1),
        to: new Date(to.getFullYear(), to.getMonth() + months + 1, 0),
      }),
      now,
    );
  }

  // Rounded: a day is 23 or 25 hours long when the clock changes.
  const days = (Math.round((to.getTime() - from.getTime()) / 86_400_000) + 1) * direction;
  return periodFromDayRange(toDayRange({ from: addDays(from, days), to: addDays(to, days) }), now);
}

/** "30 dec. 2026" — "mai" is a whole word, so it takes no dot. */
function dotMonths(text: string): string {
  return text.replace(/\b(ian|feb|mar|apr|iun|iul|aug|sep|oct|nov|dec)\b/g, '$1.');
}

function formatDay(date: Date): string {
  return `${dotMonths(formatRomanianDayMonth(date))} ${date.getFullYear()}`;
}

/**
 * The days as a date picker shows them: "30 dec. 2026", "Decembrie 2026",
 * "7–13 dec.", "28 dec. – 3 ian.". A range that does not start this year
 * carries its years, so it cannot be read as this year's.
 */
export function formatDayRange(range: DayRange, now = new Date()): string {
  const from = parseWorkDateString(range.from);
  const to = parseWorkDateString(range.to);

  if (range.from === range.to) {
    return formatDay(from);
  }
  if (wholeMonths(from, to) === 1) {
    const month = formatRomanianMonthName(from);
    return `${month.charAt(0).toUpperCase()}${month.slice(1)} ${from.getFullYear()}`;
  }

  const text = dotMonths(formatRomanianDayMonthRange(from, to));
  if (from.getFullYear() === todayWorkDate(now).getFullYear()) {
    return text;
  }
  return from.getFullYear() === to.getFullYear()
    ? `${text} ${to.getFullYear()}`
    : `${formatDay(from)} – ${formatDay(to)}`;
}
