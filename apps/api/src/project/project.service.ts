import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, ProjectStatus } from '@prisma/client';
import type {
  CreateProjectInput,
  ProjectDto,
  ProjectOptionDto,
  ProjectListSortBy,
  ProjectStatusGroup,
  SortOrder,
  UpdateProjectInput,
} from '@fabxpert/shared/dto/project.dto';
import { DELETED_PROJECT_CODE_MESSAGE } from '@fabxpert/shared/dto/project.dto';
import { pickRandomProjectColor } from '@fabxpert/shared/projectColor';
import {
  isProjectAutoReadyForExecution,
  isProjectCompletedStatus,
  PROJECT_IN_PROGRESS_EXCLUDED_STATUSES,
} from '@fabxpert/shared/projectStatus';
import type { PaginatedResponse } from '@fabxpert/shared/dto/pagination.dto';
import { PaginationParams } from '../common/pagination/parse-pagination.util';
import { notDeleted } from '../common/prisma/soft-delete.util';
import { PrismaService } from '../prisma/prisma.service';
import { AuthenticatedUser } from '../auth/jwt.strategy';
import { ProjectAvailabilityEventsService } from './project-availability-events.service';
import {
  loadProjectProgress,
  recalibrateProjectProgress,
} from '../assembly/project-progress.util';
import {
  resolveEmployeeProjectVisibility,
  resolvePersonProjectVisibility,
} from './project-visibility.util';

const projectCompanyInclude = {
  company: {
    select: {
      id: true,
      name: true,
    },
  },
  // Every project shape carries the assembly count, so the lists can show
  // where a list has already been imported without a second query.
  _count: {
    select: {
      assemblies: { where: notDeleted() },
    },
  },
  untrackedActivities: {
    select: { activityId: true },
    orderBy: { activityId: 'asc' as const },
  },
} satisfies Prisma.ProjectInclude;

const projectInclude = {
  ...projectCompanyInclude,
  visibleForRoles: {
    select: {
      id: true,
      name: true,
    },
    orderBy: {
      name: 'asc' as const,
    },
  },
} satisfies Prisma.ProjectInclude;

type ProjectWithRelations = Prisma.ProjectGetPayload<{ include: typeof projectInclude }>;
type ProjectListRow = Prisma.ProjectGetPayload<{ include: typeof projectCompanyInclude }>;

const IN_PROGRESS_EXCLUDED_STATUSES: ProjectStatus[] = [...PROJECT_IN_PROGRESS_EXCLUDED_STATUSES];

function pushAndClause(
  where: Prisma.ProjectWhereInput,
  clause: Prisma.ProjectWhereInput,
): void {
  if (!where.AND) {
    where.AND = [clause];
    return;
  }

  if (Array.isArray(where.AND)) {
    where.AND.push(clause);
    return;
  }

  where.AND = [where.AND, clause];
}

function applyStatusGroupFilter(
  where: Prisma.ProjectWhereInput,
  statusGroup?: ProjectStatusGroup,
): void {
  if (statusGroup === 'in_progress') {
    pushAndClause(where, { status: { notIn: IN_PROGRESS_EXCLUDED_STATUSES } });
  } else if (statusGroup === 'completed') {
    pushAndClause(where, { status: 'FINALIZAT' });
  }
}

function applyStatusFilter(
  where: Prisma.ProjectWhereInput,
  statuses?: ProjectStatus[],
  statusGroup?: ProjectStatusGroup,
): void {
  if (statuses && statuses.length > 0) {
    let allowed = statuses;
    if (statusGroup === 'in_progress') {
      allowed = statuses.filter(
        (status) => !IN_PROGRESS_EXCLUDED_STATUSES.includes(status),
      );
    } else if (statusGroup === 'completed') {
      allowed = statuses.filter((status) => status === 'FINALIZAT');
    }

    if (allowed.length === 0) {
      // Selected statuses are outside this section — force an empty page.
      pushAndClause(where, { id: { in: [] } });
      return;
    }

    pushAndClause(where, {
      status: allowed.length === 1 ? allowed[0] : { in: allowed },
    });
    return;
  }

  applyStatusGroupFilter(where, statusGroup);
}

/** Left out, a list holds jobs only; `only` is the internal projects, `include` both. */
export type InternalProjectsFilter = 'only' | 'include';

export type VisibleForFilter = {
  everyone: boolean;
  roleIds: string[];
};

