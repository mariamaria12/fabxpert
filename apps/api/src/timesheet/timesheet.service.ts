import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type {
  CreateTimesheetInput,
  PinnedProjectsSummaryResponse,
  ProjectBreakdownResponse,
  ProjectSummaryResponse,
  PersonSummaryResponse,
  NotLoggedResponse,
  DashboardMetricsResponse,
  TimesheetDayGroupDto,
  TimesheetDailyTotalsResponse,
  TimesheetCalendarDaysResponse,
  TimesheetAssemblyInput,
  TimesheetDto,
  TimesheetGroupSortBy,
  TimesheetListSortBy,
  UpdateTimesheetInput,
} from '@fabxpert/shared/dto/timesheet.dto';
import type { SortOrder } from '@fabxpert/shared/dto/project.dto';
import {
  parseWorkDateString,
  todayWorkDate,
  workDateToDayKey,
} from '@fabxpert/shared/workDate';
import { dayGroupKey, shapeDayGroup } from './timesheet-day-group.util';
import type { ResolvedSummaryPeriod } from './timesheet-summary-period.util';
import type { PaginatedResponse } from '@fabxpert/shared/dto/pagination.dto';
import { AuthenticatedUser } from '../auth/jwt.strategy';
import { PaginationParams } from '../common/pagination/parse-pagination.util';
import { notDeleted, visibleTimesheetWhere } from '../common/prisma/soft-delete.util';
import {
  buildEmployeeRoleVisibilityWhere,
  resolveEmployeeProjectVisibility,
} from '../project/project-visibility.util';
import { PrismaService } from '../prisma/prisma.service';
import { TimesheetEventsService } from './timesheet-events.service';
import {
  createdTimesheetEvent,
  deletedTimesheetEvent,
  updatedTimesheetEvent,
} from './timesheet-events.util';
import {
  buildProjectSummaryAssemblyDoneQuery,
  buildProjectSummaryAssemblyTotalQuery,
  buildProjectSummaryQuery,
  indexProjectAssemblyProgress,
  shapePinnedProjectsSummary,
  shapeProjectSummary,
  type BuildProjectSummaryQueryOptions,
  type ProjectAssemblyProgressIndex,
  type ProjectSummaryAssemblyDoneSqlRow,
  type ProjectSummaryAssemblyTotalSqlRow,
  type ProjectSummarySqlRow,
} from './timesheet-project-summary.util';
import { loadProjectProgress } from '../assembly/project-progress.util';
import {
  buildPersonSummaryAssemblyQuery,
  buildPersonSummaryQuery,
  shapePersonSummary,
  type PersonSummaryAssemblySqlRow,
  type PersonSummarySqlRow,
} from './timesheet-person-summary.util';
import {
  buildNotLoggedPersonsQuery,
  shapeNotLogged,
  type NotLoggedSqlRow,
} from './timesheet-not-logged.util';
import { queryDashboardMetrics } from './timesheet-dashboard-metrics.util';
import {
  buildTimesheetExportFilename,
  buildTimesheetExportXlsx,
} from './timesheet-export-xlsx.util';
import { NotificationService } from '../notification/notification.service';

const timesheetInclude = {
  person: {
    select: {
      id: true,
      firstName: true,
      lastName: true,
    },
  },
  project: {
    select: {
      id: true,
      name: true,
      code: true,
      denumireLucrare: true,
      color: true,
      company: {
        select: {
          name: true,
        },
      },
    },
  },
  activity: {
    select: {
      id: true,
      name: true,
      color: true,
    },
  },
  assemblies: {
    select: {
      assemblyId: true,
      quantityDone: true,
      assembly: { select: { name: true } },
    },
    orderBy: { assembly: { position: 'asc' } },
  },
} satisfies Prisma.TimesheetInclude;

type TimesheetWithRelations = Prisma.TimesheetGetPayload<{
  include: typeof timesheetInclude;
}>;

export interface TimesheetListFilters {
  personId?: string;
  projectId?: string;
  activityId?: string;
  search?: string;
  workDateFrom?: Date;
  workDateTo?: Date;
  createdAtFrom?: Date;
  createdAtTo?: Date;
}

function buildPersonSearchWhere(search: string): Prisma.PersonWhereInput {
  const tokens = search
    .trim()
    .split(/\s+/)
    .filter((token) => token.length > 0);

  if (tokens.length === 0) {
    return {};
  }

  return {
    AND: tokens.map((token) => ({
      OR: [
        { firstName: { contains: token, mode: 'insensitive' } },
        { lastName: { contains: token, mode: 'insensitive' } },
      ],
    })),
  };
}

