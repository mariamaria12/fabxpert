import { BadRequestException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type {
  NoProjectActivityRow,
  NoProjectHoursResponse,
  NoProjectProjectRow,
} from '@fabxpert/shared/dto/report.dto';

const ROMANIAN_TIME_ZONE = 'Europe/Bucharest';
const NO_ACTIVITY_LABEL = 'Fără activitate';

export const DEFAULT_NO_PROJECT_MONTHS = 6;
const MIN_NO_PROJECT_MONTHS = 1;
const MAX_NO_PROJECT_MONTHS = 24;

export type ResolvedMonthsWindow = {
  /** The months of the window, oldest first, as `YYYY-MM`. */
  months: string[];
  /** Midnight of the first day of the oldest month, as work dates are stored. */
  from: Date;
  /** Midnight of the first day after the current month. */
  toExclusive: Date;
};

function monthKey(year: number, monthIndex: number): string {
  return `${String(year).padStart(4, '0')}-${String(monthIndex + 1).padStart(2, '0')}`;
}

/** The month it is now in Romania, whatever timezone the server runs in. */
function romanianYearMonth(now: Date): { year: number; monthIndex: number } {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: ROMANIAN_TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
  }).formatToParts(now);
  const read = (type: string) =>
    Number.parseInt(parts.find((part) => part.type === type)?.value ?? '', 10);

  return { year: read('year'), monthIndex: read('month') - 1 };
}

/** Whole months, ending with the current one. */
export function parseNoProjectWindow(
  monthsRaw: string | undefined,
  now = new Date(),
): ResolvedMonthsWindow {
  let count = DEFAULT_NO_PROJECT_MONTHS;
  if (monthsRaw !== undefined && monthsRaw.trim() !== '') {
    const trimmed = monthsRaw.trim();
    count = /^\d+$/.test(trimmed) ? Number.parseInt(trimmed, 10) : Number.NaN;
    if (!Number.isFinite(count) || count < MIN_NO_PROJECT_MONTHS || count > MAX_NO_PROJECT_MONTHS) {
      throw new BadRequestException(
        `months must be between ${MIN_NO_PROJECT_MONTHS} and ${MAX_NO_PROJECT_MONTHS}`,
      );
    }
  }

  const current = romanianYearMonth(now);
  const months: string[] = [];
  for (let back = count - 1; back >= 0; back -= 1) {
    const month = new Date(current.year, current.monthIndex - back, 1);
    months.push(monthKey(month.getFullYear(), month.getMonth()));
  }

  return {
    months,
    from: new Date(current.year, current.monthIndex - (count - 1), 1, 0, 0, 0, 0),
    toExclusive: new Date(current.year, current.monthIndex + 1, 1, 0, 0, 0, 0),
  };
}

export type NoProjectDaySqlRow = {
  projectId: string;
  projectName: string;
  activityId: string | null;
  activityName: string | null;
  activityColor: string | null;
  workDate: Date;
  minutes: number | bigint;
};

export type LoggedDaySqlRow = {
  workDate: Date;
  minutes: number | bigint;
};

/**
 * Hours on internal projects, per project, activity and day. The month is read from the
 * day afterwards, the same way the day was written, so no hour changes month on
 * the way through the database's timezone.
 */
export function buildNoProjectDaysQuery(from: Date, toExclusive: Date): Prisma.Sql {
  return Prisma.sql`
    SELECT
      p.id AS "projectId",
      p.name AS "projectName",
      t."activityId" AS "activityId",
      a.name AS "activityName",
      a.color AS "activityColor",
      t."workDate" AS "workDate",
      SUM(t."durationMinutes")::int AS minutes
    FROM timesheets t
    INNER JOIN persons pe ON pe.id = t."personId" AND pe."deletedAt" IS NULL
    INNER JOIN projects p ON p.id = t."projectId"
      AND p."deletedAt" IS NULL
      AND p."isInternal"
    LEFT JOIN activities a ON a.id = t."activityId"
    WHERE t."deletedAt" IS NULL
      AND t."workDate" >= ${from}
      AND t."workDate" < ${toExclusive}
    GROUP BY p.id, p.name, t."activityId", a.name, a.color, t."workDate"
  `;
}