function applyVisibleForFilter(
  where: Prisma.ProjectWhereInput,
  visibleFor?: VisibleForFilter,
): void {
  if (!visibleFor) {
    return;
  }

  const clauses: Prisma.ProjectWhereInput[] = [];

  if (visibleFor.everyone) {
    clauses.push({ visibleForRoles: { none: {} } });
  }

  // OR across selected roles: project includes at least one of them.
  for (const roleId of visibleFor.roleIds) {
    clauses.push({ visibleForRoles: { some: { id: roleId } } });
  }

  if (clauses.length === 0) {
    return;
  }

  if (clauses.length === 1) {
    pushAndClause(where, clauses[0]!);
    return;
  }

  pushAndClause(where, { OR: clauses });
}

function idsEqual(left: string[], right: string[]): boolean {
  if (left.length !== right.length) {
    return false;
  }

  const sortedLeft = [...left].sort();
  const sortedRight = [...right].sort();
  return sortedLeft.every((id, index) => id === sortedRight[index]);
}

function toProjectDto(
  project: ProjectWithRelations,
  compact?: false,
  assembliesWithoutWeight?: number,
  progressPercent?: number | null,
  loggedMinutes?: number,
): ProjectDto;
function toProjectDto(
  project: ProjectListRow,
  compact: true,
  assembliesWithoutWeight?: number,
  progressPercent?: number | null,
  loggedMinutes?: number,
): ProjectDto;
function toProjectDto(
  project: ProjectWithRelations | ProjectListRow,
  compact = false,
  assembliesWithoutWeight = 0,
  progressPercent: number | null = null,
  loggedMinutes = 0,
): ProjectDto {
  return {
    id: project.id,
    name: project.name,
    denumireLucrare: project.denumireLucrare,
    finisaj: project.finisaj,
    weight: project.weight,
    estimatedHours: project.estimatedHours,
    piecesPerTon: project.piecesPerTon,
    weldLengthMeters: project.weldLengthMeters,
    notes: project.notes,
    code: project.code,
    status: project.status,
    startDate: project.startDate?.toISOString() ?? null,
    dueDate: project.dueDate?.toISOString() ?? null,
    readyForExecution: project.readyForExecution,
    isInternal: project.isInternal,
    isOnSite: project.isOnSite,
    isPinned: project.isPinned,
    indexPanou: project.indexPanou,
    panouColumn: project.panouColumn,
    color: project.color,
    companyId: project.companyId,
    company: project.company,
    visibleForRoles: compact ? [] : (project as ProjectWithRelations).visibleForRoles,
    assemblyCount: project._count.assemblies,
    assembliesWithoutWeight,
    progressPercent,
    loggedMinutes,
    untrackedActivityIds: project.untrackedActivities.map((row) => row.activityId),
    createdAt: project.createdAt.toISOString(),
    updatedAt: project.updatedAt.toISOString(),
  };
}

/**
 * Accented Latin letters and the plain letter each folds to, capitals too —
 * Romanian (both cedilla and comma ș/ț) plus the ones client names bring in
 * (Hungarian, German, Czech…). The SQL side and the search use this same table.
 */
const ACCENT_FOLDS: ReadonlyArray<readonly [string, string]> = [
  ['áàâäãåăąā', 'a'],
  ['çćč', 'c'],
  ['ďđ', 'd'],
  ['éèêëěęē', 'e'],
  ['íìîïī', 'i'],
  ['ľĺł', 'l'],
  ['ňńñ', 'n'],
  ['óòôöõőøō', 'o'],
  ['řŕ', 'r'],
  ['šśşș', 's'],
  ['ťţț', 't'],
  ['úùûüűůū', 'u'],
  ['ýÿ', 'y'],
  ['žźż', 'z'],
];
const ACCENT_FOLD_BY_CHAR = new Map(
  ACCENT_FOLDS.flatMap(([accented, plain]) =>
    [...accented].flatMap((char) => [
      [char, plain] as const,
      [char.toUpperCase(), plain.toUpperCase()] as const,
    ]),
  ),
);
const DIACRITICS_FROM = [...ACCENT_FOLD_BY_CHAR.keys()].join('');
const DIACRITICS_TO = [...ACCENT_FOLD_BY_CHAR.values()].join('');