/**
 * The same assembly sent twice in one entry is one line, not a unique-key
 * violation — the counts add up.
 */
function mergeAssemblyLinks(links: TimesheetAssemblyInput[]): TimesheetAssemblyInput[] {
  const byAssembly = new Map<string, number>();

  for (const link of links) {
    byAssembly.set(link.assemblyId, (byAssembly.get(link.assemblyId) ?? 0) + link.quantityDone);
  }

  return [...byAssembly].map(([assemblyId, quantityDone]) => ({ assemblyId, quantityDone }));
}

function toTimesheetDto(timesheet: TimesheetWithRelations): TimesheetDto {
  return {
    id: timesheet.id,
    workDate: timesheet.workDate.toISOString(),
    durationMinutes: timesheet.durationMinutes,
    notes: timesheet.notes,
    personId: timesheet.personId,
    userId: timesheet.userId,
    projectId: timesheet.projectId,
    activityId: timesheet.activityId,
    person: timesheet.person,
    project: timesheet.project,
    activity: timesheet.activity,
    assemblies: timesheet.assemblies.map((link) => ({
      assemblyId: link.assemblyId,
      name: link.assembly.name,
      quantityDone: link.quantityDone,
    })),
    createdAt: timesheet.createdAt.toISOString(),
    updatedAt: timesheet.updatedAt.toISOString(),
  };
}

function buildTimesheetOrderBy(
  sortBy?: TimesheetListSortBy,
  sortOrder: SortOrder = 'asc',
  orderByCreatedAt = false,
): Prisma.TimesheetOrderByWithRelationInput[] {
  const tiebreaker: Prisma.TimesheetOrderByWithRelationInput = { id: 'asc' };

  if (orderByCreatedAt && !sortBy) {
    return [{ createdAt: 'desc' }];
  }

  switch (sortBy) {
    case 'person':
      return [
        { person: { lastName: sortOrder } },
        { person: { firstName: sortOrder } },
        tiebreaker,
      ];
    case 'project':
      return [{ project: { name: sortOrder } }, tiebreaker];
    case 'activity':
      return [{ activity: { name: sortOrder } }, tiebreaker];
    case 'date':
      return [{ workDate: sortOrder }, { createdAt: 'desc' }, tiebreaker];
    default:
      return [{ workDate: 'desc' }, { createdAt: 'desc' }, tiebreaker];
  }
}

type DayGroupAggregate = {
  personId: string;
  workDate: Date;
  _count: { _all: number };
  _sum: { durationMinutes: number | null };
};

function sortDayGroups(
  groups: DayGroupAggregate[],
  sortBy: TimesheetGroupSortBy,
  sortOrder: SortOrder,
  personNames: Map<string, { firstName: string; lastName: string }>,
): DayGroupAggregate[] {
  const direction = sortOrder === 'desc' ? -1 : 1;

  function compare(left: DayGroupAggregate, right: DayGroupAggregate): number {
    switch (sortBy) {
      case 'person': {
        const leftPerson = personNames.get(left.personId);
        const rightPerson = personNames.get(right.personId);
        // Family name first, the way the name is written in the list.
        const byName = `${leftPerson?.lastName ?? ''} ${leftPerson?.firstName ?? ''}`.localeCompare(
          `${rightPerson?.lastName ?? ''} ${rightPerson?.firstName ?? ''}`,
          'ro',
        );
        return byName !== 0 ? byName : right.workDate.getTime() - left.workDate.getTime();
      }
      case 'entries':
        return left._count._all - right._count._all;
      case 'duration':
        return (left._sum.durationMinutes ?? 0) - (right._sum.durationMinutes ?? 0);
      case 'date':
      default:
        return left.workDate.getTime() - right.workDate.getTime();
    }
  }

  // Newest day first within equal keys, then a stable id tiebreaker.
  return [...groups].sort((left, right) => {
    const primary = compare(left, right) * direction;
    if (primary !== 0) {
      return primary;
    }
    const byDate = right.workDate.getTime() - left.workDate.getTime();
    return byDate !== 0 ? byDate : left.personId.localeCompare(right.personId);
  });
}

