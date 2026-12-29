import { Prisma } from '@prisma/client';
import type {
  DashboardMetricsResponse,
  TimesheetSummaryPeriod,
} from '@fabxpert/shared/dto/timesheet.dto';
import { buildNotLoggedCountQuery } from './timesheet-not-logged.util';

type CountRow = { count: number | bigint };
type MinutesRow = { minutes: number | bigint | null };

function toNumber(value: number | bigint | null | undefined): number {
  if (value === null || value === undefined) {
    return 0;
  }
  return typeof value === 'bigint' ? Number(value) : value;
}

/**
 * One round of five parallel aggregate queries, all bounded by [from, to) so
 * they ride the timesheets (deletedAt, workDate) and leave_requests indexes.
 */
export async function queryDashboardMetrics(
  prisma: { $queryRaw: Prisma.DefaultPrismaClient['$queryRaw'] },
  period: TimesheetSummaryPeriod,
  from: Date,
  to: Date,
  includeExternal = false,
): Promise<DashboardMetricsResponse> {
  const notLoggedCountQuery = buildNotLoggedCountQuery(from, to, includeExternal);
  const [
    projectCountRows,
    minutesRows,
    personCountRows,
    onLeaveCountRows,
    notLoggedCountRows,
  ] = await Promise.all([
    prisma.$queryRaw<CountRow[]>`
      SELECT COUNT(*)::int AS count
      FROM projects p
      WHERE p."deletedAt" IS NULL
        -- The internal project holds hours outside any job; it is not one.
        AND NOT p."isInternal"
        AND p.status <> 'FINALIZAT'
    `,
    prisma.$queryRaw<MinutesRow[]>`
      SELECT COALESCE(SUM(t."durationMinutes"), 0)::int AS minutes
      FROM timesheets t
      INNER JOIN persons pe ON pe.id = t."personId" AND pe."deletedAt" IS NULL
      INNER JOIN projects p ON p.id = t."projectId" AND p."deletedAt" IS NULL
      WHERE t."deletedAt" IS NULL
        AND t."workDate" >= ${from}
        AND t."workDate" < ${to}
    `,
    prisma.$queryRaw<CountRow[]>`
      SELECT COUNT(*)::int AS count
      FROM (
        SELECT t."personId"
        FROM timesheets t
        INNER JOIN persons pe ON pe.id = t."personId" AND pe."deletedAt" IS NULL
        INNER JOIN projects p ON p.id = t."projectId" AND p."deletedAt" IS NULL
        WHERE t."deletedAt" IS NULL
          AND t."workDate" >= ${from}
          AND t."workDate" < ${to}
        GROUP BY t."personId"
        HAVING SUM(t."durationMinutes") > 0
      ) counted
    `,
    prisma.$queryRaw<CountRow[]>`
      SELECT COUNT(DISTINCT lr."personId")::int AS count
      FROM leave_requests lr
      WHERE lr."deletedAt" IS NULL
        AND lr.status = 'APROBAT'
        AND lr."startDate" < ${to}
        AND lr."endDate" >= ${from}
    `,
    notLoggedCountQuery
      ? prisma.$queryRaw<CountRow[]>(notLoggedCountQuery)
      : Promise.resolve<CountRow[]>([]),
  ]);

  return {
    period,
    inProgressProjectCount: toNumber(projectCountRows[0]?.count),
    totalMinutes: toNumber(minutesRows[0]?.minutes),
    distinctPersonCount: toNumber(personCountRows[0]?.count),
    onLeaveCount: toNumber(onLeaveCountRows[0]?.count),
    notLoggedPersonCount: toNumber(notLoggedCountRows[0]?.count),
  };
}