function foldedColumn(column: string): Prisma.Sql {
  return Prisma.sql`lower(translate(${Prisma.raw(column)}, ${DIACRITICS_FROM}, ${DIACRITICS_TO}))`;
}

/** The search as the folded columns hold text: the same table, then lower case. */
function foldSearch(search: string): string {
  return [...search.normalize('NFC')]
    .map((char) => ACCENT_FOLD_BY_CHAR.get(char) ?? char)
    .join('')
    .toLowerCase()
    .trim();
}

function escapeLike(text: string): string {
  return text.replace(/[\\%_]/g, '\\$&');
}

function buildProjectOrderBy(
  sortBy?: ProjectListSortBy,
  sortOrder: SortOrder = 'asc',
): Prisma.ProjectOrderByWithRelationInput[] {
  const tiebreaker: Prisma.ProjectOrderByWithRelationInput = { id: 'asc' };

  switch (sortBy) {
    case 'statusPriority':
      // Only finished projects carry a completedAt (reopening clears it), so it
      // orders the FINALIZAT group, newest first, and is a no-op for the rest.
      // Finished ones without it (older data) fall back to start date.
      return [
        { statusRank: sortOrder },
        { completedAt: { sort: sortOrder === 'asc' ? 'desc' : 'asc', nulls: 'last' } },
        { startDate: { sort: sortOrder, nulls: 'last' } },
        tiebreaker,
      ];
    case 'denumireLucrare':
      return [{ denumireLucrare: { sort: sortOrder, nulls: 'last' } }, tiebreaker];
    case 'finisaj':
      return [{ finisaj: { sort: sortOrder, nulls: 'last' } }, tiebreaker];
    case 'weight':
      return [{ weight: { sort: sortOrder, nulls: 'last' } }, tiebreaker];
    case 'estimatedHours':
      return [{ estimatedHours: { sort: sortOrder, nulls: 'last' } }, tiebreaker];
    case 'piecesPerTon':
      return [{ piecesPerTon: { sort: sortOrder, nulls: 'last' } }, tiebreaker];
    case 'weldLengthMeters':
      return [{ weldLengthMeters: { sort: sortOrder, nulls: 'last' } }, tiebreaker];
    case 'code':
      return [{ code: sortOrder }, tiebreaker];
    case 'company':
      return [{ company: { name: sortOrder } }, tiebreaker];
    case 'startDate':
      return [{ startDate: { sort: sortOrder, nulls: 'last' } }, tiebreaker];
    case 'dueDate':
      return [{ dueDate: { sort: sortOrder, nulls: 'last' } }, tiebreaker];
    case 'updatedAt':
      return [{ updatedAt: sortOrder }, tiebreaker];
    case 'completedAt':
      // Ties broken like the FINALIZAT group of `statusPriority`, so the panou's
      // completed table and the end of the Proiecte list read the same.
      return [
        { completedAt: { sort: sortOrder, nulls: 'last' } },
        { startDate: { sort: sortOrder === 'desc' ? 'asc' : 'desc', nulls: 'last' } },
        tiebreaker,
      ];
    case 'name':
    default:
      return [{ name: sortOrder }, tiebreaker];
  }
}

@Injectable()
export class ProjectService {
  private readonly logger = new Logger(ProjectService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly availabilityEvents: ProjectAvailabilityEventsService,
  ) {}