/** Every hour logged in the window, on any project: what the share is read against. */
export function buildLoggedDaysQuery(from: Date, toExclusive: Date): Prisma.Sql {
  return Prisma.sql`
    SELECT
      t."workDate" AS "workDate",
      SUM(t."durationMinutes")::int AS minutes
    FROM timesheets t
    INNER JOIN persons pe ON pe.id = t."personId" AND pe."deletedAt" IS NULL
    INNER JOIN projects p ON p.id = t."projectId" AND p."deletedAt" IS NULL
    WHERE t."deletedAt" IS NULL
      AND t."workDate" >= ${from}
      AND t."workDate" < ${toExclusive}
    GROUP BY t."workDate"
  `;
}

function toNumber(value: number | bigint): number {
  return typeof value === 'bigint' ? Number(value) : value;
}

function sum(values: number[]): number {
  return values.reduce((total, value) => total + value, 0);
}

function sumByMonth(rows: { minutesByMonth: number[] }[], monthCount: number): number[] {
  return Array.from({ length: monthCount }, (_, index) =>
    sum(rows.map((row) => row.minutesByMonth[index])),
  );
}

export function shapeNoProjectHours(
  window: ResolvedMonthsWindow,
  internalProjectCount: number,
  noProjectRows: NoProjectDaySqlRow[],
  loggedRows: LoggedDaySqlRow[],
): NoProjectHoursResponse {
  const monthCount = window.months.length;
  const monthIndexByKey = new Map(window.months.map((key, index) => [key, index]));
  const monthIndexOf = (workDate: Date) =>
    monthIndexByKey.get(monthKey(workDate.getFullYear(), workDate.getMonth()));
  const emptyMonths = () => window.months.map(() => 0);

  const shapeActivities = (rows: NoProjectDaySqlRow[]): NoProjectActivityRow[] => {
    const activities = new Map<string, NoProjectActivityRow>();
    for (const row of rows) {
      const index = monthIndexOf(row.workDate);
      const minutes = toNumber(row.minutes);
      if (index === undefined || minutes <= 0) {
        continue;
      }

      const key = row.activityId ?? '';
      let activity = activities.get(key);
      if (!activity) {
        activity = {
          activityId: row.activityId,
          activityName: row.activityId ? (row.activityName ?? 'Activitate') : NO_ACTIVITY_LABEL,
          color: row.activityColor,
          minutesByMonth: emptyMonths(),
          totalMinutes: 0,
        };
        activities.set(key, activity);
      }

      activity.minutesByMonth[index] += minutes;
      activity.totalMinutes += minutes;
    }

    return Array.from(activities.values()).sort(
      (left, right) =>
        right.totalMinutes - left.totalMinutes ||
        left.activityName.localeCompare(right.activityName, 'ro'),
    );
  };

  const rowsByProject = new Map<string, NoProjectDaySqlRow[]>();
  for (const row of noProjectRows) {
    const rows = rowsByProject.get(row.projectId);
    if (rows) {
      rows.push(row);
    } else {
      rowsByProject.set(row.projectId, [row]);
    }
  }

  const projects: NoProjectProjectRow[] = Array.from(rowsByProject.entries())
    .map(([projectId, rows]) => {
      const activities = shapeActivities(rows);
      const minutesByMonth = sumByMonth(activities, monthCount);
      return {
        projectId,
        projectName: rows[0].projectName,
        activities,
        minutesByMonth,
        totalMinutes: sum(minutesByMonth),
      };
    })
    .filter((project) => project.totalMinutes > 0)
    .sort(
      (left, right) =>
        right.totalMinutes - left.totalMinutes ||
        left.projectName.localeCompare(right.projectName, 'ro'),
    );

  const loggedMinutesByMonth = emptyMonths();
  for (const row of loggedRows) {
    const index = monthIndexOf(row.workDate);
    if (index !== undefined) {
      loggedMinutesByMonth[index] += toNumber(row.minutes);
    }
  }

  const activities = shapeActivities(noProjectRows);
  const minutesByMonth = sumByMonth(activities, monthCount);

  return {
    months: window.months,
    activities,
    projects,
    minutesByMonth,
    totalMinutes: sum(minutesByMonth),
    loggedMinutesByMonth,
    loggedMinutes: sum(loggedMinutesByMonth),
    internalProjectCount,
  };
}