@Injectable()
export class TimesheetService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly timesheetEvents: TimesheetEventsService,
    private readonly notifications: NotificationService,
  ) {}

  async create(
    actor: AuthenticatedUser,
    input: CreateTimesheetInput,
  ): Promise<TimesheetDto> {
    this.rejectPersonIdFromEmployee(actor.role, input.personId);

    const personId = await this.resolveManualCreatePersonId(actor, input.personId);
    await this.assertProjectAvailable(actor, input.projectId);
    if (input.activityId !== undefined) {
      await this.assertActivityExists(input.activityId);
    }

    const workDate = input.workDate
      ? parseWorkDateString(input.workDate)
      : todayWorkDate();

    const assemblies = mergeAssemblyLinks(input.assemblies ?? []);
    if (assemblies.length > 0) {
      await this.assertAssembliesBelongToProject(input.projectId, assemblies);
    }
    const assemblyActivityId = this.resolveAssemblyActivityId(
      assemblies.length,
      input.activityId ?? null,
    );

    const timesheet = await this.prisma.timesheet.create({
      data: {
        personId,
        userId: actor.id,
        projectId: input.projectId,
        activityId: input.activityId,
        notes: input.notes,
        workDate,
        durationMinutes: input.durationMinutes,
        ...(assemblyActivityId
          ? {
              assemblies: {
                create: assemblies.map((link) => ({
                  assemblyId: link.assemblyId,
                  quantityDone: link.quantityDone,
                  activityId: assemblyActivityId,
                })),
              },
            }
          : {}),
      },
      relationLoadStrategy: 'join',
      include: timesheetInclude,
    });

    const dto = toTimesheetDto(timesheet);
    await this.notifications.dismissTimesheetRemindersForPerson(personId);
    this.timesheetEvents.emit(createdTimesheetEvent(dto.id, dto.person));
    return dto;
  }

  async findAll(
    pagination: PaginationParams,
    filters: TimesheetListFilters,
    sortBy?: TimesheetListSortBy,
    sortOrder: SortOrder = 'asc',
  ): Promise<PaginatedResponse<TimesheetDto>> {
    const { page, pageSize } = pagination;
    const where = this.buildListWhere(filters);

    const orderByCreatedAt =
      filters.createdAtFrom !== undefined || filters.createdAtTo !== undefined;

    const [total, rows] = await Promise.all([
      this.prisma.timesheet.count({ where }),
      this.prisma.timesheet.findMany({
        where,
        relationLoadStrategy: 'join',
        include: timesheetInclude,
        orderBy: buildTimesheetOrderBy(sortBy, sortOrder, orderByCreatedAt),
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
    ]);

    const totalPages = Math.max(1, Math.ceil(total / pageSize));

    return {
      data: rows.map(toTimesheetDto),
      meta: { page, pageSize, total, totalPages },
    };
  }

  /** Per day, how many people logged time and how much — no entries loaded. */
  async dailyTotals(filters: TimesheetListFilters): Promise<TimesheetDailyTotalsResponse> {
    const groups = await this.prisma.timesheet.groupBy({
      by: ['personId', 'workDate'],
      where: this.buildListWhere(filters),
      _sum: { durationMinutes: true },
    });

    const byDay = new Map<string, { people: number; minutes: number }>();
    for (const group of groups) {
      const minutes = group._sum.durationMinutes ?? 0;
      if (minutes <= 0) {
        continue;
      }
      const key = workDateToDayKey(group.workDate);
      const day = byDay.get(key) ?? { people: 0, minutes: 0 };
      day.people += 1;
      day.minutes += minutes;
      byDay.set(key, day);
    }

    return {
      days: [...byDay.entries()]
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([date, day]) => ({ date, ...day })),
    };
  }

  /**
   * The calendar's person-days: one aggregate by person, day and activity,
   * then names and colours in two small lookups. No entries are loaded.
   */
  async calendarDays(filters: TimesheetListFilters): Promise<TimesheetCalendarDaysResponse> {
    const rows = await this.prisma.timesheet.groupBy({
      by: ['personId', 'workDate', 'activityId'],
      where: this.buildListWhere(filters),
      _sum: { durationMinutes: true },
      _count: { _all: true },
    });

    const byPersonDay = new Map<
      string,
      {
        personId: string;
        workDate: string;
        totalMinutes: number;
        entryCount: number;
        topActivityId: string | null;
        topMinutes: number;
      }
    >();
    for (const row of rows) {
      const workDate = workDateToDayKey(row.workDate);
      const key = `${row.personId}:${workDate}`;
      const minutes = row._sum.durationMinutes ?? 0;
      const day = byPersonDay.get(key) ?? {
        personId: row.personId,
        workDate,
        totalMinutes: 0,
        entryCount: 0,
        topActivityId: null,
        topMinutes: -1,
      };
      day.totalMinutes += minutes;
      day.entryCount += row._count._all;
      if (minutes > day.topMinutes) {
        day.topMinutes = minutes;
        day.topActivityId = row.activityId;
      }
      byPersonDay.set(key, day);
    }

    const days = [...byPersonDay.values()];
    const activityIds = [
      ...new Set(days.map((day) => day.topActivityId).filter((id): id is string => id !== null)),
    ];
    const [personNames, activities] = await Promise.all([
      this.getPersonNames(days.map((day) => day.personId)),
      activityIds.length > 0
        ? this.prisma.activity.findMany({
            where: { id: { in: activityIds } },
            select: { id: true, color: true },
          })
        : Promise.resolve([]),
    ]);
    const colorByActivity = new Map(activities.map((activity) => [activity.id, activity.color]));

    return {
      days: days
        .filter((day) => personNames.has(day.personId))
        .map((day) => {
          const names = personNames.get(day.personId)!;
          return {
            person: { id: day.personId, firstName: names.firstName, lastName: names.lastName },
            workDate: day.workDate,
            totalMinutes: day.totalMinutes,
            entryCount: day.entryCount,
            activityColor: day.topActivityId
              ? (colorByActivity.get(day.topActivityId) ?? null)
              : null,
          };
        }),
    };
  }

  /**
   * The Pontaje list: one row per person per day. Pagination counts days, so the
   * aggregate runs first and only the current page's entries are then loaded.
   */
  async findAllGrouped(
    pagination: PaginationParams,
    filters: TimesheetListFilters,
    sortBy: TimesheetGroupSortBy = 'date',
    sortOrder: SortOrder = 'desc',
  ): Promise<PaginatedResponse<TimesheetDayGroupDto>> {
    const { page, pageSize } = pagination;
    const where = this.buildListWhere(filters);

    const groups = await this.prisma.timesheet.groupBy({
      by: ['personId', 'workDate'],
      where,
      _count: { _all: true },
      _sum: { durationMinutes: true },
    });

    const total = groups.length;
    const totalPages = Math.max(1, Math.ceil(total / pageSize));

    // Sorting by person needs names the aggregate does not carry, and the group
    // set is bounded by the period filter, so ordering happens here.
    const personNames = await this.getPersonNames(groups.map((group) => group.personId));
    const sorted = sortDayGroups(groups, sortBy, sortOrder, personNames);
    const pageGroups = sorted.slice((page - 1) * pageSize, page * pageSize);

    if (pageGroups.length === 0) {
      return { data: [], meta: { page, pageSize, total, totalPages } };
    }

    const rows = await this.prisma.timesheet.findMany({
      where: {
        AND: [
          where,
          {
            OR: pageGroups.map((group) => ({
              personId: group.personId,
              workDate: group.workDate,
            })),
          },
        ],
      },
      relationLoadStrategy: 'join',
      include: timesheetInclude,
      orderBy: [{ workDate: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
    });

    const entriesByGroup = new Map<string, TimesheetDto[]>();
    for (const row of rows) {
      const dto = toTimesheetDto(row);
      const key = dayGroupKey(dto.personId, dto.workDate);
      const bucket = entriesByGroup.get(key);
      if (bucket) {
        bucket.push(dto);
      } else {
        entriesByGroup.set(key, [dto]);
      }
    }

    const data = pageGroups
      .map((group) => entriesByGroup.get(dayGroupKey(group.personId, group.workDate)))
      .filter((entries): entries is TimesheetDto[] => entries !== undefined)
      .map(shapeDayGroup);

    return { data, meta: { page, pageSize, total, totalPages } };
  }

  private async getPersonNames(
    personIds: string[],
  ): Promise<Map<string, { firstName: string; lastName: string }>> {
    const unique = [...new Set(personIds)];
    if (unique.length === 0) {
      return new Map();
    }

    const persons = await this.prisma.person.findMany({
      where: { id: { in: unique } },
      select: { id: true, firstName: true, lastName: true },
    });

    return new Map(
      persons.map((person) => [
        person.id,
        { firstName: person.firstName, lastName: person.lastName },
      ]),
    );
  }

  /**
   * How far the assembly-tracked activities have got on each project's list.
   * By default only the projects whose breakdown actually has such an activity
   * are asked about, so a panou with none costs nothing. The pinned cards ask
   * for every project: they also show whether a list exists at all.
   */
  private async loadProjectAssemblyProgress(
    rows: ProjectSummarySqlRow[],
    scope: 'tracked' | 'all' = 'tracked',
  ): Promise<ProjectAssemblyProgressIndex | undefined> {
    const projectIds = [
      ...new Set(
        rows
          .filter((row) => scope === 'all' || row.activityTracksAssemblies)
          .map((row) => row.projectId),
      ),
    ];
    if (projectIds.length === 0) {
      return undefined;
    }

    const [doneRows, totalRows] = await Promise.all([
      this.prisma.$queryRaw<ProjectSummaryAssemblyDoneSqlRow[]>(
        buildProjectSummaryAssemblyDoneQuery(projectIds),
      ),
      this.prisma.$queryRaw<ProjectSummaryAssemblyTotalSqlRow[]>(
        buildProjectSummaryAssemblyTotalQuery(projectIds),
      ),
    ]);

    return indexProjectAssemblyProgress(doneRows, totalRows);
  }

  async getProjectSummary(resolved: ResolvedSummaryPeriod): Promise<ProjectSummaryResponse> {
    const rows = await this.prisma.$queryRaw<ProjectSummarySqlRow[]>(
      buildProjectSummaryQuery(resolved.from, resolved.to),
    );
    // Only a breakdown with a tracked activity has a progress line to fill.
    const trackedProjectIds = [
      ...new Set(rows.filter((row) => row.activityTracksAssemblies).map((row) => row.projectId)),
    ];
    const [assemblyIndex, progress] = await Promise.all([
      this.loadProjectAssemblyProgress(rows),
      loadProjectProgress(this.prisma, trackedProjectIds),
    ]);
    const summary = shapeProjectSummary(rows, resolved.period, assemblyIndex);

    return {
      ...summary,
      projects: summary.projects.map((project) => ({
        ...project,
        progressPercent: progress.get(project.id) ?? null,
      })),
    };
  }

  async getPinnedProjectsSummary(
    resolved: ResolvedSummaryPeriod,
  ): Promise<PinnedProjectsSummaryResponse> {
    return this.loadPinnedCardSummary({
      pinnedOnly: true,
      includeZeroEntryProjects: true,
      from: resolved.from,
      to: resolved.to,
    });
  }

  /**
   * Everything a pinned card shows, for any one project over its whole
   * history — the panou's tables open the same card under a row.
   */
  async getProjectBreakdown(projectId: string): Promise<ProjectBreakdownResponse> {
    const { projects } = await this.loadPinnedCardSummary({
      projectIds: [projectId],
      includeZeroEntryProjects: true,
    });
    if (projects.length === 0) {
      throw new NotFoundException(`Project with id ${projectId} not found`);
    }
    return projects[0];
  }

  /** The projects the query selects, shaped as pinned cards. */
  private async loadPinnedCardSummary(
    query: BuildProjectSummaryQueryOptions,
  ): Promise<PinnedProjectsSummaryResponse> {
    const rows = await this.prisma.$queryRaw<ProjectSummarySqlRow[]>(
      buildProjectSummaryQuery(query),
    );
    const projectIds = [...new Set(rows.map((row) => row.projectId))];
    if (projectIds.length === 0) {
      return shapePinnedProjectsSummary(rows);
    }

    // Independent reads, so they share one round trip to the database.
    const [assemblyIndex, progress, projectsWithMeta] = await Promise.all([
      this.loadProjectAssemblyProgress(rows, 'all'),
      loadProjectProgress(this.prisma, projectIds),
      this.prisma.project.findMany({
        where: {
          id: { in: projectIds },
          ...notDeleted(),
        },
        select: {
          id: true,
          readyForExecution: true,
          isOnSite: true,
          piecesPerTon: true,
          weight: true,
          weldLengthMeters: true,
          estimatedHours: true,
          visibleForRoles: {
            select: { id: true, name: true },
            orderBy: { name: 'asc' },
          },
        },
      }),
    ]);
    const summary = shapePinnedProjectsSummary(rows, assemblyIndex);

    const metaByProjectId = new Map(
      projectsWithMeta.map((project) => [
        project.id,
        {
          readyForExecution: project.readyForExecution,
          isOnSite: project.isOnSite,
          piecesPerTon: project.piecesPerTon,
          weight: project.weight,
          weldLengthMeters: project.weldLengthMeters,
          estimatedHours: project.estimatedHours,
          visibleForRoles: project.visibleForRoles,
        },
      ]),
    );

    return {
      projects: summary.projects.map((project) => {
        const meta = metaByProjectId.get(project.id);
        return {
          ...project,
          readyForExecution: meta?.readyForExecution ?? false,
          isOnSite: meta?.isOnSite ?? false,
          visibleForRoles: meta?.visibleForRoles ?? [],
          progressPercent: progress.get(project.id) ?? null,
          piecesPerTon: meta?.piecesPerTon ?? null,
          weight: meta?.weight ?? null,
          weldLengthMeters: meta?.weldLengthMeters ?? null,
          estimatedHours: meta?.estimatedHours ?? null,
        };
      }),
    };
  }

  async getPersonSummary(resolved: ResolvedSummaryPeriod): Promise<PersonSummaryResponse> {
    const [rows, assemblyRows] = await Promise.all([
      this.prisma.$queryRaw<PersonSummarySqlRow[]>(
        buildPersonSummaryQuery(resolved.from, resolved.to),
      ),
      this.prisma.$queryRaw<PersonSummaryAssemblySqlRow[]>(
        buildPersonSummaryAssemblyQuery(resolved.from, resolved.to),
      ),
    ]);
    return shapePersonSummary(rows, assemblyRows, resolved.period);
  }

  async getNotLoggedPersons(
    resolved: ResolvedSummaryPeriod,
    includeExternal = false,
  ): Promise<NotLoggedResponse> {
    const { days, query } = buildNotLoggedPersonsQuery(
      resolved.from,
      resolved.to,
      includeExternal,
    );
    const rows = query ? await this.prisma.$queryRaw<NotLoggedSqlRow[]>(query) : [];
    return shapeNotLogged(rows, days, resolved.period);
  }

  async getDashboardMetrics(
    resolved: ResolvedSummaryPeriod,
    includeExternal = false,
  ): Promise<DashboardMetricsResponse> {
    if (resolved.from === null || resolved.to === null) {
      throw new BadRequestException('dashboard-metrics requires a bounded period');
    }

    return queryDashboardMetrics(
      this.prisma,
      resolved.period,
      resolved.from,
      resolved.to,
      includeExternal,
    );
  }

  /**
   * Flat export listing: workDate asc, person name, project name.
   * Used by GET /timesheets/export.xlsx (payroll format).
   */
  async exportXlsx(
    resolved: ResolvedSummaryPeriod,
    filters: Pick<TimesheetListFilters, 'personId' | 'projectId'>,
  ): Promise<{ buffer: Buffer; filename: string }> {
    const where = this.buildListWhere({
      ...filters,
      workDateFrom: resolved.from ?? undefined,
      workDateTo: resolved.to ?? undefined,
    });

    const rows = await this.prisma.timesheet.findMany({
      where,
      relationLoadStrategy: 'join',
      include: timesheetInclude,
      orderBy: [
        { workDate: 'asc' },
        { person: { lastName: 'asc' } },
        { person: { firstName: 'asc' } },
        { project: { name: 'asc' } },
      ],
    });

    const buffer = await buildTimesheetExportXlsx(rows);
    return {
      buffer,
      filename: buildTimesheetExportFilename(resolved),
    };
  }

  async findMine(
    actor: AuthenticatedUser,
    pagination: PaginationParams,
  ): Promise<PaginatedResponse<TimesheetDto>> {
    const personId = await this.resolveEmployeePersonId(actor.id);

    const { page, pageSize } = pagination;
    const where = { personId, ...visibleTimesheetWhere() };

    const [total, rows] = await Promise.all([
      this.prisma.timesheet.count({ where }),
      this.prisma.timesheet.findMany({
        where,
        relationLoadStrategy: 'join',
        include: timesheetInclude,
        orderBy: [{ workDate: 'desc' }, { createdAt: 'desc' }],
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
    ]);

    const totalPages = Math.max(1, Math.ceil(total / pageSize));

    return {
      data: rows.map(toTimesheetDto),
      meta: { page, pageSize, total, totalPages },
    };
  }

  async findOne(actor: AuthenticatedUser, id: string): Promise<TimesheetDto> {
    const timesheet = await this.getTimesheetOrThrow(id);

    if (actor.role === 'EMPLOYEE') {
      const personId = await this.resolveEmployeePersonId(actor.id);
      if (timesheet.personId !== personId) {
        throw new ForbiddenException('You do not have access to this timesheet');
      }
    }

    return toTimesheetDto(timesheet);
  }

  async update(
    actor: AuthenticatedUser,
    id: string,
    input: UpdateTimesheetInput,
  ): Promise<TimesheetDto> {
    this.rejectPersonIdFromEmployee(actor.role, input.personId);

    const existing = await this.getTimesheetOrThrow(id);

    if (actor.role === 'EMPLOYEE') {
      const personId = await this.resolveEmployeePersonId(actor.id);
      if (existing.personId !== personId) {
        throw new ForbiddenException('You do not have access to this timesheet');
      }
    }

    if (input.personId !== undefined && actor.role === 'ADMIN') {
      await this.assertPersonExists(input.personId);
    }

    const nextProjectId = input.projectId ?? existing.projectId;
    const nextActivityId =
      input.activityId !== undefined ? input.activityId : existing.activityId;

    // Only what the edit moves is checked. An entry keeps the project and the
    // activity it was logged on even after they were retired, and fixing its
    // hours or its note must still go through.
    if (nextProjectId !== existing.projectId) {
      await this.assertProjectAvailable(actor, nextProjectId);
    }
    if (nextActivityId !== null && nextActivityId !== existing.activityId) {
      await this.assertActivityExists(nextActivityId);
    }

    const nextAssemblies =
      input.assemblies === undefined ? undefined : mergeAssemblyLinks(input.assemblies);
    if (nextAssemblies !== undefined && nextAssemblies.length > 0) {
      await this.assertAssembliesBelongToProject(nextProjectId, nextAssemblies);
    }
    const assemblyActivityId = this.resolveAssemblyActivityId(
      nextAssemblies?.length ?? 0,
      nextActivityId,
    );

    const timesheet = await this.prisma.$transaction(async (tx) => {
      await tx.timesheet.update({
        where: { id },
        data: {
          ...(input.projectId !== undefined ? { projectId: input.projectId } : {}),
          ...(input.activityId !== undefined ? { activityId: input.activityId } : {}),
          ...(input.workDate !== undefined
            ? { workDate: parseWorkDateString(input.workDate) }
            : {}),
          ...(input.durationMinutes !== undefined
            ? { durationMinutes: input.durationMinutes }
            : {}),
          ...(input.notes !== undefined ? { notes: input.notes } : {}),
          ...(actor.role === 'ADMIN' && input.personId !== undefined
            ? { personId: input.personId }
            : {}),
        },
      });

      if (nextAssemblies !== undefined) {
        await tx.timesheetAssembly.deleteMany({ where: { timesheetId: id } });
        if (nextAssemblies.length > 0 && assemblyActivityId) {
          await tx.timesheetAssembly.createMany({
            data: nextAssemblies.map((link) => ({
              timesheetId: id,
              assemblyId: link.assemblyId,
              quantityDone: link.quantityDone,
              activityId: assemblyActivityId,
            })),
          });
        }
      } else if (input.projectId !== undefined && input.projectId !== existing.projectId) {
        // Marks belong to one project's drawing, so links cannot follow the
        // entry to another project — they are dropped rather than left
        // pointing at assemblies this entry no longer has anything to do with.
        await tx.timesheetAssembly.deleteMany({ where: { timesheetId: id } });
      } else if (input.activityId !== undefined && nextActivityId !== null) {
        // The entry moved to another activity; its assembly links carry a copy
        // of that key and have to move with it, in the same transaction.
        await tx.timesheetAssembly.updateMany({
          where: { timesheetId: id },
          data: { activityId: nextActivityId },
        });
      }

      return tx.timesheet.findUniqueOrThrow({
        where: { id },
        relationLoadStrategy: 'join',
        include: timesheetInclude,
      });
    });

    const dto = toTimesheetDto(timesheet);
    // The live banner exists to tell admins an employee touched a timesheet.
    // An admin editing one already knows, and the event names the person the
    // entry belongs to — which would read as if that employee had changed it.
    if (actor.role !== 'ADMIN') {
      this.timesheetEvents.emit(updatedTimesheetEvent(dto.id, dto.person));
    }
    return dto;
  }

  async softDelete(actor: AuthenticatedUser, id: string): Promise<void> {
    const existing = await this.getTimesheetOrThrow(id);

    if (actor.role === 'EMPLOYEE') {
      const personId = await this.resolveEmployeePersonId(actor.id);
      if (existing.personId !== personId) {
        throw new ForbiddenException('You do not have access to this timesheet');
      }
    }

    await this.prisma.timesheet.update({
      where: { id },
      data: { deletedAt: new Date() },
    });

    this.timesheetEvents.emit(deletedTimesheetEvent(id, existing.person));
  }

  private buildListWhere(filters: TimesheetListFilters): Prisma.TimesheetWhereInput {
    return {
      ...visibleTimesheetWhere(),
      ...(filters.personId ? { personId: filters.personId } : {}),
      ...(filters.projectId ? { projectId: filters.projectId } : {}),
      ...(filters.activityId ? { activityId: filters.activityId } : {}),
      ...(filters.search
        ? {
            person: {
              ...notDeleted(),
              ...buildPersonSearchWhere(filters.search),
            },
          }
        : {}),
      ...(filters.workDateFrom !== undefined || filters.workDateTo !== undefined
        ? {
            workDate: {
              ...(filters.workDateFrom !== undefined
                ? { gte: filters.workDateFrom }
                : {}),
              ...(filters.workDateTo !== undefined ? { lt: filters.workDateTo } : {}),
            },
          }
        : {}),
      ...(filters.createdAtFrom !== undefined || filters.createdAtTo !== undefined
        ? {
            createdAt: {
              ...(filters.createdAtFrom !== undefined
                ? { gte: filters.createdAtFrom }
                : {}),
              ...(filters.createdAtTo !== undefined ? { lt: filters.createdAtTo } : {}),
            },
          }
        : {}),
    };
  }

  private rejectPersonIdFromEmployee(role: string, personId?: string): void {
    if (role === 'EMPLOYEE' && personId !== undefined) {
      throw new BadRequestException('personId must not be supplied by employees');
    }
  }

  private async resolveManualCreatePersonId(
    actor: AuthenticatedUser,
    explicitPersonId?: string,
  ): Promise<string> {
    if (actor.role === 'EMPLOYEE') {
      return this.resolveEmployeePersonId(actor.id);
    }

    if (explicitPersonId === undefined) {
      throw new BadRequestException(
        'personId is required when creating a timesheet on behalf of someone',
      );
    }

    await this.assertPersonExists(explicitPersonId);
    return explicitPersonId;
  }

  private async resolveEmployeePersonId(userId: string): Promise<string> {
    const user = await this.prisma.user.findFirst({
      where: { id: userId, ...notDeleted() },
      select: {
        personId: true,
        person: {
          select: { deletedAt: true },
        },
      },
    });

    if (!user || user.person.deletedAt !== null) {
      throw new BadRequestException('Your user account is not linked to a person');
    }

    return user.personId;
  }

  private async getTimesheetOrThrow(id: string): Promise<TimesheetWithRelations> {
    const timesheet = await this.prisma.timesheet.findFirst({
      where: { id, ...visibleTimesheetWhere() },
      relationLoadStrategy: 'join',
      include: timesheetInclude,
    });

    if (!timesheet) {
      throw new NotFoundException(`Timesheet with id ${id} not found`);
    }

    return timesheet;
  }

  private async assertProjectAvailable(
    actor: AuthenticatedUser,
    projectId: string,
  ): Promise<void> {
    const requireEmployeeVisibility = actor.role === 'EMPLOYEE';
    const visibility = requireEmployeeVisibility
      ? await resolveEmployeeProjectVisibility(this.prisma, actor.id)
      : undefined;

    const project = await this.prisma.project.findFirst({
      where: {
        id: projectId,
        ...notDeleted(),
        ...(requireEmployeeVisibility && visibility
          ? {
              // Work outside any job is open to every employee. A job is open
              // while it is in the workshop or on site, to the roles that see it.
              OR: [
                { isInternal: true },
                {
                  AND: [{ OR: [{ readyForExecution: true }, { isOnSite: true }] }],
                  ...buildEmployeeRoleVisibilityWhere(
                    visibility.employeeRoleId,
                    visibility.restrictedProjects,
                  ),
                },
              ],
            }
          : {}),
      },
      select: { id: true },
    });

    if (!project) {
      throw new BadRequestException(
        requireEmployeeVisibility
          ? 'This project is not available for employee time logging'
          : 'projectId does not reference an existing project',
      );
    }
  }

  private async assertActivityExists(activityId: string): Promise<void> {
    const activity = await this.prisma.activity.findFirst({
      where: { id: activityId, ...notDeleted(), isActive: true },
    });

    if (!activity) {
      throw new BadRequestException(
        'activityId does not reference an existing active activity',
      );
    }
  }

  /**
   * Assemblies must be on the project the entry is against — anything else is a
   * client bug, not something the workshop can be right about.
   *
   * There is deliberately no check that the pieces fit within what the list
   * says is left. The picker caps what can be chosen, but a stale cache or two
   * people on the same assembly can still push the total over, and refusing
   * then would throw away work someone already did. It is recorded and flagged
   * instead (see assemblyHasOverDoneActivity).
   */
  private async assertAssembliesBelongToProject(
    projectId: string,
    links: TimesheetAssemblyInput[],
  ): Promise<void> {
    const assemblyIds = links.map((link) => link.assemblyId);

    const found = await this.prisma.projectAssembly.count({
      where: { id: { in: assemblyIds }, projectId, ...notDeleted() },
    });

    if (found !== assemblyIds.length) {
      throw new BadRequestException(
        'assemblies must reference existing assemblies of the same project',
      );
    }
  }

  /** Progress is reported per activity, so links without one have nowhere to go. */
  private resolveAssemblyActivityId(
    linkCount: number,
    activityId: string | null,
  ): string | null {
    if (linkCount === 0) {
      return null;
    }

    if (!activityId) {
      throw new BadRequestException('assemblies require an activityId');
    }

    return activityId;
  }

  private async assertPersonExists(personId: string): Promise<void> {
    const person = await this.prisma.person.findFirst({
      where: { id: personId, ...notDeleted() },
    });

    if (!person) {
      throw new BadRequestException('personId does not reference an existing person');
    }
  }
}
