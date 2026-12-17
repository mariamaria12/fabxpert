import { isWorkingDate, parseWorkDateString, workDateToDayKey } from './workDate';

/** Longest window a leave calendar poll may offer, in days. */
export const LEAVE_CALENDAR_MAX_DAYS = 366;

function shiftDay(dayKey: string, days: number): string {
  const date = parseWorkDateString(dayKey);
  date.setDate(date.getDate() + days);
  return workDateToDayKey(date);
}

/** Every `YYYY-MM-DD` from `from` to `to`, both inclusive. */
export function listDayKeys(from: string, to: string): string[] {
  const days: string[] = [];
  for (let day = from; day <= to; day = shiftDay(day, 1)) {
    days.push(day);
  }
  return days;
}

export interface LeaveDayRun {
  startDate: string;
  endDate: string;
}

/**
 * Turns picked days into leave requests. Days separated only by weekends or
 * public holidays stay in one request (Friday + Monday is one request), but a
 * run never crosses a `blocked` day — leave the person already has — or a new year,
 * since each year's leave is counted against its own balance.
 */
export function groupLeaveDays(
  days: string[],
  blocked: ReadonlySet<string> = new Set(),
): LeaveDayRun[] {
  const sorted = [...new Set(days)].sort();
  const runs: LeaveDayRun[] = [];

  for (const day of sorted) {
    const current = runs[runs.length - 1];
    if (current && current.endDate.slice(0, 4) === day.slice(0, 4)) {
      let joinable = true;
      for (let gap = shiftDay(current.endDate, 1); gap < day; gap = shiftDay(gap, 1)) {
        if (blocked.has(gap) || isWorkingDate(parseWorkDateString(gap))) {
          joinable = false;
          break;
        }
      }
      if (joinable) {
        current.endDate = day;
        continue;
      }
    }
    runs.push({ startDate: day, endDate: day });
  }

  return runs;
}

export interface LeaveCalendarMonth {
  key: string;
  /** "decembrie 2026" */
  label: string;
  /** Monday-first weeks; null pads the days outside the month. */
  weeks: (string | null)[][];
}

/** The months touched by the window, laid out as Monday-first weeks. */
export function buildLeaveCalendarMonths(from: string, to: string): LeaveCalendarMonth[] {
  const months: LeaveCalendarMonth[] = [];
  const first = parseWorkDateString(from);
  const last = parseWorkDateString(to);
  const cursor = new Date(first.getFullYear(), first.getMonth(), 1);

  while (cursor <= last) {
    const year = cursor.getFullYear();
    const month = cursor.getMonth();
    const daysInMonth = new Date(year, month + 1, 0).getDate();
    const leading = (cursor.getDay() + 6) % 7;

    const cells: (string | null)[] = Array.from({ length: leading }, () => null);
    for (let day = 1; day <= daysInMonth; day += 1) {
      cells.push(workDateToDayKey(new Date(year, month, day)));
    }
    while (cells.length % 7 !== 0) {
      cells.push(null);
    }

    const weeks: (string | null)[][] = [];
    for (let index = 0; index < cells.length; index += 7) {
      weeks.push(cells.slice(index, index + 7));
    }

    months.push({
      key: `${year}-${String(month + 1).padStart(2, '0')}`,
      label: cursor.toLocaleDateString('ro-RO', { month: 'long', year: 'numeric' }),
      weeks,
    });
    cursor.setMonth(month + 1);
  }

  return months;
}

/** "20 dec" — or "20 dec – 6 ian" for a range. */
export function formatLeaveDayRange(startDate: string, endDate: string): string {
  const format = (dayKey: string) => {
    const date = parseWorkDateString(dayKey);
    const month = date.toLocaleDateString('ro-RO', { month: 'short' }).replace('.', '');
    return `${date.getDate()} ${month}`;
  };
  return startDate === endDate ? format(startDate) : `${format(startDate)} – ${format(endDate)}`;
}