  async findAll(
    pagination: PaginationParams,
    search?: string,
    statusGroup?: ProjectStatusGroup,
    sortBy?: ProjectListSortBy,
    sortOrder: SortOrder = 'asc',
    compact = false,
    statuses?: ProjectStatus[],
    visibleFor?: VisibleForFilter,
    readyForExecution?: boolean,
    internal?: InternalProjectsFilter,
    onSite?: boolean,
  ): Promise<PaginatedResponse<ProjectDto>> {
    const { page, pageSize } = pagination;
    const where: Prisma.ProjectWhereInput = { ...notDeleted() };

    // Internal projects are not jobs: a list shows them only when it asks to.
    if (internal !== 'include') {
      where.isInternal = internal === 'only';
    }

    applyStatusFilter(where, statuses, statusGroup);
    applyVisibleForFilter(where, visibleFor);

    if (readyForExecution !== undefined) {
      where.readyForExecution = readyForExecution;
    }

    if (onSite !== undefined) {
      where.isOnSite = onSite;
    }

    if (search) {
      pushAndClause(where, { id: { in: await this.findIdsMatchingSearch(search) } });
    }

    const include = compact ? projectCompanyInclude : projectInclude;
    const orderBy = buildProjectOrderBy(sortBy, sortOrder);

    const [total, rows] = await Promise.all([
      this.prisma.project.count({ where }),
      this.prisma.project.findMany({
        where,
        relationLoadStrategy: 'join',
        include,
        orderBy,
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
    ]);

    const totalPages = Math.max(1, Math.ceil(total / pageSize));

    const rowIds = rows.map((row) => row.id);
    const [withoutWeight, progress, logged] = await Promise.all([
      this.countAssembliesWithoutWeight(rowIds),
      loadProjectProgress(this.prisma, rowIds),
      this.loadLoggedMinutes(rowIds),
    ]);

    return {
      data: compact
        ? (rows as ProjectListRow[]).map((row) =>
            toProjectDto(
              row,
              true,
              withoutWeight.get(row.id),
              progress.get(row.id) ?? null,
              logged.get(row.id),
            ),
          )
        : (rows as ProjectWithRelations[]).map((row) =>
            toProjectDto(
              row,
              false,
              withoutWeight.get(row.id),
              progress.get(row.id) ?? null,
              logged.get(row.id),
            ),
          ),
      meta: { page, pageSize, total, totalPages },
    };
  }

  async findOne(id: string): Promise<ProjectDto> {
    const project = await this.prisma.project.findFirst({
      where: { id, ...notDeleted() },
      include: projectInclude,
    });
    if (!project) {
      throw new NotFoundException(`Project with id ${id} not found`);
    }
    const [withoutWeight, progress, logged] = await Promise.all([
      this.countAssembliesWithoutWeight([id]),
      loadProjectProgress(this.prisma, [id]),
      this.loadLoggedMinutes([id]),
    ]);
    return toProjectDto(
      project,
      false,
      withoutWeight.get(id),
      progress.get(id) ?? null,
      logged.get(id),
    );
  }

  /**
   * @param onBehalfOfPersonId admin-only: resolve visibility for that person
   *   (impersonation) instead of for the caller.
   */
  async findAvailable(
    actor: AuthenticatedUser,
    onBehalfOfPersonId?: string,
  ): Promise<ProjectOptionDto[]> {
    const { employeeRoleId, restrictedProjects } = onBehalfOfPersonId
      ? await resolvePersonProjectVisibility(this.prisma, onBehalfOfPersonId)
      : await resolveEmployeeProjectVisibility(this.prisma, actor.id);

    // Explicit SQL against the M2M join table — avoids any ambiguity with Prisma relation filters.
    // "_EmployeeRoleToProject": A = employee_roles.id, B = projects.id
    let visibilitySql: Prisma.Sql;
    if (restrictedProjects) {
      visibilitySql = employeeRoleId
        ? Prisma.sql`EXISTS (
            SELECT 1 FROM "_EmployeeRoleToProject" v
            WHERE v."B" = p.id AND v."A" = ${employeeRoleId}
          )`
        : Prisma.sql`FALSE`;
    } else if (employeeRoleId) {
      visibilitySql = Prisma.sql`(
          NOT EXISTS (
            SELECT 1 FROM "_EmployeeRoleToProject" v WHERE v."B" = p.id
          )
          OR EXISTS (
            SELECT 1 FROM "_EmployeeRoleToProject" v
            WHERE v."B" = p.id AND v."A" = ${employeeRoleId}
          )
        )`;
    } else {
      visibilitySql = Prisma.sql`NOT EXISTS (
          SELECT 1 FROM "_EmployeeRoleToProject" v WHERE v."B" = p.id
        )`;
    }

    const rows = await this.prisma.$queryRaw<
      Array<{
        id: string;
        name: string;
        denumireLucrare: string | null;
        finisaj: string | null;
        notes: string | null;
        code: string;
        color: string | null;
        isInternal: boolean;
        readyForExecution: boolean;
        isOnSite: boolean;
        companyName: string;
        untrackedActivityIds: string[];
      }>
    >`
      SELECT
        p.id,
        p.name,
        p."denumireLucrare",
        p.finisaj,
        p.notes,
        p.code,
        p.color,
        p."isInternal",
        p."readyForExecution",
        p."isOnSite",
        c.name AS "companyName",
        ARRAY(
          SELECT pua."activityId" FROM project_untracked_activities pua
          WHERE pua."projectId" = p.id
        ) AS "untrackedActivityIds"
      FROM projects p
      INNER JOIN companies c ON c.id = p."companyId"
      WHERE p."deletedAt" IS NULL
        -- Work outside any job is open to everyone, whatever the flags and the roles
        -- say, accounts limited to their assigned projects included. A job is
        -- listed while it is in the workshop or on site; the app shows each
        -- under its own place.
        AND (
          p."isInternal"
          OR ((p."readyForExecution" = TRUE OR p."isOnSite" = TRUE) AND ${visibilitySql})
        )
      -- Same order the panou shows pinned projects in (row-major across its two
      -- columns), so the mobile list matches; everything else follows by name.
      -- The row is the card's place in its column, not the raw index: an unpin
      -- leaves gaps, and the panou closes them up when it lays the cards out.
      ORDER BY
        p."isInternal" ASC,
        p."isPinned" DESC,
        CASE WHEN p."isPinned" THEN (
          SELECT COUNT(*) FROM projects q
          WHERE q."isPinned" AND q."deletedAt" IS NULL
            AND COALESCE(q."panouColumn", 0) = COALESCE(p."panouColumn", 0)
            AND (
              COALESCE(q."indexPanou", 2147483647) < COALESCE(p."indexPanou", 2147483647)
              OR (
                COALESCE(q."indexPanou", 2147483647) = COALESCE(p."indexPanou", 2147483647)
                AND q.name < p.name
              )
            )
        ) END ASC NULLS LAST,
        CASE WHEN p."isPinned" THEN COALESCE(p."panouColumn", 0) END ASC NULLS LAST,
        p.name ASC
    `;

    return rows.map((row) => ({
      id: row.id,
      name: row.name,
      denumireLucrare: row.denumireLucrare,
      finisaj: row.finisaj,
      notes: row.notes,
      code: row.code,
      color: row.color,
      isInternal: row.isInternal,
      readyForExecution: row.readyForExecution,
      isOnSite: row.isOnSite,
      company: { name: row.companyName },
      untrackedActivityIds: row.untrackedActivityIds,
    }));
  }

  async create(input: CreateProjectInput): Promise<ProjectDto> {
    await this.assertCompanyExists(input.companyId);

    const { visibleForRoleIds, color, isPinned: requestedIsPinned, ...scalarInput } = input;
    // An internal project is not a job, so it has no card on the panou.
    const isPinned = scalarInput.isInternal ? false : requestedIsPinned;
    if (visibleForRoleIds !== undefined) {
      await this.assertVisibleForRoleIds(visibleForRoleIds);
    }

    try {
      const panouSlot = isPinned ? await this.getNextPanouSlot() : null;
      // Never put `statusRank` in this payload: Postgres generates it from `status` and
      // rejects any explicit value (SQLSTATE 428C9). The Prisma schema marks it
      // `dbgenerated()` so the client keeps it out of the INSERT.
      const project = await this.prisma.project.create({
        data: {
          ...scalarInput,
          ...(isPinned !== undefined ? { isPinned } : {}),
          // Stamp the completion date if the project is created already delivered.
          ...(scalarInput.status && isProjectCompletedStatus(scalarInput.status)
            ? { completedAt: new Date() }
            : {}),
          color: color ?? pickRandomProjectColor(),
          ...(panouSlot
            ? { indexPanou: panouSlot.indexPanou, panouColumn: panouSlot.panouColumn }
            : {}),
          ...(visibleForRoleIds !== undefined
            ? {
                visibleForRoles: {
                  connect: visibleForRoleIds.map((id) => ({ id })),
                },
              }
            : {}),
        },
        include: projectInclude,
      });
      if (project.readyForExecution || project.isOnSite || project.isInternal) {
        this.availabilityEvents.emitChanged();
      }
      if (isProjectCompletedStatus(project.status)) {
        this.recalibrateProgress();
      }
      return toProjectDto(project);
    } catch (error) {
      return this.handleUniqueViolation(error, input.code);
    }
  }

  async update(id: string, input: UpdateProjectInput): Promise<ProjectDto> {
    const existing = await this.findOne(id);

    if (input.companyId !== undefined) {
      await this.assertCompanyExists(input.companyId);
    }

    const {
      visibleForRoleIds,
      untrackedActivityIds,
      isPinned: requestedIsPinned,
      ...scalarInput
    } = input;
    // Once a list exists the weight is the list's total, not a form field —
    // a stale form must not write over what the list just computed.
    if (existing.assemblyCount > 0) {
      delete scalarInput.weight;
    }
    if (visibleForRoleIds !== undefined) {
      await this.assertVisibleForRoleIds(visibleForRoleIds);
    }
    // Set only when the request really changes which activities are switched off.
    const requestedUntrackedIds =
      untrackedActivityIds === undefined
        ? undefined
        : await this.resolveUntrackedActivityIds(
            untrackedActivityIds,
            existing.untrackedActivityIds,
          );
    const nextUntrackedIds =
      requestedUntrackedIds !== undefined &&
      !idsEqual(existing.untrackedActivityIds, requestedUntrackedIds)
        ? requestedUntrackedIds
        : undefined;
    const untrackedChanged = nextUntrackedIds !== undefined;

    const existingRoleIds = existing.visibleForRoles.map((role) => role.id);
    const rolesChanged =
      visibleForRoleIds !== undefined &&
      !idsEqual(existingRoleIds, visibleForRoleIds);

    // Track the completion date across status transitions: stamped on entering
    // FINALIZAT, cleared on leaving it.
    const nextStatus = scalarInput.status ?? existing.status;
    const wasCompleted = isProjectCompletedStatus(existing.status);
    const isCompleted = isProjectCompletedStatus(nextStatus);

    let completedAt: Date | null | undefined;
    if (isCompleted && !wasCompleted) {
      completedAt = new Date();
    } else if (!isCompleted && wasCompleted) {
      completedAt = null;
    }

    // A project that has just been completed leaves the panou, and so does one
    // that becomes internal.
    const nextIsInternal = scalarInput.isInternal ?? existing.isInternal;
    const isPinned =
      (isCompleted && !wasCompleted) || nextIsInternal ? false : requestedIsPinned;

    let indexPanou: number | null | undefined;
    let panouColumn: number | null | undefined;
    if (isPinned === true && !existing.isPinned) {
      const slot = await this.getNextPanouSlot();
      indexPanou = slot.indexPanou;
      panouColumn = slot.panouColumn;
    } else if (isPinned === false && existing.isPinned) {
      indexPanou = null;
      panouColumn = null;
    }

    // Pinning, unpinning and status changes decide who sees the project in the
    // mobile app. A readyForExecution sent in the same request wins, so the
    // flag stays editable by hand.
    const nextIsPinned = isPinned ?? existing.isPinned;
    const autoReadyForExecution =
      scalarInput.readyForExecution === undefined &&
      (nextIsPinned !== existing.isPinned || nextStatus !== existing.status)
        ? isProjectAutoReadyForExecution(nextIsPinned, nextStatus)
        : undefined;

    try {
      const project = await this.prisma.project.update({
        where: { id },
        data: {
          ...scalarInput,
          ...(isPinned !== undefined ? { isPinned } : {}),
          ...(indexPanou !== undefined ? { indexPanou } : {}),
          ...(panouColumn !== undefined ? { panouColumn } : {}),
          ...(completedAt !== undefined ? { completedAt } : {}),
          ...(autoReadyForExecution !== undefined
            ? { readyForExecution: autoReadyForExecution }
            : {}),
          ...(visibleForRoleIds !== undefined
            ? {
                visibleForRoles: {
                  set: visibleForRoleIds.map((roleId) => ({ id: roleId })),
                },
              }
            : {}),
          ...(nextUntrackedIds
            ? {
                untrackedActivities: {
                  deleteMany: {},
                  create: nextUntrackedIds.map((activityId) => ({ activityId })),
                },
              }
            : {}),
        },
        include: projectInclude,
      });

      // A delivered project that switches a step off changes what it teaches the
      // formula, and one that becomes internal stops teaching it anything.
      const internalChanged = existing.isInternal !== project.isInternal;
      if (
        wasCompleted !== isCompleted ||
        ((untrackedChanged || internalChanged) && isCompleted)
      ) {
        this.recalibrateProgress();
      }

      if (
        existing.readyForExecution !== project.readyForExecution ||
        existing.isOnSite !== project.isOnSite ||
        existing.isInternal !== project.isInternal
      ) {
        this.availabilityEvents.emitChanged();
      } else if (
        (rolesChanged || untrackedChanged) &&
        (existing.readyForExecution || project.readyForExecution || project.isOnSite)
      ) {
        // Phones keep the project list in memory; this tells them to refetch,
        // so the assembly step follows the new set right away.
        this.availabilityEvents.emitChanged();
      }

      // The activity set is part of the formula, so the figure moves with it.
      const progressPercent = untrackedChanged
        ? ((await loadProjectProgress(this.prisma, [id])).get(id) ?? null)
        : existing.progressPercent;

      return toProjectDto(
        project,
        false,
        existing.assembliesWithoutWeight,
        progressPercent,
        existing.loggedMinutes,
      );
    } catch (error) {
      return this.handleUniqueViolation(error, input.code);
    }
  }

  async reorderPinnedProjects(columns: [string[], string[]]): Promise<void> {
    const orderedIds = [...columns[0], ...columns[1]];
    if (orderedIds.length === 0) {
      return;
    }

    if (new Set(orderedIds).size !== orderedIds.length) {
      throw new BadRequestException('columns must not contain duplicate project ids');
    }

    const pinned = await this.prisma.project.findMany({
      where: {
        id: { in: orderedIds },
        isPinned: true,
        ...notDeleted(),
      },
      select: { id: true },
    });

    if (pinned.length !== orderedIds.length) {
      throw new BadRequestException(
        'columns must reference only existing pinned projects',
      );
    }

    const updates: { id: string; panouColumn: number; indexPanou: number }[] = [];
    columns.forEach((columnIds, panouColumn) => {
      columnIds.forEach((projectId, indexPanou) => {
        updates.push({ id: projectId, panouColumn, indexPanou });
      });
    });

    await this.prisma.$transaction(
      updates.map(({ id, panouColumn, indexPanou }) =>
        this.prisma.project.update({
          where: { id },
          data: { panouColumn, indexPanou },
        }),
      ),
    );
  }

  async softDelete(id: string): Promise<void> {
    const existing = await this.findOne(id);
    await this.prisma.project.update({
      where: { id },
      data: { deletedAt: new Date() },
    });
    if (existing.readyForExecution || existing.isOnSite || existing.isInternal) {
      this.availabilityEvents.emitChanged();
    }
    if (isProjectCompletedStatus(existing.status)) {
      this.recalibrateProgress();
    }
  }

  /**
   * The set of delivered projects changed, so the progress formula is worked
   * out again. Runs after the save and off its path: a failure leaves the
   * previous figures in place and must not fail the edit.
   */
  private recalibrateProgress(): void {
    recalibrateProjectProgress(this.prisma).catch((error: unknown) => {
      this.logger.error('Progress recalibration failed', error instanceof Error ? error.stack : error);
    });
  }

  /** Lines without a weight per piece, per project — what the computed weight leaves out. */
  private async countAssembliesWithoutWeight(
    projectIds: string[],
  ): Promise<Map<string, number>> {
    if (projectIds.length === 0) {
      return new Map();
    }

    const groups = await this.prisma.projectAssembly.groupBy({
      by: ['projectId'],
      where: { projectId: { in: projectIds }, weightPerPiece: null, ...notDeleted() },
      _count: { _all: true },
    });

    return new Map(groups.map((group) => [group.projectId, group._count._all]));
  }

  private async getNextPanouSlot(): Promise<{ panouColumn: number; indexPanou: number }> {
    const pinned = await this.prisma.project.findMany({
      where: {
        isPinned: true,
        ...notDeleted(),
      },
      select: { panouColumn: true, indexPanou: true },
    });

    // Unpinning, finishing or deleting a project leaves a gap in its column, so
    // the count picks the shorter column but the slot goes after the last index:
    // a count would land on an index still in use and sort the card mid-column.
    const columnCounts = [0, 0];
    const lastIndex = [-1, -1];
    for (const project of pinned) {
      const column = project.panouColumn ?? 0;
      if (column === 0 || column === 1) {
        columnCounts[column] += 1;
        lastIndex[column] = Math.max(lastIndex[column], project.indexPanou ?? -1);
      }
    }

    const panouColumn = columnCounts[0] <= columnCounts[1] ? 0 : 1;
    return { panouColumn, indexPanou: lastIndex[panouColumn] + 1 };
  }

  private async assertCompanyExists(companyId: string): Promise<void> {
    const company = await this.prisma.company.findFirst({
      where: { id: companyId, ...notDeleted() },
    });
    if (!company) {
      throw new BadRequestException('companyId does not reference an existing company');
    }
  }

  private async assertVisibleForRoleIds(roleIds: string[]): Promise<void> {
    if (roleIds.length === 0) {
      return;
    }

    if (new Set(roleIds).size !== roleIds.length) {
      throw new BadRequestException('visibleForRoleIds must not contain duplicates');
    }

    const found = await this.prisma.employeeRole.findMany({
      where: {
        id: { in: roleIds },
        ...notDeleted(),
      },
      select: { id: true },
    });

    if (found.length !== roleIds.length) {
      throw new BadRequestException(
        'One or more visibleForRoleIds do not reference existing employee roles',
      );
    }
  }

  /**
   * The set to store. Only activities that track assemblies can be newly
   * switched off; one already stored that has since stopped tracking them (or
   * was deleted) is dropped quietly, since the form cannot show it and would
   * otherwise send it back on every save.
   */
  private async resolveUntrackedActivityIds(
    activityIds: string[],
    storedIds: string[],
  ): Promise<string[]> {
    if (activityIds.length === 0) {
      return [];
    }

    if (new Set(activityIds).size !== activityIds.length) {
      throw new BadRequestException('untrackedActivityIds must not contain duplicates');
    }

    const tracking = await this.prisma.activity.findMany({
      where: { id: { in: activityIds }, tracksAssemblies: true, ...notDeleted() },
      select: { id: true },
    });
    const trackingIds = new Set(tracking.map((activity) => activity.id));

    if (activityIds.some((id) => !trackingIds.has(id) && !storedIds.includes(id))) {
      throw new BadRequestException(
        'untrackedActivityIds must reference activities that track assemblies',
      );
    }

    return activityIds.filter((id) => trackingIds.has(id));
  }

  /**
   * A deleted project keeps its code, with its hours and assemblies. Reusing
   * the code is refused, but the answer names that project instead of one
   * nobody can find in the lists.
   */
  /**
   * Minutes logged on each project, all time — the same total as the panou
   * card: deleted entries and entries of deleted people left out.
   */
  private async loadLoggedMinutes(projectIds: string[]): Promise<Map<string, number>> {
    if (projectIds.length === 0) {
      return new Map();
    }
    const rows = await this.prisma.$queryRaw<{ projectId: string; minutes: number }[]>`
      SELECT t."projectId" AS "projectId", SUM(t."durationMinutes")::int AS minutes
      FROM timesheets t
      JOIN persons pe ON pe.id = t."personId" AND pe."deletedAt" IS NULL
      WHERE t."deletedAt" IS NULL
        AND t."projectId" IN (${Prisma.join(projectIds)})
      GROUP BY t."projectId"
    `;
    return new Map(rows.map((row) => [row.projectId, row.minutes]));
  }

  /**
   * Projects whose folder name, shown name (denumirea lucrării), code or client
   * contains the search, case and diacritics aside: "inchideri" finds
   * "Închideri și bordaje", "stație" finds "Statie_Epurare".
   */
  private async findIdsMatchingSearch(search: string): Promise<string[]> {
    const pattern = `%${escapeLike(foldSearch(search))}%`;
    const rows = await this.prisma.$queryRaw<{ id: string }[]>`
      SELECT p.id
      FROM projects p
      JOIN companies c ON c.id = p."companyId"
      WHERE p."deletedAt" IS NULL
        AND (
          ${foldedColumn('p.name')} LIKE ${pattern}
          OR ${foldedColumn('p."denumireLucrare"')} LIKE ${pattern}
          OR ${foldedColumn('p.code')} LIKE ${pattern}
          OR ${foldedColumn('c.name')} LIKE ${pattern}
        )
    `;
    return rows.map((row) => row.id);
  }

  private async handleUniqueViolation(error: unknown, code?: string): Promise<never> {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === 'P2002'
    ) {
      const deleted = code
        ? await this.prisma.project.findFirst({
            where: { code, deletedAt: { not: null } },
            select: { name: true },
          })
        : null;
      if (deleted) {
        throw new ConflictException(`${DELETED_PROJECT_CODE_MESSAGE}${deleted.name}`);
      }
      throw new ConflictException('A project with this code already exists');
    }
    throw error;
  }
}
